import fs from 'node:fs/promises';
import path from 'node:path';
import { safeJoin } from './paths.mjs';
import { safeJsonParse } from './safe-json.mjs';

function normalizeCommentRelPath(relPath) {
  return String(relPath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
}

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function getCommentsDir(projectPath) {
  return safeJoin(projectPath, '.metadata', 'comments');
}

function splitValidatedSegments(relPath) {
  const norm = normalizeCommentRelPath(relPath);
  if (!norm || norm.includes('\0')) {
    const err = new Error('Invalid comment path');
    err.statusCode = 400;
    throw err;
  }
  const segments = norm.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      const err = new Error(`Invalid comment path segment: ${seg || '(empty)'}`);
      err.statusCode = 400;
      throw err;
    }
  }
  return { norm, segments };
}

export async function getCommentFilePath(projectPath, relPath) {
  const commentsDir = await getCommentsDir(projectPath);
  const { segments } = splitValidatedSegments(relPath);
  const last = segments[segments.length - 1];
  return safeJoin(commentsDir, ...segments.slice(0, -1), `${last}.json`);
}

export async function getLegacyCommentFilePath(projectPath, relPath) {
  const { norm } = splitValidatedSegments(relPath);
  if (!norm.includes('/')) {
    return null;
  }
  const commentsDir = await getCommentsDir(projectPath);
  return safeJoin(commentsDir, `${norm.replace(/\//g, '__')}.json`);
}

export async function isLegacyCommentKeyAmbiguous(projectPath, relPath, excludeRelPaths = new Set()) {
  const norm = normalizeCommentRelPath(relPath);
  if (!norm || !norm.includes('/')) return false;
  const flat = norm.replace(/\//g, '__');
  const parts = flat.split('__');
  if (parts.length <= 1) return false;
  if (parts.length > 12) return true;

  const excluded = new Set(Array.from(excludeRelPaths, normalizeCommentRelPath));
  const numSplits = parts.length - 1;
  const total = 1 << numSplits;

  for (let mask = 0; mask < total; mask++) {
    let candidate = parts[0];
    for (let i = 0; i < numSplits; i++) {
      candidate += ((mask & (1 << i)) ? '/' : '__') + parts[i + 1];
    }
    if (candidate === norm || excluded.has(candidate)) continue;
    try {
      const candidatePath = await safeJoin(projectPath, candidate);
      await fs.lstat(candidatePath);
      return true;
    } catch {
      // Does not exist or outside project root — ignore
    }
  }

  return false;
}

export async function pruneEmptyCommentDirs(commentsDir, startDir) {
  const resolvedRoot = path.resolve(commentsDir);
  let current = path.resolve(startDir);
  while (current !== resolvedRoot && current.startsWith(resolvedRoot + path.sep)) {
    try {
      const entries = await fs.readdir(current);
      if (entries.length > 0) break;
      await fs.rmdir(current);
      current = path.dirname(current);
    } catch {
      break;
    }
  }
}

export async function readCommentsForPath(projectPath, relPath) {
  const canonicalPath = await getCommentFilePath(projectPath, relPath);
  const legacyPath = await getLegacyCommentFilePath(projectPath, relPath);

  try {
    const raw = await fs.readFile(canonicalPath, 'utf8');
    return {
      comments: safeJsonParse(raw),
      exists: true,
      isLegacy: false,
      canonicalPath,
      legacyPath,
    };
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }

  if (legacyPath) {
    try {
      const raw = await fs.readFile(legacyPath, 'utf8');
      if (await isLegacyCommentKeyAmbiguous(projectPath, relPath)) {
        return {
          comments: null,
          exists: false,
          isLegacy: false,
          canonicalPath,
          legacyPath,
        };
      }
      return {
        comments: safeJsonParse(raw),
        exists: true,
        isLegacy: true,
        canonicalPath,
        legacyPath,
      };
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }
  }

  return {
    comments: null,
    exists: false,
    isLegacy: false,
    canonicalPath,
    legacyPath,
  };
}

export async function writeCommentsForPath(projectPath, relPath, comments) {
  const canonicalPath = await getCommentFilePath(projectPath, relPath);
  const legacyPath = await getLegacyCommentFilePath(projectPath, relPath);

  await fs.mkdir(path.dirname(canonicalPath), { recursive: true });
  await fs.writeFile(canonicalPath, JSON.stringify(comments, null, 2), 'utf8');

  if (legacyPath && (await pathExists(legacyPath))) {
    if (!(await isLegacyCommentKeyAmbiguous(projectPath, relPath))) {
      await fs.rm(legacyPath, { force: true }).catch(() => {});
    }
  }

  return canonicalPath;
}

export async function moveCommentsForPath(projectPath, oldRelPath, newRelPath) {
  const commentsDir = await getCommentsDir(projectPath);
  const oldCanonical = await getCommentFilePath(projectPath, oldRelPath);
  const newCanonical = await getCommentFilePath(projectPath, newRelPath);

  if (await pathExists(oldCanonical)) {
    if (oldCanonical !== newCanonical) {
      await fs.mkdir(path.dirname(newCanonical), { recursive: true });
      await fs.rename(oldCanonical, newCanonical);
      await pruneEmptyCommentDirs(commentsDir, path.dirname(oldCanonical));
      return { moved: true, from: oldCanonical, to: newCanonical, wasLegacy: false };
    }
    return { moved: false, from: oldCanonical, to: newCanonical, wasLegacy: false };
  }

  const oldLegacy = await getLegacyCommentFilePath(projectPath, oldRelPath);
  if (oldLegacy && (await pathExists(oldLegacy))) {
    const excluded = new Set([normalizeCommentRelPath(oldRelPath), normalizeCommentRelPath(newRelPath)]);
    if (!(await isLegacyCommentKeyAmbiguous(projectPath, oldRelPath, excluded))) {
      await fs.mkdir(path.dirname(newCanonical), { recursive: true });
      await fs.rename(oldLegacy, newCanonical);
      return { moved: true, from: oldLegacy, to: newCanonical, wasLegacy: true };
    }
  }

  return { moved: false, from: oldCanonical, to: newCanonical, wasLegacy: false };
}

export async function removeCommentsForPath(projectPath, relPath) {
  const commentsDir = await getCommentsDir(projectPath);
  const canonicalPath = await getCommentFilePath(projectPath, relPath);
  if (await pathExists(canonicalPath)) {
    await fs.rm(canonicalPath, { force: true });
    await pruneEmptyCommentDirs(commentsDir, path.dirname(canonicalPath));
  }

  const legacyPath = await getLegacyCommentFilePath(projectPath, relPath);
  if (legacyPath && (await pathExists(legacyPath))) {
    if (!(await isLegacyCommentKeyAmbiguous(projectPath, relPath))) {
      await fs.rm(legacyPath, { force: true });
    }
  }
}

async function isCaseOnlySameDir(oldDir, newDir) {
  if (oldDir.toLowerCase() !== newDir.toLowerCase()) return false;
  if (path.dirname(oldDir).toLowerCase() !== path.dirname(newDir).toLowerCase()) return false;
  try {
    const oldStat = await fs.lstat(oldDir);
    const newStat = await fs.lstat(newDir);
    if (oldStat.dev !== newStat.dev || oldStat.ino !== newStat.ino) return false;
    const oldBase = path.basename(oldDir);
    const newBase = path.basename(newDir);
    if (oldBase === newBase) return true;
    const parentEntries = await fs.readdir(path.dirname(oldDir));
    return !(parentEntries.includes(oldBase) && parentEntries.includes(newBase));
  } catch {
    return false;
  }
}

async function moveDirectoryTree(srcDir, dstDir, actions) {
  await fs.mkdir(dstDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      await moveDirectoryTree(srcPath, dstPath, actions);
    } else {
      await fs.mkdir(path.dirname(dstPath), { recursive: true });
      await fs.rename(srcPath, dstPath);
      actions.push({ from: srcPath, to: dstPath });
    }
  }
  await fs.rmdir(srcDir).catch(() => {});
}

export async function rollbackCommentActions(commentsDir, actions = []) {
  for (let i = actions.length - 1; i >= 0; i--) {
    const { from, to } = actions[i];
    try {
      if (await pathExists(to)) {
        await fs.mkdir(path.dirname(from), { recursive: true });
        await fs.rename(to, from);
        await pruneEmptyCommentDirs(commentsDir, path.dirname(to));
      }
    } catch {
      // Best-effort rollback
    }
  }
}

export async function renameCommentsForFolder(projectPath, oldFolderRel, newFolderRel, movedRelFiles = []) {
  const commentsDir = await getCommentsDir(projectPath);
  const actions = [];

  if (!(await pathExists(commentsDir))) {
    return { commentsDir, actions };
  }

  const { norm: oldNorm, segments: oldSegs } = splitValidatedSegments(oldFolderRel);
  const { norm: newNorm, segments: newSegs } = splitValidatedSegments(newFolderRel);
  if (oldNorm === newNorm) {
    return { commentsDir, actions };
  }

  const oldDir = await safeJoin(commentsDir, ...oldSegs);
  const newDir = await safeJoin(commentsDir, ...newSegs);

  let oldDirExists = false;
  try {
    const stat = await fs.lstat(oldDir);
    oldDirExists = stat.isDirectory();
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }

  if (oldDirExists) {
    const newDirExists = await pathExists(newDir);
    if (!newDirExists || (await isCaseOnlySameDir(oldDir, newDir))) {
      await fs.mkdir(path.dirname(newDir), { recursive: true });
      await fs.rename(oldDir, newDir);
      actions.push({ from: oldDir, to: newDir });
    } else {
      await moveDirectoryTree(oldDir, newDir, actions);
    }
    await pruneEmptyCommentDirs(commentsDir, path.dirname(oldDir));
  }

  // Migrate unambiguous legacy flat comment files belonging strictly to movedRelFiles
  const excludedSet = new Set();
  for (const rel of movedRelFiles) {
    const normNew = normalizeCommentRelPath(rel);
    if (normNew === newNorm || normNew.startsWith(`${newNorm}/`)) {
      excludedSet.add(normNew);
      excludedSet.add(`${oldNorm}${normNew.slice(newNorm.length)}`);
    }
  }

  for (const rel of movedRelFiles) {
    const normNew = normalizeCommentRelPath(rel);
    if (!normNew.startsWith(`${newNorm}/`)) continue;
    const normOld = `${oldNorm}${normNew.slice(newNorm.length)}`;

    const canonicalNew = await getCommentFilePath(projectPath, normNew);
    if (await pathExists(canonicalNew)) continue;

    const oldLegacy = await getLegacyCommentFilePath(projectPath, normOld);
    if (!oldLegacy || !(await pathExists(oldLegacy))) continue;

    if (await isLegacyCommentKeyAmbiguous(projectPath, normOld, excludedSet)) continue;

    await fs.mkdir(path.dirname(canonicalNew), { recursive: true });
    await fs.rename(oldLegacy, canonicalNew);
    actions.push({ from: oldLegacy, to: canonicalNew });
  }

  return { commentsDir, actions };
}

export async function removeCommentsForFolder(projectPath, folderRel, deletedRelFiles = []) {
  const commentsDir = await getCommentsDir(projectPath);
  if (!(await pathExists(commentsDir))) return;

  const { norm, segments } = splitValidatedSegments(folderRel);
  const folderCommentsDir = await safeJoin(commentsDir, ...segments);
  if (await pathExists(folderCommentsDir)) {
    await fs.rm(folderCommentsDir, { recursive: true, force: true });
    await pruneEmptyCommentDirs(commentsDir, path.dirname(folderCommentsDir));
  }

  const excludedSet = new Set(deletedRelFiles.map(normalizeCommentRelPath));
  excludedSet.add(norm);

  for (const rel of deletedRelFiles) {
    const normFile = normalizeCommentRelPath(rel);
    if (!normFile.startsWith(`${norm}/`)) continue;
    const legacyPath = await getLegacyCommentFilePath(projectPath, normFile);
    if (!legacyPath || !(await pathExists(legacyPath))) continue;
    if (!(await isLegacyCommentKeyAmbiguous(projectPath, normFile, excludedSet))) {
      await fs.rm(legacyPath, { force: true });
    }
  }
}

export { normalizeCommentRelPath, getCommentsDir };
