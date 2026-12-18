import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { assertSafeId, getProjectsDir, getContextIndexPath, getContextCompletionMarkerPath, safeJoin } from './paths.mjs';
import { safeJsonParse } from './safe-json.mjs';
import { generateContextDirectory } from './context-generator.mjs';
import { extractBrandConfigFromPptx } from './services/pptx-template-service.mjs';
import { getProjectSettings, saveProjectSettings } from './project-settings.mjs';

async function fileExists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

const verifiedContextDirs = new Map();
const contextDirInFlight = new Map();
const CONTEXT_VERIFIED_TTL_MS = 60_000;

const PROJECT_CACHE_TTL_MS = 30_000;
const projectCache = new Map(); // `${projectsDir}::${projectId}` -> { project, expiresAt }
const projectInFlight = new Map(); // `${projectsDir}::${projectId}` -> Promise<Project>
let listProjectsCache = { dir: null, projects: null, expiresAt: 0 };
let listProjectsInFlight = null;
let cacheGeneration = 0;

function isTestEnv() {
  return process.env.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT);
}

function cloneProject(project) {
  if (!project) return project;
  return {
    ...project,
    skills: Array.isArray(project.skills) ? [...project.skills] : [],
  };
}

export function invalidateProjectCache(projectId = null) {
  cacheGeneration += 1;
  listProjectsCache = { dir: null, projects: null, expiresAt: 0 };
  if (projectId) {
    const suffix = `::${projectId}`;
    for (const key of projectCache.keys()) {
      if (key.endsWith(suffix)) {
        projectCache.delete(key);
      }
    }
  } else {
    projectCache.clear();
  }
}

export async function ensureProjectContextDir(project) {
  if (!project || !project.path) return;
  const testEnv = isTestEnv();
  if (!testEnv) {
    const expiresAt = verifiedContextDirs.get(project.path);
    if (expiresAt && Date.now() < expiresAt) return;
  }

  const existingInFlight = contextDirInFlight.get(project.path);
  if (existingInFlight) {
    return existingInFlight;
  }

  const ensurePromise = (async () => {
    const completionMarker = getContextCompletionMarkerPath(project.path);
    if (await fileExists(completionMarker)) {
      if (!testEnv) {
        verifiedContextDirs.set(project.path, Date.now() + CONTEXT_VERIFIED_TTL_MS);
      }
      return;
    }
    try {
      await generateContextDirectory(project.id, null, project);
      if (!testEnv) {
        verifiedContextDirs.set(project.path, Date.now() + CONTEXT_VERIFIED_TTL_MS);
      }
    } catch (err) {
      console.warn(`[projects] Failed to generate context directory for ${project.id}:`, err.message);
    }
  })();

  contextDirInFlight.set(project.path, ensurePromise);
  try {
    await ensurePromise;
  } finally {
    if (contextDirInFlight.get(project.path) === ensurePromise) {
      contextDirInFlight.delete(project.path);
    }
  }
}

function mapProject(projectDir, metadata) {
  return {
    id: metadata.id,
    name: metadata.name,
    goal: metadata.goal,
    skills: Array.isArray(metadata.skills) ? metadata.skills : [],
    created_at: metadata.created,
    path: projectDir,
  };
}

function slugifyProjectId(name) {
  return String(name || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || `project-${randomUUID().slice(0, 8)}`;
}

async function writeProjectMetadata(projectDir, metadata) {
  const metadataDir = path.join(projectDir, '.metadata');
  await fs.mkdir(metadataDir, { recursive: true });
  await fs.writeFile(path.join(metadataDir, 'project.json'), JSON.stringify(metadata, null, 2), 'utf8');
}

async function readMetadataWithRetry(metadataPath, retries = 3, delay = 500) {
  for (let i = 0; i < retries; i++) {
    try {
      const content = await fs.readFile(metadataPath, 'utf8');
      return safeJsonParse(content);
    } catch (err) {
      if (i === retries - 1) throw err;
      // If it's a timeout or busy error, wait and retry
      if (err.code === 'ETIMEDOUT' || err.code === 'EBUSY' || err.code === 'EAGAIN') {
        console.log(`[projects] Retrying metadata read (${i + 1}/${retries}) for ${metadataPath} due to ${err.code}`);
        await new Promise(resolve => setTimeout(resolve, delay * (i + 1)));
        continue;
      }
      throw err;
    }
  }
}

export async function listProjects() {
  const projectsDir = await getProjectsDir();
  const testEnv = isTestEnv();

  if (
    !testEnv &&
    listProjectsCache.projects &&
    listProjectsCache.dir === projectsDir &&
    Date.now() < listProjectsCache.expiresAt
  ) {
    return listProjectsCache.projects.map(cloneProject);
  }

  if (listProjectsInFlight && listProjectsInFlight.dir === projectsDir) {
    return (await listProjectsInFlight.promise).map(cloneProject);
  }

  const gen = cacheGeneration;
  const loadPromise = (async () => {
    console.log(`[projects] Listing projects in: ${projectsDir}`);

    try {
      await fs.mkdir(projectsDir, { recursive: true });
    } catch (err) {
      console.error(`[projects] Failed to ensure projects directory: ${err.message}`);
      return [];
    }

    let entries = [];
    try {
      entries = await fs.readdir(projectsDir, { withFileTypes: true });
    } catch (err) {
      console.error(`[projects] Failed to read projects directory: ${err.message}`);
      return [];
    }

    const projects = [];
    // Process in small batches to avoid overwhelming cloud storage drivers (Box/OneDrive)
    const BATCH_SIZE = 6;
    const projectEntries = entries.filter(e => e.isDirectory() || e.isSymbolicLink());

    for (let i = 0; i < projectEntries.length; i += BATCH_SIZE) {
      const batch = projectEntries.slice(i, i + BATCH_SIZE);
      const results = await Promise.all(batch.map(async (entry) => {
        const projectDir = path.join(projectsDir, entry.name);
        const metadataPath = path.join(projectDir, '.metadata', 'project.json');

        try {
          // First check if metadata exists (this might also trigger hydration)
          if (!await fileExists(metadataPath)) return null;

          const metadata = await readMetadataWithRetry(metadataPath);
          return mapProject(projectDir, metadata);
        } catch (err) {
          console.warn(`[projects] Failed to load metadata for ${entry.name}:`, err.message);
          return null;
        }
      }));

      const validProjects = results.filter(p => p !== null);
      await Promise.all(validProjects.map(p => ensureProjectContextDir(p)));
      projects.push(...validProjects);
    }

    console.log(`[projects] Found ${projects.length} valid projects`);
    projects.sort((a, b) => (a.name || '').localeCompare(b.name || ''));

    if (!testEnv && gen === cacheGeneration) {
      const expiresAt = Date.now() + PROJECT_CACHE_TTL_MS;
      listProjectsCache = {
        dir: projectsDir,
        projects,
        expiresAt,
      };
      for (const project of projects) {
        projectCache.set(`${projectsDir}::${project.id}`, {
          project,
          expiresAt,
        });
      }
    }

    return projects;
  })();

  listProjectsInFlight = { dir: projectsDir, promise: loadPromise };
  try {
    return (await loadPromise).map(cloneProject);
  } finally {
    if (listProjectsInFlight?.promise === loadPromise) {
      listProjectsInFlight = null;
    }
  }
}

export async function getProjectById(projectId) {
  assertSafeId(projectId, 'projectId');
  const projectsDir = await getProjectsDir();
  const testEnv = isTestEnv();
  const cacheKey = `${projectsDir}::${projectId}`;

  if (!testEnv) {
    const cached = projectCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return cloneProject(cached.project);
    }
  }

  const existingInFlight = projectInFlight.get(cacheKey);
  if (existingInFlight) {
    return cloneProject(await existingInFlight);
  }

  const gen = cacheGeneration;
  const loadPromise = (async () => {
    const resolvedProjectsDir = path.resolve(projectsDir);
    const directDir = path.resolve(resolvedProjectsDir, projectId);

    // Fast path: Try to load directly by directory name (allowing symlinked project folders directly under projectsDir)
    if (path.dirname(directDir) === resolvedProjectsDir) {
      try {
        const stat = await fs.stat(directDir);
        if (stat.isDirectory()) {
          const metadataPath = path.join(directDir, '.metadata', 'project.json');
          if (await fileExists(metadataPath)) {
            const metadata = await readMetadataWithRetry(metadataPath);
            if (metadata && metadata.id === projectId) {
              const project = mapProject(directDir, metadata);
              await ensureProjectContextDir(project);
              if (!testEnv && gen === cacheGeneration) {
                projectCache.set(cacheKey, {
                  project,
                  expiresAt: Date.now() + PROJECT_CACHE_TTL_MS,
                });
              }
              return project;
            }
          }
        }
      } catch (err) {
        if (err?.code !== 'ENOENT') {
          console.warn(`[projects] Fast path failed for project ${projectId}:`, err);
        }
      }
    }

    // Fallback if folder name !== projectId
    let projects = await listProjects();
    let project = projects.find((item) => item.id === projectId);

    if (!project) {
      // Retry once after a small delay to handle FS race conditions in E2E tests
      await new Promise(resolve => setTimeout(resolve, 500));
      listProjectsCache = { dir: null, projects: null, expiresAt: 0 };
      projects = await listProjects();
      project = projects.find((item) => item.id === projectId);
    }

    if (!project) {
      const error = new Error(`Project not found: ${projectId}`);
      error.statusCode = 404;
      throw error;
    }
    await ensureProjectContextDir(project);
    if (!testEnv && gen === cacheGeneration) {
      projectCache.set(cacheKey, {
        project,
        expiresAt: Date.now() + PROJECT_CACHE_TTL_MS,
      });
    }
    return project;
  })();

  projectInFlight.set(cacheKey, loadPromise);
  try {
    return cloneProject(await loadPromise);
  } finally {
    if (projectInFlight.get(cacheKey) === loadPromise) {
      projectInFlight.delete(cacheKey);
    }
  }
}

export async function getProjectFiles(projectId, options = {}) {
  const project = await getProjectById(projectId);
  const filesList = [];
  const allRelativePaths = new Set();

  const ignoreDirs = new Set([
    '.git',
    '.metadata',
    '.workflows',
    '.gemini',
    'node_modules',
    // artifact folders
    'roadmaps',
    'product-visions',
    'one-pagers',
    'prds',
    'initiatives',
    'competitive-research',
    'user-stories',
    'insights',
    'presentations',
    'pr-faqs',
    'blogs',
    'artifacts',
    'chats'
  ]);

  const ignoreFiles = new Set([
    'research_log.md',
    'log.md',
    'index.md',
    'learning_log.md'
  ]);

  const scan = async (dirPath) => {
    let entries = [];
    try {
      entries = await fs.readdir(dirPath, { withFileTypes: true });
    } catch (err) {
      console.warn(`[projects] Failed to readdir at ${dirPath}:`, err.message);
      return;
    }

    const subdirs = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;

      const fullPath = path.join(dirPath, entry.name);
      const relPath = path.relative(project.path, fullPath).replace(/\\/g, '/');
      const topDir = relPath.split('/')[0].toLowerCase();

      if (entry.isDirectory()) {
        if (ignoreDirs.has(topDir)) continue;
        allRelativePaths.add(relPath + '/');
        filesList.push({
          name: relPath + '/',
          fullPath,
          isDirectory: true
        });
        subdirs.push(fullPath);
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        if (ignoreDirs.has(topDir)) continue;
        if (ignoreFiles.has(entry.name.toLowerCase())) continue;

        allRelativePaths.add(relPath);
        filesList.push({
          name: relPath,
          fullPath
        });
      }
    }

    const DIR_BATCH_SIZE = 6;
    for (let i = 0; i < subdirs.length; i += DIR_BATCH_SIZE) {
      await Promise.all(subdirs.slice(i, i + DIR_BATCH_SIZE).map((sub) => scan(sub)));
    }
  };

  try {
    await scan(project.path);
  } catch (err) {
    console.error(`[projects] Failed to scan project files for ${projectId}:`, err);
    return [];
  }

  // Filter out JSON sidecars
  const filteredFiles = filesList.filter(file => {
    if (file.name.endsWith('.json')) {
      const mdPath = file.name.slice(0, -5) + '.md';
      if (allRelativePaths.has(mdPath)) {
        return false;
      }
    }
    return true;
  });

  if (options.sort === 'mtime') {
    const withMtime = [];
    const STAT_BATCH_SIZE = 16;
    for (let i = 0; i < filteredFiles.length; i += STAT_BATCH_SIZE) {
      const batch = filteredFiles.slice(i, i + STAT_BATCH_SIZE);
      const batchResults = await Promise.all(
        batch.map(async (file) => {
          try {
            const stat = await fs.stat(file.fullPath);
            return { name: file.name, mtime: stat.mtimeMs };
          } catch {
            return { name: file.name, mtime: 0 };
          }
        })
      );
      withMtime.push(...batchResults);
    }
    return withMtime
      .sort((a, b) => b.mtime - a.mtime)
      .map((item) => item.name);
  }

  return filteredFiles
    .map((file) => file.name)
    .sort((a, b) => a.localeCompare(b));
}

export async function createProject(name, goal = '', skills = []) {
  const projectsDir = await getProjectsDir();
  await fs.mkdir(projectsDir, { recursive: true });

  const baseId = slugifyProjectId(name);
  let projectId = baseId;
  let suffix = 2;
  while (await fileExists(path.join(projectsDir, projectId, '.metadata', 'project.json'))) {
    projectId = `${baseId}-${suffix}`;
    suffix += 1;
  }

  const projectDir = path.join(projectsDir, projectId);
  const metadata = {
    id: projectId,
    name,
    goal,
    skills: Array.isArray(skills) ? skills : [],
    created: new Date().toISOString(),
  };

  await fs.mkdir(projectDir, { recursive: true });
  await writeProjectMetadata(projectDir, metadata);
  const project = mapProject(projectDir, metadata);
  await ensureProjectContextDir(project);
  invalidateProjectCache(project.id);
  return project;
}

export async function renameProject(projectId, newName) {
  const project = await getProjectById(projectId);
  const metadataPath = path.join(project.path, '.metadata', 'project.json');
  const metadata = JSON.parse(await fs.readFile(metadataPath, 'utf8'));
  metadata.name = newName;
  await writeProjectMetadata(project.path, metadata);
  invalidateProjectCache(projectId);
}

export async function deleteProject(projectId) {
  const project = await getProjectById(projectId);
  verifiedContextDirs.delete(project.path);
  invalidateProjectCache(projectId);
  await fs.rm(project.path, { recursive: true, force: true });
  verifiedContextDirs.delete(project.path);
  invalidateProjectCache(projectId);
}

export async function getProjectBrandConfig(projectId, project = null) {
  const resolvedProject = project || await getProjectById(projectId);
  const metadataPath = path.join(resolvedProject.path, '.metadata', 'project.json');
  try {
    const metadata = await readMetadataWithRetry(metadataPath);
    return metadata.brandConfig || null;
  } catch {
    return null;
  }
}

export async function updateProjectBrandConfig(projectId, brandConfig) {
  const project = await getProjectById(projectId);
  const metadataPath = path.join(project.path, '.metadata', 'project.json');
  const metadata = await readMetadataWithRetry(metadataPath);
  metadata.brandConfig = brandConfig;
  await writeProjectMetadata(project.path, metadata);
  return metadata.brandConfig;
}

export async function saveProjectTemplate(projectId, fileBuffer) {
  const project = await getProjectById(projectId);
  const metadataDir = path.join(project.path, '.metadata');
  await fs.mkdir(metadataDir, { recursive: true });

  const templatePath = path.join(metadataDir, 'sample_deck.pptx');
  await fs.writeFile(templatePath, fileBuffer);

  // Extract brand configuration (colors, typography, logo) from PPTX/POTX template if present
  const extracted = extractBrandConfigFromPptx(fileBuffer);
  let updatedBrandSettings = null;
  if (extracted) {
    try {
      const currentSettings = (await getProjectSettings(projectId)) || {};
      let existingBrand = {};
      if (currentSettings.brand_settings) {
        try { existingBrand = JSON.parse(currentSettings.brand_settings); } catch {}
      }
      const mergedBrand = {
        ...existingBrand,
        colors: { ...(existingBrand.colors || {}), ...extracted.colors },
        typography: { ...(existingBrand.typography || {}), ...extracted.typography },
        ...(extracted.logo ? { logo: extracted.logo } : (existingBrand.logo ? { logo: existingBrand.logo } : {}))
      };
      const brandStr = JSON.stringify(mergedBrand, null, 2);
      await saveProjectSettings(projectId, {
        ...currentSettings,
        brand_settings: brandStr
      });
      updatedBrandSettings = brandStr;
    } catch (err) {
      console.warn('[projects] Failed to update project brand settings from template:', err.message);
    }
  }

  return { success: true, brandSettings: updatedBrandSettings, extracted };
}

export async function hasProjectTemplate(projectId, project = null) {
  const resolvedProject = project || await getProjectById(projectId);
  const templatePath = path.join(resolvedProject.path, '.metadata', 'sample_deck.pptx');
  return await fileExists(templatePath);
}

export async function getProjectTemplate(projectId) {
  const project = await getProjectById(projectId);
  const templatePath = path.join(project.path, '.metadata', 'sample_deck.pptx');
  if (await fileExists(templatePath)) {
    return await fs.readFile(templatePath);
  }
  return null;
}

export async function deleteProjectTemplate(projectId) {
  const project = await getProjectById(projectId);
  const templatePath = path.join(project.path, '.metadata', 'sample_deck.pptx');
  if (await fileExists(templatePath)) {
    await fs.unlink(templatePath);
    return true;
  }
  return false;
}


