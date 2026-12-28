import fs from 'node:fs/promises';
import path from 'node:path';
import { getProjectById, invalidateProjectCache } from './projects.mjs';
import { generateContextDirectory } from './context-generator.mjs';
import { safeJoin } from './paths.mjs';
import { isSafeKey } from './safe-json.mjs';

const ALLOWED_TEMPLATE_TYPES = new Set([
  'roadmap',
  'product_vision',
  'one_pager',
  'prd',
  'initiative',
  'competitive_research',
  'user_story',
  'insight',
  'presentation',
  'pr_faq',
  'blog',
]);

async function fileExists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

function normalizeProjectSettings(raw = {}) {
  return {
    name: raw.name ?? null,
    goal: raw.goal ?? null,
    custom_prompt: raw.custom_prompt ?? null,
    preferred_skills: Array.isArray(raw.preferred_skills) ? raw.preferred_skills : [],
    auto_save: raw.auto_save ?? true,
    encryption_enabled: raw.encryption_enabled ?? true,
    personalization_rules: raw.personalization_rules ?? null,
    brand_settings: raw.brand_settings ?? null,
    domain_keywords: Array.isArray(raw.domain_keywords) ? raw.domain_keywords : [],
    avoided_keywords: Array.isArray(raw.avoided_keywords) ? raw.avoided_keywords : [],
  };
}

export async function getProjectSettings(projectId) {
  const project = await getProjectById(projectId);
  const settingsPath = path.join(project.path, '.metadata', 'settings.json');

  if (!await fileExists(settingsPath)) {
    return null;
  }

  const raw = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
  return normalizeProjectSettings(raw);
}

export async function saveProjectSettings(projectId, rawSettings) {
  const project = await getProjectById(projectId);
  const metadataDir = path.join(project.path, '.metadata');
  const settingsPath = path.join(metadataDir, 'settings.json');
  const projectMetadataPath = path.join(metadataDir, 'project.json');

  await fs.mkdir(metadataDir, { recursive: true });
  const settings = normalizeProjectSettings(rawSettings);
  await fs.writeFile(settingsPath, JSON.stringify(settings, null, 2), 'utf8');

  // Keep the in-memory project snapshot aligned with any metadata changes made
  // during this save so regenerated context files reflect the latest settings.
  const contextProject = { ...project };
  if (settings.name !== null) contextProject.name = settings.name;
  if (settings.goal !== null) contextProject.goal = settings.goal;

  if (await fileExists(projectMetadataPath)) {
    try {
      const metadata = JSON.parse(await fs.readFile(projectMetadataPath, 'utf8'));
      if (settings.name !== null) metadata.name = settings.name;
      if (settings.goal !== null) metadata.goal = settings.goal;
      await fs.writeFile(projectMetadataPath, JSON.stringify(metadata, null, 2), 'utf8');
    } catch {
      // Keep tolerant; settings save should still succeed.
    }
  }

  invalidateProjectCache(projectId);

  // Materialize OKF _context directory
  try {
    await generateContextDirectory(projectId, settings, contextProject);
  } catch (err) {
    console.error(`[project-settings] Failed to generate _context directory for ${projectId}:`, err.message);
    throw new Error(`Failed to generate context directory for project settings: ${err.message}`);
  }

  return settings;
}

export async function getProjectArtifactTemplates(projectId) {
  const project = await getProjectById(projectId);
  let templatesDir;
  try {
    templatesDir = await safeJoin(project.path, '.templates');
  } catch {
    return {};
  }

  let entries;
  try {
    entries = await fs.readdir(templatesDir, { withFileTypes: true });
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') {
      return {};
    }
    throw err;
  }

  const templateEntries = entries.filter((entry) => {
    if (!entry.name.endsWith('.md')) return false;
    if (entry.isDirectory()) return false;
    const type = entry.name.slice(0, -3);
    return isSafeKey(type) && ALLOWED_TEMPLATE_TYPES.has(type);
  });

  const loaded = await Promise.all(
    templateEntries.map(async (entry) => {
      const type = entry.name.slice(0, -3);
      try {
        const filePath = await safeJoin(project.path, '.templates', entry.name);
        const content = await fs.readFile(filePath, 'utf8');
        return [type, content];
      } catch {
        return null;
      }
    })
  );

  const templates = {};
  for (const pair of loaded) {
    if (!pair) continue;
    const [type, content] = pair;
    if (isSafeKey(type) && ALLOWED_TEMPLATE_TYPES.has(type)) {
      templates[type] = content;
    }
  }
  return templates;
}

