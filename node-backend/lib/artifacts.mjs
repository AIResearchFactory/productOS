import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getProjectById } from './projects.mjs';
import { FileService } from './files.mjs';
import { assertSafeId, safeJoin, getSidecarPath } from './paths.mjs';
import { isSafeKey, safeJsonParse } from './safe-json.mjs';
import { withManifestLock } from './project-lock.mjs';
import {
  moveCommentsForPath as moveCommentsEntry,
  removeCommentsForPath as removeCommentsEntry,
  renameCommentsForFolder,
  removeCommentsForFolder,
  stageCommentsRemovalForFolder,
  restoreStagedCommentsRemoval,
  commitStagedCommentsRemoval,
  rollbackCommentActions,
} from './comments.mjs';

async function writeFileAtomic(filePath, content) {
  const dir = path.dirname(filePath);
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.tmp-${randomUUID()}`);
  try {
    await fs.writeFile(tmpPath, content, 'utf8');
    await fs.rename(tmpPath, filePath);
  } catch (err) {
    await fs.rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
}

function mergeSafeSidecarFields(target, source, preserveIdentity = false) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return target;
  for (const [key, value] of Object.entries(source)) {
    if (!isSafeKey(key)) continue;
    if (
      preserveIdentity &&
      (key === 'id' || key === 'projectId' || key === 'path' || key === 'artifactType') &&
      target[key]
    ) {
      continue;
    }
    target[key] = value;
  }
  return target;
}
import { enrichImmediate, queueEnrichment } from './silent-learner/enrichment.mjs';
import { scheduleIndexRegeneration } from './silent-learner/index-generator.mjs';
import { appendKnowledgeLog } from './silent-learner/log-writer.mjs';

export const TYPE_DIRS = {
  roadmap: 'roadmaps',
  product_vision: 'product-visions',
  one_pager: 'one-pagers',
  prd: 'prds',
  initiative: 'initiatives',
  competitive_research: 'competitive-research',
  user_story: 'user-stories',
  insight: 'insights',
  presentation: 'presentations',
  pr_faq: 'pr-faqs',
  blog: 'blogs',
};

export function normalizeRelativePath(value) {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
}

export function normalizeArtifactFolder(folderName) {
  if (typeof folderName !== 'string' || !folderName) return null;
  const lower = folderName.toLowerCase();
  // Map common legacy aliases and normalize case
  const aliasMap = {
    'prd': 'prds',
    'prds': 'prds',
    'p_r_d': 'prds',
    'p_r_ds': 'prds',
    'initiative': 'initiatives',
    'initiatives': 'initiatives',
    'roadmap': 'roadmaps',
    'roadmaps': 'roadmaps',
    'product-vision': 'product-visions',
    'one-pager': 'one-pagers',
    'competitive-research': 'competitive-research',
    'user-story': 'user-stories',
    'insight': 'insights',
    'presentation': 'presentations',
    'pr-faq': 'pr-faqs',
    'blog': 'blogs',
    'blogs': 'blogs',
    'blog-post': 'blogs',
    'blog-posts': 'blogs',
    'blog_post': 'blogs',
    'blog_posts': 'blogs',
  };
  
  const target = aliasMap[lower] || lower;
  const canonicalEntry = Object.entries(TYPE_DIRS).find(([_, folder]) => 
    folder.toLowerCase() === target || folder.toLowerCase() === target + 's'
  );
  return canonicalEntry ? canonicalEntry[1] : null;
}

export function isArtifactFolder(folderName) {
  return normalizeArtifactFolder(folderName) !== null;
}

export function isCanonicalArtifactRoot(folderPath) {
  const norm = normalizeRelativePath(folderPath);
  if (!norm || norm.includes('/')) return false;
  return Object.values(TYPE_DIRS).includes(norm.toLowerCase());
}

export function getArtifactTypeForPath(relPath) {
  const norm = normalizeRelativePath(relPath);
  if (!norm) return null;
  const topDir = norm.split('/')[0];
  const canonicalFolder = normalizeArtifactFolder(topDir);
  if (!canonicalFolder) return null;
  return Object.entries(TYPE_DIRS).find(([_, folder]) => folder === canonicalFolder)?.[0] || null;
}

function getCanonicalDirForType(type) {
  const norm = type === 'p_r_d' ? 'prd' : type;
  if (typeof norm !== 'string') return null;
  return Object.prototype.hasOwnProperty.call(TYPE_DIRS, norm) ? TYPE_DIRS[norm] : null;
}

function isInvalidFolderSegment(seg) {
  return (
    !seg ||
    seg !== seg.trim() ||
    seg === '.' ||
    seg === '..' ||
    seg.startsWith('.') ||
    seg.includes(':') ||
    seg.toLowerCase() === 'node_modules'
  );
}

export async function isSameDirectoryEntry(sourcePath, targetPath, sourceStat, targetStat) {
  if (!sourceStat || !targetStat) return false;
  if (sourceStat.dev !== targetStat.dev || sourceStat.ino !== targetStat.ino) {
    return false;
  }
  const srcResolved = path.resolve(sourcePath);
  const tgtResolved = path.resolve(targetPath);
  if (srcResolved.toLowerCase() !== tgtResolved.toLowerCase()) {
    return false;
  }
  const srcRealDir = await fs.realpath(path.dirname(srcResolved)).catch(() => path.dirname(srcResolved));
  const tgtRealDir = await fs.realpath(path.dirname(tgtResolved)).catch(() => path.dirname(tgtResolved));
  if (srcRealDir !== tgtRealDir) {
    return false;
  }
  const srcBase = path.basename(srcResolved);
  const tgtBase = path.basename(tgtResolved);
  if (srcBase === tgtBase) {
    return true;
  }
  // If both exact spellings exist simultaneously in the directory, they are distinct entries (e.g. hard link)
  try {
    const entries = await fs.readdir(srcRealDir);
    if (entries.includes(srcBase) && entries.includes(tgtBase)) {
      return false;
    }
  } catch {
    return false;
  }
  return true;
}

export function validateFolderPathInput(folderPath) {
  if (typeof folderPath !== 'string' || folderPath.includes('\0') || /[\x00-\x1f\x7f]/.test(folderPath)) {
    return null;
  }
  const norm = normalizeRelativePath(folderPath);
  if (!norm) return null;
  const segments = norm.split('/');
  for (const seg of segments) {
    if (isInvalidFolderSegment(seg)) {
      return null;
    }
  }
  return norm;
}

export function normalizeArtifactSubfolder(subfolder) {
  if (subfolder === undefined || subfolder === null || subfolder === '') {
    return '';
  }
  if (typeof subfolder !== 'string' || subfolder.includes('\0') || /[\x00-\x1f\x7f]/.test(subfolder)) {
    const err = new Error('Invalid artifact subfolder');
    err.statusCode = 400;
    throw err;
  }

  const normalized = subfolder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!normalized) {
    return '';
  }

  const segments = normalized.split('/');
  for (const seg of segments) {
    if (isInvalidFolderSegment(seg)) {
      const err = new Error(`Invalid artifact subfolder segment: ${seg || '(empty)'}`);
      err.statusCode = 400;
      throw err;
    }
  }

  return segments.join('/');
}

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function walkMarkdownFiles(rootDir, canonicalProjectPath) {
  const results = [];
  async function walk(currentDir) {
    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.isSymbolicLink()) {
        continue;
      }
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        const relPath = path.relative(canonicalProjectPath, fullPath).replace(/\\/g, '/');
        if (relPath && !relPath.startsWith('..') && !path.isAbsolute(relPath)) {
          results.push(relPath);
        }
      }
    }
  }
  await walk(rootDir);
  return results.sort((a, b) => a.localeCompare(b));
}

function extractTitleFromMarkdown(content, fallbackStem) {
  if (typeof content === 'string' && content) {
    const match = content.match(/^#\s+(.+)$/m);
    if (match && match[1].trim()) {
      return match[1].trim();
    }
  }
  return fallbackStem.replace(/-/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());
}

async function walkAllFiles(rootDir, canonicalProjectPath) {
  const results = [];
  async function walk(currentDir) {
    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.isSymbolicLink()) {
        continue;
      }
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        const relPath = path.relative(canonicalProjectPath, fullPath).replace(/\\/g, '/');
        if (relPath && !relPath.startsWith('..') && !path.isAbsolute(relPath)) {
          results.push(relPath);
        }
      }
    }
  }
  await walk(rootDir);
  return results.sort((a, b) => a.localeCompare(b));
}

async function moveCommentsForPath(projectPath, oldRelPath, newRelPath) {
  try {
    return await moveCommentsEntry(projectPath, oldRelPath, newRelPath);
  } catch (err) {
    console.warn(`[Artifacts] Failed to move comments from ${oldRelPath} to ${newRelPath}:`, err.message);
    return { moved: false };
  }
}

async function removeCommentsForPath(projectPath, relPath) {
  try {
    await removeCommentsEntry(projectPath, relPath);
  } catch (err) {
    console.warn(`[Artifacts] Failed to remove comments for ${relPath}:`, err.message);
  }
}

async function moveAndUpdateSidecar(projectPath, oldRelPath, newRelPath, overrideArtifactType = null) {
  try {
    const oldSidecarRel = getSidecarPath(oldRelPath);
    const newSidecarRel = getSidecarPath(newRelPath);
    const oldSidecarPath = await safeJoin(projectPath, oldSidecarRel);
    const newSidecarPath = await safeJoin(projectPath, newSidecarRel);

    if (await pathExists(oldSidecarPath)) {
      await fs.mkdir(path.dirname(newSidecarPath), { recursive: true });
      if (oldSidecarPath !== newSidecarPath) {
        await fs.rename(oldSidecarPath, newSidecarPath);
      }
      const sidecarData = safeJsonParse(await fs.readFile(newSidecarPath, 'utf8'));
      if (sidecarData && typeof sidecarData === 'object' && !Array.isArray(sidecarData)) {
        sidecarData.id = newRelPath;
        sidecarData.resource = newRelPath;
        if (sidecarData.path) sidecarData.path = newRelPath;
        if (overrideArtifactType) sidecarData.artifactType = overrideArtifactType;
        sidecarData.updated = new Date().toISOString();
        await fs.writeFile(newSidecarPath, JSON.stringify(sidecarData, null, 2), 'utf8');
      }
    }
  } catch (err) {
    console.warn(`[Artifacts] Failed to move/update sidecar from ${oldRelPath} to ${newRelPath}:`, err.message);
  }
}

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || `artifact-${Date.now()}`;
}

async function getManifestPath(projectId) {
  const project = await getProjectById(projectId);
  const metadataDir = await safeJoin(project.path, '.metadata');
  await fs.mkdir(metadataDir, { recursive: true });
  return path.join(metadataDir, 'artifacts.json');
}

async function readManifest(projectId) {
  const manifestPath = await getManifestPath(projectId);
  try {
    const raw = await fs.readFile(manifestPath, 'utf8');
    if (!raw.trim()) {
      throw new Error('Empty manifest file');
    }
    const data = JSON.parse(raw);
    let changed = false;
    if (Array.isArray(data)) {
      for (const item of data) {
        if (item.artifactType === 'p_r_d') {
          item.artifactType = 'prd';
          changed = true;
        }
      }
    }
    return { artifacts: data, fromFile: true, changed };
  } catch (error) {
    if (error?.code === 'ENOENT' || error instanceof SyntaxError || error?.message?.includes('Empty manifest file')) {
      console.warn(`[artifacts] Manifest read for project ${projectId} (${error.message}), reconstructing from folders...`);
      // Reconstruct manifest by scanning folders recursively
      const project = await getProjectById(projectId);
      const canonicalProjectPath = await fs.realpath(project.path).catch(() => path.resolve(project.path));
      const artifacts = [];
      const visitedDirs = new Set();
      const seenRelPaths = new Set();
      for (const [type, folder] of Object.entries(TYPE_DIRS)) {
        // Scan for folder and its variants
        const possibleFolders = [folder, folder.toUpperCase(), folder.charAt(0).toUpperCase() + folder.slice(1)];
        // Add more common legacy variants
        if (type === 'prd') possibleFolders.push('PRDs', 'prd');
        if (type === 'initiative') possibleFolders.push('Initiatives', 'initiative');
        if (type === 'roadmap') possibleFolders.push('Roadmaps', 'roadmap');
        if (type === 'blog') possibleFolders.push('Blogs', 'blog');

        for (const f of possibleFolders) {
          try {
            const dir = await safeJoin(project.path, f);
            const stat = await fs.stat(dir);
            if (!stat.isDirectory()) continue;
            const realDir = await fs.realpath(dir).catch(() => path.resolve(dir));
            if (visitedDirs.has(realDir)) continue;
            visitedDirs.add(realDir);
            const relFiles = await walkMarkdownFiles(dir, canonicalProjectPath);
            for (const relPath of relFiles) {
              if (seenRelPaths.has(relPath)) continue;
              seenRelPaths.add(relPath);
              const stem = path.posix.parse(relPath).name;
              const now = new Date().toISOString();
              let fileContent = '';
              try {
                const fullFilePath = await safeJoin(project.path, relPath);
                fileContent = await fs.readFile(fullFilePath, 'utf8');
              } catch {}
              const defaultTitle = extractTitleFromMarkdown(fileContent, stem);
              let sidecarData = {};
              try {
                const jsonPath = await safeJoin(project.path, getSidecarPath(relPath));
                const parsed = JSON.parse(await fs.readFile(jsonPath, 'utf8'));
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                  const { content: _content, ...rest } = parsed;
                  sidecarData = rest;
                }
              } catch {}
              artifacts.push({
                ...sidecarData,
                id: relPath, // Use relPath as the ID
                artifactType: type,
                title: sidecarData.title || defaultTitle,
                projectId,
                path: relPath,
                created: sidecarData.created || now,
                updated: sidecarData.updated || now,
              });
            }
          } catch {}
        }
      }
      return { artifacts, fromFile: false };
    }
    throw error;
  }
}

async function writeManifest(projectId, artifacts) {
  const manifestPath = await getManifestPath(projectId);
  await writeFileAtomic(manifestPath, JSON.stringify(artifacts, null, 2));
}

export { getSidecarPath };

export async function writeArtifactSidecar(projectId, artifact) {
  const project = await getProjectById(projectId);
  const jsonPath = await safeJoin(project.path, getSidecarPath(artifact.path));
  const { content, ...metadata } = artifact;
  await fs.writeFile(jsonPath, JSON.stringify(metadata, null, 2), 'utf8');
}

function artifactIndexDebounceMs() {
  const raw = process.env.SILENT_LEARNER_INDEX_DEBOUNCE_MS;
  if (raw === undefined) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

async function recordArtifactKnowledgeEvent(projectId, eventType, artifact, details = {}) {
  try {
    await appendKnowledgeLog(projectId, eventType, { artifact, ...details });
  } catch (err) {
    console.warn(`[Artifacts] Failed to append knowledge log for ${eventType}:`, err?.message || err);
  }
  try {
    scheduleIndexRegeneration(projectId, { debounceMs: artifactIndexDebounceMs() });
  } catch (err) {
    console.warn(`[Artifacts] Failed to schedule index regeneration for ${eventType}:`, err?.message || err);
  }
}

async function getArtifactFilePath(projectId, artifactType, artifactId, { ensureDir = true } = {}) {
  if (typeof artifactId !== 'string' || !artifactId || artifactId.includes('\0')) {
    const err = new Error('Invalid artifactId');
    err.statusCode = 400;
    throw err;
  }
  const project = await getProjectById(projectId);
  // If artifactId is already a relative path (contains / and ends with .md case-insensitively)
  if (artifactId.includes('/') && artifactId.toLowerCase().endsWith('.md')) {
    const fullPath = await safeJoin(project.path, artifactId);
    if (ensureDir) {
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
    }
    return fullPath;
  }
  assertSafeId(artifactId, 'artifactId');
  // Legacy support for slug-only IDs or fallback
  const folder = getCanonicalDirForType(artifactType) || 'artifacts';
  const dir = await safeJoin(project.path, folder);
  if (ensureDir) {
    await fs.mkdir(dir, { recursive: true });
  }
  return await safeJoin(dir, `${artifactId}.md`);
}

export async function listArtifacts(projectId) {
  const { artifacts } = await readManifest(projectId);
  artifacts.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
  return artifacts;
}

async function isArtifactCandidateTaken(projectPath, artifacts, candidateRel) {
  const sidecarRel = getSidecarPath(candidateRel);
  if (
    artifacts.some((artifact) => {
      if (artifact.id === candidateRel || artifact.path === candidateRel) {
        return true;
      }
      const existingPath = artifact.path || artifact.id;
      if (!existingPath) return false;
      try {
        return getSidecarPath(existingPath) === sidecarRel;
      } catch {
        return false;
      }
    })
  ) {
    return true;
  }
  if (await pathExists(await safeJoin(projectPath, candidateRel))) {
    return true;
  }
  return await pathExists(await safeJoin(projectPath, sidecarRel));
}

async function createArtifactUnlocked(projectId, artifactType, title, subfolder = '') {
  const project = await getProjectById(projectId);
  const normType = artifactType === 'p_r_d' ? 'prd' : artifactType;
  const { artifacts } = await readManifest(projectId);
  const folder = getCanonicalDirForType(normType) || 'artifacts';
  const cleanSubfolder = normalizeArtifactSubfolder(subfolder);
  const dirRel = cleanSubfolder ? `${folder}/${cleanSubfolder}` : folder;
  await safeJoin(project.path, dirRel);

  const slug = slugify(title);

  let id = `${dirRel}/${slug}.md`;
  let i = 2;
  while (await isArtifactCandidateTaken(project.path, artifacts, id)) {
    id = `${dirRel}/${slug}-${i++}.md`;
  }
  const now = new Date().toISOString();
  const artifact = {
    id,
    artifactType: normType,
    title,
    content: `# ${title}\n`,
    projectId: projectId,
    sourceRefs: [],
    confidence: undefined,
    created: now,
    updated: now,
    metadata: {},
    path: id, // id is now the relPath
  };
  artifacts.push(artifact);
  await writeManifest(projectId, artifacts);
  await fs.writeFile(await getArtifactFilePath(projectId, normType, id), artifact.content, 'utf8');
  
  try {
    const sidecarData = await enrichImmediate(projectId, id);
    mergeSafeSidecarFields(artifact, sidecarData, true);
    if (sidecarData?.artifactType !== artifact.artifactType) {
      await writeArtifactSidecar(projectId, artifact);
    }
    await writeManifest(projectId, artifacts);
    queueEnrichment(projectId, id);
  } catch (err) {
    console.error('[Artifacts] Failed to run progressive enrichment on create:', err.message);
    await writeArtifactSidecar(projectId, artifact);
  }
  await recordArtifactKnowledgeEvent(projectId, 'create', artifact);
  
  return artifact;
}

export async function createArtifact(projectId, artifactType, title, subfolder = '') {
  return withManifestLock(projectId, () => createArtifactUnlocked(projectId, artifactType, title, subfolder));
}

export async function listArtifactFolders(projectId, artifactType = null) {
  const project = await getProjectById(projectId);
  const canonicalProjectPath = await fs.realpath(project.path).catch(() => path.resolve(project.path));

  let targetDirs;
  if (artifactType !== null && artifactType !== undefined && artifactType !== '') {
    const folder = getCanonicalDirForType(artifactType);
    if (!folder) {
      const err = new Error(`Invalid artifact_type: ${artifactType}`);
      err.statusCode = 400;
      throw err;
    }
    targetDirs = [folder];
  } else {
    targetDirs = Object.values(TYPE_DIRS);
  }

  const folders = new Set();

  async function walkDirs(currentDir, depthFromTypeRoot) {
    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.isSymbolicLink()) {
        continue;
      }
      if (!entry.isDirectory()) continue;
      const fullPath = path.join(currentDir, entry.name);
      const relPath = path.relative(canonicalProjectPath, fullPath).replace(/\\/g, '/');
      if (relPath && !relPath.startsWith('..') && !path.isAbsolute(relPath)) {
        if (depthFromTypeRoot >= 1) {
          folders.add(relPath);
        }
        await walkDirs(fullPath, depthFromTypeRoot + 1);
      }
    }
  }

  for (const typeFolder of targetDirs) {
    try {
      const dir = await safeJoin(project.path, typeFolder);
      const stat = await fs.stat(dir);
      if (stat.isDirectory()) {
        await walkDirs(dir, 1);
      }
    } catch {
      // Type directory may not exist yet
    }
  }

  return Array.from(folders).sort((a, b) => a.localeCompare(b));
}

export async function moveArtifact(projectId, artifactId, targetSubfolder = '') {
  if (typeof artifactId !== 'string' || !artifactId || artifactId.includes('\0')) {
    const err = new Error('Invalid artifactId');
    err.statusCode = 400;
    throw err;
  }

  return withManifestLock(projectId, async () => {
    const project = await getProjectById(projectId);
    const { artifacts } = await readManifest(projectId);
    const index = artifacts.findIndex((item) => item.id === artifactId || item.path === artifactId);
    if (index === -1) {
      const err = new Error(`Artifact not found: ${artifactId}`);
      err.statusCode = 404;
      throw err;
    }

    const artifact = artifacts[index];
    const rawType = artifact.artifactType === 'p_r_d' ? 'prd' : artifact.artifactType;
    const oldRelPath = normalizeRelativePath(artifact.path || artifact.id);
    const normType = getCanonicalDirForType(rawType) ? rawType : (getArtifactTypeForPath(oldRelPath) || rawType);
    const rootFolder = getCanonicalDirForType(normType) || 'artifacts';
    const cleanSubfolder = normalizeArtifactSubfolder(targetSubfolder);
    const baseName = path.posix.basename(oldRelPath);
    const newRelPath = cleanSubfolder ? `${rootFolder}/${cleanSubfolder}/${baseName}` : `${rootFolder}/${baseName}`;

    const sourcePath = await safeJoin(project.path, oldRelPath);
    const targetPath = await safeJoin(project.path, newRelPath);

    let sourceStat;
    try {
      sourceStat = await fs.lstat(sourcePath);
    } catch {
      const err = new Error(`Source artifact file not found: ${oldRelPath}`);
      err.statusCode = 404;
      throw err;
    }

    if (newRelPath === oldRelPath) {
      return artifact;
    }

    let isSameEntry = false;
    try {
      const targetStat = await fs.lstat(targetPath);
      if (await isSameDirectoryEntry(sourcePath, targetPath, sourceStat, targetStat)) {
        isSameEntry = true;
      } else {
        const err = new Error(`An artifact named "${baseName}" already exists in the destination folder`);
        err.statusCode = 409;
        throw err;
      }
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }

    if (!isSameEntry && artifacts.some((a) => a.id === newRelPath || a.path === newRelPath)) {
      const err = new Error(`An artifact named "${baseName}" already exists in the destination folder`);
      err.statusCode = 409;
      throw err;
    }

    const originalArtifacts = JSON.parse(JSON.stringify(artifacts));
    const oldSidecarPath = await safeJoin(project.path, getSidecarPath(oldRelPath));
    const newSidecarPath = await safeJoin(project.path, getSidecarPath(newRelPath));
    let originalSidecarRaw = null;
    if (await pathExists(oldSidecarPath)) {
      originalSidecarRaw = await fs.readFile(oldSidecarPath, 'utf8').catch(() => null);
    }

    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.rename(sourcePath, targetPath);

    const now = new Date().toISOString();
    const updatedArtifact = {
      ...artifact,
      id: newRelPath,
      path: newRelPath,
      ...(artifact.resource ? { resource: newRelPath } : {}),
      artifactType: normType,
      updated: now,
    };

    let manifestWritten = false;
    let sidecarMoved = false;
    let commentsMoveResult = { moved: false };
    try {
      artifacts[index] = updatedArtifact;
      await writeManifest(projectId, artifacts);
      manifestWritten = true;

      if (originalSidecarRaw !== null) {
        await fs.mkdir(path.dirname(newSidecarPath), { recursive: true });
        if (oldSidecarPath !== newSidecarPath) {
          await fs.rename(oldSidecarPath, newSidecarPath);
          sidecarMoved = true;
        }
        const sidecarData = safeJsonParse(originalSidecarRaw);
        if (sidecarData && typeof sidecarData === 'object' && !Array.isArray(sidecarData)) {
          sidecarData.id = newRelPath;
          sidecarData.resource = newRelPath;
          if (sidecarData.path) sidecarData.path = newRelPath;
          if (normType) sidecarData.artifactType = normType;
          sidecarData.updated = now;
          await writeFileAtomic(newSidecarPath, JSON.stringify(sidecarData, null, 2));
        }
      }

      commentsMoveResult = await moveCommentsEntry(project.path, oldRelPath, newRelPath);
    } catch (syncErr) {
      if (commentsMoveResult?.moved) {
        await fs.mkdir(path.dirname(commentsMoveResult.from), { recursive: true }).catch(() => {});
        await fs.rename(commentsMoveResult.to, commentsMoveResult.from).catch(() => {});
      }
      if (sidecarMoved && originalSidecarRaw !== null) {
        await fs.rename(newSidecarPath, oldSidecarPath).catch(() => {});
        await writeFileAtomic(oldSidecarPath, originalSidecarRaw).catch(() => {});
      } else if (originalSidecarRaw !== null && oldSidecarPath === newSidecarPath) {
        await writeFileAtomic(oldSidecarPath, originalSidecarRaw).catch(() => {});
      }
      if (manifestWritten) {
        await writeManifest(projectId, originalArtifacts).catch(() => {});
      }
      await fs.rename(targetPath, sourcePath).catch(() => {});
      throw syncErr;
    }

    await recordArtifactKnowledgeEvent(projectId, 'move', updatedArtifact, { from: oldRelPath, to: newRelPath });

    return updatedArtifact;
  });
}

export async function getArtifact(projectId, artifactId) {
  const { artifacts } = await readManifest(projectId);
  const artifact = artifacts.find((item) => item.id === artifactId);
  if (!artifact) {
    const error = new Error(`Artifact not found: ${artifactId}`);
    error.statusCode = 404;
    throw error;
  }
  return artifact;
}

async function saveArtifactUnlocked(artifact) {
  const normType = artifact.artifactType === 'p_r_d' ? 'prd' : artifact.artifactType;
  const { artifacts } = await readManifest(artifact.projectId);
  const index = artifacts.findIndex((item) => item.id === artifact.id);
  
  // Extract title from H1 if present to keep manifest in sync
  let title = artifact.title;
  if (artifact.content) {
    const match = artifact.content.match(/^#\s+(.+)$/m);
    if (match) {
      const extracted = match[1].trim();
      // Only update if it's not empty and different
      if (extracted && extracted !== title) {
        title = extracted;
      }
    }
  }

  const next = { ...artifact, artifactType: normType, title, updated: new Date().toISOString() };
  const targetFilePath = await getArtifactFilePath(artifact.projectId, normType, artifact.id);
  if (index >= 0) artifacts[index] = next;
  else artifacts.push(next);
  await writeManifest(artifact.projectId, artifacts);
  await fs.writeFile(targetFilePath, next.content || '', 'utf8');
  
  try {
    const sidecarData = await enrichImmediate(artifact.projectId, artifact.id);
    mergeSafeSidecarFields(next, sidecarData, true);
    if (sidecarData?.artifactType !== next.artifactType) {
      await writeArtifactSidecar(artifact.projectId, next);
    }
    await writeManifest(artifact.projectId, artifacts);
    queueEnrichment(artifact.projectId, artifact.id);
  } catch (err) {
    console.error('[Artifacts] Failed to run progressive enrichment on save:', err.message);
    await writeArtifactSidecar(artifact.projectId, next);
  }
  await recordArtifactKnowledgeEvent(artifact.projectId, 'update', next);
  return next;
}

export async function saveArtifact(artifact) {
  return withManifestLock(artifact.projectId, async () => {
    await saveArtifactUnlocked(artifact);
  });
}

export async function deleteArtifact(projectId, artifactId) {
  return withManifestLock(projectId, async () => {
    const { artifacts } = await readManifest(projectId);
    const artifact = artifacts.find((item) => item.id === artifactId);
    let targetFilePath = null;
    let jsonPath = null;
    let project = null;
    if (artifact) {
      project = await getProjectById(projectId);
      targetFilePath = await getArtifactFilePath(projectId, artifact.artifactType, artifact.id, { ensureDir: false });
      jsonPath = await safeJoin(project.path, getSidecarPath(artifact.path));
    }
    await writeManifest(projectId, artifacts.filter((item) => item.id !== artifactId));
    if (artifact) {
      await fs.rm(targetFilePath, { force: true });
      await fs.rm(jsonPath, { force: true });
      await removeCommentsForPath(project.path, artifact.path);
      await recordArtifactKnowledgeEvent(projectId, 'delete', artifact);
    } else {
      await recordArtifactKnowledgeEvent(projectId, 'delete', { id: artifactId, path: artifactId }, { message: 'artifact missing from manifest' });
    }
  });
}

export async function updateArtifactMetadata(projectId, artifactId, updates) {
  return withManifestLock(projectId, async () => {
    const { artifacts } = await readManifest(projectId);
    let index = artifacts.findIndex((item) => item.id === artifactId || item.path === artifactId);
    if (index === -1) {
      index = artifacts.findIndex((item) => path.parse(item.id).name === artifactId);
    }
    if (index === -1) {
      const error = new Error(`Artifact not found: ${artifactId}`);
      error.statusCode = 404;
      throw error;
    }
    
    // Only update fields that are actually provided (not undefined)
    const cleanUpdates = Object.fromEntries(
      Object.entries(updates).filter(([_, v]) => v !== undefined)
    );
    
    if (cleanUpdates.artifactType === 'p_r_d') {
      cleanUpdates.artifactType = 'prd';
    }
    
    artifacts[index] = { ...artifacts[index], ...cleanUpdates, updated: new Date().toISOString() };
    await writeManifest(projectId, artifacts);
    await writeArtifactSidecar(projectId, artifacts[index]);
    await recordArtifactKnowledgeEvent(projectId, 'update', artifacts[index], { message: 'metadata updated' });
  });
}

export async function importArtifact(projectId, artifactType, sourcePath, subfolder = '') {
    const project = await getProjectById(projectId);
    const normType = artifactType === 'p_r_d' ? 'prd' : artifactType;
    const folder = Object.prototype.hasOwnProperty.call(TYPE_DIRS, normType) ? TYPE_DIRS[normType] : 'artifacts';
    const cleanSubfolder = normalizeArtifactSubfolder(subfolder);
    const dirRel = cleanSubfolder ? `${folder}/${cleanSubfolder}` : folder;
    // Validate destination path before converting or writing anything
    await safeJoin(project.path, dirRel);

    const stagingDir = await fs.mkdtemp(path.join(os.tmpdir(), 'productos-artifact-import-'));
    const stagedFilePath = path.join(stagingDir, 'imported.md');

    try {
        // 1. Convert document into an isolated temporary staging file
        await FileService.importDocument(projectId, sourcePath, { targetPath: stagedFilePath });

        // 2. Read content to extract title
        const content = await fs.readFile(stagedFilePath, 'utf8');
        const titleLine = content.split('\n').find(l => l.startsWith('# '));
        const title = titleLine ? titleLine.replace('# ', '').trim() : path.parse(sourcePath).name;

        // 3. Create and populate artifact within a single manifest lock acquisition
        return await withManifestLock(projectId, async () => {
            const artifact = await createArtifactUnlocked(projectId, normType, title, cleanSubfolder);
            artifact.content = content;
            const savedArtifact = await saveArtifactUnlocked(artifact);
            await recordArtifactKnowledgeEvent(projectId, 'import', savedArtifact, { source: sourcePath });
            return savedArtifact;
        });
    } finally {
        await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
    }
}

export async function convertFileToArtifact(projectId, fileId, artifactType, subfolder = '') {
    return withManifestLock(projectId, async () => {
        const normType = artifactType === 'p_r_d' ? 'prd' : artifactType;
        const project = await getProjectById(projectId);
        const sourcePath = await safeJoin(project.path, fileId);
        
        try {
            await fs.access(sourcePath);
        } catch (e) {
            throw new Error(`Source file not found: ${fileId}`);
        }

        if (!fileId.toLowerCase().endsWith('.md')) {
            throw new Error('Only Markdown (.md) files are supported for conversion.');
        }

        const { artifacts } = await readManifest(projectId);
        const folder = getCanonicalDirForType(normType) || 'artifacts';
        const cleanSubfolder = normalizeArtifactSubfolder(subfolder);
        const dirRel = cleanSubfolder ? `${folder}/${cleanSubfolder}` : folder;
        await safeJoin(project.path, dirRel);
        const fileName = path.basename(fileId);
        
        let newId = `${dirRel}/${fileName}`;
        let i = 2;
        while (await isArtifactCandidateTaken(project.path, artifacts, newId)) {
            const stem = path.parse(fileName).name;
            const ext = path.parse(fileName).ext;
            newId = `${dirRel}/${stem}-${i++}${ext}`;
        }

        const targetPath = await safeJoin(project.path, newId);
        await fs.mkdir(path.dirname(targetPath), { recursive: true });

        await fs.rename(sourcePath, targetPath);

        // Move and update the sidecar if it exists
        try {
            const oldSidecarRel = getSidecarPath(fileId);
            const newSidecarRel = getSidecarPath(newId);
            const oldSidecarPath = await safeJoin(project.path, oldSidecarRel);
            const newSidecarPath = await safeJoin(project.path, newSidecarRel);
            
            let sidecarExists = false;
            try {
                await fs.access(oldSidecarPath);
                sidecarExists = true;
            } catch {}
            
            if (sidecarExists) {
                await fs.mkdir(path.dirname(newSidecarPath), { recursive: true });
                await fs.rename(oldSidecarPath, newSidecarPath);
                
                // Read and update the sidecar contents
                const sidecarData = JSON.parse(await fs.readFile(newSidecarPath, 'utf8'));
                sidecarData.id = newId;
                sidecarData.artifactType = normType;
                sidecarData.resource = newId;
                if (sidecarData.path) sidecarData.path = newId;
                sidecarData.updated = new Date().toISOString();
                
                await fs.writeFile(newSidecarPath, JSON.stringify(sidecarData, null, 2), 'utf8');
            }
        } catch (err) {
            console.warn(`[Artifacts] Failed to move/update sidecar on conversion:`, err.message);
        }

        await moveCommentsForPath(project.path, fileId, newId);

        let title = path.parse(fileName).name;
        let content = '';
        if (fileName.toLowerCase().endsWith('.md')) {
            try {
                content = await fs.readFile(targetPath, 'utf8');
                const titleLine = content.split('\n').find(l => l.startsWith('# '));
                if (titleLine) {
                    title = titleLine.replace('# ', '').trim();
                }
            } catch (e) {}
        }

        const now = new Date().toISOString();
        const artifact = {
            id: newId,
            artifactType: normType,
            title,
            content: content,
            projectId: projectId,
            sourceRefs: [],
            confidence: undefined,
            created: now,
            updated: now,
            metadata: {},
            path: newId,
        };
        
        artifacts.push(artifact);
        await writeManifest(projectId, artifacts);
        
        try {
            const sidecarData = await enrichImmediate(projectId, newId);
            mergeSafeSidecarFields(artifact, sidecarData, true);
            if (sidecarData?.artifactType !== artifact.artifactType) {
                await writeArtifactSidecar(projectId, artifact);
            }
            await writeManifest(projectId, artifacts);
            queueEnrichment(projectId, newId);
        } catch (err) {
            console.error('[Artifacts] Failed to run progressive enrichment on convert:', err.message);
            await writeArtifactSidecar(projectId, artifact);
        }
        await recordArtifactKnowledgeEvent(projectId, 'convert', artifact, { source: fileId });
        
        return artifact;
    });
}

export async function exportArtifact(projectId, artifactId, artifactType, targetPath, exportFormat) {
    const artifact = await getArtifact(projectId, artifactId);
    // Artifact path is already relative to project path
    await FileService.exportDocument(projectId, artifact.path, targetPath, exportFormat);
}

export async function migrateArtifacts(projectId) {
    // Basic migration: ensure manifest exists and matches files
    return await reconcileArtifacts(projectId);
}

async function removeMissingArtifactsFromManifest(projectPath, manifest) {
    let changed = false;
    let filtered = [];
    for (const a of manifest) {
        try {
            await fs.access(await safeJoin(projectPath, a.path));
            filtered.push(a);
        } catch {
            console.log(`[Artifacts] Removing missing artifact from manifest: ${a.id} (${a.path})`);
            changed = true;
        }
    }
    return { manifest: filtered, changed };
}

async function migrateLegacyArtifacts(projectPath, manifest) {
    let changed = false;
    const allFolders = await fs.readdir(projectPath).catch(() => []);

    async function migrateDirectoryContents(srcDir, destDir, srcRelPrefix, destRelPrefix) {
        await fs.mkdir(destDir, { recursive: true });
        const rawEntries = await fs.readdir(srcDir, { withFileTypes: true });
        // Process Markdown files before JSON sidecars so sidecars/comments migrate cleanly with their artifact
        const entries = [...rawEntries].sort((a, b) => {
            const aIsMd = a.name.toLowerCase().endsWith('.md') ? 0 : 1;
            const bIsMd = b.name.toLowerCase().endsWith('.md') ? 0 : 1;
            if (aIsMd !== bIsMd) return aIsMd - bIsMd;
            return a.name.localeCompare(b.name);
        });
        for (const entry of entries) {
            if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
            const srcPath = await safeJoin(srcDir, entry.name);
            const destPath = await safeJoin(destDir, entry.name);
            const oldRelPath = `${srcRelPrefix}/${entry.name}`;
            const newRelPath = `${destRelPrefix}/${entry.name}`;

            if (entry.isDirectory()) {
                await migrateDirectoryContents(srcPath, destPath, oldRelPath, newRelPath);
                await fs.rmdir(srcPath).catch(() => {});
                continue;
            }

            // Skip JSON sidecars that were already migrated alongside their Markdown artifact
            if (entry.name.toLowerCase().endsWith('.json') && !(await pathExists(srcPath))) {
                continue;
            }

            try {
                let renameSuccess = false;
                let movedFromLegacy = false;
                let destExists = await pathExists(destPath);

                if (destExists) {
                    console.log(`[Artifacts] Keeping existing canonical file ${newRelPath}; deduplicating manifest only`);
                    renameSuccess = true;
                } else {
                    try {
                        await fs.rename(srcPath, destPath);
                        console.log(`[Artifacts] Migrated legacy file ${oldRelPath} to ${newRelPath}`);
                        renameSuccess = true;
                        movedFromLegacy = true;
                    } catch {
                        const srcExists = await pathExists(srcPath);
                        destExists = await pathExists(destPath);
                        if (destExists && !srcExists) {
                            renameSuccess = true;
                            movedFromLegacy = true;
                        }
                    }
                }

                if (renameSuccess) {
                    if (movedFromLegacy && entry.name.toLowerCase().endsWith('.md')) {
                        const alignedType = getArtifactTypeForPath(newRelPath);
                        await moveAndUpdateSidecar(projectPath, oldRelPath, newRelPath, alignedType);
                        await moveCommentsForPath(projectPath, oldRelPath, newRelPath);
                    }
                    const oldIdx = manifest.findIndex(a => a.path === oldRelPath || a.id === oldRelPath);
                    if (oldIdx !== -1) {
                        const newIdx = manifest.findIndex(a => a.path === newRelPath || a.id === newRelPath);
                        if (newIdx !== -1) {
                            manifest[newIdx] = {
                                ...manifest[oldIdx],
                                ...manifest[newIdx],
                                id: newRelPath,
                                path: newRelPath
                            };
                            manifest.splice(oldIdx, 1);
                        } else if (movedFromLegacy) {
                            manifest[oldIdx].path = newRelPath;
                            manifest[oldIdx].id = newRelPath;
                        } else {
                            // Destination is a distinct existing canonical file with no manifest entry yet; drop stale legacy entry
                            manifest.splice(oldIdx, 1);
                        }
                        changed = true;
                    }
                }
            } catch (fileErr) {
                console.error(`[Artifacts] Failed to process legacy file ${oldRelPath}:`, fileErr);
            }
        }
    }

    for (const folderName of allFolders) {
        const canonicalFolder = normalizeArtifactFolder(folderName);
        if (!canonicalFolder || folderName === canonicalFolder) continue;

        try {
            const legacyDir = await safeJoin(projectPath, folderName);
            const canonicalDir = await safeJoin(projectPath, canonicalFolder);
            const stats = await fs.stat(legacyDir);
            if (!stats.isDirectory()) continue;

            await migrateDirectoryContents(legacyDir, canonicalDir, folderName, canonicalFolder);
            await fs.rmdir(legacyDir).catch(() => {});
        } catch (err) {}
    }
    return { manifest, changed };
}

async function discoverNewArtifacts(projectId, projectPath, manifest) {
    let changed = false;
    const canonicalProjectPath = await fs.realpath(projectPath).catch(() => path.resolve(projectPath));
    const activeFolders = await fs.readdir(projectPath).catch(() => []);
    for (const folderName of activeFolders) {
        const canonicalFolder = normalizeArtifactFolder(folderName);
        if (!canonicalFolder || folderName !== canonicalFolder) continue;

        const artifactType = Object.entries(TYPE_DIRS).find(([_, f]) => f === canonicalFolder)?.[0];
        if (!artifactType) continue;

        const dir = await safeJoin(projectPath, folderName);
        try {
            const stat = await fs.stat(dir);
            if (!stat.isDirectory()) continue;
            const relFiles = await walkMarkdownFiles(dir, canonicalProjectPath);
            for (const relPath of relFiles) {
                if (!manifest.some(a => a.path === relPath || a.id === relPath)) {
                    const stem = path.posix.parse(relPath).name;
                    let content = '';
                    try {
                        content = await fs.readFile(await safeJoin(projectPath, relPath), 'utf8');
                    } catch {}
                    const title = extractTitleFromMarkdown(content, stem);
                    console.log(`[Artifacts] Discovered new artifact file: ${relPath}`);
                    manifest.push({
                        id: relPath,
                        artifactType,
                        title,
                        projectId,
                        path: relPath,
                        created: new Date().toISOString(),
                        updated: new Date().toISOString(),
                    });
                    changed = true;
                }
            }
        } catch (err) {}
    }
    return { manifest, changed };
}

async function ensureArtifactSidecars(projectId, projectPath, manifest) {
    let changed = false;
    for (const artifact of manifest) {
        const jsonPath = await safeJoin(projectPath, getSidecarPath(artifact.path));
        let sidecarExists = false;
        let sidecarData = null;
        try {
            sidecarData = safeJsonParse(await fs.readFile(jsonPath, 'utf8'));
            sidecarExists = true;
        } catch {}

        if (!sidecarExists) {
            if (!(await pathExists(await safeJoin(projectPath, artifact.path)))) {
                continue;
            }
            console.log(`[Artifacts] Creating missing sidecar JSON for artifact: ${artifact.id}`);
            try {
                const enriched = await enrichImmediate(projectId, artifact.path);
                mergeSafeSidecarFields(artifact, enriched, true);
                if (enriched?.artifactType !== artifact.artifactType) {
                    await writeArtifactSidecar(projectId, artifact);
                }
                queueEnrichment(projectId, artifact.path);
                changed = true;
            } catch (err) {
                if (await pathExists(await safeJoin(projectPath, artifact.path))) {
                    await writeArtifactSidecar(projectId, artifact).catch(() => {});
                    changed = true;
                }
            }
        } else if (!sidecarData.silentLearner) {
            console.log(`[Artifacts] Sidecar missing silentLearner block, queuing enrichment: ${artifact.id}`);
            try {
                const enriched = await enrichImmediate(projectId, artifact.path);
                mergeSafeSidecarFields(artifact, enriched, true);
                queueEnrichment(projectId, artifact.path);
                changed = true;
            } catch (err) {}
        } else {
            // Merge existing sidecar details back to in-memory manifest item
            mergeSafeSidecarFields(artifact, sidecarData, true);
        }
    }
    return { manifest, changed };
}

export async function reconcileArtifacts(projectId) {
    return withManifestLock(projectId, async () => {
        const project = await getProjectById(projectId);
        let { artifacts: manifest, fromFile, changed: manifestChanged } = await readManifest(projectId);
        let changed = !fromFile || manifestChanged;

        const removeResult = await removeMissingArtifactsFromManifest(project.path, manifest);
        manifest = removeResult.manifest;
        changed = changed || removeResult.changed;

        const migrateResult = await migrateLegacyArtifacts(project.path, manifest);
        manifest = migrateResult.manifest;
        changed = changed || migrateResult.changed;

        const discoverResult = await discoverNewArtifacts(projectId, project.path, manifest);
        manifest = discoverResult.manifest;
        changed = changed || discoverResult.changed;

        const sidecarResult = await ensureArtifactSidecars(projectId, project.path, manifest);
        changed = changed || sidecarResult.changed;

        // Align logical artifactType with physical directory folders
        for (const artifact of manifest) {
            if (artifact.path && artifact.path.includes('/')) {
                const folder = artifact.path.split('/')[0];
                const canonicalFolder = normalizeArtifactFolder(folder);
                if (canonicalFolder) {
                    const correctType = Object.entries(TYPE_DIRS).find(([_, f]) => f === canonicalFolder)?.[0];
                    if (correctType && artifact.artifactType !== correctType) {
                        console.log(`[Artifacts] Realigning artifact type for ${artifact.id}: ${artifact.artifactType} -> ${correctType}`);
                        artifact.artifactType = correctType;
                        changed = true;
                        try {
                            await writeArtifactSidecar(projectId, artifact);
                        } catch (err) {
                            console.error(`[Artifacts] Failed to write aligned sidecar for ${artifact.id}:`, err.message);
                        }
                    }
                }
            }
        }

        if (changed) {
            await writeManifest(projectId, manifest);
            await recordArtifactKnowledgeEvent(projectId, 'reconcile', null, { count: manifest.length, message: 'artifact manifest reconciled' });
        }
        return manifest.length;
    });
}

export async function handleFileRename(projectId, oldName, newName) {
    return withManifestLock(projectId, async () => {
        const project = await getProjectById(projectId);
        const oldNorm = normalizeRelativePath(oldName);
        const newNorm = normalizeRelativePath(newName);
        const alignedType = getArtifactTypeForPath(newNorm);

        // Check if it exists in manifest
        const { artifacts } = await readManifest(projectId);
        const artifactIndex = artifacts.findIndex(a => a.id === oldNorm || a.path === oldNorm || a.id === oldName || a.path === oldName);
        
        if (artifactIndex !== -1) {
            const artifact = artifacts[artifactIndex];
            artifact.id = newNorm;
            artifact.path = newNorm;
            if (artifact.resource) artifact.resource = newNorm;
            if (alignedType) artifact.artifactType = alignedType;
            artifact.updated = new Date().toISOString();
            await writeManifest(projectId, artifacts);
        }

        // Rename sidecar & comments if present
        await moveAndUpdateSidecar(project.path, oldNorm, newNorm, alignedType);
        await moveCommentsForPath(project.path, oldNorm, newNorm);
    });
}

async function syncFolderRenameMetadata(projectId, project, oldPrefix, newPrefix, { strict = false } = {}) {
    const { artifacts } = await readManifest(projectId);
    const originalArtifacts = JSON.parse(JSON.stringify(artifacts));
    const now = new Date().toISOString();
    let changed = false;

    for (const artifact of artifacts) {
        const artPath = normalizeRelativePath(artifact.path || artifact.id);
        if (artPath === oldPrefix || artPath.startsWith(`${oldPrefix}/`)) {
            const suffix = artPath.slice(oldPrefix.length);
            const updatedPath = `${newPrefix}${suffix}`;
            const alignedType = getArtifactTypeForPath(updatedPath);
            artifact.id = updatedPath;
            artifact.path = updatedPath;
            if (artifact.resource) artifact.resource = updatedPath;
            if (alignedType) artifact.artifactType = alignedType;
            artifact.updated = now;
            changed = true;
        }
    }

    let manifestWritten = false;
    const modifiedSidecars = [];
    let commentResult = null;

    try {
        // Write manifest first so read-only/unwritable manifest fails before touching sidecars or comments
        if (changed) {
            await writeManifest(projectId, artifacts);
            manifestWritten = true;
        }

        const canonicalProjectPath = await fs.realpath(project.path).catch(() => path.resolve(project.path));
        const newDirFull = await safeJoin(project.path, newPrefix);
        let relFiles = [];
        if (await pathExists(newDirFull)) {
            relFiles = await walkAllFiles(newDirFull, canonicalProjectPath);
            const relMdFiles = relFiles.filter((rel) => rel.toLowerCase().endsWith('.md'));
            for (const relMdPath of relMdFiles) {
                const jsonPath = await safeJoin(project.path, getSidecarPath(relMdPath));
                if (await pathExists(jsonPath)) {
                    try {
                        const originalRaw = await fs.readFile(jsonPath, 'utf8');
                        const sidecarData = safeJsonParse(originalRaw);
                        if (sidecarData && typeof sidecarData === 'object' && !Array.isArray(sidecarData)) {
                            const alignedType = getArtifactTypeForPath(relMdPath);
                            sidecarData.id = relMdPath;
                            sidecarData.resource = relMdPath;
                            if (sidecarData.path) sidecarData.path = relMdPath;
                            if (alignedType) sidecarData.artifactType = alignedType;
                            sidecarData.updated = now;
                            // Register backup before replacing atomically so rollback restores original content on any subsequent failure
                            modifiedSidecars.push({ jsonPath, originalRaw });
                            await writeFileAtomic(jsonPath, JSON.stringify(sidecarData, null, 2));
                        }
                    } catch (err) {
                        if (strict) throw err;
                        console.warn(`[Artifacts] Failed to update sidecar for ${relMdPath}:`, err.message);
                    }
                }
            }
        }

        try {
            commentResult = await renameCommentsForFolder(project.path, oldPrefix, newPrefix, relFiles);
        } catch (err) {
            if (strict) throw err;
            console.warn(`[Artifacts] Failed to rename comments for folder ${oldPrefix}:`, err.message);
        }
    } catch (err) {
        if (commentResult?.actions?.length) {
            await rollbackCommentActions(commentResult.commentsDir, commentResult.actions);
        }
        for (let i = modifiedSidecars.length - 1; i >= 0; i--) {
            const { jsonPath, originalRaw } = modifiedSidecars[i];
            await writeFileAtomic(jsonPath, originalRaw).catch(() => {});
        }
        if (manifestWritten) {
            await writeManifest(projectId, originalArtifacts).catch(() => {});
        }
        throw err;
    }

    if (changed) {
        await recordArtifactKnowledgeEvent(projectId, 'rename-folder', null, {
            from: oldPrefix,
            to: newPrefix,
            message: `renamed folder ${oldPrefix} -> ${newPrefix}`,
        });
    }
}

export async function handleFolderRename(projectId, oldFolderPath, newFolderPath) {
    return withManifestLock(projectId, async () => {
        const project = await getProjectById(projectId);
        const oldPrefix = normalizeRelativePath(oldFolderPath);
        const newPrefix = normalizeRelativePath(newFolderPath);
        if (!oldPrefix || !newPrefix || oldPrefix === newPrefix) return;

        await syncFolderRenameMetadata(projectId, project, oldPrefix, newPrefix, { strict: false });
    });
}

export async function renameProjectFolder(projectId, oldFolderPath, newFolderPath) {
    const oldNorm = validateFolderPathInput(oldFolderPath);
    const newNorm = validateFolderPathInput(newFolderPath);
    if (!oldNorm || !newNorm) {
        const err = new Error('Invalid folder path');
        err.statusCode = 400;
        throw err;
    }
    if (isCanonicalArtifactRoot(oldNorm)) {
        const err = new Error('Cannot rename built-in artifact root folder');
        err.statusCode = 400;
        throw err;
    }
    const oldTop = oldNorm.split('/')[0];
    const newTop = newNorm.split('/')[0];
    const isArtFolder = isArtifactFolder(oldTop);
    if (oldNorm === newNorm) {
        return { oldPath: oldNorm, newPath: newNorm, isArtifactFolder: isArtFolder };
    }
    const isCaseInsensitiveFs = process.platform === 'darwin' || process.platform === 'win32';
    if (
        newNorm.startsWith(`${oldNorm}/`) ||
        (isCaseInsensitiveFs && newNorm.toLowerCase().startsWith(`${oldNorm.toLowerCase()}/`))
    ) {
        const err = new Error('Cannot move a folder into itself or one of its subfolders');
        err.statusCode = 400;
        throw err;
    }
    if (isArtFolder) {
        if (normalizeArtifactFolder(newTop) !== normalizeArtifactFolder(oldTop) || !newNorm.includes('/')) {
            const err = new Error('Artifact subfolders must stay inside their category folder');
            err.statusCode = 400;
            throw err;
        }
    }

    return withManifestLock(projectId, async () => {
        const project = await getProjectById(projectId);
        const source = await safeJoin(project.path, oldNorm);
        const target = await safeJoin(project.path, newNorm);

        let sourceStat;
        try {
            sourceStat = await fs.stat(source);
        } catch (err) {
            if (err?.code === 'ENOENT') {
                const notFound = new Error('Source folder not found');
                notFound.statusCode = 404;
                throw notFound;
            }
            throw err;
        }
        if (!sourceStat.isDirectory()) {
            const notDir = new Error('Source path is not a folder');
            notDir.statusCode = 400;
            throw notDir;
        }

        try {
            const targetStat = await fs.lstat(target);
            if (!(await isSameDirectoryEntry(source, target, sourceStat, targetStat))) {
                const conflict = new Error('Destination folder already exists');
                conflict.statusCode = 409;
                throw conflict;
            }
        } catch (err) {
            if (err?.code !== 'ENOENT') throw err;
        }

        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.rename(source, target);

        try {
            await syncFolderRenameMetadata(projectId, project, oldNorm, newNorm, { strict: true });
        } catch (syncErr) {
            await fs.rename(target, source).catch((rollbackErr) => {
                console.error('[Artifacts] Failed to roll back folder rename:', rollbackErr.message);
            });
            throw syncErr;
        }

        return { oldPath: oldNorm, newPath: newNorm, isArtifactFolder: isArtFolder };
    });
}

export async function handleFolderDelete(projectId, folderPath) {
    return withManifestLock(projectId, async () => {
        const project = await getProjectById(projectId);
        const prefix = normalizeRelativePath(folderPath);
        if (!prefix) return;

        const { artifacts } = await readManifest(projectId);
        const remaining = artifacts.filter((artifact) => {
            const artPath = normalizeRelativePath(artifact.path || artifact.id);
            return artPath !== prefix && !artPath.startsWith(`${prefix}/`);
        });

        if (remaining.length !== artifacts.length) {
            await writeManifest(projectId, remaining);
            await recordArtifactKnowledgeEvent(projectId, 'delete-folder', null, {
                folder: prefix,
                removedCount: artifacts.length - remaining.length,
                message: `deleted folder ${prefix}`,
            });
        }

        const deletedRelFiles = artifacts
            .map((a) => normalizeRelativePath(a.path || a.id))
            .filter((p) => p.startsWith(`${prefix}/`));

        try {
            await removeCommentsForFolder(project.path, prefix, deletedRelFiles);
        } catch (err) {
            console.warn(`[Artifacts] Failed to clean up comments for deleted folder ${prefix}:`, err.message);
        }
    });
}

export async function deleteProjectFolder(projectId, folderPath) {
    const folderNorm = validateFolderPathInput(folderPath);
    if (!folderNorm) {
        const err = new Error('Invalid folder_path');
        err.statusCode = 400;
        throw err;
    }
    if (isCanonicalArtifactRoot(folderNorm)) {
        const err = new Error('Cannot delete built-in artifact root folder');
        err.statusCode = 400;
        throw err;
    }
    const isArtFolder = isArtifactFolder(folderNorm.split('/')[0]);

    return withManifestLock(projectId, async () => {
        const project = await getProjectById(projectId);
        const canonicalRoot = await fs.realpath(project.path).catch(() => path.resolve(project.path));
        const target = await safeJoin(project.path, folderNorm);
        if (target === canonicalRoot) {
            const err = new Error('Cannot delete project root directory');
            err.statusCode = 400;
            throw err;
        }

        const { artifacts } = await readManifest(projectId);
        const originalArtifacts = JSON.parse(JSON.stringify(artifacts));
        const remaining = artifacts.filter((artifact) => {
            const artPath = normalizeRelativePath(artifact.path || artifact.id);
            return artPath !== folderNorm && !artPath.startsWith(`${folderNorm}/`);
        });

        let targetExists = false;
        let deletedRelFiles = [];
        try {
            const stat = await fs.lstat(target);
            targetExists = true;
            if (stat.isDirectory()) {
                deletedRelFiles = await walkAllFiles(target, canonicalRoot);
            } else {
                deletedRelFiles = [folderNorm];
            }
        } catch (err) {
            if (err?.code !== 'ENOENT') throw err;
        }

        // Also include manifest paths under this folder in case of legacy comments
        for (const a of artifacts) {
            const p = normalizeRelativePath(a.path || a.id);
            if (p.startsWith(`${folderNorm}/`) && !deletedRelFiles.includes(p)) {
                deletedRelFiles.push(p);
            }
        }

        // Stage the directory atomically on the same filesystem so rollback is instant if metadata sync fails
        let stagedTarget = null;
        if (targetExists) {
            stagedTarget = path.join(path.dirname(target), `.deleting-${randomUUID()}`);
            await fs.rename(target, stagedTarget);
        }

        // Phase 1 (reversible): stage comments and update manifest
        let stagedComments = null;
        let manifestWritten = false;
        try {
            stagedComments = await stageCommentsRemovalForFolder(project.path, folderNorm, deletedRelFiles);
            if (remaining.length !== artifacts.length) {
                await writeManifest(projectId, remaining);
                manifestWritten = true;
            }
        } catch (syncErr) {
            if (manifestWritten) {
                await writeManifest(projectId, originalArtifacts).catch(() => {});
            }
            if (stagedComments) {
                await restoreStagedCommentsRemoval(stagedComments);
            }
            if (stagedTarget) {
                await fs.rename(stagedTarget, target).catch((rollbackErr) => {
                    console.error('[Artifacts] Failed to roll back folder delete:', rollbackErr.message);
                });
            }
            throw syncErr;
        }

        // Phase 2 (committed): permanently remove staged data without rolling back the committed manifest
        await commitStagedCommentsRemoval(stagedComments);
        if (stagedTarget) {
            await fs.rm(stagedTarget, { recursive: true, force: true }).catch((cleanupErr) => {
                console.warn('[Artifacts] Failed post-commit cleanup of staged folder:', cleanupErr?.message || cleanupErr);
            });
        }

        if (remaining.length !== artifacts.length) {
            await recordArtifactKnowledgeEvent(projectId, 'delete-folder', null, {
                folder: folderNorm,
                removedCount: artifacts.length - remaining.length,
                message: `deleted folder ${folderNorm}`,
            });
        }

        return { folderPath: folderNorm, isArtifactFolder: isArtFolder };
    });
}

