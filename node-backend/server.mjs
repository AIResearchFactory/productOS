#!/usr/bin/env node

/**
 * @file server.mjs
 * @description Main entry point for the productOS Node.js backend.
 * Handles API requests, SSE events, and coordinates with the AgentOrchestrator.
 */

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { initializeDirectoryStructure, getAppDataDir, getGlobalSettingsPath, getProjectsDir, getSecretsPath, getSkillsDir, invalidatePathsCache, safeJoin } from './lib/paths.mjs';
import { getSecurityHeaders, getUrl, readJson, sendError, sendJson, sendNoContent, validateLocalRequest } from './lib/http.mjs';
import { isSafeKey, safeJsonParse } from './lib/safe-json.mjs';
import { listProjects, getProjectById, getProjectFiles, createProject, renameProject, deleteProject, getProjectBrandConfig, updateProjectBrandConfig, saveProjectTemplate, hasProjectTemplate, getProjectTemplate, deleteProjectTemplate, invalidateProjectCache } from './lib/projects.mjs';
import { generateFromTemplate } from './lib/services/pptx-template-service.mjs';
import { getProjectSettings, saveProjectSettings, getProjectArtifactTemplates } from './lib/project-settings.mjs';
import { getContextStatus } from './lib/context-generator.mjs';
import { clearResearchLog, getResearchLog } from './lib/research-log.mjs';
import { createSkill, deleteSkill, getSkillById, getSkillsByCategory, getTemplate, importSkill, invalidateSkillsCache, listSkills, renderSkill, saveSkill, updateSkill, validateSkill } from './lib/skills.mjs';
import { createArtifact, deleteArtifact, exportArtifact, getArtifact, importArtifact, convertFileToArtifact, listArtifacts, listArtifactFolders, moveArtifact, migrateArtifacts, saveArtifact, updateArtifactMetadata, reconcileArtifacts, getSidecarPath, handleFileRename, handleFolderRename, handleFolderDelete, isCanonicalArtifactRoot, isArtifactFolder, normalizeArtifactFolder, normalizeRelativePath } from './lib/artifacts.mjs';
import { clearWorkflowSchedule, deleteWorkflow, executeWorkflow, getActiveRuns, getWorkflow, getWorkflowHistory, listWorkflows, saveWorkflow, setWorkflowSchedule, stopWorkflowExecution, validateWorkflow } from './lib/workflows.mjs';
import { AgentOrchestrator } from './lib/orchestrator.mjs';
import { AIService } from './lib/ai.mjs';
import { ChatService } from './lib/chat.mjs';
import { CostLog } from './lib/cost.mjs';
import { parseCustomCommand, extractModelFromArgs } from './lib/providers/custom.mjs';
import { resolveProviderDisplayName } from './lib/providers/base.mjs';
import { checkCli, getAppConfig, resolveCliCommand } from './lib/system.mjs';
import { EncryptionService } from './lib/encryption.mjs';
import { FileService } from './lib/files.mjs';
import { OpenAiOAuth } from './lib/auth/openai-oauth.mjs';
import { pickFolder, saveFile, pickFile } from './lib/dialogs.mjs';
import { watcherService } from './lib/watcher.mjs';
import { trackTelemetry, telemetryErrorCode, telemetryEmitter } from './lib/telemetry/index.mjs';
import * as SilentLearner from './lib/silent-learner/index.mjs';
import { enrichImmediate, queueEnrichment } from './lib/silent-learner/enrichment.mjs';
import { getProjectIndex, regenerateProjectIndex } from './lib/silent-learner/index-generator.mjs';
import { getKnowledgeLog } from './lib/silent-learner/log-writer.mjs';
import { runArtifactAudit } from './lib/critics/index.mjs';
import { detectSocraticArtifactIntent, getSocraticQuestionsForArtifact } from './lib/socratic/index.mjs';
import { recordCriticFeedback, recordSocraticDecision, closeDatabase } from './lib/silent-learner/learning-store.mjs';
import { checkVersionUpdate } from './lib/updates.mjs';
import {
  MAX_CHAT_REQUEST_BYTES,
  cleanupAllTempAttachments,
  cleanupProjectTempAttachments,
} from './lib/temp-attachments.mjs';
import { getVoiceCapabilities, transcribeAudio } from './lib/transcription.mjs';



/**
 * Application version loaded dynamically from package.json.
 * Falls back to '0.0.0' if the file cannot be read.
 * @type {string}
 */
let APP_VERSION = '0.0.0';
try {
  const pkgContent = await fs.readFile(new URL('../package.json', import.meta.url), 'utf8');
  APP_VERSION = JSON.parse(pkgContent).version;
} catch (err) {
  console.error('[node-backend] Failed to load version from package.json:', err.message);
}

const orchestrator = new AgentOrchestrator();
const sseClients = new Set();
const MAX_SSE_CLIENTS = 50;
const logBuffer = [];
const MAX_LOG_BUFFER = 50;
const approvedSavePaths = new Map(); // resolved path -> expiresAt ms
const SAVE_PATH_APPROVAL_TTL_MS = 5 * 60 * 1000;
const BIND_HOST = process.env.PRODUCTOS_BIND_HOST || '127.0.0.1';
let activeProjectContext = { projectId: null };
let projectActivationQueue = Promise.resolve();
let isShuttingDown = false;
let shutdownPromise = null;
const activeMediaOperations = new Map(); // Promise -> AbortController
const deletingProjects = new Set(); // projectIds with deletion in progress

function trackMediaOperation(fn) {
  const controller = new AbortController();
  const promise = Promise.resolve().then(() => fn(controller.signal));
  activeMediaOperations.set(promise, controller);
  const cleanup = () => activeMediaOperations.delete(promise);
  promise.then(cleanup, cleanup);
  return { promise, controller };
}

function enqueueProjectActivation(task) {
  const nextPromise = projectActivationQueue.then(task, task);
  projectActivationQueue = nextPromise.catch(() => { });
  return nextPromise;
}

async function switchActiveProjectContext(nextProjectId) {
  if (!nextProjectId || activeProjectContext.projectId === nextProjectId) return;
  const previousProjectId = activeProjectContext.projectId;
  // Invalidate pending sends synchronously before stopping runs or sweeping files.
  activeProjectContext = { projectId: nextProjectId };
  if (previousProjectId) {
    if (orchestrator.isAgentRunning(previousProjectId)) {
      await orchestrator.stopExecution(previousProjectId).catch(() => { });
    }
    await orchestrator.waitForProjectRuns(previousProjectId, { timeoutMs: 2000 }).catch(() => { });
    const prevProject = await getProjectById(previousProjectId).catch(() => null);
    const cleanupResult = await cleanupProjectTempAttachments(previousProjectId, prevProject?.path).catch((err) => ({
      ok: false,
      error: err,
    }));
    if (cleanupResult && cleanupResult.ok === false) {
      console.error('[node-backend] Failed to clean temp attachments on project switch:', cleanupResult.error?.code || cleanupResult.failures?.length || 'unknown');
    }
  }
}

async function activateProject(projectId, { suppressWatcherError = false } = {}) {
  if (!projectId) return;
  return enqueueProjectActivation(async () => {
    await switchActiveProjectContext(projectId);
    try {
      await watcherService.setActiveProject(projectId);
    } catch (err) {
      if (!suppressWatcherError) throw err;
      console.error('[node-backend] Failed to switch active project watcher:', err);
    }
  });
}

async function gracefulShutdown({ source = 'signal', res = null } = {}) {
  if (shutdownPromise) {
    if (res && !res.headersSent && !res.writableEnded) {
      sendNoContent(res, 200);
    }
    return shutdownPromise;
  }

  isShuttingDown = true;
  shutdownPromise = (async () => {
    let exitCode = 0;
    console.log(`[node-backend] Server shutting down (source=${source})...`);
    clearInterval(heartbeatTimer);

    for (const client of sseClients) {
      try { client.end(); } catch { }
    }
    sseClients.clear();

    try {
      server?.close?.();
      server?.closeIdleConnections?.();
    } catch { }

    if (source !== 'signal') {
      try {
        const settings = await readGlobalSettings();
        await Promise.race([
          trackTelemetry('app.exited', { source }, settings),
          new Promise((resolve) => setTimeout(resolve, 500)),
        ]);
      } catch {
        // Best-effort shutdown telemetry
      }
    }

    for (const controller of activeMediaOperations.values()) {
      try {
        controller.abort();
      } catch {
        // Ignore abort errors
      }
    }

    const mediaPromises = Array.from(activeMediaOperations.keys());
    const mediaDrain = mediaPromises.length > 0
      ? Promise.race([
        Promise.allSettled(mediaPromises),
        new Promise((resolve) => setTimeout(resolve, 4000)),
      ])
      : Promise.resolve();

    await Promise.allSettled([
      orchestrator.stopAllExecutions({ timeoutMs: 5000 }),
      mediaDrain,
    ]);

    await watcherService.stopAll().catch(() => { });

    try {
      const projects = await listProjects().catch(() => []);
      const cleanupResult = await cleanupAllTempAttachments(projects);
      if (cleanupResult && cleanupResult.ok === false) {
        console.error('[node-backend] Temp attachment cleanup on shutdown reported failures:', cleanupResult.failures?.length || 0);
      }
    } catch (err) {
      console.error('[node-backend] Error cleaning up temp attachments on shutdown:', err);
    }

    const SILENT_LEARNER_SHUTDOWN_TIMEOUT_MS = 3000;
    let dbShutdownTimer;
    try {
      const shutdownTimedOut = await Promise.race([
        SilentLearner.shutdown().then(() => false),
        new Promise((resolve) => {
          dbShutdownTimer = setTimeout(() => resolve(true), SILENT_LEARNER_SHUTDOWN_TIMEOUT_MS);
          dbShutdownTimer.unref?.();
        }),
      ]);
      if (shutdownTimedOut) {
        exitCode = 1;
        console.error(`[node-backend] Database shutdown timed out after ${SILENT_LEARNER_SHUTDOWN_TIMEOUT_MS}ms.`);
      } else {
        console.log('[node-backend] Databases closed successfully.');
      }
    } catch (err) {
      exitCode = 1;
      console.error('[node-backend] Error during database shutdown:', err);
    } finally {
      clearTimeout(dbShutdownTimer);
    }

    if (res && !res.headersSent && !res.writableEnded) {
      await new Promise((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        res.once('finish', done);
        res.once('close', done);
        sendNoContent(res, 200);
        setTimeout(done, 150);
      });
    }

    try {
      server?.closeAllConnections?.();
    } catch { }

    process.exit(exitCode);
  })();

  return shutdownPromise;
}

function safeDecodeURIComponent(value) {
  try {
    const decoded = decodeURIComponent(value);
    if (decoded.includes('\0')) return null;
    return decoded;
  } catch {
    return null;
  }
}

function track(name, payload = {}, settings = {}) {
  void trackTelemetry(name, payload, settings);
}

function broadcast(event, payload) {
  const data = `data: ${JSON.stringify({ event, payload })}\n\n`;
  if (event === 'trace-log') {
    logBuffer.push(payload);
    if (logBuffer.length > MAX_LOG_BUFFER) logBuffer.shift();
  }
  for (const client of sseClients) {
    try {
      client.write(data);
    } catch (err) {
      console.error('[SSE] Failed to write to client', err);
      sseClients.delete(client);
    }
  }
}

// Wire up orchestrator events
orchestrator.on('trace-log', (message) => broadcast('trace-log', { message, timestamp: new Date().toISOString() }));
orchestrator.on('file-changed', (data) => broadcast('file-changed', data));
orchestrator.on('artifacts-changed', (data) => broadcast('artifacts-changed', data));
orchestrator.on('silent_learner.state_changed', (data) => broadcast('silent_learner.state_changed', data));
orchestrator.on('silent_learner.error', (data) => broadcast('silent_learner.error', data));
orchestrator.on('agent-status', (data) => broadcast('agent-status', data));

// Wire up telemetry emitter to broadcast events over SSE
telemetryEmitter.on('event', ({ name, payload }) => {
  broadcast('telemetry-event', { event: name, payload });
});

// Initialize watcher service
watcherService.setOrchestrator(orchestrator);


// Heartbeat to keep SSE connections alive (written directly to avoid noisy log entries)
const heartbeatTimer = setInterval(() => {
  const data = `data: ${JSON.stringify({ event: 'heartbeat', payload: { timestamp: new Date().toISOString() } })}\n\n`;
  for (const client of sseClients) {
    try { client.write(data); } catch { sseClients.delete(client); }
  }
}, 15000);
heartbeatTimer.unref?.();

const PORT = Number(process.env.PRODUCTOS_NODE_SERVER_PORT || 51423);

async function readGlobalSettings() {
  const settingsPath = await getGlobalSettingsPath();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return safeJsonParse(await fs.readFile(settingsPath, 'utf8'));
    } catch (error) {
      if (error?.code === 'ENOENT') {
        return {};
      }
      const isTransientParseError = error instanceof SyntaxError && attempt === 0;
      if (isTransientParseError) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        continue;
      }
      throw error;
    }
  }
  return {};
}

async function writeGlobalSettings(settings) {
  const settingsPath = await getGlobalSettingsPath();
  const tempPath = `${settingsPath}.${process.pid}.${Date.now()}.${randomUUID()}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(settings, null, 2), 'utf8');
  try {
    await fs.rename(tempPath, settingsPath);
  } catch (error) {
    if (error?.code === 'EEXIST' || error?.code === 'EPERM') {
      await fs.rm(settingsPath, { force: true });
      await fs.rename(tempPath, settingsPath);
    } else {
      throw error;
    }
  }
  invalidatePathsCache();
  invalidateProjectCache();
  invalidateSkillsCache();
}

let settingsWriteQueue = Promise.resolve();

async function updateGlobalSettings(updater) {
  const run = async () => {
    const current = await readGlobalSettings();
    const next = await updater(current);
    await writeGlobalSettings(next);
    return next;
  };
  const nextPromise = settingsWriteQueue.then(run, run);
  settingsWriteQueue = nextPromise.catch(() => { });
  return nextPromise;
}

async function replaceGlobalSettings(next) {
  const run = async () => {
    await writeGlobalSettings(next);
    return next;
  };
  const nextPromise = settingsWriteQueue.then(run, run);
  settingsWriteQueue = nextPromise.catch(() => { });
  return nextPromise;
}

async function readSecrets() {
  const secretsPath = await getSecretsPath();
  try {
    const encryptedData = await fs.readFile(secretsPath, 'utf8');
    const decryptedData = EncryptionService.decrypt(encryptedData);
    return safeJsonParse(decryptedData);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return {};
    }
    const allowPlaintextTestFallback =
      process.env.NODE_ENV === 'test' ||
      process.env.ALLOW_UNENCRYPTED_SECRETS_FOR_TESTS === 'true';

    if (allowPlaintextTestFallback) {
      try {
        const raw = await fs.readFile(secretsPath, 'utf8');
        const data = safeJsonParse(raw);
        await writeSecrets(data);
        return data;
      } catch {
        return {};
      }
    }
    const decryptErr = new Error(`Failed to decrypt secrets store: ${error.message}`);
    decryptErr.statusCode = 500;
    throw decryptErr;
  }
}

async function writeSecrets(secrets) {
  const secretsPath = await getSecretsPath();
  const safeSecrets = Object.create(null);
  if (secrets && typeof secrets === 'object' && !Array.isArray(secrets)) {
    for (const [k, v] of Object.entries(secrets)) {
      if (isSafeKey(k)) {
        safeSecrets[k] = v;
      }
    }
  }
  const encryptedData = EncryptionService.encrypt(JSON.stringify(safeSecrets));
  const tempPath = `${secretsPath}.${process.pid}.${Date.now()}.${randomUUID()}.tmp`;
  await fs.writeFile(tempPath, encryptedData, { encoding: 'utf8', mode: 0o600 });
  try {
    await fs.chmod(tempPath, 0o600).catch(() => { });
    await fs.rename(tempPath, secretsPath);
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => { });
    if (error?.code === 'EEXIST' || error?.code === 'EPERM') {
      await fs.writeFile(secretsPath, encryptedData, { encoding: 'utf8', mode: 0o600 });
      return;
    }
    throw error;
  }
}

function getZeroUsageStatistics() {
  return {
    totalPrompts: 0,
    totalResponses: 0,
    totalCostUsd: 0,
    totalTimeSavedMinutes: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCacheReadTokens: 0,
    totalCacheCreationTokens: 0,
    totalReasoningTokens: 0,
    totalToolCalls: 0,
    providerBreakdown: [],
  };
}

function buildCostLogOptions(settings = {}) {
  return {
    resolveProviderLabel: (providerId, record) => resolveProviderDisplayName(providerId, settings, record),
    isCloudProvider: (providerId, record) => {
      if (record?.model && CostLog.isLocalModelName(record.model)) {
        return false;
      }
      return AIService.isCloudProvider(providerId, settings);
    },
    resolveModelForProvider: (providerId) => {
      const type = String(providerId || '');
      if (!type) return '';
      if (
        type === 'geminiCli' ||
        type === 'gemini_cli' ||
        type === 'googleCli' ||
        type === 'google_cli' ||
        type === 'googleAntigravity' ||
        type === 'google_antigravity' ||
        type === 'antigravity' ||
        type === 'google'
      ) {
        const cfg = settings.geminiCli || settings.gemini_cli || {};
        return cfg.model_alias || cfg.modelAlias || cfg.model || 'gemini-default';
      }
      if (type === 'claudeCode' || type === 'claude_code' || type === 'claude') {
        const cfg = settings.claude || settings.claude_code || {};
        return cfg.model || cfg.modelAlias || cfg.model_alias || 'sonnet';
      }
      if (type === 'openAiCli' || type === 'openai_cli' || type === 'openai') {
        const cfg = settings.openAiCli || settings.openai_cli || {};
        return cfg.model || cfg.modelAlias || 'gpt-4o';
      }
      const customClis = settings.customClis || settings.custom_clis || [];
      if (Array.isArray(customClis)) {
        const custom = customClis.find(
          (c) =>
            c?.id === type ||
            `custom-${c?.id}` === type ||
            c?.name === type ||
            `custom-${c?.name}` === type
        );
        if (custom) {
          if (typeof custom.model === 'string' && custom.model.trim()) return custom.model.trim();
          if (typeof custom.modelAlias === 'string' && custom.modelAlias.trim()) return custom.modelAlias.trim();
          if (typeof custom.model_alias === 'string' && custom.model_alias.trim()) return custom.model_alias.trim();
          try {
            const { inlineArgs } = parseCustomCommand(custom.command || '');
            const fromArgs = extractModelFromArgs([...inlineArgs, ...(custom.args || [])]);
            if (fromArgs) return fromArgs;
          } catch {
            // Ignore unparseable/empty custom CLI command strings
          }
          if (typeof custom.name === 'string' && custom.name.trim()) return custom.name.trim();
          if (typeof custom.id === 'string' && custom.id.trim()) return custom.id.trim();
        }
      }
      return '';
    },
  };
}

async function getAvailableProviders() {
  const settings = await readGlobalSettings();
  const secrets = await readSecrets();
  const providers = [];

  // Always check for these core ones
  const [ollama, claude, gemini, openai] = await Promise.all([
    checkCli('ollama'),
    checkCli('claude'),
    resolveCliCommand('agy', 'gemini'),
    resolveCliCommand('codex', 'openai')
  ]);

  if (ollama.installed) providers.push('ollama');
  if (claude.installed) providers.push('claudeCode');
  if (gemini.installed) providers.push('geminiCli');
  if (openai.installed) providers.push('openAiCli');

  // Hosted API is always available as a fallback or if configured
  providers.push('hostedApi');
  providers.push('liteLlm');

  if (Array.isArray(settings?.customClis)) {
    for (const custom of settings.customClis) {
      if (!custom?.id) continue;

      const id = custom.id.startsWith('custom-') ? custom.id : `custom-${custom.id}`;

      // Basic configuration check: must have a command
      if (custom.command) {
        // If it requires a secret, check if it's present
        if (custom.apiKeySecretId) {
          const hasSecret = !!(secrets[custom.apiKeySecretId] && secrets[custom.apiKeySecretId].trim());
          if (hasSecret) {
            providers.push(id);
          }
        } else {
          // No secret required, just command is enough
          providers.push(id);
        }
      }
    }
  }

  return providers;
}

function getDefaultChannelSettings() {
  return {
    enabled: false,
    telegramEnabled: false,
    whatsappEnabled: false,
    defaultProjectRouting: 'manual',
    telegramDefaultChatId: '',
    whatsappPhoneNumberId: '',
    whatsappDefaultRecipient: '',
    notes: '',
    hasTelegramToken: false,
    hasWhatsappToken: false,
  };
}

function getCliDetectionShape(extra = {}) {
  return {
    installed: false,
    in_path: false,
    ...extra,
  };
}


async function resolveProjectFilePath(projectId, fileName) {
  if (typeof fileName !== 'string' || !fileName || fileName.includes('\0')) {
    const error = new Error('invalid project file path');
    error.statusCode = 400;
    throw error;
  }
  const project = await getProjectById(projectId);
  try {
    return await safeJoin(project.path, fileName);
  } catch {
    const error = new Error('invalid project file path');
    error.statusCode = 400;
    throw error;
  }
}

function validateFolderPathInput(folderPath) {
  if (typeof folderPath !== 'string' || folderPath.includes('\0') || /[\x00-\x1f\x7f]/.test(folderPath)) {
    return null;
  }
  const norm = normalizeRelativePath(folderPath);
  if (!norm) return null;
  const segments = norm.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || seg.startsWith('.') || seg.includes(':')) {
      return null;
    }
  }
  return norm;
}

async function isDistinctExistingTarget(sourcePath, targetPath) {
  try {
    const targetStat = await fs.lstat(targetPath);
    const sourceStat = await fs.lstat(sourcePath);
    if (sourceStat.dev === targetStat.dev && sourceStat.ino === targetStat.ino) {
      return false;
    }
    return true;
  } catch (err) {
    if (err?.code === 'ENOENT') return false;
    throw err;
  }
}

async function enrichProject(projectId) {
  const project = await getProjectById(projectId);
  // Reconcile artifacts first to register any new/unregistered artifact files
  await reconcileArtifacts(projectId);

  // Recursively find all markdown files in the project directory
  const scanMD = async (dir) => {
    const files = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    const results = [];
    for (const file of files) {
      if (file.isDirectory()) {
        if (file.name === '.git' || file.name === 'node_modules' || file.name === '.metadata') continue;
        results.push(...(await scanMD(path.join(dir, file.name))));
      } else if (file.name.endsWith('.md')) {
        results.push(path.join(dir, file.name));
      }
    }
    return results;
  };

  const allMdFiles = await scanMD(project.path);
  let processed = 0;

  for (const fullPath of allMdFiles) {
    const relPath = path.relative(project.path, fullPath);
    try {
      const sidecarPath = await safeJoin(project.path, getSidecarPath(relPath));
      let sidecarExists = false;
      let needsEnrich = false;
      try {
        const sidecar = JSON.parse(await fs.readFile(sidecarPath, 'utf8'));
        sidecarExists = true;
        if (!sidecar.silentLearner || sidecar.silentLearner.enrichmentLevel !== 'full') {
          needsEnrich = true;
        }
      } catch {
        needsEnrich = true;
      }

      if (!sidecarExists || needsEnrich) {
        await enrichImmediate(projectId, relPath);
        queueEnrichment(projectId, relPath);
        processed++;
      }
    } catch (err) {
      console.error(`[Server] Failed to process/enrich project file ${relPath}:`, err.message);
    }
  }

  return { success: true, processed };
}

async function handleRequest(req, res) {
  try {
    if (!validateLocalRequest(req, res)) {
      return;
    }

    if (req.method === 'OPTIONS') {
      return sendNoContent(res, 204);
    }

    if (isShuttingDown) {
      return sendError(res, 503, 'Server is shutting down');
    }

    const url = getUrl(req);
    // Log incoming requests for debugging
    if (url.pathname !== '/api/health' && url.pathname !== '/api/system/health' && url.pathname !== '/api/telemetry/event') {
      console.log(`[API] ${req.method} ${url.pathname}${url.search}`);
    }


    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      return sendJson(res, 200, {
        message: 'productos API (Node) is running',
        version: `${APP_VERSION}-node`,
        health: '/api/health',
        frontend: 'http://localhost:5173'
      });
    }

    if (req.method === 'GET' && url.pathname === '/favicon.ico') {
      return sendNoContent(res);
    }

    if (req.method === 'GET' && (url.pathname === '/api/health' || url.pathname === '/api/system/health')) {
      return sendJson(res, 200, { ok: true, status: 'ok', version: `${APP_VERSION}-node`, runtime: 'node' });
    }

    if (req.method === 'GET' && url.pathname === '/api/system/data-directory') {
      return sendJson(res, 200, await getAppDataDir());
    }

    if (req.method === 'GET' && url.pathname === '/api/system/first-install') {
      const settingsPath = await getGlobalSettingsPath();
      const isFirst = !(await fs.access(settingsPath).then(() => true).catch(() => false));
      return sendJson(res, 200, isFirst);
    }

    if (req.method === 'GET' && url.pathname === '/api/system/installation/status') {
      const config = await getAppConfig();
      const settingsPath = await getGlobalSettingsPath();
      const isFirst = !(await fs.access(settingsPath).then(() => true).catch(() => false));
      track('installation.status_checked', { isFirstInstall: isFirst }, await readGlobalSettings());
      return sendJson(res, 200, {
        app_data_path: config.app_data_directory,
        is_first_install: isFirst,
        claude_code_detected: config.claude_code_enabled,
        ollama_detected: config.ollama_enabled,
        gemini_detected: config.gemini_enabled,
        openai_detected: config.openai_enabled,
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/system/installation/run') {
      const started = Date.now();
      const settings = await readGlobalSettings();
      track('installation.started', { source: 'wizard' }, settings);
      const config = await getAppConfig();
      const result = {
        success: true,
        config: {
          app_data_path: config.app_data_directory,
          is_first_install: false,
          claude_code_detected: config.claude_code_enabled,
          ollama_detected: config.ollama_enabled,
          gemini_detected: config.gemini_enabled,
          openai_detected: config.openai_enabled,
        }
      };
      track('installation.completed', { success: true, durationMs: Date.now() - started }, settings);
      return sendJson(res, 200, result);
    }

    if (req.method === 'GET' && url.pathname === '/api/system/config') {
      return sendJson(res, 200, await getAppConfig());
    }

    if (req.method === 'POST' && url.pathname === '/api/system/shutdown') {
      console.log('[node-backend] Shutdown requested');
      await gracefulShutdown({ source: url.searchParams.get('source') || 'api', res });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/system/open') {
      const body = await readJson(req);
      try {
        let result = null;
        if (body.directory) {
          result = await pickFolder({ defaultPath: body.defaultPath, title: body.title });
        } else if (body.multiple) {
          result = await pickFile({ defaultPath: body.defaultPath, title: body.title, multiple: true, filters: body.filters });
        } else {
          result = await pickFile({ defaultPath: body.defaultPath, title: body.title, filters: body.filters });
        }
        return sendJson(res, 200, result);
      } catch (err) {
        return sendError(res, 500, `Failed to open dialog: ${err.message}`);
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/system/save') {
      const body = await readJson(req);
      try {
        const result = await saveFile({ defaultPath: body.defaultPath, title: body.title, filters: body.filters });
        if (typeof result === 'string' && result.trim()) {
          const now = Date.now();
          for (const [k, exp] of approvedSavePaths) {
            if (exp <= now) approvedSavePaths.delete(k);
          }
          approvedSavePaths.set(path.resolve(result), now + SAVE_PATH_APPROVAL_TTL_MS);
        }
        return sendJson(res, 200, result);
      } catch (err) {
        return sendError(res, 500, `Failed to open save dialog: ${err.message}`);
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/system/detect/clear-cache') {
      return sendNoContent(res, 200);
    }

    if (req.method === 'POST' && url.pathname === '/api/system/config/reset') {
      await replaceGlobalSettings({});
      return sendNoContent(res, 200);
    }

    if (req.method === 'GET' && (url.pathname === '/api/system/events' || url.pathname === '/api/system/trace-logs')) {
      if (sseClients.size >= MAX_SSE_CLIENTS) {
        return sendError(res, 429, 'Too many active SSE clients');
      }

      res.writeHead(
        200,
        getSecurityHeaders(res, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
        })
      );

      res.write('retry: 5000\n');
      res.write(`data: ${JSON.stringify({ event: 'connected', payload: { timestamp: new Date().toISOString() } })}\n\n`);

      // Send buffered logs to the new client
      for (const log of logBuffer) {
        res.write(`data: ${JSON.stringify({ event: 'trace-log', payload: log })}\n\n`);
      }

      sseClients.add(res);

      req.on('close', () => {
        sseClients.delete(res);
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/settings/paths') {
      return sendJson(res, 200, {
        global_settings_path: await getGlobalSettingsPath(),
        secrets_path: await getSecretsPath(),
        projects_path: await getProjectsDir(),
        skills_path: await getSkillsDir(),
      });
    }

    if (req.method === 'GET' && url.pathname === '/api/settings/global') {
      return sendJson(res, 200, await readGlobalSettings());
    }

    if (req.method === 'POST' && url.pathname === '/api/settings/global') {
      const body = await readJson(req);
      let previous = {};
      await updateGlobalSettings(async (current) => {
        previous = current;
        return body;
      });
      if (body?.lastProjectId) {
        await activateProject(body.lastProjectId, { suppressWatcherError: true }).catch(() => { });
      }
      if (previous?.telemetry?.enabled !== body?.telemetry?.enabled && body?.telemetry?.enabled !== undefined) {
        track('settings.telemetry_changed', { enabled: body.telemetry.enabled }, body);
      }
      track('settings.saved', { section: 'global' }, body);
      return sendNoContent(res, 200);
    }

    if (req.method === 'POST' && url.pathname === '/api/settings/global/patch') {
      const body = await readJson(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return sendError(res, 400, 'JSON object body is required');
      }
      let previous = {};
      const merged = await updateGlobalSettings(async (current) => {
        previous = current;
        const next = { ...(current || {}) };
        for (const [key, value] of Object.entries(body)) {
          if (isSafeKey(key)) {
            next[key] = value;
          }
        }
        return next;
      });
      if (body.lastProjectId) {
        await activateProject(body.lastProjectId, { suppressWatcherError: true }).catch(() => { });
      }
      if (previous?.telemetry?.enabled !== merged?.telemetry?.enabled && merged?.telemetry?.enabled !== undefined) {
        track('settings.telemetry_changed', { enabled: merged.telemetry.enabled }, merged);
      }
      track('settings.saved', { section: 'global' }, merged);
      return sendJson(res, 200, merged);
    }

    if (req.method === 'GET' && url.pathname === '/api/settings/project') {
      const projectId = url.searchParams.get('project_id');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      return sendJson(res, 200, await getProjectSettings(projectId));
    }

    if (req.method === 'POST' && url.pathname === '/api/settings/project') {
      const projectId = url.searchParams.get('project_id');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      const body = await readJson(req);
      await saveProjectSettings(projectId, body);
      return sendNoContent(res, 200);
    }

    if (req.method === 'GET' && url.pathname === '/api/settings/usage') {
      const projectId = url.searchParams.get('project_id');
      const settings = await readGlobalSettings();
      const costOptions = buildCostLogOptions(settings);
      track('usage.viewed', { scope: projectId && projectId !== 'all' ? 'project' : 'global' }, settings);
      const projects = await listProjects();

      // Filter projects if project_id is provided and not 'all'
      const targetProjects = (projectId && projectId !== 'all')
        ? projects.filter(p => p.id === projectId)
        : projects;

      const globalStats = {
        totalPrompts: 0,
        totalResponses: 0,
        totalCostUsd: 0,
        totalTimeSavedMinutes: 0,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCacheReadTokens: 0,
        totalCacheCreationTokens: 0,
        totalReasoningTokens: 0,
        totalToolCalls: 0,
        providerBreakdown: [],
      };

      const providerMap = new Map();

      for (const project of targetProjects) {
        const costLogPath = path.join(project.path, '.metadata', 'cost_log.json');
        const log = await CostLog.load(costLogPath);
        const stats = log.getUsageStatistics(costOptions);

        globalStats.totalPrompts += stats.totalPrompts;
        globalStats.totalResponses += stats.totalResponses;
        globalStats.totalCostUsd += stats.totalCostUsd;
        globalStats.totalTimeSavedMinutes += stats.totalTimeSavedMinutes;
        globalStats.totalInputTokens += stats.totalInputTokens;
        globalStats.totalOutputTokens += stats.totalOutputTokens;
        globalStats.totalCacheReadTokens += stats.totalCacheReadTokens;
        globalStats.totalCacheCreationTokens += stats.totalCacheCreationTokens;
        globalStats.totalReasoningTokens += stats.totalReasoningTokens;
        globalStats.totalToolCalls += stats.totalToolCalls;

        for (const p of stats.providerBreakdown) {
          if (!providerMap.has(p.provider)) {
            providerMap.set(p.provider, { ...p });
          } else {
            const entry = providerMap.get(p.provider);
            const isFallback = (label) =>
              !label || label === entry.provider || /^Custom CLI \([0-9a-f]{8}\)$/i.test(label);
            if (isFallback(entry.providerName) && !isFallback(p.providerName)) {
              entry.providerName = p.providerName;
            }
            entry.promptCount += p.promptCount || 0;
            entry.responseCount += p.responseCount || 0;
            entry.totalCostUsd += p.totalCostUsd || 0;
            entry.totalInputTokens += p.totalInputTokens || 0;
            entry.totalOutputTokens += p.totalOutputTokens || 0;
            entry.totalCacheReadTokens = (entry.totalCacheReadTokens || 0) + (p.totalCacheReadTokens || 0);
            entry.totalCacheCreationTokens = (entry.totalCacheCreationTokens || 0) + (p.totalCacheCreationTokens || 0);
            entry.totalReasoningTokens = (entry.totalReasoningTokens || 0) + (p.totalReasoningTokens || 0);
          }
        }
      }

      globalStats.providerBreakdown = Array.from(providerMap.values());
      return sendJson(res, 200, globalStats);
    }

    if (req.method === 'POST' && url.pathname === '/api/telemetry/event') {
      const body = await readJson(req);
      if (!body?.event) return sendError(res, 400, 'event is required');
      await trackTelemetry(body.event, body.payload || {}, await readGlobalSettings(), { broadcast: false });
      return sendNoContent(res, 200);
    }

    if (req.method === 'GET' && url.pathname === '/api/settings/providers') {
      return sendJson(res, 200, await getAvailableProviders());
    }

    if (req.method === 'POST' && url.pathname === '/api/settings/custom_cli') {
      const body = await readJson(req);
      const updated = await updateGlobalSettings(async (current) => {
        const customClis = Array.isArray(current.customClis) ? current.customClis : [];
        const next = customClis.filter((item) => item?.id !== body?.id && item?.name !== body?.name);
        next.push(body);
        return { ...current, customClis: next };
      });
      track('custom_cli.added', { provider: body.id || body.name }, updated);
      return sendNoContent(res, 200);
    }

    if (req.method === 'DELETE' && url.pathname === '/api/settings/custom_cli') {
      const name = url.searchParams.get('name');
      if (!name) return sendError(res, 400, 'name is required');
      await updateGlobalSettings(async (current) => ({
        ...current,
        customClis: (Array.isArray(current.customClis) ? current.customClis : []).filter(
          (item) => item?.id !== name && item?.name !== name
        ),
      }));
      return sendNoContent(res, 200);
    }

    if ((req.method === 'GET' || req.method === 'POST') && url.pathname === '/api/system/update/check') {
      const updateResult = await checkVersionUpdate(APP_VERSION);
      try {
        await updateGlobalSettings(async (current) => ({
          ...(current || {}),
          lastUpdateCheck: new Date().toISOString(),
        }));
      } catch {
        // Non-fatal if settings write fails
      }
      return sendJson(res, 200, updateResult);
    }

    if (req.method === 'GET' && url.pathname === '/api/system/update/policy') {
      try {
        const policyUrl = 'https://github.com/AIResearchFactory/productOS/releases/latest/download/policy.json';
        const response = await fetch(policyUrl, { signal: AbortSignal.timeout(2000) }).catch(() => null);

        if (response && response.ok) {
          const data = await response.json();
          return sendJson(res, 200, data);
        }

        // Fallback to a default policy instead of returning 404
        return sendJson(res, 200, {
          min_supported_version: '0.1.0',
          latest_version: APP_VERSION,
          message: 'Running in local development mode.'
        });
      } catch (error) {
        // Even on error, return a default policy to avoid 404 console errors
        return sendJson(res, 200, {
          min_supported_version: '0.1.0',
          latest_version: APP_VERSION,
          message: 'Update policy check unavailable.'
        });
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/system/detect/ollama') {
      const started = Date.now();
      const status = await checkCli('ollama');
      track('provider.detected', { provider: 'ollama', success: !!status.installed, durationMs: Date.now() - started }, await readGlobalSettings());
      return sendJson(res, 200, { ...status, running: status.installed });
    }

    if (req.method === 'GET' && url.pathname === '/api/system/detect/claude') {
      const started = Date.now();
      const settings = await readGlobalSettings();
      const status = await checkCli('claude');
      let authenticated = false;
      if (status.installed) {
        const provider = await AIService.createProvider('claudeCode', settings);
        authenticated = await provider.checkAuthentication();
      }
      track('provider.detected', { provider: 'claudeCode', success: !!status.installed, durationMs: Date.now() - started }, settings);
      return sendJson(res, 200, { ...status, authenticated });
    }

    if (req.method === 'GET' && (url.pathname === '/api/system/detect/gemini' || url.pathname === '/api/system/detect/google')) {
      const started = Date.now();
      const settings = await readGlobalSettings();
      const status = await resolveCliCommand('agy', 'gemini');
      let authenticated = false;
      if (status.installed) {
        const provider = await AIService.createProvider('geminiCli', settings);
        authenticated = await provider.checkAuthentication();
      }
      const cliType = (status.path && path.basename(status.path).startsWith('agy')) || status.command === 'agy' ? 'agy' : 'gemini';
      track('provider.detected', { provider: 'geminiCli', cliType, success: !!status.installed, durationMs: Date.now() - started }, settings);
      return sendJson(res, 200, { ...status, authenticated, cliType });
    }

    if (req.method === 'GET' && url.pathname === '/api/system/detect/openai') {
      const started = Date.now();
      const settings = await readGlobalSettings();
      const status = await resolveCliCommand('codex', 'openai');
      let authenticated = false;
      if (status.installed) {
        const provider = await AIService.createProvider('openAiCli', settings);
        authenticated = await provider.checkAuthentication();
      }
      track('provider.detected', { provider: 'openAiCli', success: !!status.installed, durationMs: Date.now() - started }, settings);
      return sendJson(res, 200, { ...status, authenticated });
    }

    if (req.method === 'GET' && url.pathname === '/api/projects') {
      return sendJson(res, 200, await listProjects());
    }

    if (req.method === 'POST' && url.pathname === '/api/projects/create') {
      const body = await readJson(req);
      if (!body?.name) return sendError(res, 400, 'name is required');
      const project = await createProject(body.name, body.goal || '', body.skills || []);
      track('project.created', { source: 'api' }, await readGlobalSettings());
      broadcast('project-added', project);
      await activateProject(project.id, { suppressWatcherError: true });
      return sendJson(res, 200, project);
    }

    if (req.method === 'POST' && url.pathname === '/api/projects/active') {
      const body = await readJson(req);
      const projectId = body?.projectId || body?.project_id;
      if (!projectId) return sendError(res, 400, 'projectId is required');
      await activateProject(projectId);
      return sendJson(res, 200, { ok: true, activeProjectId: projectId });
    }

    if (req.method === 'GET' && url.pathname === '/api/projects/get') {
      const projectId = url.searchParams.get('project_id');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      return sendJson(res, 200, await getProjectById(projectId));
    }

    if (req.method === 'GET' && (url.pathname === '/api/projects/context-status' || url.pathname === '/api/projects/context_status')) {
      const projectId = url.searchParams.get('project_id');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      return sendJson(res, 200, await getContextStatus(projectId));
    }

    if (req.method === 'GET' && url.pathname === '/api/projects/files') {
      const projectId = url.searchParams.get('project_id');
      const sort = url.searchParams.get('sort');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      return sendJson(res, 200, await getProjectFiles(projectId, { sort }));
    }

    if (req.method === 'GET' && url.pathname === '/api/projects/templates') {
      const projectId = url.searchParams.get('project_id');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      return sendJson(res, 200, await getProjectArtifactTemplates(projectId));
    }

    if (req.method === 'GET' && url.pathname === '/api/projects/brand') {
      const projectId = url.searchParams.get('project_id');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      const project = await getProjectById(projectId);
      const [brandConfig, hasCustomTemplate] = await Promise.all([
        getProjectBrandConfig(projectId, project),
        hasProjectTemplate(projectId, project),
      ]);
      return sendJson(res, 200, { brandConfig, hasCustomTemplate });
    }

    if (req.method === 'POST' && url.pathname === '/api/projects/brand') {
      const projectId = url.searchParams.get('project_id');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      const body = await readJson(req);
      const updated = await updateProjectBrandConfig(projectId, body);
      return sendJson(res, 200, updated);
    }

    if (req.method === 'POST' && url.pathname === '/api/projects/presentation/template') {
      const projectId = url.searchParams.get('project_id');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      const body = await readJson(req, { maxBytes: 35 * 1024 * 1024 });
      let buffer;
      if (body.base64Data) {
        buffer = Buffer.from(body.base64Data.replace(/^data:.*?;base64,/, ''), 'base64');
      } else {
        return sendError(res, 400, 'base64Data is required');
      }
      const result = await saveProjectTemplate(projectId, buffer);
      return sendJson(res, 200, result || { success: true });
    }

    if (req.method === 'DELETE' && url.pathname === '/api/projects/presentation/template') {
      const projectId = url.searchParams.get('project_id');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      const removed = await deleteProjectTemplate(projectId);
      return sendJson(res, 200, { success: removed });
    }

    if (req.method === 'POST' && url.pathname === '/api/projects/presentation/export-template') {
      const projectId = url.searchParams.get('project_id');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      const body = await readJson(req);
      const templateBuf = await getProjectTemplate(projectId);
      if (!templateBuf) return sendError(res, 404, 'No custom template or sample deck uploaded for this project');
      const slides = Array.isArray(body.slides) ? body.slides : [];
      const outputBuffer = generateFromTemplate(templateBuf, slides);
      const safeTitle = String(body.title || 'Presentation')
        .replace(/[\r\n"\\\/;\0<>:|?*]+/g, '_')
        .trim()
        .slice(0, 100) || 'Presentation';
      res.writeHead(
        200,
        getSecurityHeaders(res, {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          'Content-Disposition': `attachment; filename="${safeTitle}.pptx"`,
          'Content-Length': outputBuffer.length,
        })
      );
      res.end(outputBuffer);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/files/exists') {
      const projectId = url.searchParams.get('project_id');
      const fileName = url.searchParams.get('file_name');
      if (!projectId || !fileName) return sendError(res, 400, 'project_id and file_name are required');
      try {
        await fs.access(await resolveProjectFilePath(projectId, fileName));
        return sendJson(res, 200, true);
      } catch {
        return sendJson(res, 200, false);
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/files/read') {
      const projectId = url.searchParams.get('project_id');
      const fileName = url.searchParams.get('file_name');
      if (!projectId || !fileName) return sendError(res, 400, 'project_id and file_name are required');
      const content = await fs.readFile(await resolveProjectFilePath(projectId, fileName), 'utf8');
      SilentLearner.observeFile(projectId, fileName).catch(err =>
        console.error('[Server] observeFile failed in read route:', err.message)
      );
      return sendJson(res, 200, content);
    }

    if (req.method === 'PUT' && url.pathname === '/api/files/write') {
      const body = await readJson(req);
      const target = await resolveProjectFilePath(body.project_id, body.file_name);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, body.content ?? '', 'utf8');
      try {
        if (body.file_name.endsWith('.md')) {
          await enrichImmediate(body.project_id, body.file_name);
          queueEnrichment(body.project_id, body.file_name);
        }
      } catch (err) {
        console.error('[Server] Failed to enrich file on write:', err.message);
      }
      return sendNoContent(res, 200);
    }

    const getCommentsMatch = req.method === 'GET' ? url.pathname.match(/^\/api\/projects\/([^/]+)\/files\/(.+)\/comments$/) : null;
    if (getCommentsMatch) {
      const projectId = safeDecodeURIComponent(getCommentsMatch[1]);
      const fileName = safeDecodeURIComponent(getCommentsMatch[2]);
      if (!projectId || !fileName) return sendError(res, 400, 'Invalid projectId or filePath');

      try {
        const project = await getProjectById(projectId);
        const targetFilePath = await resolveProjectFilePath(projectId, fileName);
        const canonicalRoot = await fs.realpath(project.path).catch(() => path.resolve(project.path));
        const relFile = path.relative(canonicalRoot, targetFilePath).replace(/\\/g, '/');
        const commentsDir = await safeJoin(project.path, '.metadata', 'comments');
        const sanitizedName = relFile.replace(/\//g, '__') + '.json';
        const commentsFilePath = await safeJoin(commentsDir, sanitizedName);

        let comments = [];
        try {
          const fileContent = await fs.readFile(commentsFilePath, 'utf8');
          comments = safeJsonParse(fileContent);

          // Auto-resolve open comments whose anchor text is no longer present in the file
          try {
            const targetFileContent = await fs.readFile(targetFilePath, 'utf8');
            let changed = false;
            const updatedComments = comments.map(c => {
              if (c.status === 'open' && c.anchorText) {
                if (!targetFileContent.includes(c.anchorText)) {
                  changed = true;
                  return {
                    ...c,
                    status: 'resolved',
                    resolvedAt: new Date().toISOString(),
                    resolvedBy: 'ai'
                  };
                }
              }
              return c;
            });
            if (changed) {
              comments = updatedComments;
              await fs.writeFile(commentsFilePath, JSON.stringify(comments, null, 2), 'utf8');
              console.log(`[Server] Auto-resolved orphaned comments in ${fileName} on GET.`);
            }
          } catch {
            // File might not exist or be readable, ignore
          }
        } catch {
          // File does not exist, return empty array
        }
        return sendJson(res, 200, comments);
      } catch (err) {
        return sendError(res, err.statusCode || 500, `Failed to retrieve comments: ${err.message}`);
      }
    }

    const postCommentsMatch = req.method === 'POST' ? url.pathname.match(/^\/api\/projects\/([^/]+)\/files\/(.+)\/comments$/) : null;
    if (postCommentsMatch) {
      const projectId = safeDecodeURIComponent(postCommentsMatch[1]);
      const fileName = safeDecodeURIComponent(postCommentsMatch[2]);
      if (!projectId || !fileName) return sendError(res, 400, 'Invalid projectId or filePath');
      const body = await readJson(req);
      if (!Array.isArray(body.comments)) {
        return sendError(res, 400, 'comments (array) is required');
      }

      try {
        const project = await getProjectById(projectId);
        const targetFilePath = await resolveProjectFilePath(projectId, fileName);
        const canonicalRoot = await fs.realpath(project.path).catch(() => path.resolve(project.path));
        const relFile = path.relative(canonicalRoot, targetFilePath).replace(/\\/g, '/');
        const commentsDir = await safeJoin(project.path, '.metadata', 'comments');
        const sanitizedName = relFile.replace(/\//g, '__') + '.json';
        const commentsFilePath = await safeJoin(commentsDir, sanitizedName);

        await fs.mkdir(commentsDir, { recursive: true });
        await fs.writeFile(commentsFilePath, JSON.stringify(body.comments, null, 2), 'utf8');
        return sendNoContent(res, 200);
      } catch (err) {
        return sendError(res, err.statusCode || 500, `Failed to save comments: ${err.message}`);
      }
    }



    if (req.method === 'POST' && url.pathname === '/api/folders/create') {
      const body = await readJson(req);
      if (!body?.project_id || !body?.folder_path) return sendError(res, 400, 'project_id and folder_path are required');
      const folderNorm = validateFolderPathInput(body.folder_path);
      if (!folderNorm) return sendError(res, 400, 'Invalid folder_path');
      const target = await resolveProjectFilePath(body.project_id, folderNorm);
      try {
        const existingStat = await fs.lstat(target);
        if (!existingStat.isDirectory()) {
          return sendError(res, 409, 'A file already exists at this folder path');
        }
      } catch (err) {
        if (err?.code !== 'ENOENT') throw err;
      }
      await fs.mkdir(target, { recursive: true });
      if (folderNorm.includes('/') && isArtifactFolder(folderNorm.split('/')[0])) {
        broadcast('artifacts-changed', { projectId: body.project_id });
      }
      return sendNoContent(res, 200);
    }

    if (req.method === 'POST' && url.pathname === '/api/folders/rename') {
      const body = await readJson(req);
      if (!body?.project_id || !body?.old_path || !body?.new_path) return sendError(res, 400, 'project_id, old_path and new_path are required');
      const oldNorm = validateFolderPathInput(body.old_path);
      const newNorm = validateFolderPathInput(body.new_path);
      if (!oldNorm || !newNorm) return sendError(res, 400, 'Invalid folder path');
      if (isCanonicalArtifactRoot(oldNorm)) {
        return sendError(res, 400, 'Cannot rename built-in artifact root folder');
      }
      if (oldNorm === newNorm) {
        return sendNoContent(res, 200);
      }
      const isCaseInsensitiveFs = process.platform === 'darwin' || process.platform === 'win32';
      if (
        newNorm.startsWith(`${oldNorm}/`) ||
        (isCaseInsensitiveFs && newNorm.toLowerCase().startsWith(`${oldNorm.toLowerCase()}/`))
      ) {
        return sendError(res, 400, 'Cannot move a folder into itself or one of its subfolders');
      }
      const oldTop = oldNorm.split('/')[0];
      const newTop = newNorm.split('/')[0];
      if (isArtifactFolder(oldTop)) {
        if (normalizeArtifactFolder(newTop) !== normalizeArtifactFolder(oldTop) || !newNorm.includes('/')) {
          return sendError(res, 400, 'Artifact subfolders must stay inside their category folder');
        }
      }
      const source = await resolveProjectFilePath(body.project_id, oldNorm);
      const target = await resolveProjectFilePath(body.project_id, newNorm);
      let sourceStat;
      try {
        sourceStat = await fs.stat(source);
      } catch (err) {
        if (err?.code === 'ENOENT') return sendError(res, 404, 'Source folder not found');
        throw err;
      }
      if (!sourceStat.isDirectory()) {
        return sendError(res, 400, 'Source path is not a folder');
      }
      if (await isDistinctExistingTarget(source, target)) {
        return sendError(res, 409, 'Destination folder already exists');
      }
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.rename(source, target);
      try {
        await handleFolderRename(body.project_id, oldNorm, newNorm);
      } catch (err) {
        console.error('[Server] Failed to handle folder rename metadata:', err.message);
      }
      if (isArtifactFolder(oldTop)) {
        broadcast('artifacts-changed', { projectId: body.project_id });
      }
      return sendNoContent(res, 200);
    }

    if (req.method === 'DELETE' && url.pathname === '/api/folders/delete') {
      const projectId = url.searchParams.get('project_id');
      const folderPath = url.searchParams.get('folder_path');
      if (!projectId || !folderPath) return sendError(res, 400, 'project_id and folder_path are required');
      const folderNorm = validateFolderPathInput(folderPath);
      if (!folderNorm) return sendError(res, 400, 'Invalid folder_path');
      if (isCanonicalArtifactRoot(folderNorm)) {
        return sendError(res, 400, 'Cannot delete built-in artifact root folder');
      }
      const project = await getProjectById(projectId);
      const canonicalRoot = await fs.realpath(project.path).catch(() => path.resolve(project.path));
      const target = await resolveProjectFilePath(projectId, folderNorm);
      if (target === canonicalRoot) {
        return sendError(res, 400, 'Cannot delete project root directory');
      }
      await fs.rm(target, { recursive: true, force: true });
      try {
        await handleFolderDelete(projectId, folderNorm);
      } catch (err) {
        console.error('[Server] Failed to handle folder delete metadata:', err.message);
      }
      if (isArtifactFolder(folderNorm.split('/')[0])) {
        broadcast('artifacts-changed', { projectId });
      }
      return sendNoContent(res, 200);
    }

    if (req.method === 'POST' && url.pathname === '/api/files/rename') {
      const body = await readJson(req);
      if (!body?.project_id || !body?.old_name || !body?.new_name) {
        return sendError(res, 400, 'project_id, old_name and new_name are required');
      }
      const source = await resolveProjectFilePath(body.project_id, body.old_name);
      const target = await resolveProjectFilePath(body.project_id, body.new_name);
      if (await isDistinctExistingTarget(source, target)) {
        return sendError(res, 409, 'Destination file already exists');
      }
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.rename(source, target);
      try {
        await handleFileRename(body.project_id, body.old_name, body.new_name);
      } catch (err) {
        console.error('[Server] Failed to handle sidecar/manifest rename:', err.message);
      }
      return sendNoContent(res, 200);
    }

    if (req.method === 'DELETE' && url.pathname === '/api/files/delete') {
      const projectId = url.searchParams.get('project_id');
      const fileName = url.searchParams.get('file_name');
      if (!projectId || !fileName) return sendError(res, 400, 'project_id and file_name are required');
      await fs.rm(await resolveProjectFilePath(projectId, fileName), { force: true });
      return sendNoContent(res, 200);
    }

    if (req.method === 'POST' && url.pathname === '/api/files/import') {
      const body = await readJson(req);
      if (!body?.project_id || !body?.source_path) return sendError(res, 400, 'project_id and source_path are required');
      const result = await FileService.importDocument(body.project_id, body.source_path);
      const fileType = path.extname(body.source_path).replace('.', '').toLowerCase() || 'unknown';
      track('file.imported', { fileType }, await readGlobalSettings());
      try {
        if (result.endsWith('.md')) {
          await enrichImmediate(body.project_id, result);
          queueEnrichment(body.project_id, result);
        }
      } catch (err) {
        console.error('[Server] Failed to enrich imported file:', err.message);
      }
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && url.pathname === '/api/files/import/transcript') {
      const body = await readJson(req);
      if (!body?.project_id || !body?.source_path) return sendError(res, 400, 'project_id and source_path are required');

      const summarizeWithAi = Boolean(body?.summarizeWithAi || body?.summarize_with_ai);
      let aiProvider = null;
      let settings = null;
      let secrets = null;

      if (summarizeWithAi) {
        try {
          settings = await readGlobalSettings();
          secrets = await readSecrets();
          if (settings?.activeProvider) {
            aiProvider = await AIService.createProvider(settings.activeProvider, settings, secrets);
          }
        } catch {
          // Silently ignore provider creation failure, fallback to parsed VTT
        }
      }

      const result = await FileService.importTranscript(body.project_id, body.source_path, {
        summarizeWithAi,
        aiProvider,
        settings,
        secrets,
        allowHostedSummarization: Boolean(body?.allowHostedSummarization || body?.allow_hosted_summarization)
      });
      const fileType = path.extname(body.source_path).replace('.', '').toLowerCase() || 'vtt';
      track('file.imported', { fileType, transcript: true }, await readGlobalSettings());
      try {
        if (result.endsWith('.md')) {
          await enrichImmediate(body.project_id, result);
          queueEnrichment(body.project_id, result);
        }
      } catch (err) {
        console.error('[Server] Failed to enrich imported transcript:', err.message);
      }
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && url.pathname === '/api/files/export') {
      const body = await readJson(req);
      if (!body?.project_id || !body?.file_name || !body?.target_path || !body?.export_format) {
        return sendError(res, 400, 'project_id, file_name, target_path, and export_format are required');
      }
      await FileService.exportDocument(body.project_id, body.file_name, body.target_path, body.export_format);
      track('file.exported', { exportFormat: body.export_format }, await readGlobalSettings());
      return sendNoContent(res, 200);
    }

    if (req.method === 'POST' && url.pathname === '/api/projects/rename') {
      const body = await readJson(req);
      if (!body?.project_id) return sendError(res, 400, 'project_id is required');
      if (!body?.new_name) return sendError(res, 400, 'new_name is required');
      await renameProject(body.project_id, body.new_name);
      return sendNoContent(res, 200);
    }

    if (req.method === 'DELETE' && url.pathname === '/api/projects/delete') {
      const projectId = url.searchParams.get('project_id');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      deletingProjects.add(projectId); // mark before checking runs so new chat sends are rejected
      try {
        const targetProj = await getProjectById(projectId).catch(() => null);
        await enqueueProjectActivation(async () => {
          if (activeProjectContext.projectId === projectId) {
            activeProjectContext = { projectId: null };
          }
          watcherService.unwatchProject(projectId);
          if (orchestrator.isAgentRunning(projectId)) {
            await orchestrator.stopExecution(projectId).catch(() => { });
          }
          await orchestrator.waitForProjectRuns(projectId, { timeoutMs: 5000 }).catch(() => { });
        });
        await cleanupProjectTempAttachments(projectId, targetProj?.path).catch(() => { });
        closeDatabase(projectId);
        await deleteProject(projectId);
      } finally {
        deletingProjects.delete(projectId);
      }
      broadcast('project-removed', { project_id: projectId });
      track('project.deleted', { source: 'api' }, await readGlobalSettings());
      return sendNoContent(res, 200);
    }

    if (req.method === 'GET' && url.pathname === '/api/projects/cost') {
      const projectId = url.searchParams.get('project_id');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      const project = await getProjectById(projectId);
      const settings = await readGlobalSettings();
      const costOptions = buildCostLogOptions(settings);
      const costLogPath = path.join(project.path, '.metadata', 'cost_log.json');
      const log = await CostLog.load(costLogPath);
      return sendJson(res, 200, log.totalCost(costOptions));
    }

    // ─── Silent Learner Routes ──────────────────────────────────────

    const enrichMatch = req.method === 'POST' ? url.pathname.match(/^\/api\/projects\/([^/]+)\/enrich$/) : null;
    if (enrichMatch) {
      const projectId = enrichMatch[1];
      if (!projectId) return sendError(res, 400, 'projectId is required');
      try {
        const result = await enrichProject(projectId);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendError(res, 500, err.message);
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/silent-learner/status') {
      const projectId = url.searchParams.get('project_id');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      try {
        const status = await SilentLearner.getStatus(projectId);
        return sendJson(res, 200, status);
      } catch (err) {
        return sendError(res, 500, err.message);
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/silent-learner/toggle') {
      const body = await readJson(req);
      const projectId = body.project_id || body.projectId;
      const enabled = body.enabled;
      if (!projectId) return sendError(res, 400, 'project_id is required');
      if (typeof enabled !== 'boolean') {
        return sendError(res, 400, 'enabled must be a boolean');
      }
      try {
        const result = await SilentLearner.toggle(projectId, enabled);
        broadcast('silent_learner.state_changed', { workspaceId: projectId, state: result.state });
        return sendJson(res, 200, result);
      } catch (err) {
        return sendError(res, 500, err.message);
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/silent-learner/optimize') {
      const body = await readJson(req);
      const projectId = body.project_id || body.projectId;
      if (!projectId) return sendError(res, 400, 'project_id is required');

      // Broadcast initial distilling state immediately so UI renders progress panel
      broadcast('silent_learner.state_changed', { workspaceId: projectId, state: 'distilling' });

      // Trigger optimize scan asynchronously
      (async () => {
        try {
          await SilentLearner.optimizeMemory(projectId, {
            onProgress: (progress, detail) => {
              broadcast('silent_learner.scan_progress', { workspaceId: projectId, progress, detail });
            }
          });
          const status = await SilentLearner.getStatus(projectId);
          broadcast('silent_learner.state_changed', { workspaceId: projectId, state: status.state });
          if (status.lessonsLearned > 0) {
            broadcast('silent_learner.memory_ready', {
              workspaceId: projectId,
              memoryItemCount: status.lessonsLearned,
              sourceSessionCount: status.sessionsObserved,
            });
          }
        } catch (err) {
          console.error('[SilentLearner] Optimize scan failed:', err);
          const errorType = err.code || err.name || 'optimize_failed';
          broadcast('silent_learner.error', { workspaceId: projectId, errorType });
        }
      })();

      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && url.pathname === '/api/silent-learner/forget-session') {
      const body = await readJson(req);
      const projectId = body.project_id || body.projectId;
      const sessionId = body.session_id || body.sessionId;
      if (!projectId || !sessionId) return sendError(res, 400, 'project_id and session_id are required');
      try {
        const result = await SilentLearner.forgetSession(projectId, sessionId);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendError(res, 500, err.message);
      }
    }

    if (req.method === 'DELETE' && url.pathname === '/api/silent-learner/forget-workspace') {
      const projectId = url.searchParams.get('project_id');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      try {
        await SilentLearner.forgetWorkspace(projectId);
        const status = await SilentLearner.getStatus(projectId);
        broadcast('silent_learner.state_changed', { workspaceId: projectId, state: status.state });
        return sendNoContent(res, 200);
      } catch (err) {
        return sendError(res, 500, err.message);
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/silent-learner/export') {
      const projectId = url.searchParams.get('project_id');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      try {
        const data = await SilentLearner.exportMemory(projectId);
        return sendJson(res, 200, data);
      } catch (err) {
        return sendError(res, 500, err.message);
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/silent-learner/redaction-review') {
      const projectId = url.searchParams.get('project_id');
      const redactionId = url.searchParams.get('redaction_id') || null;
      if (!projectId) return sendError(res, 400, 'project_id is required');
      try {
        const review = await SilentLearner.inspectRedaction(projectId, redactionId);
        if (!review) {
          return sendError(res, 404, 'No redaction log found for review');
        }
        return sendJson(res, 200, review);
      } catch (err) {
        return sendError(res, err.statusCode || 500, err.message);
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/silent-learner/redaction-resolve') {
      const body = await readJson(req);
      const projectId = body.project_id || body.projectId;
      const redactionId = body.redaction_id || body.redactionId || null;
      const action = body.action;
      const targetChatFile = body.target_chat_file || body.targetChatFile || null;

      if (!projectId) return sendError(res, 400, 'project_id is required');
      if (action !== 'acknowledge' && action !== 'delete_chat') {
        return sendError(res, 400, 'action must be "acknowledge" or "delete_chat"');
      }

      try {
        const result = await SilentLearner.resolveRedaction(projectId, {
          redactionId,
          action,
          targetChatFile,
        });
        broadcast('silent_learner.state_changed', { workspaceId: projectId, state: result.state });
        if (result.chatDeleted) {
          broadcast('file-changed', { projectId, fileName: 'research_log.md' });
        }
        return sendJson(res, 200, result);
      } catch (err) {
        return sendError(res, err.statusCode || 500, err.message);
      }
    }

    const projectIndexMatch = req.method === 'GET' ? url.pathname.match(/^\/api\/projects\/([^/]+)\/index$/) : null;
    if (projectIndexMatch) {
      const projectId = decodeURIComponent(projectIndexMatch[1]);
      const refresh = url.searchParams.get('refresh') === 'true';
      const result = refresh ? await regenerateProjectIndex(projectId) : await getProjectIndex(projectId);
      return sendJson(res, 200, result);
    }

    const projectLogMatch = req.method === 'GET' ? url.pathname.match(/^\/api\/projects\/([^/]+)\/log$/) : null;
    if (projectLogMatch) {
      const projectId = decodeURIComponent(projectLogMatch[1]);
      return sendJson(res, 200, await getKnowledgeLog(projectId, {
        offset: url.searchParams.get('offset'),
        limit: url.searchParams.get('limit'),
      }));
    }

    const projectHealthMatch = req.method === 'GET' ? url.pathname.match(/^\/api\/projects\/([^/]+)\/knowledge-health$/) : null;
    if (projectHealthMatch) {
      const projectId = decodeURIComponent(projectHealthMatch[1]);
      const { runKnowledgeHealthCheck } = await import('./lib/silent-learner/knowledge-lint.mjs');
      return sendJson(res, 200, await runKnowledgeHealthCheck(projectId));
    }

    if (req.method === 'GET' && url.pathname === '/api/artifacts/list') {
      const projectId = url.searchParams.get('project_id');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      return sendJson(res, 200, await listArtifacts(projectId));
    }

    if (req.method === 'GET' && url.pathname === '/api/artifacts/folders') {
      const projectId = url.searchParams.get('project_id');
      const artifactType = url.searchParams.get('artifact_type');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      return sendJson(res, 200, await listArtifactFolders(projectId, artifactType));
    }

    if (req.method === 'POST' && url.pathname === '/api/artifacts/create') {
      const body = await readJson(req);
      if (!body?.project_id || !body?.artifact_type || !body?.title) {
        return sendError(res, 400, 'project_id, artifact_type, and title are required');
      }
      const subfolder = body.subfolder || body.folder || '';
      const artifact = await createArtifact(body.project_id, body.artifact_type, body.title, subfolder);
      track('artifact.created', { artifactType: body.artifact_type, source: 'manual' }, await readGlobalSettings());
      return sendJson(res, 200, artifact);
    }

    if (req.method === 'POST' && url.pathname === '/api/artifacts/move') {
      const body = await readJson(req);
      if (!body?.project_id || !body?.artifact_id) {
        return sendError(res, 400, 'project_id and artifact_id are required');
      }
      if (body.target_folder !== undefined && body.target_folder !== null && typeof body.target_folder !== 'string') {
        return sendError(res, 400, 'target_folder must be a string');
      }
      const targetFolder = body.target_folder ?? '';
      const updated = await moveArtifact(body.project_id, body.artifact_id, targetFolder);
      broadcast('artifacts-changed', { projectId: body.project_id });
      return sendJson(res, 200, updated);
    }

    if (req.method === 'GET' && url.pathname === '/api/artifacts/get') {
      const projectId = url.searchParams.get('project_id');
      const artifactId = url.searchParams.get('artifact_id');
      if (!projectId || !artifactId) return sendError(res, 400, 'project_id and artifact_id are required');
      const artifact = await getArtifact(projectId, artifactId);
      if (artifact && artifact.path) {
        SilentLearner.observeFile(projectId, artifact.path).catch(err =>
          console.error('[Server] observeFile for artifact failed:', err.message)
        );
      }
      return sendJson(res, 200, artifact);
    }

    if (req.method === 'PUT' && url.pathname === '/api/artifacts/save') {
      const body = await readJson(req);
      await saveArtifact(body);
      track('artifact.saved', { artifactType: body.artifactType || body.artifact_type }, await readGlobalSettings());
      return sendNoContent(res, 200);
    }

    if (req.method === 'DELETE' && url.pathname === '/api/artifacts/delete') {
      const projectId = url.searchParams.get('project_id');
      const artifactId = url.searchParams.get('artifact_id');
      if (!projectId || !artifactId) return sendError(res, 400, 'project_id and artifact_id are required');
      await deleteArtifact(projectId, artifactId);
      return sendNoContent(res, 200);
    }

    if (req.method === 'POST' && url.pathname === '/api/artifacts/update-metadata') {
      const body = await readJson(req);
      await updateArtifactMetadata(body.project_id, body.artifact_id, { title: body.title, confidence: body.confidence });
      return sendNoContent(res, 200);
    }

    if (req.method === 'POST' && url.pathname === '/api/artifacts/migrate') {
      const body = await readJson(req);
      return sendJson(res, 200, await migrateArtifacts(body.project_id));
    }

    if (req.method === 'POST' && url.pathname === '/api/artifacts/import') {
      const body = await readJson(req);
      if (!body?.project_id || !body?.artifact_type || !body?.source_path) {
        return sendError(res, 400, 'project_id, artifact_type, and source_path are required');
      }
      const subfolder = body.subfolder || body.folder || '';
      const artifact = await importArtifact(body.project_id, body.artifact_type, body.source_path, subfolder);
      track('artifact.imported', { artifactType: body.artifact_type }, await readGlobalSettings());
      return sendJson(res, 200, artifact);
    }

    if (req.method === 'POST' && url.pathname === '/api/artifacts/convert') {
      const body = await readJson(req);
      if (!body?.project_id || !body?.file_id || !body?.artifact_type) {
        return sendError(res, 400, 'project_id, file_id, and artifact_type are required');
      }
      const subfolder = body.subfolder || body.folder || '';
      const artifact = await convertFileToArtifact(body.project_id, body.file_id, body.artifact_type, subfolder);
      track('artifact.converted', { artifactType: body.artifact_type }, await readGlobalSettings());
      return sendJson(res, 200, artifact);
    }

    if (req.method === 'POST' && url.pathname === '/api/artifacts/export') {
      const body = await readJson(req);
      await exportArtifact(body.project_id, body.artifact_id, body.artifact_type, body.target_path, body.export_format);
      track('artifact.exported', { artifactType: body.artifact_type, exportFormat: body.export_format }, await readGlobalSettings());
      return sendNoContent(res, 200);
    }

    if (req.method === 'POST' && url.pathname === '/api/artifacts/audit') {
      const body = await readJson(req);
      const projectId = body.project_id || body.projectId;
      const artifactPath = body.artifact_path || body.artifactPath;
      const content = body.content;
      const critics = body.critics;

      if (!content || typeof content !== 'string' || content.trim().length === 0) {
        return sendError(res, 400, 'content is required and must be non-empty string');
      }

      if (artifactPath) {
        const decoded = safeDecodeURIComponent(artifactPath);
        if (decoded === null) {
          return sendError(res, 400, 'Invalid artifact path encoding');
        }
        if (projectId) {
          const project = await getProjectById(projectId);
          try {
            await safeJoin(project.path, decoded);
          } catch {
            return sendError(res, 400, 'Invalid artifact path: path traversal detected');
          }
        } else if (decoded.includes('..') || path.isAbsolute(decoded)) {
          return sendError(res, 400, 'Invalid artifact path: path traversal detected');
        }
      }

      const settings = await readGlobalSettings();
      const secrets = await readSecrets();
      const started = Date.now();
      track('critic.audit_triggered', {
        artifactType: body.artifact_type || body.artifactType || 'spec',
        source: body.source || 'toolbar_button',
        criticsCount: Array.isArray(critics) ? critics.length : 3,
      }, settings);

      try {
        const result = await runArtifactAudit({
          projectId,
          artifactPath,
          content,
          critics,
          settings,
          secrets,
        });

        const criticalCount = result.findings.filter(f => f.severity === 'critical').length;
        track('critic.audit_completed', {
          artifactType: body.artifact_type || body.artifactType || 'spec',
          overallScore: result.overallScore,
          findingsCount: result.findings.length,
          criticalCount,
          durationMs: Date.now() - started,
        }, settings);

        return sendJson(res, 200, result);
      } catch (err) {
        console.error('[ArtifactAudit] Audit execution failed:', err);
        return sendError(res, 500, err.message || 'Critic evaluation failed');
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/learning/feedback') {
      const body = await readJson(req);
      const projectId = body.project_id || body.projectId;
      const feedbackType = body.feedback_type || body.feedbackType;
      const data = body.data || {};

      if (!projectId) return sendError(res, 400, 'project_id is required');
      if (!feedbackType) return sendError(res, 400, 'feedbackType is required');

      try {
        if (feedbackType === 'critic_resolution') {
          const result = await recordCriticFeedback(projectId, data);
          const settings = await readGlobalSettings();
          if (data.action === 'applied') {
            track('critic.fix_applied', { critic: data.critic || 'unknown', severity: data.severity || 'suggestion' }, settings);
          } else if (data.action === 'dismissed') {
            track('critic.finding_dismissed', { critic: data.critic || 'unknown', severity: data.severity || 'suggestion' }, settings);
          }
          return sendJson(res, 200, result);
        } else if (feedbackType === 'socratic_decision') {
          const result = await recordSocraticDecision(projectId, data);
          return sendJson(res, 200, result);
        } else {
          return sendError(res, 400, `Unknown feedbackType: ${feedbackType}`);
        }
      } catch (err) {
        console.error('[LearningFeedback] Failed to record feedback:', err);
        return sendError(res, 500, err.message);
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/socratic/detect') {
      const body = await readJson(req);
      const prompt = body.prompt || '';
      const history = body.history || [];
      const projectId = body.project_id || body.projectId;

      const detection = detectSocraticArtifactIntent(prompt, history);
      let questions = [];
      if (detection.isHighStakesArtifact && detection.artifactType) {
        const projectSettings = projectId ? await getProjectSettings(projectId).catch(() => null) : null;
        questions = getSocraticQuestionsForArtifact(detection.artifactType, {
          hasTelemetryConfig: false,
          settings: projectSettings,
        });
      }

      return sendJson(res, 200, {
        ...detection,
        questions,
      });
    }


    if (req.method === 'GET' && url.pathname === '/api/workflows') {
      const projectId = url.searchParams.get('project_id');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      return sendJson(res, 200, await listWorkflows(projectId));
    }

    if (req.method === 'GET' && url.pathname === '/api/workflows/get') {
      const projectId = url.searchParams.get('project_id');
      const workflowId = url.searchParams.get('workflow_id');
      if (!projectId || !workflowId) return sendError(res, 400, 'project_id and workflow_id are required');
      return sendJson(res, 200, await getWorkflow(projectId, workflowId));
    }

    if ((req.method === 'PUT' || req.method === 'POST') && url.pathname === '/api/workflows/save') {
      const body = await readJson(req);
      await saveWorkflow(body);
      return sendNoContent(res, 200);
    }

    if (req.method === 'POST' && url.pathname === '/api/workflows/create') {
      const body = await readJson(req);
      const now = new Date().toISOString();
      const workflow = {
        id: body.name.toLowerCase().replace(/ /g, '-').replace(/[^a-z0-9-_]/g, ''),
        project_id: body.project_id,
        name: body.name,
        description: body.description || '',
        steps: [],
        version: '1.0.0',
        created: now,
        updated: now,
        notify_on_completion: false,
      };
      await saveWorkflow(workflow);
      track('workflow.created', { stepCount: 0 }, await readGlobalSettings());
      return sendJson(res, 200, workflow);
    }

    if (req.method === 'DELETE' && url.pathname === '/api/workflows/delete') {
      const projectId = url.searchParams.get('project_id');
      const workflowId = url.searchParams.get('workflow_id');
      if (!projectId || !workflowId) return sendError(res, 400, 'project_id and workflow_id are required');
      await deleteWorkflow(projectId, workflowId);
      return sendNoContent(res, 200);
    }

    if (req.method === 'POST' && url.pathname === '/api/workflows/schedule/set') {
      const body = await readJson(req);
      return sendJson(res, 200, await setWorkflowSchedule(body.project_id, body.workflow_id, body.schedule));
    }

    if (req.method === 'POST' && url.pathname === '/api/workflows/schedule/clear') {
      const body = await readJson(req);
      return sendJson(res, 200, await clearWorkflowSchedule(body.project_id, body.workflow_id));
    }

    if (req.method === 'GET' && url.pathname === '/api/workflows/history') {
      const projectId = url.searchParams.get('project_id');
      const workflowId = url.searchParams.get('workflow_id');
      if (!projectId || !workflowId) return sendError(res, 400, 'project_id and workflow_id are required');
      return sendJson(res, 200, await getWorkflowHistory(projectId, workflowId));
    }

    if (req.method === 'POST' && url.pathname === '/api/workflows/execute') {
      const body = await readJson(req);
      const settings = await readGlobalSettings();
      const secrets = await readSecrets();
      const workflow = await getWorkflow(body.project_id, body.workflow_id);
      track('workflow.started', { stepCount: Array.isArray(workflow.steps) ? workflow.steps.length : 0, trigger: 'manual' }, settings);
      return sendJson(res, 200, await executeWorkflow(body.project_id, body.workflow_id, orchestrator, settings, broadcast, secrets));
    }

    if ((req.method === 'POST') && (url.pathname === '/api/workflows/stop' || url.pathname === '/api/workflows/stop-execution')) {
      const body = await readJson(req);
      await stopWorkflowExecution(body.project_id, body.workflow_id);
      return sendNoContent(res, 200);
    }

    if (req.method === 'POST' && url.pathname === '/api/workflows/validate') {
      const body = await readJson(req);
      return sendJson(res, 200, await validateWorkflow(body));
    }

    if (req.method === 'GET' && url.pathname === '/api/workflows/active') {
      const runs = getActiveRuns();
      console.log(`[node-backend] getActiveRuns: ${Object.keys(runs).length} active runs`);
      return sendJson(res, 200, runs);
    }

    if (req.method === 'GET' && url.pathname === '/api/channels/settings') {
      const settings = await readGlobalSettings();
      return sendJson(res, 200, settings.channelConfig || getDefaultChannelSettings());
    }

    if (req.method === 'POST' && url.pathname === '/api/channels/settings') {
      const body = await readJson(req);
      const nextConfig = body?.config ? body.config : body;
      let prevConfig = getDefaultChannelSettings();
      let updatedConfig = getDefaultChannelSettings();
      const updatedSettings = await updateGlobalSettings(async (current) => {
        prevConfig = current.channelConfig || getDefaultChannelSettings();
        updatedConfig = { ...getDefaultChannelSettings(), ...nextConfig };
        return { ...current, channelConfig: updatedConfig };
      });

      if (updatedConfig.telegramEnabled && !prevConfig.telegramEnabled) {
        track('integrations.enabled', { channel: 'telegram' }, updatedSettings);
      }
      if (updatedConfig.whatsappEnabled && !prevConfig.whatsappEnabled) {
        track('integrations.enabled', { channel: 'whatsapp' }, updatedSettings);
      }

      return sendNoContent(res, 200);
    }

    if (req.method === 'GET' && url.pathname === '/api/secrets/has') {
      const id = url.searchParams.get('id');
      if (!id || !isSafeKey(id)) return sendError(res, 400, 'valid id is required');
      const secrets = await readSecrets();
      return sendJson(res, 200, { has_secret: !!(typeof secrets[id] === 'string' && secrets[id].trim()) }, { 'Cache-Control': 'no-store' });
    }

    if (req.method === 'GET' && url.pathname === '/api/secrets/list') {
      const secrets = await readSecrets();
      return sendJson(res, 200, Object.keys(secrets), { 'Cache-Control': 'no-store' });
    }

    if (req.method === 'POST' && url.pathname === '/api/secrets/set') {
      const body = await readJson(req);
      if (!isSafeKey(body?.id)) return sendError(res, 400, 'valid id is required');
      const secrets = await readSecrets();
      secrets[body.id] = body.value ?? '';
      await writeSecrets(secrets);
      return sendNoContent(res, 200, { 'Cache-Control': 'no-store' });
    }

    if (req.method === 'POST' && url.pathname === '/api/secrets/set_multiple') {
      const body = await readJson(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return sendError(res, 400, 'JSON object body is required');
      }
      const clean = Object.create(null);
      for (const [k, v] of Object.entries(body)) {
        if (isSafeKey(k)) clean[k] = v;
      }
      await writeSecrets(clean);
      return sendNoContent(res, 200, { 'Cache-Control': 'no-store' });
    }

    if (req.method === 'GET' && url.pathname === '/api/secrets/export') {
      const secrets = await readSecrets();
      track('secrets.exported', {}, await readGlobalSettings());
      return sendJson(res, 200, secrets, { 'Cache-Control': 'no-store' });
    }

    if (req.method === 'GET' && url.pathname === '/api/auth/openai/status') {
      const settings = await readGlobalSettings();
      const secrets = await readSecrets();
      const provider = await AIService.createProvider('openAiCli', settings, secrets);
      const connected = await provider.checkAuthentication();

      const hasKey = !!(secrets['OPENAI_API_KEY'] || secrets['openai_api_key']);
      const hasOAuth = !!secrets['OPENAI_OAUTH_ACCESS_TOKEN'];

      return sendJson(res, 200, {
        connected,
        method: hasKey ? 'api_key' : hasOAuth ? 'oauth' : 'cli',
        details: connected ? (hasKey ? 'Authenticated via API Key' : hasOAuth ? 'Authenticated via OAuth' : 'Authenticated via CLI') : 'Not authenticated'
      });
    }

    if (req.method === 'GET' && (url.pathname === '/api/auth/gemini/status' || url.pathname === '/api/auth/google/status')) {
      const cliStatus = await resolveCliCommand('agy', 'gemini');
      let connected = false;
      if (cliStatus.installed) {
        const provider = await AIService.createProvider('geminiCli', await readGlobalSettings());
        connected = await provider.checkAuthentication();
      }
      const secrets = await readSecrets();
      const hasKey = !!(secrets['GEMINI_API_KEY'] || secrets['gemini_api_key'] || secrets['GOOGLE_API_KEY']);
      connected = connected || hasKey;

      return sendJson(res, 200, {
        connected,
        method: hasKey ? 'api_key' : 'cli',
        details: connected ? (hasKey ? 'Authenticated via API Key' : 'Authenticated via CLI') : 'Not authenticated'
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/auth/openai/login') {
      try {
        const tokens = await OpenAiOAuth.login();
        const secrets = await readSecrets();
        secrets['OPENAI_OAUTH_ACCESS_TOKEN'] = tokens.access_token;
        if (tokens.refresh_token) {
          secrets['OPENAI_OAUTH_REFRESH_TOKEN'] = tokens.refresh_token;
        }
        secrets['OPENAI_CLI_AUTH_MARKER'] = new Date().toISOString();
        await writeSecrets(secrets);
        return sendJson(res, 200, { success: true, message: 'OpenAI authentication successful!' });
      } catch (err) {
        return sendError(res, 500, `OpenAI auth failed: ${err.message}`);
      }
    }

    if (req.method === 'POST' && (url.pathname === '/api/auth/google/login' || url.pathname === '/api/auth/gemini/login')) {
      const { spawn } = await import('node:child_process');
      try {
        const cliStatus = await resolveCliCommand('agy', 'gemini');
        const cmd = cliStatus.path || 'agy';

        const child = spawn(cmd, [], { stdio: ['pipe', 'pipe', 'pipe'] });
        child.on('error', () => { });

        let urlOpened = false;
        const openUrl = (rawUrl) => {
          if (urlOpened) return;
          let parsed;
          try {
            parsed = new URL(rawUrl);
          } catch {
            return;
          }
          if (parsed.protocol !== 'https:') return;
          urlOpened = true;
          const safeUrl = parsed.toString();
          try {
            let browserProc;
            if (process.platform === 'darwin') {
              browserProc = spawn('open', [safeUrl], { detached: true, stdio: 'ignore' });
            } else if (process.platform === 'win32') {
              browserProc = spawn('rundll32', ['url.dll,FileProtocolHandler', safeUrl], { detached: true, stdio: 'ignore' });
            } else {
              browserProc = spawn('xdg-open', [safeUrl], { detached: true, stdio: 'ignore' });
            }
            browserProc.on('error', () => { });
            browserProc.unref();
          } catch { /* ignore */ }
        };

        const handleData = (data) => {
          const text = data.toString();
          const match = text.match(/https:\/\/[^\s"']+/);
          if (match) {
            openUrl(match[0]);
          }
        };

        child.stdout?.on('data', handleData);
        child.stderr?.on('data', handleData);

        if (child.stdin) {
          child.stdin.write('y\n');
          child.stdin.end();
        }

        const providerDisplayName = cmd.includes('agy') ? 'Google Antigravity' : 'Gemini';
        return sendJson(res, 200, `${providerDisplayName} login initiated. Please complete authentication in your browser.`);
      } catch (err) {
        return sendError(res, 500, `Failed to start Google authentication: ${err.message}`);
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/auth/claude/login') {
      const { spawn } = await import('node:child_process');
      try {
        const child = spawn('claude', ['auth', 'login'], { detached: true, stdio: 'ignore' });
        child.on('error', () => { });
        child.unref();
        // Return plain string — frontend toast expects a string, not an object (avoids React Error #31)
        return sendJson(res, 200, 'Claude login initiated. Please complete authentication in your browser.');
      } catch (err) {
        return sendError(res, 500, `Failed to start Claude login: ${err.message}`);
      }
    }

    if (req.method === 'POST' && (url.pathname === '/api/auth/openai/logout' || url.pathname === '/api/auth/gemini/logout')) {
      const secrets = await readSecrets();
      if (url.pathname === '/api/auth/openai/logout') {
        delete secrets['OPENAI_OAUTH_ACCESS_TOKEN'];
        delete secrets['OPENAI_OAUTH_REFRESH_TOKEN'];
        delete secrets['OPENAI_CLI_AUTH_MARKER'];
        await writeSecrets(secrets);

        // Also try CLI logout if codex is present
        const { spawn } = await import('node:child_process');
        try {
          const child = spawn('codex', ['logout'], { detached: true, stdio: 'ignore' });
          child.on('error', () => { });
          child.unref();
        } catch { /* ignore */ }
      }
      return sendJson(res, 200, { success: true, message: 'Logged out successfully' });
    }

    if (req.method === 'GET' && (url.pathname === '/api/chat/ollama/models' || url.pathname === '/api/chat/models')) {
      const providerType = url.searchParams.get('provider') || 'ollama';
      const settings = await readGlobalSettings();
      const provider = await AIService.createProvider(providerType, settings);
      return sendJson(res, 200, await provider.listModels().catch(() => []));
    }

    if (req.method === 'GET' && url.pathname === '/api/chat/voice/capabilities') {
      const settings = await readGlobalSettings();
      const secrets = await readSecrets();
      return sendJson(res, 200, await getVoiceCapabilities(settings, secrets));
    }

    if (req.method === 'POST' && url.pathname === '/api/chat/transcribe') {
      if (isShuttingDown) {
        return sendError(res, 503, 'Server is shutting down');
      }
      const { promise, controller } = trackMediaOperation(async (signal) => {
        const abortRead = () => {
          if (!req.complete) {
            try { req.destroy(); } catch { }
          }
        };
        signal.addEventListener('abort', abortRead, { once: true });
        try {
          const body = await readJson(req, { maxBytes: 20 * 1024 * 1024 });
          if (isShuttingDown || signal.aborted) {
            const err = new Error('Server is shutting down');
            err.statusCode = 503;
            throw err;
          }
          const settings = await readGlobalSettings();
          const secrets = await readSecrets();
          if (isShuttingDown || signal.aborted) {
            const err = new Error('Server is shutting down');
            err.statusCode = 503;
            throw err;
          }
          const result = await transcribeAudio({
            audioBase64: body.audioBase64 || body.audio_base64,
            mimeType: body.mimeType || body.mime_type,
            language: body.language || '',
            preferredProvider: body.preferredProvider || body.preferred_provider || '',
            settings,
            secrets,
            signal,
          });
          track('chat.voice_dictated', { mode: 'fallback', locale: body.language || 'unknown' }, settings);
          return result;
        } finally {
          signal.removeEventListener('abort', abortRead);
        }
      });
      res.on('close', () => {
        if (!res.writableEnded) {
          controller.abort();
        }
      });
      const result = await promise;
      return sendJson(res, 200, result);
    }

    if (req.method === 'GET' && url.pathname === '/api/chat/vision/check') {
      const providerType = url.searchParams.get('provider') || '';
      const modelParam = url.searchParams.get('model') || '';
      const settings = await readGlobalSettings();
      if (providerType === 'ollama') {
        const provider = await AIService.createProvider('ollama', settings);
        const targetModel = modelParam || settings?.ollama?.model || '';
        const supported = typeof provider.checkVisionSupport === 'function'
          ? await provider.checkVisionSupport(targetModel).catch(() => null)
          : null;
        return sendJson(res, 200, {
          supported,
          status: supported === true ? 'supported' : supported === false ? 'unsupported' : 'unverified',
          model: targetModel,
          source: supported === null ? 'unknown' : 'ollama-api',
        });
      }
      const customClis = Array.isArray(settings?.customClis) ? settings.customClis : [];
      const custom = customClis.find(
        (c) => c?.id === providerType || `custom-${c?.id}` === providerType || c?.name === providerType || `custom-${c?.name}` === providerType
      );
      if (custom) {
        return sendJson(res, 200, {
          status: custom.supportsImages === true ? 'supported' : 'unverified',
          model: custom.model || '',
          source: 'custom-cli-setting',
        });
      }
      return sendJson(res, 200, { status: 'supported', model: modelParam, source: 'provider-default' });
    }

    if (req.method === 'POST' && (url.pathname === '/api/chat' || url.pathname === '/api/chat/send')) {
      if (isShuttingDown) {
        return sendError(res, 503, 'Server is shutting down');
      }
      const admittedContext = activeProjectContext;
      const { promise } = trackMediaOperation(async (signal) => {
        const abortRead = () => {
          if (!req.complete) {
            try { req.destroy(); } catch { }
          }
        };
        signal.addEventListener('abort', abortRead, { once: true });
        try {
          const body = await readJson(req, { maxBytes: MAX_CHAT_REQUEST_BYTES });
          if (isShuttingDown || signal.aborted) {
            const err = new Error('Server is shutting down');
            err.statusCode = 503;
            throw err;
          }
          const settings = await readGlobalSettings();
          const secrets = await readSecrets();
          if (isShuttingDown || signal.aborted) {
            const err = new Error('Server is shutting down');
            err.statusCode = 503;
            throw err;
          }
          const projectId = body.project_id || body.projectId;
          if (projectId && deletingProjects.has(projectId)) {
            const err = new Error('Chat project is being deleted');
            err.statusCode = 409;
            throw err;
          }
          // Check at handoff: runAgentLoop registers the run before its first await.
          // The context identity also detects switching away and back during admission.
          const activeProjectId = activeProjectContext.projectId;
          if (projectId && (
            (activeProjectId && projectId !== activeProjectId) ||
            (projectId === admittedContext.projectId && admittedContext !== activeProjectContext)
          )) {
            const err = new Error('Chat project is no longer active');
            err.statusCode = 409;
            throw err;
          }
          const provider = body.provider_type || body.providerType || settings.activeProvider || settings.active_provider || 'hostedApi';
          const started = Date.now();
          track('agent.run.started', { provider, source: body.skill_id || body.skillId ? 'skill' : 'chat' }, settings);
          try {
            const result = await orchestrator.runAgentLoop({
              messages: body.messages,
              systemPrompt: body.system_prompt || body.systemPrompt,
              projectId,
              skillId: body.skill_id || body.skillId,
              skillParams: body.skill_params || body.skillParams,
              providerType: provider,
              settings,
              secrets,
              signal,
              onDelta: (chunk) => {
                broadcast('chat-delta', chunk);
              }
            });
            track('agent.run.completed', {
              provider,
              success: result?.metadata?.model_used !== 'error',
              durationMs: Date.now() - started,
              tokensIn: result?.metadata?.tokens_in || 0,
              tokensOut: result?.metadata?.tokens_out || 0,
            }, settings);
            return result;
          } catch (error) {
            track('agent.run.failed', { provider, durationMs: Date.now() - started, errorCode: telemetryErrorCode(error) }, settings);
            throw error;
          }
        } finally {
          signal.removeEventListener('abort', abortRead);
        }
      });
      const result = await promise;
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && (url.pathname === '/api/chat/stop' || url.pathname === '/api/chat/cancel')) {
      const body = await readJson(req).catch(() => ({}));
      const projectId = body.project_id || body.projectId || url.searchParams.get('project_id');
      await orchestrator.stopExecution(projectId);
      return sendNoContent(res, 200);
    }

    if (req.method === 'GET' && url.pathname === '/api/chat/status') {
      const projectId = url.searchParams.get('project_id') || 'default';
      const activeRun = orchestrator.getActiveRun(projectId);
      return sendJson(res, 200, {
        isRunning: !!activeRun,
        run: activeRun || null
      });
    }

    if (req.method === 'GET' && url.pathname === '/api/chat/history') {
      const projectId = url.searchParams.get('project_id');
      const fileName = url.searchParams.get('file_name');
      if (!projectId || !fileName) return sendError(res, 400, 'project_id and file_name are required');
      return sendJson(res, 200, await ChatService.loadChatFromFile(projectId, fileName));
    }

    if (req.method === 'GET' && url.pathname === '/api/chat/files') {
      const projectId = url.searchParams.get('project_id');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      return sendJson(res, 200, await ChatService.getChatFiles(projectId));
    }

    if (req.method === 'GET' && url.pathname === '/api/research-log') {
      const projectId = url.searchParams.get('project_id');
      if (!projectId) return sendError(res, 400, 'project_id is required');
      return sendJson(res, 200, await getResearchLog(projectId));
    }

    if (req.method === 'POST' && url.pathname === '/api/research-log/clear') {
      const body = await readJson(req);
      if (!body?.project_id) return sendError(res, 400, 'project_id is required');
      await clearResearchLog(body.project_id);
      return sendNoContent(res, 200);
    }

    if (req.method === 'GET' && url.pathname === '/api/skills') {
      return sendJson(res, 200, await listSkills());
    }

    if (req.method === 'GET' && url.pathname === '/api/skills/get') {
      const skillId = url.searchParams.get('skill_id');
      const category = url.searchParams.get('category');
      if (skillId) {
        return sendJson(res, 200, await getSkillById(skillId));
      }
      if (category) {
        return sendJson(res, 200, await getSkillsByCategory(category));
      }
      return sendError(res, 400, 'skill_id or category is required');
    }

    if (req.method === 'GET' && url.pathname === '/api/skills/by-category') {
      const category = url.searchParams.get('category');
      if (!category) return sendError(res, 400, 'category is required');
      return sendJson(res, 200, await getSkillsByCategory(category));
    }

    if (req.method === 'POST' && url.pathname === '/api/skills/create') {
      const body = await readJson(req);
      const skill = await createSkill(body);
      track('skill.created', { source: 'manual' }, await readGlobalSettings());
      return sendJson(res, 200, skill);
    }

    if ((req.method === 'PUT' || req.method === 'POST') && (url.pathname === '/api/skills/save' || url.pathname === '/api/skills/update')) {
      const body = await readJson(req);
      const saved = url.pathname.endsWith('/update') ? await updateSkill(body) : await saveSkill(body);
      track('skill.updated', { source: url.pathname.endsWith('/update') ? 'update' : 'save' }, await readGlobalSettings());
      return sendJson(res, 200, saved);
    }

    if (req.method === 'DELETE' && url.pathname === '/api/skills/delete') {
      const skillId = url.searchParams.get('skill_id');
      if (!skillId) return sendError(res, 400, 'skill_id is required');
      await deleteSkill(skillId);
      return sendNoContent(res, 200);
    }

    if (req.method === 'POST' && url.pathname === '/api/skills/validate') {
      const body = await readJson(req);
      return sendJson(res, 200, validateSkill(body));
    }

    if (req.method === 'POST' && url.pathname === '/api/skills/template') {
      return sendJson(res, 200, getTemplate());
    }

    if (req.method === 'POST' && url.pathname === '/api/skills/render') {
      const body = await readJson(req);
      const skill = body.skill;
      const params = body.params || {};
      if (!skill) return sendError(res, 400, 'skill is required');
      return sendJson(res, 200, renderSkill(skill, params));
    }

    if (req.method === 'POST' && (url.pathname === '/api/skills/import')) {
      const body = await readJson(req);
      const npxCommand = body.npxCommand || body.command || body.skill_command;
      if (!npxCommand) return sendError(res, 400, 'npxCommand is required');
      const skill = await importSkill(npxCommand);
      track('skill.imported', { source: 'npx' }, await readGlobalSettings());
      return sendJson(res, 200, skill);
    }


    if (req.method === 'POST' && url.pathname === '/api/system/write-file') {
      const body = await readJson(req);
      if (!body?.path || typeof body.path !== 'string' || body.path.includes('\0')) {
        return sendError(res, 400, 'valid path is required');
      }
      const resolvedTarget = path.resolve(body.path);
      const expiresAt = approvedSavePaths.get(resolvedTarget);
      if (!expiresAt || Date.now() > expiresAt) {
        approvedSavePaths.delete(resolvedTarget);
        return sendError(res, 403, 'Write path was not approved via save dialog');
      }
      approvedSavePaths.delete(resolvedTarget);
      await fs.mkdir(path.dirname(resolvedTarget), { recursive: true });
      await fs.writeFile(resolvedTarget, body.content || '', 'utf8');
      return sendNoContent(res, 200);
    }

    return sendError(res, 404, `Unknown route: ${req.method} ${url.pathname}`);
  } catch (error) {
    console.error(`[API ERROR] ${req.method} ${req.url}:`, error);
    if (error.stack) console.error(error.stack);
    return sendError(res, error.statusCode || 500, error.message || 'Internal Server Error');
  }
}

// ── Colour helpers ──────────────────────────────────────────────────
const cyan = (s) => `\x1b[36m${s}\x1b[0m`;
const green = (s) => `\x1b[32m${s}\x1b[0m`;
const bold = (s) => `\x1b[1m${s}\x1b[0m`;

console.log('[node-backend] Initializing directory structure...');
await initializeDirectoryStructure();
console.log('[node-backend] Initializing encryption service...');
await EncryptionService.initAsync().catch(err => console.error('[EncryptionService] Init failed:', err));

// Start watching active project at startup & sweep orphaned temp chat dirs
readGlobalSettings().then(async (settings) => {
  const activeProjectId = settings?.lastProjectId;
  const projects = await listProjects();
  await cleanupAllTempAttachments(projects).catch((err) =>
    console.error('[node-backend] Startup temp attachment cleanup failed:', err)
  );

  let projectToWatch = null;
  if (activeProjectId) {
    projectToWatch = projects.find(p => p.id === activeProjectId);
  }
  if (!projectToWatch && projects.length > 0) {
    projectToWatch = projects[0];
  }

  if (projectToWatch) {
    console.log(`[node-backend] Initializing watcher for active project: ${projectToWatch.id}`);
    await activateProject(projectToWatch.id);
    await reconcileArtifacts(projectToWatch.id).catch(err => console.error(`[node-backend] Initial reconciliation failed for ${projectToWatch.id}:`, err));
  } else {
    console.log('[node-backend] No active project found to watch at startup');
  }
}).catch(err => {
  console.error('[node-backend] Failed to initialize active project watcher:', err);
});

const server = http.createServer((req, res) => {
  // Only log non-GET requests and non-health-check calls to keep output clean during dev
  const isHealthCheck = req.url === '/api/health';
  const isSSE = req.url?.includes('/api/system/events');
  if (!isHealthCheck && !isSSE && req.method !== 'GET') {
    console.log(`[node-backend] ${req.method} ${req.url}`);
  }
  handleRequest(req, res).catch((error) => {
    const statusCode = error?.statusCode || 500;
    if (!res.headersSent && !res.writableEnded) {
      sendError(res, statusCode, error?.message || 'Internal server error');
    }
  });
});
server.requestTimeout = 600000; // 10 minutes for long AI agent operations
server.timeout = 0; // Disable idle socket timeout so long-running agent requests aren't abruptly dropped
server.keepAliveTimeout = 55000;
server.headersTimeout = 60000;

let listenAttempts = 0;
const MAX_LISTEN_RETRIES = 5;
const LISTEN_RETRY_DELAY_MS = 500;

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    if (listenAttempts < MAX_LISTEN_RETRIES) {
      listenAttempts++;
      console.warn(`[node-backend] Port ${PORT} is currently in use, retrying in ${LISTEN_RETRY_DELAY_MS}ms (attempt ${listenAttempts}/${MAX_LISTEN_RETRIES})...`);
      setTimeout(() => {
        server.listen(PORT, BIND_HOST);
      }, LISTEN_RETRY_DELAY_MS);
    } else {
      console.error(`\n[node-backend] Error: Port ${PORT} is already in use by another process.`);
      console.error(`[node-backend] Another instance of ProductOS server or a process is running on http://${BIND_HOST}:${PORT}.`);
      console.error(`[node-backend] To stop existing processes, run: npm run stop (or kill process using lsof -i :${PORT}).\n`);
      process.exit(1);
    }
  } else {
    console.error('[node-backend] Server error:', err);
    process.exit(1);
  }
});

server.listen(PORT, BIND_HOST, () => {
  console.log();
  console.log(bold(cyan('  ╔══════════════════════════════════════╗')));
  console.log(bold(cyan(`  ║        🚀 ProductOS v${APP_VERSION.padEnd(14)} ║`)));
  console.log(bold(cyan('  ╚══════════════════════════════════════╝') + '\n'));
  console.log(`  ${green('✓')} ${bold('Backend is ready!')}`);
  console.log(`  ${green('➜')} Listening on: ${bold(`http://${BIND_HOST}:${PORT}`)}`);
  console.log(`  ${green('➜')} Health check: ${bold(`http://${BIND_HOST}:${PORT}/api/health`)}\n`);
  void readGlobalSettings()
    .then((settings) => trackTelemetry('app.launched', {}, settings))
    .catch((error) => {
      console.warn('[telemetry] app.launched skipped:', error?.message || 'unknown');
    });
});

// Graceful shutdown on signals
process.on('SIGINT', () => {
  void gracefulShutdown({ source: 'SIGINT' });
});
process.on('SIGTERM', () => {
  void gracefulShutdown({ source: 'SIGTERM' });
});

