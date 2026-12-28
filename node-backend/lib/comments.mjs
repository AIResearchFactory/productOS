import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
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

async function fileExists(targetPath) {
  try {
    const stat = await fs.lstat(targetPath);
    return stat.isFile();
  } catch {
    return false;
  }
}

async function getCommentsDir(projectPath) {
  return safeJoin(projectPath, '.metadata', 'comments-v2');
}

async function getLegacyCommentsDir(projectPath) {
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

/**
 * Disjoint canonical encoding inside the versioned .metadata/comments-v2/ namespace:
 *   directory segments -> d_<segment>
 *   comment leaf files -> f_<filename>.json
 * Isolated from legacy flat/nested files in .metadata/comments/, and a comment file path
 * can never collide with a directory path for a nested artifact.
 */
export async function getCommentFilePath(projectPath, relPath) {
  const commentsDir = await getCommentsDir(projectPath);
  const { segments } = splitValidatedSegments(relPath);
  const dirSegs = segments.slice(0, -1).map((seg) => `d_${seg}`);
  const fileSeg = `f_${segments[segments.length - 1]}.json`;
  return safeJoin(commentsDir, ...dirSegs, fileSeg);
}

export async function getCommentFolderPath(projectPath, folderRel) {
  const commentsDir = await getCommentsDir(projectPath);
  const { segments } = splitValidatedSegments(folderRel);
  const dirSegs = segments.map((seg) => `d_${seg}`);
  return safeJoin(commentsDir, ...dirSegs);
}

export async function getLegacyFlatCommentFilePath(projectPath, relPath) {
  const { norm } = splitValidatedSegments(relPath);
  const legacyCommentsDir = await getLegacyCommentsDir(projectPath);
  return safeJoin(legacyCommentsDir, `${norm.replace(/\//g, '__')}.json`);
}

export async function getLegacyNestedCommentFilePath(projectPath, relPath) {
  const { norm, segments } = splitValidatedSegments(relPath);
  if (!norm.includes('/')) {
    return null;
  }
  const legacyCommentsDir = await getLegacyCommentsDir(projectPath);
  const last = segments[segments.length - 1];
  return safeJoin(legacyCommentsDir, ...segments.slice(0, -1), `${last}.json`);
}

// Keep previous export name working for any callers importing it
export { getLegacyFlatCommentFilePath as getLegacyCommentFilePath };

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
  const legacyNestedPath = await getLegacyNestedCommentFilePath(projectPath, relPath);
  const legacyFlatPath = await getLegacyFlatCommentFilePath(projectPath, relPath);

  try {
    const raw = await fs.readFile(canonicalPath, 'utf8');
    return {
      comments: safeJsonParse(raw),
      exists: true,
      isLegacy: false,
      canonicalPath,
      legacyPath: legacyFlatPath,
    };
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }

  if (legacyNestedPath && (await fileExists(legacyNestedPath))) {
    const raw = await fs.readFile(legacyNestedPath, 'utf8');
    return {
      comments: safeJsonParse(raw),
      exists: true,
      isLegacy: true,
      canonicalPath,
      legacyPath: legacyNestedPath,
    };
  }

  if (legacyFlatPath) {
    try {
      const raw = await fs.readFile(legacyFlatPath, 'utf8');
      if (await isLegacyCommentKeyAmbiguous(projectPath, relPath)) {
        return {
          comments: null,
          exists: false,
          isLegacy: false,
          canonicalPath,
          legacyPath: legacyFlatPath,
        };
      }
      return {
        comments: safeJsonParse(raw),
        exists: true,
        isLegacy: true,
        canonicalPath,
        legacyPath: legacyFlatPath,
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
    legacyPath: legacyFlatPath,
  };
}

export async function writeCommentsForPath(projectPath, relPath, comments) {
  const legacyCommentsDir = await getLegacyCommentsDir(projectPath);
  const canonicalPath = await getCommentFilePath(projectPath, relPath);
  const legacyNestedPath = await getLegacyNestedCommentFilePath(projectPath, relPath);
  const legacyFlatPath = await getLegacyFlatCommentFilePath(projectPath, relPath);

  await fs.mkdir(path.dirname(canonicalPath), { recursive: true });
  await fs.writeFile(canonicalPath, JSON.stringify(comments, null, 2), 'utf8');

  if (legacyNestedPath && (await fileExists(legacyNestedPath))) {
    await fs.rm(legacyNestedPath, { force: true }).catch(() => {});
    await pruneEmptyCommentDirs(legacyCommentsDir, path.dirname(legacyNestedPath));
  }

  if (legacyFlatPath && (await fileExists(legacyFlatPath))) {
    if (!(await isLegacyCommentKeyAmbiguous(projectPath, relPath))) {
      await fs.rm(legacyFlatPath, { force: true }).catch(() => {});
    }
  }

  return canonicalPath;
}

export async function moveCommentsForPath(projectPath, oldRelPath, newRelPath) {
  const commentsDir = await getCommentsDir(projectPath);
  const legacyCommentsDir = await getLegacyCommentsDir(projectPath);
  const oldCanonical = await getCommentFilePath(projectPath, oldRelPath);
  const newCanonical = await getCommentFilePath(projectPath, newRelPath);

  if (await fileExists(oldCanonical)) {
    if (oldCanonical !== newCanonical) {
      await fs.mkdir(path.dirname(newCanonical), { recursive: true });
      await fs.rename(oldCanonical, newCanonical);
      await pruneEmptyCommentDirs(commentsDir, path.dirname(oldCanonical));
      return { moved: true, from: oldCanonical, to: newCanonical, wasLegacy: false };
    }
    return { moved: false, from: oldCanonical, to: newCanonical, wasLegacy: false };
  }

  const oldLegacyNested = await getLegacyNestedCommentFilePath(projectPath, oldRelPath);
  if (oldLegacyNested && (await fileExists(oldLegacyNested))) {
    await fs.mkdir(path.dirname(newCanonical), { recursive: true });
    await fs.rename(oldLegacyNested, newCanonical);
    await pruneEmptyCommentDirs(legacyCommentsDir, path.dirname(oldLegacyNested));
    return { moved: true, from: oldLegacyNested, to: newCanonical, wasLegacy: true };
  }

  const oldLegacyFlat = await getLegacyFlatCommentFilePath(projectPath, oldRelPath);
  if (oldLegacyFlat && (await fileExists(oldLegacyFlat))) {
    const excluded = new Set([normalizeCommentRelPath(oldRelPath), normalizeCommentRelPath(newRelPath)]);
    if (!(await isLegacyCommentKeyAmbiguous(projectPath, oldRelPath, excluded))) {
      await fs.mkdir(path.dirname(newCanonical), { recursive: true });
      await fs.rename(oldLegacyFlat, newCanonical);
      return { moved: true, from: oldLegacyFlat, to: newCanonical, wasLegacy: true };
    }
  }

  return { moved: false, from: oldCanonical, to: newCanonical, wasLegacy: false };
}

export async function removeCommentsForPath(projectPath, relPath) {
  const commentsDir = await getCommentsDir(projectPath);
  const legacyCommentsDir = await getLegacyCommentsDir(projectPath);
  const canonicalPath = await getCommentFilePath(projectPath, relPath);
  if (await fileExists(canonicalPath)) {
    await fs.rm(canonicalPath, { force: true });
    await pruneEmptyCommentDirs(commentsDir, path.dirname(canonicalPath));
  }

  const legacyNestedPath = await getLegacyNestedCommentFilePath(projectPath, relPath);
  if (legacyNestedPath && (await fileExists(legacyNestedPath))) {
    await fs.rm(legacyNestedPath, { force: true });
    await pruneEmptyCommentDirs(legacyCommentsDir, path.dirname(legacyNestedPath));
  }

  const legacyFlatPath = await getLegacyFlatCommentFilePath(projectPath, relPath);
  if (legacyFlatPath && (await fileExists(legacyFlatPath))) {
    if (!(await isLegacyCommentKeyAmbiguous(projectPath, relPath))) {
      await fs.rm(legacyFlatPath, { force: true });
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
  const legacyCommentsDir = await getLegacyCommentsDir(projectPath);
  const actions = [];

  if (!(await pathExists(commentsDir)) && !(await pathExists(legacyCommentsDir))) {
    return { commentsDir, actions };
  }

  const { norm: oldNorm } = splitValidatedSegments(oldFolderRel);
  const { norm: newNorm } = splitValidatedSegments(newFolderRel);
  if (oldNorm === newNorm) {
    return { commentsDir, actions };
  }

  const oldDir = await getCommentFolderPath(projectPath, oldNorm);
  const newDir = await getCommentFolderPath(projectPath, newNorm);

  try {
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

    // Build exclusion set for unmoved files and count shared legacy flat keys among moved files
    const excludedSet = new Set();
    const movedLegacyKeyCounts = new Map();
    for (const rel of movedRelFiles) {
      const normNew = normalizeCommentRelPath(rel);
      if (normNew === newNorm || normNew.startsWith(`${newNorm}/`)) {
        const normOld = `${oldNorm}${normNew.slice(newNorm.length)}`;
        excludedSet.add(normNew);
        excludedSet.add(normOld);
        if (normNew.startsWith(`${newNorm}/`)) {
          const flatKey = normOld.replace(/\//g, '__');
          movedLegacyKeyCounts.set(flatKey, (movedLegacyKeyCounts.get(flatKey) ?? 0) + 1);
        }
      }
    }

    for (const rel of movedRelFiles) {
      const normNew = normalizeCommentRelPath(rel);
      if (!normNew.startsWith(`${newNorm}/`)) continue;
      const normOld = `${oldNorm}${normNew.slice(newNorm.length)}`;

      const canonicalNew = await getCommentFilePath(projectPath, normNew);
      if (await pathExists(canonicalNew)) continue;

      // Migrate legacy unprefixed nested comment file if present
      const oldLegacyNested = await getLegacyNestedCommentFilePath(projectPath, normOld);
      if (oldLegacyNested && (await fileExists(oldLegacyNested))) {
        await fs.mkdir(path.dirname(canonicalNew), { recursive: true });
        await fs.rename(oldLegacyNested, canonicalNew);
        actions.push({ from: oldLegacyNested, to: canonicalNew });
        await pruneEmptyCommentDirs(legacyCommentsDir, path.dirname(oldLegacyNested));
        continue;
      }

      // Migrate unambiguous legacy flat comment file if present and not shared by multiple moved artifacts
      const flatKey = normOld.replace(/\//g, '__');
      if ((movedLegacyKeyCounts.get(flatKey) ?? 0) > 1) continue;

      const oldLegacyFlat = await getLegacyFlatCommentFilePath(projectPath, normOld);
      if (!oldLegacyFlat || !(await fileExists(oldLegacyFlat))) continue;

      if (await isLegacyCommentKeyAmbiguous(projectPath, normOld, excludedSet)) continue;

      await fs.mkdir(path.dirname(canonicalNew), { recursive: true });
      await fs.rename(oldLegacyFlat, canonicalNew);
      actions.push({ from: oldLegacyFlat, to: canonicalNew });
    }

    return { commentsDir, actions };
  } catch (err) {
    // Reverse any completed comment moves before rethrowing so caller state stays consistent
    if (actions.length > 0) {
      await rollbackCommentActions(commentsDir, actions);
    }
    throw err;
  }
}

export async function stageCommentsRemovalForFolder(projectPath, folderRel, deletedRelFiles = []) {
  const commentsDir = await getCommentsDir(projectPath);
  const legacyCommentsDir = await getLegacyCommentsDir(projectPath);
  const staged = { commentsDir, legacyCommentsDir, entries: [] };
  if (!(await pathExists(commentsDir)) && !(await pathExists(legacyCommentsDir))) {
    return staged;
  }

  const { norm } = splitValidatedSegments(folderRel);
  try {
    const folderCommentsDir = await getCommentFolderPath(projectPath, norm);
    if (await pathExists(folderCommentsDir)) {
      const stagedDir = path.join(path.dirname(folderCommentsDir), `.deleting-comments-${randomUUID()}`);
      await fs.rename(folderCommentsDir, stagedDir);
      staged.entries.push({ originalPath: folderCommentsDir, stagedPath: stagedDir, pruneRoot: commentsDir });
    }

    const excludedSet = new Set(deletedRelFiles.map(normalizeCommentRelPath));
    excludedSet.add(norm);

    for (const rel of deletedRelFiles) {
      const normFile = normalizeCommentRelPath(rel);
      if (!normFile.startsWith(`${norm}/`)) continue;

      const legacyNestedPath = await getLegacyNestedCommentFilePath(projectPath, normFile);
      if (legacyNestedPath && (await fileExists(legacyNestedPath))) {
        const stagedNested = path.join(path.dirname(legacyNestedPath), `.deleting-legacy-nested-${randomUUID()}`);
        await fs.rename(legacyNestedPath, stagedNested);
        staged.entries.push({ originalPath: legacyNestedPath, stagedPath: stagedNested, pruneRoot: legacyCommentsDir });
      }

      const legacyFlatPath = await getLegacyFlatCommentFilePath(projectPath, normFile);
      if (!legacyFlatPath || !(await fileExists(legacyFlatPath))) continue;
      if (!(await isLegacyCommentKeyAmbiguous(projectPath, normFile, excludedSet))) {
        const stagedFlat = path.join(legacyCommentsDir, `.deleting-legacy-flat-${randomUUID()}`);
        await fs.rename(legacyFlatPath, stagedFlat);
        staged.entries.push({ originalPath: legacyFlatPath, stagedPath: stagedFlat, pruneRoot: legacyCommentsDir });
      }
    }

    return staged;
  } catch (err) {
    await restoreStagedCommentsRemoval(staged);
    throw err;
  }
}

export async function restoreStagedCommentsRemoval(staged) {
  if (!staged?.entries?.length) return;
  for (let i = staged.entries.length - 1; i >= 0; i--) {
    const { originalPath, stagedPath } = staged.entries[i];
    try {
      if (await pathExists(stagedPath)) {
        await fs.mkdir(path.dirname(originalPath), { recursive: true });
        await fs.rename(stagedPath, originalPath);
      }
    } catch {
      // Best-effort rollback
    }
  }
}

export async function commitStagedCommentsRemoval(staged) {
  if (!staged?.entries?.length) return;
  for (const { originalPath, stagedPath, pruneRoot } of staged.entries) {
    try {
      await fs.rm(stagedPath, { recursive: true, force: true });
      await pruneEmptyCommentDirs(pruneRoot || staged.commentsDir, path.dirname(originalPath));
    } catch (err) {
      console.warn(`[Comments] Failed post-commit cleanup of ${stagedPath}:`, err?.message || err);
    }
  }
}

export async function removeCommentsForFolder(projectPath, folderRel, deletedRelFiles = []) {
  const staged = await stageCommentsRemovalForFolder(projectPath, folderRel, deletedRelFiles);
  await commitStagedCommentsRemoval(staged);
}

export { normalizeCommentRelPath, getCommentsDir, getLegacyCommentsDir };
