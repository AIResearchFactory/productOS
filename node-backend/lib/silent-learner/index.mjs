/**
 * index.mjs
 * Silent Learner Service — main facade and state machine.
 *
 * State machine:
 *   Off → Observing → Distilling → Memory Ready → (Backup Synced) → (Adapter Ready)
 *
 * This module orchestrates all Silent Learner subsystems:
 *   - Learning Store (SQLite)
 *   - Privacy Filter (secret scanning)
 *   - Capture Hook (event building)
 *   - Scoring Engine (relevance scoring)
 *   - Memory Pack Builder (JSONL distillation)
 *   - Retrieval Layer (context assembly)
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getProjectById } from '../projects.mjs';
import { safeJoin, getGlobalSettingsPath, getSidecarPath } from '../paths.mjs';
import { ChatService } from '../chat.mjs';
import { TYPE_DIRS } from '../artifacts.mjs';
import { parseChatFileTimestamp, removeResearchLogEntryByChatFile } from '../research-log.mjs';

async function readGlobalSettings() {
  const settingsPath = await getGlobalSettingsPath();
  try {
    return JSON.parse(await fs.readFile(settingsPath, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return {};
    }
    throw error;
  }
}
import * as Store from './learning-store.mjs';
import * as Privacy from './privacy-filter.mjs';
import * as Capture from './capture-hook.mjs';
import * as Scoring from './scoring.mjs';
import * as MemoryPack from './memory-pack.mjs';
import * as Retrieval from './retrieval.mjs';

/** Valid states for the Silent Learner state machine. */
const VALID_STATES = ['off', 'observing', 'distilling', 'memory_ready', 'paused'];

/**
 * Debounce timers for metadata back-propagation.
 * Key: projectId, Value: timeout handle
 * @type {Map<string, NodeJS.Timeout>}
 */
const debounceTimers = new Map();

/** Debounce delay for metadata writes (30 seconds per spec). */
const DEBOUNCE_MS = 30_000;

/** In-memory file usage cache for debounced writes. */
const usageCache = new Map();

// ─── State Machine ──────────────────────────────────────────────

/**
 * Get the current Silent Learner state for a project.
 * @param {string} projectId
 * @returns {Promise<string>}
 */
export async function getState(projectId) {
  try {
    const state = await Store.getState(projectId, 'mode');
    return state || 'off';
  } catch {
    return 'off';
  }
}

/**
 * Set the Silent Learner state for a project.
 * @param {string} projectId
 * @param {string} state
 * @returns {Promise<void>}
 */
async function setState(projectId, state) {
  if (!VALID_STATES.includes(state)) {
    throw new Error(`Invalid Silent Learner state: ${state}`);
  }
  await Store.setState(projectId, 'mode', state);
}

/**
 * Enable Silent Learner for a project.
 * @param {string} projectId
 * @returns {Promise<{ state: string }>}
 */
export async function enable(projectId) {
  // Initialize the database (creates schema if needed)
  await Store.getDatabase(projectId);
  await setState(projectId, 'observing');
  return { state: 'observing' };
}

/**
 * Disable Silent Learner for a project.
 * Data is preserved but no new events are captured.
 * @param {string} projectId
 * @returns {Promise<{ state: string }>}
 */
export async function disable(projectId) {
  if (!(await Store.hasDatabase(projectId))) {
    return { state: 'off' };
  }
  await setState(projectId, 'off');
  return { state: 'off' };
}

/**
 * Toggle Silent Learner on/off.
 * @param {string} projectId
 * @param {boolean} enabled
 * @returns {Promise<{ state: string }>}
 */
export async function toggle(projectId, enabled) {
  if (enabled) {
    return enable(projectId);
  }
  return disable(projectId);
}

// ─── Event Capture ──────────────────────────────────────────────

/**
 * Capture a learning event from an AI interaction.
 * This is the primary hook called by the orchestrator after each interaction.
 *
 * @param {object} params - Parameters from buildCaptureEvent()
 * @param {string} params.projectId
 * @param {string[]} [excludedPaths] - File paths to exclude from learning
 * @returns {Promise<{ captured: boolean, eventId?: string, reason?: string }>}
 */
export async function captureEvent(params, excludedPaths = []) {
  const { projectId } = params;

  // Check if SL is enabled and not paused for this project
  const currentState = await getState(projectId);
  if (currentState === 'off') {
    return { captured: false, reason: 'silent_learner_disabled' };
  }
  if (currentState === 'paused') {
    return { captured: false, reason: 'silent_learner_paused' };
  }

  // Build the capture event
  const event = Capture.buildCaptureEvent(params);

  // Check if event is high-signal enough to capture
  if (!Capture.isHighSignal(event)) {
    return { captured: false, reason: 'low_signal' };
  }

  // Privacy classification. Scan raw prompt/response text before storing only hashes/metadata.
  const lastUserMsg = params.messages?.filter(m => m.role === 'user').pop();
  const classification = Privacy.classifyInteraction({
    promptText: lastUserMsg?.content,
    responseText: params.result?.content,
    filesTouched: event.files_touched,
  }, excludedPaths);

  if (!classification.shouldStore) {
    // Log redaction but don't store the event
    console.log(`[SilentLearner] Event redacted: ${classification.dataClass}`);

    // If secrets were found, pause SL and record redaction
    if (classification.dataClass === Privacy.DataClass.SECRET) {
      const safeFindings = sortFindings(classification.findings).map((f) => ({
        name: f.name,
        label: f.label || Privacy.getRuleLabel(f.name),
        dataClass: f.dataClass,
        severity: f.severity,
        matchCount: f.matchCount,
        source: f.source || 'unknown',
        snippets: Array.isArray(f.snippets) ? f.snippets : [],
      }));

      try {
        await Store.insertRedactionLog(projectId, {
          event_id: null,
          redaction_type: 'secret',
          detail: `Redacted ${classification.findings.length} findings`,
          session_id: event.session_id || null,
          chat_file: params.chatFile || null,
          findings: safeFindings,
          status: 'pending',
        });
      } catch { /* best effort */ }

      await setState(projectId, 'paused');
      return { captured: false, reason: 'redacted_secret', paused: true };
    }

    return { captured: false, reason: `redacted_${classification.dataClass}` };
  }

  // Store the event
  event.data_class = classification.dataClass;
  const stored = await Store.insertEvent(projectId, event);

  // Update file usage scores (debounced)
  if (event.files_touched && event.files_touched.length > 0) {
    queueFileUsageUpdate(projectId, event.files_touched);

    // Also queue for progressive deep/relational re-enrichment with the active AI provider
    const { forceReenrich } = await import('./enrichment.mjs');
    for (const file of event.files_touched) {
      forceReenrich(projectId, file).catch(err =>
        console.warn(`[SilentLearner] Failed to queue re-enrichment for ${file}:`, err.message)
      );
    }
  }

  return { captured: true, eventId: stored.id };
}

// ─── Memory Building ────────────────────────────────────────────

/**
 * Build/rebuild memory packs from captured events.
 * Triggers the distillation pipeline.
 *
 * @param {string} projectId
 * @param {object} [options]
 * @param {function} [options.onProgress] - Progress callback
 * @returns {Promise<{ packsBuilt: number, totalLessons: number, state: string }>}
 */
export async function buildMemory(projectId, options = {}) {
  const currentState = await getState(projectId);
  if (currentState === 'off') {
    return { packsBuilt: 0, totalLessons: 0, state: 'off' };
  }

  await setState(projectId, 'distilling');

  try {
    const result = await MemoryPack.buildMemoryPacks(projectId, options);

    // Auto-synthesize compounding knowledge pages in .metadata/knowledge/
    try {
      const { buildCompoundingKnowledge } = await import('./knowledge-builder.mjs');
      await buildCompoundingKnowledge(projectId);
    } catch (err) {
      console.warn(`[SilentLearner] Compounding knowledge build skipped for ${projectId}:`, err.message);
    }

    // Per Silent Learner UX/docs, memory becomes "ready" only after there are
    // enough qualifying lessons to be useful. Fewer lessons keep the learner in
    // observing mode while preserving the locally-built packs for later use.
    if (result.totalLessons >= 3) {
      await setState(projectId, 'memory_ready');
      await Store.setState(projectId, 'last_build', new Date().toISOString());
    } else {
      await setState(projectId, 'observing');
    }

    return { ...result, state: await getState(projectId) };
  } catch (err) {
    console.error(`[SilentLearner] Memory build failed for ${projectId}:`, err);
    await setState(projectId, 'paused');
    throw err;
  }
}

/** Re-export Knowledge Builder list helper */
export async function listKnowledgePages(projectId) {
  const { listKnowledgePages: listPages } = await import('./knowledge-builder.mjs');
  return listPages(projectId);
}

// ─── Cold-Start Optimize Scan ───────────────────────────────────

/**
 * Run the "Optimize Memory" cold-start scan.
 * Scans existing chat history and files to build initial memory.
 * Uses regex-based patterns only (no model inference).
 *
 * @param {string} projectId
 * @param {object} [options]
 * @param {function} [options.onProgress] - Progress callback (progress: 0-100, detail: string)
 * @returns {Promise<{ eventsCreated: number, filesScanned: number, chatsScanned: number }>}
 */
export async function optimizeMemory(projectId, options = {}) {
  const { onProgress } = options;
  const project = await getProjectById(projectId);
  const priorState = await getState(projectId);

  // Initialize database schema/structures
  await Store.getDatabase(projectId);
  // Set temporary state to distilling while scanning and building
  await setState(projectId, 'distilling');

  let eventsCreated = 0;
  let filesScanned = 0;
  let chatsScanned = 0;

  if (onProgress) onProgress(5, 'Scanning project files...');

  try {
    // 1. Scan project files and build initial file scores
    const filesResult = await scanProjectFiles(projectId, project.path);
    filesScanned = filesResult.filesScanned;

    if (onProgress) onProgress(30, `Scanned ${filesScanned} files. Processing chat history...`);

    // 2. Scan chat history for co-occurrence patterns
    const chatResult = await scanChatHistory(projectId, project.path);
    chatsScanned = chatResult.chatsScanned;
    eventsCreated = chatResult.eventsCreated;

    if (onProgress) onProgress(70, `Processed ${chatsScanned} chats. Building memory packs...`);

    // 3. Build memory packs from discovered events
    if (eventsCreated > 0) {
      await buildMemory(projectId, {
        onProgress: (packType, count) => {
          if (onProgress) onProgress(80, `Built ${packType} (${count} lessons)`);
        },
      });
    }

    // 4. Flush debounced writes
    await flushUsageCache(projectId);
  } finally {
    // If the state was off, restore it to off
    if (priorState === 'off') {
      await setState(projectId, 'off');
    }
  }

  if (onProgress) onProgress(100, 'Optimization complete.');

  return { eventsCreated, filesScanned, chatsScanned };
}

/**
 * Scan project files to build initial file scores.
 * @param {string} projectId
 * @param {string} projectPath
 * @returns {Promise<{ filesScanned: number }>}
 */
async function scanProjectFiles(projectId, projectPath) {
  let filesScanned = 0;
  const now = new Date().toISOString();

  try {
    const entries = await fs.readdir(projectPath, { withFileTypes: true, recursive: false });

    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;

      if (entry.isFile()) {
        const ext = path.extname(entry.name);
        if (['.md', '.json', '.txt', '.yaml', '.yml'].includes(ext)) {
          const filePath = entry.name;
          try {
            const stat = await fs.stat(path.join(projectPath, filePath));
            await Store.upsertFileScore(projectId, {
              file_path: filePath,
              explicit_confidence: 0.5,
              usage_count: 1,
              last_modified_at: stat.mtime.toISOString(),
              last_used_at: now,
              computed_score: 0.5,
            });
            filesScanned++;
          } catch { /* skip inaccessible files */ }
        }
      }

      if (entry.isDirectory()) {
        // Scan artifact directories
        try {
          const subEntries = await fs.readdir(path.join(projectPath, entry.name));
          for (const subFile of subEntries) {
            if (subFile.endsWith('.md')) {
              const relPath = `${entry.name}/${subFile}`;
              await Store.upsertFileScore(projectId, {
                file_path: relPath,
                explicit_confidence: 0.5,
                usage_count: 1,
                last_modified_at: now,
                last_used_at: now,
                computed_score: 0.5,
              });
              filesScanned++;
            }
          }
        } catch { /* skip inaccessible dirs */ }
      }

      // Safety limit
      if (filesScanned >= 100) break;
    }
  } catch (err) {
    console.error(`[SilentLearner] File scan error:`, err.message);
  }

  return { filesScanned };
}

/**
 * Scan chat history to build initial learning events.
 * Uses regex to extract @file references and co-occurrence patterns.
 * @param {string} projectId
 * @param {string} projectPath
 * @returns {Promise<{ chatsScanned: number, eventsCreated: number }>}
 */
async function scanChatHistory(projectId, projectPath) {
  let chatsScanned = 0;
  let eventsCreated = 0;

  // Resolve current active provider and model
  let modelName = 'unknown';
  try {
    const settings = await readGlobalSettings();
    const providerType = settings.activeProvider || settings.active_provider || 'hostedApi';
    if (providerType === 'hostedApi' || providerType === 'hosted') {
      modelName = settings.hosted?.model || 'custom-model';
    } else if (settings[providerType]?.model) {
      modelName = settings[providerType].model;
    } else {
      modelName = providerType;
    }
  } catch {
    // Ignore and fallback
  }

  // Clear existing cold-start events to prevent duplicates if scan is re-run
  try {
    const db = await Store.getDatabase(projectId);
    db.prepare("DELETE FROM learning_events WHERE source = 'cold-start-scan'").run();
  } catch (err) {
    console.error('[SilentLearner] Failed to clear previous cold start events:', err.message);
  }

  const chatsDir = path.join(projectPath, 'chats');
  try {
    const chatFiles = await fs.readdir(chatsDir);
    const mdFiles = chatFiles.filter(f => f.endsWith('.md')).slice(0, 50); // Limit to 50

    for (const chatFile of mdFiles) {
      try {
        const content = await fs.readFile(path.join(chatsDir, chatFile), 'utf8');
        chatsScanned++;

        const privacyScan = Privacy.scanForSecrets(content);
        if (privacyScan.highestClass === Privacy.DataClass.SECRET) {
          continue;
        }

        // Extract @file references using regex
        const fileRefs = extractFileReferences(content);

        // Build co-occurrence map
        if (fileRefs.length > 1) {
          for (const file of fileRefs) {
            const coOccurrence = fileRefs.filter(f => f !== file);
            const existing = await Store.getTopScoredFiles(projectId, 1, 0).catch(() => []);
            const current = existing.find(s => s.file_path === file);

            await Store.upsertFileScore(projectId, {
              file_path: file,
              explicit_confidence: current?.explicit_confidence ?? 0.5,
              usage_count: (current?.usage_count ?? 0) + 1,
              last_used_at: new Date().toISOString(),
              co_occurrence: coOccurrence.slice(0, 10),
              computed_score: current?.computed_score ?? 0.5,
            });
          }
        }

        // Create a synthetic learning event from the chat
        if (fileRefs.length > 0) {
          const artifactDirs = Object.values(TYPE_DIRS);
          let artifactChangeCount = 0;
          let fileChangeCount = 0;
          for (const ref of fileRefs) {
            const firstDir = ref.split('/')[0];
            if (artifactDirs.includes(firstDir)) {
              artifactChangeCount++;
            } else {
              fileChangeCount++;
            }
          }

          await Store.insertEvent(projectId, {
            session_id: `cold-start-${chatFile}`,
            source: 'cold-start-scan',
            task_type: classifyChatContent(content, fileRefs),
            files_touched: fileRefs,
            outcome: 'response_generated',
            accepted_changes: true,
            data_class: 'safe',
            metadata: { 
              coldStart: true, 
              chatFile,
              fileChangeCount,
              artifactChangeCount,
              model: modelName
            },
          });
          eventsCreated++;
        }
      } catch { /* skip unreadable chats */ }
    }
  } catch {
    // No chats directory — that's fine
  }

  return { chatsScanned, eventsCreated };
}

/**
 * Extract @file references and file paths from chat content.
 * @param {string} content
 * @returns {string[]}
 */
function extractFileReferences(content) {
  const refs = new Set();

  // Match @filename.md or @ArtifactName patterns
  const atPattern = /@([a-zA-Z0-9_\-/.]+\.(?:md|json|txt|yaml|yml|tsx?|jsx?|mjs|css))/g;
  let match;
  while ((match = atPattern.exec(content)) !== null) {
    refs.add(match[1]);
  }

  // Match file paths like roadmaps/foo.md, prds/q3/bar.md using single-pass tokenization
  const typeDirSet = new Set(Object.values(TYPE_DIRS));
  const tokenPattern = /[a-zA-Z0-9_\-./]+/g;
  while ((match = tokenPattern.exec(content)) !== null) {
    const cleaned = match[0].replace(/\.+$/, '');
    if (!cleaned || cleaned.startsWith('/') || !cleaned.includes('/') || !cleaned.toLowerCase().endsWith('.md')) {
      continue;
    }
    const segments = cleaned.split('/');
    if (segments.length < 2 || !typeDirSet.has(segments[0])) {
      continue;
    }
    if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
      continue;
    }
    refs.add(cleaned);
  }

  return Array.from(refs);
}

function classifyChatContent(content, filesTouched = []) {
  return Capture.classifyText(content, filesTouched);
}

// ─── Forget Actions ─────────────────────────────────────────────

/**
 * Forget events from a specific session.
 * @param {string} projectId
 * @param {string} sessionId
 * @returns {Promise<{ deleted: number }>}
 */
export async function forgetSession(projectId, sessionId) {
  const deleted = await Store.deleteEventsBySession(projectId, sessionId);
  return { deleted };
}

/**
 * Forget ALL Silent Learner data for a workspace.
 * Nuclear option — deletes database, memory packs, and all derived data.
 * @param {string} projectId
 * @returns {Promise<void>}
 */
export async function forgetWorkspace(projectId) {
  // Cancel any debounced writes
  clearDebounce(projectId);
  usageCache.delete(projectId);

  // Destroy all data
  await Store.destroyAll(projectId);
}

// ─── Status, Redaction Review & Retrieval ───────────────────────

const SEVERITY_RANK = { critical: 4, high: 3, medium: 2, low: 1 };

function sortFindings(findings = []) {
  return [...findings].sort((a, b) => {
    const aSecret = a.dataClass === Privacy.DataClass.SECRET ? 1 : 0;
    const bSecret = b.dataClass === Privacy.DataClass.SECRET ? 1 : 0;
    if (bSecret !== aSecret) return bSecret - aSecret;
    const aRank = SEVERITY_RANK[a.severity] || 0;
    const bRank = SEVERITY_RANK[b.severity] || 0;
    return bRank - aRank;
  });
}

function formatRedactionSummary(row) {
  if (!row) return null;
  const findings = Array.isArray(row.findings) ? row.findings : null;
  return {
    id: row.id,
    redactionType: row.redaction_type,
    detail: row.detail || null,
    createdAt: row.created_at,
    status: row.status || 'pending',
    chatFile: row.chat_file || null,
    hasRuleInfo: !!(findings && findings.length > 0),
    findings: findings && findings.length > 0 ? findings : [],
    resolutionAction: row.resolution_action || null,
    resolvedAt: row.resolved_at || null,
  };
}

async function findNearestChatFile(projectId, targetIsoTimestamp) {
  const targetTime = new Date(targetIsoTimestamp).getTime();
  if (!Number.isFinite(targetTime)) {
    return null;
  }

  const chatFiles = await ChatService.getChatFiles(projectId);
  if (!chatFiles || chatFiles.length === 0) {
    return null;
  }

  const chatDir = await ChatService.getChatDirectory(projectId);
  let best = null;

  for (const file of chatFiles) {
    let fileTime = parseChatFileTimestamp(file);
    if (!Number.isFinite(fileTime)) {
      try {
        const stat = await fs.stat(path.join(chatDir, file));
        fileTime = stat.mtimeMs;
      } catch {
        fileTime = null;
      }
    }
    if (!Number.isFinite(fileTime)) continue;

    const diff = Math.abs(fileTime - targetTime);
    if (!best || diff < best.timeDeltaMs) {
      best = {
        chatFile: file,
        chatFileTimestamp: new Date(fileTime).toISOString(),
        timeDeltaMs: diff,
      };
    }
  }

  return best;
}

function buildDetectedFindingsFromMessages(messages, redactedMessages) {
  const aggregated = new Map();

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    const redactedMsg = redactedMessages[i];
    if (!msg?.content) continue;

    const source = msg.role === 'user' ? 'prompt' : 'response';
    const scan = Privacy.scanForSecrets(msg.content);
    for (const finding of scan.findings) {
      const key = `${finding.name}:${source}`;
      const snippets = Privacy.extractRedactedSnippets(redactedMsg?.content || '', finding.name);
      const existing = aggregated.get(key);
      if (existing) {
        existing.matchCount += finding.matchCount;
        for (const snippet of snippets) {
          if (existing.snippets.length < 2 && !existing.snippets.includes(snippet)) {
            existing.snippets.push(snippet);
          }
        }
      } else {
        aggregated.set(key, {
          name: finding.name,
          label: finding.label || Privacy.getRuleLabel(finding.name),
          dataClass: finding.dataClass,
          severity: finding.severity,
          matchCount: finding.matchCount,
          source,
          snippets,
        });
      }
    }
  }

  return sortFindings(Array.from(aggregated.values()));
}

/**
 * Inspect a secret redaction log entry for user review.
 * Resolves exact chat file if recorded, or falls back to the nearest chat file by timestamp.
 * Never returns false rule metadata when none was stored.
 *
 * @param {string} projectId
 * @param {string|null} [redactionId=null]
 * @returns {Promise<object|null>}
 */
export async function inspectRedaction(projectId, redactionId = null) {
  if (!(await Store.hasDatabase(projectId))) {
    return null;
  }

  let log = null;
  if (redactionId) {
    log = await Store.getRedactionLogById(projectId, redactionId);
  } else {
    const logs = await Store.getRedactionLogs(projectId);
    log = logs.find((r) => (r.status || 'pending') === 'pending') || logs[0] || null;
  }

  if (!log) {
    return null;
  }

  let chatMatchType = 'none';
  let chatFile = null;
  let chatFileTimestamp = null;
  let timeDeltaMs = null;
  let messages = [];

  if (log.chat_file) {
    chatFile = log.chat_file;
    const parsedTs = parseChatFileTimestamp(log.chat_file);
    chatFileTimestamp = Number.isFinite(parsedTs) ? new Date(parsedTs).toISOString() : null;
    try {
      const loaded = await ChatService.loadChatFromFile(projectId, log.chat_file);
      messages = loaded.map((m) => ({ role: m.role, content: m.content }));
      chatMatchType = 'exact';
      timeDeltaMs = 0;
    } catch (err) {
      if (err?.code === 'ENOENT') {
        chatMatchType = 'missing';
      } else {
        throw err;
      }
    }
  } else {
    const nearest = await findNearestChatFile(projectId, log.created_at);
    if (nearest) {
      chatFile = nearest.chatFile;
      chatFileTimestamp = nearest.chatFileTimestamp;
      timeDeltaMs = nearest.timeDeltaMs;
      try {
        const loaded = await ChatService.loadChatFromFile(projectId, nearest.chatFile);
        messages = loaded.map((m) => ({ role: m.role, content: m.content }));
        chatMatchType = 'nearest_fallback';
      } catch (err) {
        if (err?.code === 'ENOENT') {
          chatMatchType = 'missing';
        } else {
          throw err;
        }
      }
    }
  }

  const redactedMessages = messages.map((m) => ({
    role: m.role,
    content: Privacy.redactSecrets(m.content || '').redacted,
  }));

  const hasRuleInfo = Array.isArray(log.findings) && log.findings.length > 0;
  const detectedInChatFile = messages.length > 0
    ? buildDetectedFindingsFromMessages(messages, redactedMessages)
    : [];

  return {
    redaction: formatRedactionSummary(log),
    hasRuleInfo,
    findings: hasRuleInfo ? log.findings : [],
    detectedInChatFile,
    chatMatchType,
    chatFile,
    chatFileTimestamp,
    timeDeltaMs,
    canDeleteChat: chatMatchType === 'exact' || chatMatchType === 'nearest_fallback',
    messages,
    redactedMessages,
  };
}

/**
 * Resolve a redaction pause by either acknowledging the risk or deleting the chat,
 * then resuming Silent Learner.
 *
 * @param {string} projectId
 * @param {object} options
 * @param {string|null} [options.redactionId=null]
 * @param {'acknowledge'|'delete_chat'} options.action
 * @param {string|null} [options.targetChatFile=null]
 * @returns {Promise<object>}
 */
export async function resolveRedaction(projectId, { redactionId = null, action, targetChatFile = null }) {
  if (action !== 'acknowledge' && action !== 'delete_chat') {
    const err = new Error('Invalid resolution action. Must be "acknowledge" or "delete_chat".');
    err.statusCode = 400;
    throw err;
  }

  if (!(await Store.hasDatabase(projectId))) {
    const err = new Error('No pending redaction found to resolve');
    err.statusCode = 404;
    throw err;
  }

  let log = null;
  if (redactionId) {
    log = await Store.getRedactionLogById(projectId, redactionId);
  } else {
    const logs = await Store.getRedactionLogs(projectId);
    log = logs.find((r) => (r.status || 'pending') === 'pending') || null;
  }

  if (!log) {
    const err = new Error('No pending redaction found to resolve');
    err.statusCode = 404;
    throw err;
  }

  let chatDeleted = false;
  let deletedChatFile = null;
  let eventsForgotten = 0;

  if (action === 'delete_chat') {
    let chatFileToDelete;
    if (log.chat_file) {
      if (targetChatFile && targetChatFile !== log.chat_file) {
        const err = new Error('targetChatFile does not match recorded chat file');
        err.statusCode = 400;
        throw err;
      }
      chatFileToDelete = log.chat_file;
    } else {
      if (!targetChatFile) {
        const err = new Error('targetChatFile is required when no recorded chat file exists');
        err.statusCode = 400;
        throw err;
      }
      chatFileToDelete = targetChatFile;
    }

    const deleteResult = await ChatService.deleteChatFile(projectId, chatFileToDelete);
    chatDeleted = deleteResult.deleted;
    deletedChatFile = chatFileToDelete;

    try {
      await removeResearchLogEntryByChatFile(projectId, chatFileToDelete);
    } catch (err) {
      console.warn(`[SilentLearner] Failed to clean research_log.md for ${chatFileToDelete}:`, err.message);
    }

    eventsForgotten += await Store.deleteEventsByChatFile(projectId, chatFileToDelete);
    if (log.session_id && log.session_id !== 'default') {
      eventsForgotten += await Store.deleteEventsBySession(projectId, log.session_id);
    }

    await Store.resolveRedactionLog(projectId, log.id, {
      status: 'deleted',
      resolutionAction: 'delete_chat',
      resolveOlderPending: true,
    });
  } else {
    await Store.resolveRedactionLog(projectId, log.id, {
      status: 'acknowledged',
      resolutionAction: 'acknowledge',
      resolveOlderPending: true,
    });
  }

  const packs = await MemoryPack.listMemoryPacks(projectId);
  const totalLessons = packs.reduce((sum, p) => sum + (p.event_count || 0), 0);
  const resumedState = totalLessons >= 3 ? 'memory_ready' : 'observing';
  await setState(projectId, resumedState);

  return {
    ok: true,
    state: resumedState,
    action,
    chatDeleted,
    deletedChatFile,
    eventsForgotten,
    status: await getStatus(projectId),
  };
}

/**
 * Get the full Silent Learner status for a project.
 * @param {string} projectId
 * @returns {Promise<object>}
 */
export async function getStatus(projectId) {
  const state = await getState(projectId);

  if (state === 'off') {
    return {
      state: 'off',
      sessionsObserved: 0,
      qualifyingEvents: 0,
      lessonsLearned: 0,
      memoryPackCount: 0,
      lastUpdated: null,
      memoryPacks: [],
      pauseReason: null,
      activeRedaction: null,
      recentRedactions: [],
    };
  }

  try {
    const totalEvents = await Store.countEvents(projectId);
    const qualifyingEvents = await Store.countEvents(projectId, { data_class: 'safe' });
    const packs = await MemoryPack.listMemoryPacks(projectId);
    const totalLessons = packs.reduce((sum, p) => sum + p.event_count, 0);
    const lastBuild = await Store.getState(projectId, 'last_build');
    const redactions = await Store.getRedactionLogs(projectId).catch(() => []);
    const formattedRedactions = redactions.map(formatRedactionSummary);
    const pendingRedactions = formattedRedactions.filter((r) => r.status === 'pending');
    const recentRedactions = formattedRedactions.slice(0, 5);
    const activeRedaction = state === 'paused' ? (pendingRedactions[0] || null) : null;
    const pauseReason = state === 'paused'
      ? (pendingRedactions.length > 0 ? 'secret_redacted' : 'error')
      : null;

    return {
      state,
      sessionsObserved: totalEvents,
      qualifyingEvents,
      lessonsLearned: totalLessons,
      memoryPackCount: packs.length,
      lastUpdated: lastBuild,
      memoryPacks: packs.map(p => ({
        name: p.name,
        packType: p.pack_type,
        eventCount: p.event_count,
        relevanceScore: p.relevance_score,
      })),
      pauseReason,
      activeRedaction,
      recentRedactions,
    };
  } catch {
    return {
      state,
      sessionsObserved: 0,
      qualifyingEvents: 0,
      lessonsLearned: 0,
      memoryPackCount: 0,
      lastUpdated: null,
      memoryPacks: [],
      pauseReason: state === 'paused' ? 'error' : null,
      activeRedaction: null,
      recentRedactions: [],
    };
  }
}

/**
 * Retrieve context for injection into AI prompts.
 * Delegates to the retrieval layer.
 * @param {string} projectId
 * @param {object} [options]
 * @returns {Promise<object>}
 */
export async function retrieveContext(projectId, options = {}) {
  const state = await getState(projectId);
  if (state === 'off' || state === 'paused') {
    return { contextBlock: '', filesUsed: [], packsUsed: [], stats: {} };
  }

  return Retrieval.retrieveContext(projectId, options);
}

/**
 * Export all memory packs for download.
 * @param {string} projectId
 * @returns {Promise<object>}
 */
export async function exportMemory(projectId) {
  return MemoryPack.exportAllPacks(projectId);
}

// ─── Debounced File Usage ───────────────────────────────────────

/**
 * Queue file usage updates for debounced writing.
 * Per NFR: writes to .metadata/artifacts.json are debounced by 30s.
 * @param {string} projectId
 * @param {string[]} files
 */
function queueFileUsageUpdate(projectId, files) {
  if (!usageCache.has(projectId)) {
    usageCache.set(projectId, new Set());
  }

  const cache = usageCache.get(projectId);
  for (const file of files) {
    cache.add(file);
  }

  // Reset debounce timer
  clearDebounce(projectId);
  debounceTimers.set(projectId, setTimeout(() => {
    flushUsageCache(projectId).catch(err =>
      console.error(`[SilentLearner] Debounced flush failed:`, err.message)
    );
  }, DEBOUNCE_MS));
}

/**
 * Flush the usage cache to SQLite.
 * @param {string} projectId
 * @returns {Promise<void>}
 */
async function flushUsageCache(projectId) {
  const cache = usageCache.get(projectId);
  if (!cache || cache.size === 0) return;

  for (const file of cache) {
    await Store.incrementFileUsage(projectId, file);
  }

  cache.clear();
  clearDebounce(projectId);
}

/**
 * Clear the debounce timer for a project.
 * @param {string} projectId
 */
function clearDebounce(projectId) {
  const timer = debounceTimers.get(projectId);
  if (timer) {
    clearTimeout(timer);
    debounceTimers.delete(projectId);
  }
}

/**
 * Flush all usage caches. Called on shutdown.
 * @returns {Promise<void>}
 */
export async function flushAll() {
  for (const projectId of usageCache.keys()) {
    await flushUsageCache(projectId);
  }
}

/**
 * Shutdown hook. Flushes caches and closes databases.
 * @returns {Promise<void>}
 */
export async function shutdown() {
  await flushAll();
  Store.closeAll();
}

/**
 * Record a file observation (opening/reading/querying a file).
 * Updates/increments usage scores (debounced) and saves the lastObserved timestamp in the sidecar.
 * 
 * @param {string} projectId
 * @param {string} filePath
 * @returns {Promise<void>}
 */
export async function observeFile(projectId, filePath) {
  // Check if SL is enabled for this project
  const currentState = await getState(projectId);
  if (currentState === 'off') {
    return;
  }

  // 1. Update/increment usage score (debounced) in SQLite
  queueFileUsageUpdate(projectId, [filePath]);

  // 2. Asynchronously update lastObserved in sidecar JSON
  try {
    let sidecarRelPath;
    try {
      sidecarRelPath = getSidecarPath(filePath);
    } catch {
      // If the file path is not supported for sidecars (e.g. non-.md files), skip sidecar update
      return;
    }

    const project = await getProjectById(projectId);
    const sidecarPath = await safeJoin(project.path, sidecarRelPath);
    let sidecar;
    try {
      sidecar = JSON.parse(await fs.readFile(sidecarPath, 'utf8'));
    } catch {
      // If no sidecar exists, run immediate stage first
      const { enrichImmediate } = await import('./enrichment.mjs');
      sidecar = await enrichImmediate(projectId, filePath);
    }

    if (!sidecar.silentLearner) {
      sidecar.silentLearner = {};
    }

    sidecar.silentLearner.lastObserved = new Date().toISOString();
    sidecar.updated = new Date().toISOString();

    await fs.writeFile(sidecarPath, JSON.stringify(sidecar, null, 2), 'utf8');
  } catch (err) {
    console.warn(`[SilentLearner] Failed to update lastObserved for ${filePath}:`, err.message);
  }
}
