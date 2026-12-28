import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  TYPE_DIRS,
  normalizeArtifactFolder,
  normalizeArtifactSubfolder,
  isCanonicalArtifactRoot,
  createArtifact,
  getArtifact,
  deleteArtifact,
  updateArtifactMetadata,
  listArtifactFolders,
  moveArtifact,
  saveArtifact,
  convertFileToArtifact,
  importArtifact,
  renameProjectFolder,
  deleteProjectFolder,
  validateFolderPathInput,
  reconcileArtifacts,
} from '../../../node-backend/lib/artifacts.mjs';
import { classifyFileType } from '../../../node-backend/lib/silent-learner/content-classifier.mjs';
import { enrichDeep, enrichRelational } from '../../../node-backend/lib/silent-learner/enrichment.mjs';
import {
  getCommentFilePath,
  getCommentFolderPath,
  readCommentsForPath,
  writeCommentsForPath,
  moveCommentsForPath,
  removeCommentsForPath,
  renameCommentsForFolder,
  removeCommentsForFolder,
} from '../../../node-backend/lib/comments.mjs';
import { watcherService } from '../../../node-backend/lib/watcher.mjs';
import { getProjectFiles } from '../../../node-backend/lib/projects.mjs';
import { getProjectArtifactTemplates } from '../../../node-backend/lib/project-settings.mjs';
import { clearEnrichmentQueue, drainEnrichmentQueue } from '../../../node-backend/lib/silent-learner/enrichment.mjs';
import { withManifestLock } from '../../../node-backend/lib/project-lock.mjs';
import { FileService } from '../../../node-backend/lib/files.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_PATH = path.resolve(__dirname, '../../../node-backend/server.mjs');

let tempRoot;
let tempProjectsDir;
let tempHomeDir;
let tempAppDataDir;
const projectId = 'test-proj-folders-blogs';
let projectPath;

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
  });
}

async function waitForHealth(port) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Server did not become healthy in time');
}

async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try { child.kill('SIGTERM'); } catch { resolve(); }
  });
}

beforeEach(async () => {
  tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'productos-art-folders-'));
  tempProjectsDir = path.join(tempRoot, 'projects');
  tempHomeDir = path.join(tempRoot, 'home');
  tempAppDataDir = path.join(tempRoot, 'appdata');
  await fs.mkdir(tempProjectsDir, { recursive: true });
  await fs.mkdir(tempHomeDir, { recursive: true });
  await fs.mkdir(tempAppDataDir, { recursive: true });

  process.env.PROJECTS_DIR = tempProjectsDir;
  process.env.HOME = tempHomeDir;
  process.env.APP_DATA_DIR = tempAppDataDir;

  projectPath = path.join(tempProjectsDir, projectId);
  await fs.mkdir(path.join(projectPath, '.metadata'), { recursive: true });
  await fs.writeFile(
    path.join(projectPath, '.metadata', 'project.json'),
    JSON.stringify({ id: projectId, name: 'Folders & Blogs Test' })
  );
});

afterEach(async () => {
  clearEnrichmentQueue();
  await drainEnrichmentQueue();
  await fs.rm(tempRoot, { recursive: true, force: true });
  delete process.env.PROJECTS_DIR;
  delete process.env.HOME;
  delete process.env.APP_DATA_DIR;
});

test('Blog artifact type: TYPE_DIRS, folder aliases, creation, templates, and Files exclusion', async () => {
  assert.strictEqual(TYPE_DIRS.blog, 'blogs');
  assert.strictEqual(normalizeArtifactFolder('blog'), 'blogs');
  assert.strictEqual(normalizeArtifactFolder('blogs'), 'blogs');
  assert.strictEqual(normalizeArtifactFolder('blog-post'), 'blogs');
  assert.strictEqual(normalizeArtifactFolder('blog_posts'), 'blogs');
  assert.strictEqual(isCanonicalArtifactRoot('blogs'), true);
  assert.strictEqual(isCanonicalArtifactRoot('blogs/2026'), false);

  const blog = await createArtifact(projectId, 'blog', 'Launching ProductOS 1.0', '2026/announcements');
  assert.strictEqual(blog.artifactType, 'blog');
  assert.strictEqual(blog.id, 'blogs/2026/announcements/launching-productos-1-0.md');
  assert.strictEqual(blog.path, 'blogs/2026/announcements/launching-productos-1-0.md');

  // Must not duplicate into Files tree (regression for 72ce3adb)
  await fs.writeFile(path.join(projectPath, 'notes.md'), '# Regular Note', 'utf8');
  const projectFiles = await getProjectFiles(projectId);
  assert.ok(projectFiles.includes('notes.md'));
  assert.ok(!projectFiles.some((f) => f.startsWith('blogs/') || f === 'blogs/'));

  // Custom .templates/blog.md must be loaded
  await fs.mkdir(path.join(projectPath, '.templates'), { recursive: true });
  await fs.writeFile(path.join(projectPath, '.templates', 'blog.md'), '# Custom Blog Template\n', 'utf8');
  const templates = await getProjectArtifactTemplates(projectId);
  assert.strictEqual(templates.blog, '# Custom Blog Template\n');
});

test('Nested artifact creation, collision avoidance on disk, and recursive reconciliation', async () => {
  // Unmanifested file on disk must not be overwritten
  await fs.mkdir(path.join(projectPath, 'prds', 'q3', 'mobile'), { recursive: true });
  await fs.writeFile(path.join(projectPath, 'prds', 'q3', 'mobile', 'checkout.md'), '# Existing Unmanifested\n', 'utf8');

  const created = await createArtifact(projectId, 'prd', 'Checkout', 'q3/mobile');
  assert.strictEqual(created.id, 'prds/q3/mobile/checkout-2.md');
  const existingContent = await fs.readFile(path.join(projectPath, 'prds', 'q3', 'mobile', 'checkout.md'), 'utf8');
  assert.strictEqual(existingContent, '# Existing Unmanifested\n');

  // Delete manifest and verify recursive reconstruction recovers both nested artifacts
  await fs.rm(path.join(projectPath, '.metadata', 'artifacts.json'), { force: true });
  const count = await reconcileArtifacts(projectId);
  assert.strictEqual(count, 2);

  const recovered1 = await getArtifact(projectId, 'prds/q3/mobile/checkout.md');
  assert.strictEqual(recovered1.title, 'Existing Unmanifested');
  assert.strictEqual(recovered1.artifactType, 'prd');
  const recovered2 = await getArtifact(projectId, 'prds/q3/mobile/checkout-2.md');
  assert.strictEqual(recovered2.title, 'Checkout');
});

test('Recursive legacy folder migration preserves existing canonical files', async () => {
  await fs.mkdir(path.join(projectPath, 'prd', 'q3'), { recursive: true });
  await fs.mkdir(path.join(projectPath, 'prds', 'q3'), { recursive: true });
  await fs.writeFile(path.join(projectPath, 'prd', 'q3', 'new-spec.md'), '# New Legacy Spec\n', 'utf8');
  await fs.writeFile(path.join(projectPath, 'prd', 'q3', 'shared.md'), '# Legacy Overwrite Attempt\n', 'utf8');
  await fs.writeFile(path.join(projectPath, 'prds', 'q3', 'shared.md'), '# Canonical Winner\n', 'utf8');

  await reconcileArtifacts(projectId);

  assert.strictEqual(
    await fs.readFile(path.join(projectPath, 'prds', 'q3', 'new-spec.md'), 'utf8'),
    '# New Legacy Spec\n'
  );
  assert.strictEqual(
    await fs.readFile(path.join(projectPath, 'prds', 'q3', 'shared.md'), 'utf8'),
    '# Canonical Winner\n'
  );
});

test('listArtifactFolders returns empty and populated subfolders and filters by type', async () => {
  await fs.mkdir(path.join(projectPath, 'prds', 'empty-q3', 'nested'), { recursive: true });
  await fs.mkdir(path.join(projectPath, 'blogs', '2026'), { recursive: true });
  await fs.mkdir(path.join(projectPath, 'prds', '.hidden-ignored'), { recursive: true });

  const allFolders = await listArtifactFolders(projectId);
  assert.deepStrictEqual(allFolders, [
    'blogs/2026',
    'prds/empty-q3',
    'prds/empty-q3/nested',
  ]);

  const prdFolders = await listArtifactFolders(projectId, 'prd');
  assert.deepStrictEqual(prdFolders, ['prds/empty-q3', 'prds/empty-q3/nested']);

  await assert.rejects(() => listArtifactFolders(projectId, 'not_a_real_type'), { statusCode: 400 });
});

test('moveArtifact moves file, sidecar, and comments while preserving metadata and guarding collisions', async () => {
  const art = await createArtifact(projectId, 'competitive_research', 'Rival Analysis');
  await updateArtifactMetadata(projectId, art.id, { confidence: 0.85, title: 'Rival Deep Dive' });

  // Attach comments file using canonical path-segment-preserving layout
  const oldCommentsFile = await getCommentFilePath(projectPath, art.id);
  await fs.mkdir(path.dirname(oldCommentsFile), { recursive: true });
  await fs.writeFile(oldCommentsFile, JSON.stringify([{ id: 'c1', text: 'Check pricing' }]), 'utf8');

  // Move root -> nested subfolder
  const moved1 = await moveArtifact(projectId, art.id, '2026/q3');
  assert.strictEqual(moved1.id, 'competitive-research/2026/q3/rival-analysis.md');
  assert.strictEqual(moved1.path, 'competitive-research/2026/q3/rival-analysis.md');
  assert.strictEqual(moved1.confidence, 0.85);
  assert.strictEqual(moved1.title, 'Rival Deep Dive');

  // Verify old sidecar & comments moved
  await assert.rejects(() => fs.access(oldCommentsFile));
  const newCommentsFile = await getCommentFilePath(projectPath, moved1.id);
  assert.ok(JSON.parse(await fs.readFile(newCommentsFile, 'utf8')).length === 1);

  const sidecar = JSON.parse(
    await fs.readFile(path.join(projectPath, 'competitive-research/2026/q3/rival-analysis.json'), 'utf8')
  );
  assert.strictEqual(sidecar.id, 'competitive-research/2026/q3/rival-analysis.md');

  // Collision guard: create same filename in root and attempt move back -> 409
  await createArtifact(projectId, 'competitive_research', 'Rival Analysis');
  await assert.rejects(() => moveArtifact(projectId, moved1.id, ''), { statusCode: 409 });

  // Move to another empty folder succeeds
  const moved2 = await moveArtifact(projectId, moved1.id, 'archive');
  assert.strictEqual(moved2.id, 'competitive-research/archive/rival-analysis.md');
});

test('Regression guards: duplicate stem lookup, deep type realignment, nested delete, convert subfolder, traversal', async () => {
  // 1. Duplicate filename stems across subfolders (regression for 657b59da)
  const q1 = await createArtifact(projectId, 'prd', 'Overview', 'q1');
  const q2 = await createArtifact(projectId, 'prd', 'Overview', 'q2');
  await updateArtifactMetadata(projectId, q2.id, { confidence: 0.9 });
  const loadedQ1 = await getArtifact(projectId, q1.id);
  const loadedQ2 = await getArtifact(projectId, q2.id);
  assert.strictEqual(loadedQ1.confidence, undefined);
  assert.strictEqual(loadedQ2.confidence, 0.9);

  // 2. Deeply nested artifact type realignment (regression for 7311a78a)
  await fs.mkdir(path.join(projectPath, 'presentations', '2026', 'q3'), { recursive: true });
  await fs.writeFile(path.join(projectPath, 'presentations', '2026', 'q3', 'deck.md'), '# Board Deck\n', 'utf8');
  await fs.writeFile(
    path.join(projectPath, '.metadata', 'artifacts.json'),
    JSON.stringify([
      {
        id: 'presentations/2026/q3/deck.md',
        artifactType: 'prd',
        title: 'Board Deck',
        projectId,
        path: 'presentations/2026/q3/deck.md',
      },
    ]),
    'utf8'
  );
  await reconcileArtifacts(projectId);
  const realigned = await getArtifact(projectId, 'presentations/2026/q3/deck.md');
  assert.strictEqual(realigned.artifactType, 'presentation');

  // 3. Nested delete removes sidecar and comments (regression for bca281bb)
  const q1Comments = await getCommentFilePath(projectPath, q1.id);
  await fs.mkdir(path.dirname(q1Comments), { recursive: true });
  await fs.writeFile(q1Comments, JSON.stringify([{ id: 'c-del', text: 'Delete me' }]), 'utf8');
  await deleteArtifact(projectId, q1.id);
  await assert.rejects(() => fs.access(path.join(projectPath, 'prds', 'q1', 'overview.json')));
  await assert.rejects(() => fs.access(q1Comments));

  // 4. convertFileToArtifact supports subfolder, moves comments, & rejects non-.md (regression for be9f1e21)
  await fs.writeFile(path.join(projectPath, 'draft.md'), '# Blog Draft\nHello world', 'utf8');
  const draftComments = path.join(projectPath, '.metadata', 'comments', 'draft.md.json');
  await fs.mkdir(path.dirname(draftComments), { recursive: true });
  await fs.writeFile(draftComments, JSON.stringify([{ id: 'c-conv', text: 'Keep comment' }]), 'utf8');
  const converted = await convertFileToArtifact(projectId, 'draft.md', 'blog', '2026');
  assert.strictEqual(converted.id, 'blogs/2026/draft.md');
  assert.strictEqual(converted.artifactType, 'blog');
  await assert.rejects(() => fs.access(draftComments));
  const convertedComments = await getCommentFilePath(projectPath, converted.id);
  assert.strictEqual(JSON.parse(await fs.readFile(convertedComments, 'utf8')).length, 1);

  // 4b. Subfolder named identically to canonical root (prds/prds) is preserved
  const nestedSameName = await createArtifact(projectId, 'prd', 'Meta PRD', 'prds');
  assert.strictEqual(nestedSameName.id, 'prds/prds/meta-prd.md');
  await fs.writeFile(path.join(projectPath, 'image.png'), 'binary', 'utf8');
  await assert.rejects(() => convertFileToArtifact(projectId, 'image.png', 'blog', '2026'), /only markdown/i);

  // 5. Traversal & unsafe subfolder validation
  for (const bad of ['../escape', 'q3/../../outside', '.metadata/secret', 'bad\0path', 'a/.hidden']) {
    assert.throws(() => normalizeArtifactSubfolder(bad, 'prds'), { statusCode: 400 });
    await assert.rejects(() => createArtifact(projectId, 'prd', 'Bad', bad), { statusCode: 400 });
  }
});

test('HTTP server endpoints handle artifact folders, moves, renames, deletes, and edge errors', async () => {
  const port = await getFreePort();
  const child = spawn(process.execPath, [SERVER_PATH], {
    env: {
      ...process.env,
      PRODUCTOS_NODE_SERVER_PORT: String(port),
      PRODUCTOS_BIND_HOST: '127.0.0.1',
      NODE_ENV: 'test',
      ALLOW_UNENCRYPTED_SECRETS_FOR_TESTS: 'true',
      HOME: tempHomeDir,
      APP_DATA_DIR: tempAppDataDir,
      PROJECTS_DIR: tempProjectsDir,
      SKILLS_DIR: path.join(tempRoot, 'skills'),
    },
    stdio: 'ignore',
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(port);

    // Create subfolder inside prds
    let res = await fetch(`${baseUrl}/api/folders/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project_id: projectId, folder_path: 'prds/q3-launch' }),
    });
    assert.strictEqual(res.status, 200);

    // Reject dot-folder creation
    res = await fetch(`${baseUrl}/api/folders/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project_id: projectId, folder_path: 'prds/.secret' }),
    });
    assert.strictEqual(res.status, 400);

    // List artifact folders includes empty folder
    res = await fetch(`${baseUrl}/api/artifacts/folders?project_id=${encodeURIComponent(projectId)}`);
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(await res.json(), ['prds/q3-launch']);

    // Create PRD at root and Blog in subfolder
    res = await fetch(`${baseUrl}/api/artifacts/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project_id: projectId, artifact_type: 'prd', title: 'Auth Spec' }),
    });
    assert.strictEqual(res.status, 200);
    const prdArt = await res.json();
    assert.strictEqual(prdArt.id, 'prds/auth-spec.md');

    res = await fetch(`${baseUrl}/api/artifacts/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project_id: projectId, artifact_type: 'blog', title: 'Release Notes', subfolder: '2026' }),
    });
    assert.strictEqual(res.status, 200);
    const blogArt = await res.json();
    assert.strictEqual(blogArt.id, 'blogs/2026/release-notes.md');

    // Add comment on prd before moving
    res = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(prdArt.id)}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ comments: [{ id: 'c1', text: 'Need NFRs', status: 'open' }] }),
    });
    assert.strictEqual(res.status, 200);

    // Reject non-string target_folder on move
    res = await fetch(`${baseUrl}/api/artifacts/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project_id: projectId, artifact_id: prdArt.id, target_folder: 123 }),
    });
    assert.strictEqual(res.status, 400);

    // Move PRD into prds/q3-launch
    res = await fetch(`${baseUrl}/api/artifacts/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project_id: projectId, artifact_id: prdArt.id, target_folder: 'q3-launch' }),
    });
    assert.strictEqual(res.status, 200);
    const movedArt = await res.json();
    assert.strictEqual(movedArt.id, 'prds/q3-launch/auth-spec.md');

    // Reject renaming canonical root folder
    res = await fetch(`${baseUrl}/api/folders/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project_id: projectId, old_path: 'prds', new_path: 'specs' }),
    });
    assert.strictEqual(res.status, 400);

    // Reject escaping category root on artifact subfolder rename
    res = await fetch(`${baseUrl}/api/folders/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project_id: projectId, old_path: 'prds/q3-launch', new_path: 'blogs/q3-launch' }),
    });
    assert.strictEqual(res.status, 400);

    // Reject moving folder into itself
    res = await fetch(`${baseUrl}/api/folders/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project_id: projectId, old_path: 'prds/q3-launch', new_path: 'prds/q3-launch/nested' }),
    });
    assert.strictEqual(res.status, 400);

    // Rename prds/q3-launch -> prds/q4-launch
    res = await fetch(`${baseUrl}/api/folders/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project_id: projectId, old_path: 'prds/q3-launch', new_path: 'prds/q4-launch' }),
    });
    assert.strictEqual(res.status, 200);

    // Case-only rename prds/q4-launch -> prds/Q4-Launch
    res = await fetch(`${baseUrl}/api/folders/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project_id: projectId, old_path: 'prds/q4-launch', new_path: 'prds/Q4-Launch' }),
    });
    assert.strictEqual(res.status, 200);

    // Verify artifact & comments followed the folder renames
    res = await fetch(`${baseUrl}/api/artifacts/get?project_id=${encodeURIComponent(projectId)}&artifact_type=prd&artifact_id=${encodeURIComponent('prds/Q4-Launch/auth-spec.md')}`);
    assert.strictEqual(res.status, 200);
    res = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent('prds/Q4-Launch/auth-spec.md')}/comments`);
    assert.strictEqual(res.status, 200);
    const comments = await res.json();
    assert.strictEqual(comments.length, 1);

    // Reject deleting canonical root folder
    res = await fetch(`${baseUrl}/api/folders/delete?project_id=${encodeURIComponent(projectId)}&folder_path=blogs`, {
      method: 'DELETE',
    });
    assert.strictEqual(res.status, 400);

    // Delete subfolder prds/Q4-Launch removes artifact from manifest
    res = await fetch(`${baseUrl}/api/folders/delete?project_id=${encodeURIComponent(projectId)}&folder_path=${encodeURIComponent('prds/Q4-Launch')}`, {
      method: 'DELETE',
    });
    assert.strictEqual(res.status, 200);

    res = await fetch(`${baseUrl}/api/artifacts/list?project_id=${encodeURIComponent(projectId)}`);
    assert.strictEqual(res.status, 200);
    const remaining = await res.json();
    assert.strictEqual(remaining.length, 1);
    assert.strictEqual(remaining[0].id, 'blogs/2026/release-notes.md');
  } finally {
    await stopChild(child);
  }
});

test('Major #1: importArtifact validates destination before writing and stages conversion outside project', async () => {
  const sourceVtt = path.join(tempRoot, 'meeting-notes.vtt');
  await fs.writeFile(sourceVtt, 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nAlice: Hello world\n', 'utf8');

  const existingRootFile = path.join(projectPath, 'meeting-notes.md');
  await fs.writeFile(existingRootFile, '# Existing Root Notes\n', 'utf8');

  // Invalid subfolder must fail without touching the existing root file
  await assert.rejects(
    () => importArtifact(projectId, 'blog', sourceVtt, '.hidden'),
    { statusCode: 400 }
  );
  assert.strictEqual(await fs.readFile(existingRootFile, 'utf8'), '# Existing Root Notes\n');

  // Valid import succeeds and still preserves existing root file
  const imported = await importArtifact(projectId, 'blog', sourceVtt, '2026/q3');
  assert.ok(imported.id.startsWith('blogs/2026/q3/'));
  assert.strictEqual(await fs.readFile(existingRootFile, 'utf8'), '# Existing Root Notes\n');
  assert.ok(imported.content.includes('Hello world'));
});

test('Major #2: unambiguous comment keys isolate sibling prefixes and exact __ vs / collisions', async () => {
  const artQ = await createArtifact(projectId, 'blog', 'Post', 'q');
  const artQDraft = await createArtifact(projectId, 'blog', 'Post', 'q__draft');
  const artQ1 = await createArtifact(projectId, 'blog', 'Post', 'q/1');
  const artQUnder1 = await createArtifact(projectId, 'blog', 'Post', 'q__1');

  await writeCommentsForPath(projectPath, artQ.id, [{ id: 'c-q', text: 'in q' }]);
  await writeCommentsForPath(projectPath, artQDraft.id, [{ id: 'c-qdraft', text: 'in q__draft' }]);
  await writeCommentsForPath(projectPath, artQ1.id, [{ id: 'c-q1', text: 'in q/1' }]);
  await writeCommentsForPath(projectPath, artQUnder1.id, [{ id: 'c-qunder1', text: 'in q__1' }]);

  // Rename blogs/q -> blogs/r must not affect blogs/q__draft or blogs/q__1
  await renameProjectFolder(projectId, 'blogs/q', 'blogs/r');

  assert.strictEqual((await readCommentsForPath(projectPath, 'blogs/r/post.md')).comments[0].id, 'c-q');
  assert.strictEqual((await readCommentsForPath(projectPath, 'blogs/r/1/post.md')).comments[0].id, 'c-q1');
  assert.strictEqual((await readCommentsForPath(projectPath, artQDraft.id)).comments[0].id, 'c-qdraft');
  assert.strictEqual((await readCommentsForPath(projectPath, artQUnder1.id)).comments[0].id, 'c-qunder1');

  // Delete blogs/r must not delete comments for blogs/q__draft or blogs/q__1
  await deleteProjectFolder(projectId, 'blogs/r');
  assert.strictEqual((await readCommentsForPath(projectPath, 'blogs/r/post.md')).exists, false);
  assert.strictEqual((await readCommentsForPath(projectPath, artQDraft.id)).comments[0].id, 'c-qdraft');
  assert.strictEqual((await readCommentsForPath(projectPath, artQUnder1.id)).comments[0].id, 'c-qunder1');

  // Legacy flat comment file is preserved on read and migrated on rename
  const legacyArt = await createArtifact(projectId, 'prd', 'Legacy Doc', 'alpha');
  const legacyCommentPath = path.join(projectPath, '.metadata', 'comments', 'prds__alpha__legacy-doc.md.json');
  await fs.mkdir(path.dirname(legacyCommentPath), { recursive: true });
  await fs.writeFile(legacyCommentPath, JSON.stringify([{ id: 'c-legacy', text: 'legacy note' }]), 'utf8');
  assert.strictEqual((await readCommentsForPath(projectPath, legacyArt.id)).comments[0].id, 'c-legacy');

  await renameProjectFolder(projectId, 'prds/alpha', 'prds/beta');
  assert.strictEqual((await readCommentsForPath(projectPath, 'prds/beta/legacy-doc.md')).comments[0].id, 'c-legacy');
  await assert.rejects(() => fs.access(legacyCommentPath));
});

test('Major #3 & #4: folder rename/delete hold manifest lock and roll back on metadata sync failure', async (t) => {
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    t.skip('Permission-based read-only test skipped when running as root');
    return;
  }

  const art = await createArtifact(projectId, 'prd', 'Spec', 'q3');
  const manifestPath = path.join(projectPath, '.metadata', 'artifacts.json');

  // Concurrent create + rename must never leave mismatched manifest/disk state
  await Promise.all([
    createArtifact(projectId, 'prd', 'Concurrent Spec', 'q3'),
    renameProjectFolder(projectId, 'prds/q3', 'prds/q4'),
  ]);
  const manifestAfterRace = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  for (const entry of manifestAfterRace) {
    await fs.access(path.join(projectPath, entry.path));
  }

  // Read-only .metadata dir: atomic manifest rename must fail, preserve previous manifest, clean up temp files, and roll back folder on disk
  const metadataDir = path.join(projectPath, '.metadata');
  const beforeRenameManifest = await fs.readFile(manifestPath, 'utf8');
  await fs.chmod(metadataDir, 0o555);
  try {
    await assert.rejects(() => renameProjectFolder(projectId, 'prds/q4', 'prds/q5'));
  } finally {
    await fs.chmod(metadataDir, 0o755);
  }
  assert.strictEqual(await fs.readFile(manifestPath, 'utf8'), beforeRenameManifest);
  assert.ok(!(await fs.readdir(metadataDir)).some((name) => name.startsWith('.artifacts.json.tmp-')));
  await fs.access(path.join(projectPath, 'prds/q4/spec.md'));
  await assert.rejects(() => fs.access(path.join(projectPath, 'prds/q5')));

  // Read-only .metadata dir: delete must fail, preserve previous manifest, clean up temp files, and roll back folder on disk
  const beforeDeleteManifest = await fs.readFile(manifestPath, 'utf8');
  await fs.chmod(metadataDir, 0o555);
  try {
    await assert.rejects(() => deleteProjectFolder(projectId, 'prds/q4'));
  } finally {
    await fs.chmod(metadataDir, 0o755);
  }
  assert.strictEqual(await fs.readFile(manifestPath, 'utf8'), beforeDeleteManifest);
  assert.ok(!(await fs.readdir(metadataDir)).some((name) => name.startsWith('.artifacts.json.tmp-')));
  await fs.access(path.join(projectPath, 'prds/q4/spec.md'));
  assert.ok(art.id);
});

test('Minor #4 & #18: reserved node_modules and leading/trailing segment whitespace rejected consistently', async () => {
  for (const bad of ['node_modules', '2026/node_modules', 'NODE_MODULES', ' q3', 'q3 ', '2026/ launch', '   ']) {
    assert.throws(() => normalizeArtifactSubfolder(bad), { statusCode: 400 });
    assert.strictEqual(validateFolderPathInput(`prds/${bad}`), null);
    await assert.rejects(() => createArtifact(projectId, 'prd', 'Bad Folder', bad), { statusCode: 400 });
  }
  assert.strictEqual(normalizeArtifactSubfolder('2026/launch'), '2026/launch');
  assert.strictEqual(normalizeArtifactSubfolder('q3 launch'), 'q3 launch');
  assert.strictEqual(validateFolderPathInput('prds/2026/launch'), 'prds/2026/launch');
});

test('Minor #5, #6, #7: uppercase .MD operations, multi-root reconstruction, and own-property type filter', async () => {
  // #5: Uppercase .MD artifact save and delete
  const upperPath = path.join(projectPath, 'blogs', '2026', 'Draft.MD');
  await fs.mkdir(path.dirname(upperPath), { recursive: true });
  await fs.writeFile(upperPath, '# Upper Draft\nOriginal body\n', 'utf8');
  await reconcileArtifacts(projectId);
  const upperArt = await getArtifact(projectId, 'blogs/2026/Draft.MD');
  assert.strictEqual(upperArt.id, 'blogs/2026/Draft.MD');
  await saveArtifact({ ...upperArt, content: '# Upper Draft\nUpdated body\n' });
  assert.strictEqual(await fs.readFile(upperPath, 'utf8'), '# Upper Draft\nUpdated body\n');
  await deleteArtifact(projectId, upperArt.id);
  await assert.rejects(() => fs.access(upperPath));

  // #6: Manifest reconstruction scans empty blogs/ AND legacy blog/2026/draft.md
  await fs.mkdir(path.join(projectPath, 'blogs'), { recursive: true });
  await fs.mkdir(path.join(projectPath, 'blog', '2026'), { recursive: true });
  await fs.writeFile(path.join(projectPath, 'blog', '2026', 'legacy-draft.md'), '# Legacy Draft\n', 'utf8');
  await fs.rm(path.join(projectPath, '.metadata', 'artifacts.json'), { force: true });
  const listAfterRebuild = await listArtifactFolders(projectId);
  assert.ok(Array.isArray(listAfterRebuild));
  // Calling reconcile should discover and migrate blog/2026/legacy-draft.md
  // First verify readManifest reconstruction (via listArtifacts/getArtifact) finds it before migration
  const recoveredLegacy = await getArtifact(projectId, 'blog/2026/legacy-draft.md');
  assert.strictEqual(recoveredLegacy.artifactType, 'blog');
  assert.strictEqual(recoveredLegacy.title, 'Legacy Draft');

  // #7: Inherited property 'constructor' rejected, 'p_r_d' still accepted
  await assert.rejects(() => listArtifactFolders(projectId, 'constructor'), { statusCode: 400 });
  await assert.rejects(() => listArtifactFolders(projectId, 'toString'), { statusCode: 400 });
  assert.ok(Array.isArray(await listArtifactFolders(projectId, 'p_r_d')));
});

test('Minor #8, #9, #10, #11: missing no-op move, hard-link 409, enrichment lock after move, and move rollback', async (t) => {
  // #8: Missing source returns 404 even when target subfolder is unchanged
  const ghost = await createArtifact(projectId, 'blog', 'Ghost Post', 'q1');
  await fs.rm(path.join(projectPath, ghost.path));
  await assert.rejects(() => moveArtifact(projectId, ghost.id, 'q1'), { statusCode: 404 });

  // #9: Hard link sharing inode at destination must return 409
  const orig = await createArtifact(projectId, 'blog', 'Hardlink Post', 'src');
  const destDir = path.join(projectPath, 'blogs', 'dst');
  await fs.mkdir(destDir, { recursive: true });
  await fs.link(path.join(projectPath, orig.path), path.join(destDir, 'hardlink-post.md'));
  await assert.rejects(() => moveArtifact(projectId, orig.id, 'dst'), { statusCode: 409 });

  // #10: enrichDeep/enrichRelational do not recreate old sidecar after file moved
  const movedOrig = await moveArtifact(projectId, orig.id, 'moved');
  const staleSidecar = {
    id: orig.id,
    resource: orig.id,
    path: orig.id,
    title: 'Hardlink Post',
    artifactType: 'blog',
    silentLearner: { relatedConcepts: ['launch'] },
  };
  const deepRes = await enrichDeep(projectId, orig.id, staleSidecar).catch(() => null);
  const relRes = await enrichRelational(projectId, orig.id, staleSidecar);
  assert.strictEqual(deepRes, null);
  assert.strictEqual(relRes, null);
  await assert.rejects(() => fs.access(path.join(projectPath, 'blogs/src/hardlink-post.json')));
  assert.strictEqual(movedOrig.id, 'blogs/moved/hardlink-post.md');

  // #11: moveArtifact rolls back file/sidecar/comments when manifest is read-only and retry succeeds
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    t.skip('Permission-based read-only test skipped when running as root');
    return;
  }
  const oldComments = await getCommentFilePath(projectPath, movedOrig.id);
  await fs.mkdir(path.dirname(oldComments), { recursive: true });
  await fs.writeFile(oldComments, JSON.stringify([{ id: 'c-rb', text: 'rollback me' }]), 'utf8');
  const manifestPath = path.join(projectPath, '.metadata', 'artifacts.json');
  const metadataDir = path.join(projectPath, '.metadata');
  const beforeMoveManifest = await fs.readFile(manifestPath, 'utf8');
  await fs.chmod(metadataDir, 0o555);
  try {
    await assert.rejects(() => moveArtifact(projectId, movedOrig.id, 'final'));
  } finally {
    await fs.chmod(metadataDir, 0o755);
  }
  assert.strictEqual(await fs.readFile(manifestPath, 'utf8'), beforeMoveManifest);
  assert.ok(!(await fs.readdir(metadataDir)).some((name) => name.startsWith('.artifacts.json.tmp-')));
  await fs.access(path.join(projectPath, movedOrig.path));
  await assert.rejects(() => fs.access(path.join(projectPath, 'blogs/final/hardlink-post.md')));
  assert.strictEqual((await readCommentsForPath(projectPath, movedOrig.id)).comments[0].id, 'c-rb');

  // Retry with original ID succeeds cleanly after write permission restored
  const retried = await moveArtifact(projectId, movedOrig.id, 'final');
  assert.strictEqual(retried.id, 'blogs/final/hardlink-post.md');
  assert.strictEqual((await readCommentsForPath(projectPath, retried.id)).comments[0].id, 'c-rb');
});

test('Minor #13 & #15: legacy migration sidecar/comment handling and classifier directory priority', async () => {
  // #13a: Unique legacy file migrates sidecar identity and comments
  const legacyDir = path.join(projectPath, 'blog', '2026');
  await fs.mkdir(legacyDir, { recursive: true });
  await fs.writeFile(path.join(legacyDir, 'migrated.md'), '# Migrated Post\n', 'utf8');
  await fs.writeFile(
    path.join(legacyDir, 'migrated.json'),
    JSON.stringify({ id: 'blog/2026/migrated.md', resource: 'blog/2026/migrated.md', title: 'Migrated Post', artifactType: 'blog' }),
    'utf8'
  );
  await writeCommentsForPath(projectPath, 'blog/2026/migrated.md', [{ id: 'c-mig', text: 'Follow me' }]);

  // #13b: Conflicting legacy file must NOT overwrite distinct canonical sidecar/comments
  const canonicalDir = path.join(projectPath, 'blogs', '2026');
  await fs.mkdir(canonicalDir, { recursive: true });
  await fs.writeFile(path.join(legacyDir, 'conflict.md'), '# Legacy Conflict\n', 'utf8');
  await fs.writeFile(path.join(legacyDir, 'conflict.json'), JSON.stringify({ id: 'blog/2026/conflict.md', title: 'Legacy Conflict' }), 'utf8');
  await writeCommentsForPath(projectPath, 'blog/2026/conflict.md', [{ id: 'c-old', text: 'Old comment' }]);
  await fs.writeFile(path.join(canonicalDir, 'conflict.md'), '# Canonical Winner\n', 'utf8');
  await fs.writeFile(path.join(canonicalDir, 'conflict.json'), JSON.stringify({ id: 'blogs/2026/conflict.md', resource: 'blogs/2026/conflict.md', title: 'Canonical Winner', artifactType: 'blog' }), 'utf8');
  await writeCommentsForPath(projectPath, 'blogs/2026/conflict.md', [{ id: 'c-canon', text: 'Keep canonical' }]);

  await reconcileArtifacts(projectId);

  const migratedSidecar = JSON.parse(await fs.readFile(path.join(canonicalDir, 'migrated.json'), 'utf8'));
  assert.strictEqual(migratedSidecar.id, 'blogs/2026/migrated.md');
  assert.strictEqual(migratedSidecar.resource, 'blogs/2026/migrated.md');
  assert.strictEqual((await readCommentsForPath(projectPath, 'blogs/2026/migrated.md')).comments[0].id, 'c-mig');

  const conflictSidecar = JSON.parse(await fs.readFile(path.join(canonicalDir, 'conflict.json'), 'utf8'));
  assert.strictEqual(conflictSidecar.title, 'Canonical Winner');
  assert.strictEqual((await readCommentsForPath(projectPath, 'blogs/2026/conflict.md')).comments[0].id, 'c-canon');

  // #15: Canonical directory takes priority over filename heuristics
  assert.strictEqual(classifyFileType('blogs/2026/prd-retro.md'), 'blog');
  assert.strictEqual(classifyFileType('prd-v2.md'), 'prd');
});

test('Disjoint comment paths, shared legacy key guard, and rename/delete comment rollback', async (t) => {
  // 1. Disjoint file vs directory encoding: blogs/post.md and blogs/post.md.json/reply.md coexist cleanly
  await fs.mkdir(path.join(projectPath, 'blogs', 'post.md.json'), { recursive: true });
  await fs.writeFile(path.join(projectPath, 'blogs', 'post.md'), '# Post\n', 'utf8');
  await fs.writeFile(path.join(projectPath, 'blogs', 'post.md.json', 'reply.md'), '# Reply\n', 'utf8');
  await writeCommentsForPath(projectPath, 'blogs/post.md', [{ id: 'c-file', text: 'on file' }]);
  await writeCommentsForPath(projectPath, 'blogs/post.md.json/reply.md', [{ id: 'c-nested', text: 'on nested' }]);
  assert.strictEqual((await readCommentsForPath(projectPath, 'blogs/post.md')).comments[0].id, 'c-file');
  assert.strictEqual((await readCommentsForPath(projectPath, 'blogs/post.md.json/reply.md')).comments[0].id, 'c-nested');

  // Legacy unprefixed nested comment file is still readable and migrated cleanly on write
  const legacyNestedPath = path.join(projectPath, '.metadata', 'comments', 'blogs', 'legacy-nested.md.json');
  await fs.mkdir(path.dirname(legacyNestedPath), { recursive: true });
  await fs.writeFile(legacyNestedPath, JSON.stringify([{ id: 'c-ln', text: 'legacy nested' }]), 'utf8');
  assert.strictEqual((await readCommentsForPath(projectPath, 'blogs/legacy-nested.md')).comments[0].id, 'c-ln');
  await writeCommentsForPath(projectPath, 'blogs/legacy-nested.md', [{ id: 'c-ln2', text: 'updated' }]);
  await assert.rejects(() => fs.access(legacyNestedPath));
  assert.strictEqual((await readCommentsForPath(projectPath, 'blogs/legacy-nested.md')).comments[0].id, 'c-ln2');

  // 2. Shared legacy flat key among multiple moved artifacts is NOT arbitrarily assigned during folder rename
  const parentA = await createArtifact(projectId, 'blog', 'Post', 'parent/q/1');
  const parentB = await createArtifact(projectId, 'blog', 'Post', 'parent/q__1');
  const sharedLegacy = path.join(projectPath, '.metadata', 'comments', 'blogs__parent__q__1__post.md.json');
  await fs.mkdir(path.dirname(sharedLegacy), { recursive: true });
  await fs.writeFile(sharedLegacy, JSON.stringify([{ id: 'c-shared', text: 'ambiguous' }]), 'utf8');
  await renameProjectFolder(projectId, 'blogs/parent', 'blogs/moved-parent');
  assert.strictEqual((await readCommentsForPath(projectPath, 'blogs/moved-parent/q/1/post.md')).exists, false);
  assert.strictEqual((await readCommentsForPath(projectPath, 'blogs/moved-parent/q__1/post.md')).exists, false);
  await fs.access(sharedLegacy);
  assert.ok(parentA.id && parentB.id);

  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    t.skip('Permission-based rollback tests skipped when running as root');
    return;
  }

  // 3. renameCommentsForFolder rolls back canonical comment move when legacy migration throws
  const rbArt = await createArtifact(projectId, 'blog', 'Rollback Doc', 'rb-old');
  await writeCommentsForPath(projectPath, rbArt.id, [{ id: 'c-rb-canon', text: 'must survive' }]);
  const rbLegacy = path.join(projectPath, '.metadata', 'comments', 'blogs__rb-old__legacy-only.md.json');
  await fs.mkdir(path.dirname(rbLegacy), { recursive: true });
  await fs.writeFile(rbLegacy, JSON.stringify([{ id: 'c-rb-leg', text: 'legacy' }]), 'utf8');
  const commentsRoot = path.join(projectPath, '.metadata', 'comments');
  const blogsCommentDir = await getCommentFolderPath(projectPath, 'blogs');
  await fs.chmod(blogsCommentDir, 0o755);
  await fs.chmod(commentsRoot, 0o555);
  try {
    await assert.rejects(() =>
      renameCommentsForFolder(projectPath, 'blogs/rb-old', 'blogs/rb-new', [
        'blogs/rb-new/rollback-doc.md',
        'blogs/rb-new/legacy-only.md',
      ])
    );
  } finally {
    await fs.chmod(commentsRoot, 0o755);
  }
  assert.strictEqual((await readCommentsForPath(projectPath, rbArt.id)).comments[0].id, 'c-rb-canon');

  // 4. deleteProjectFolder preserves & restores canonical comments if manifest write fails
  const manifestPath = path.join(projectPath, '.metadata', 'artifacts.json');
  const metadataDir = path.join(projectPath, '.metadata');
  const beforeDeleteManifest = await fs.readFile(manifestPath, 'utf8');
  await fs.chmod(metadataDir, 0o555);
  try {
    await assert.rejects(() => deleteProjectFolder(projectId, 'blogs/rb-old'));
  } finally {
    await fs.chmod(metadataDir, 0o755);
  }
  assert.strictEqual(await fs.readFile(manifestPath, 'utf8'), beforeDeleteManifest);
  assert.ok(!(await fs.readdir(metadataDir)).some((name) => name.startsWith('.artifacts.json.tmp-')));
  assert.strictEqual((await readCommentsForPath(projectPath, rbArt.id)).comments[0].id, 'c-rb-canon');

  // 5. Post-commit fs.rm failure does NOT roll back committed manifest/folder
  const rmArt = await createArtifact(projectId, 'blog', 'Post Commit', 'pc-del/sub');
  const pcSubDir = path.join(projectPath, 'blogs', 'pc-del', 'sub');
  await fs.chmod(pcSubDir, 0o555);
  try {
    // deleteProjectFolder commits staging + manifest update even if descendant fs.rm fails
    await deleteProjectFolder(projectId, 'blogs/pc-del');
  } finally {
    await fs.chmod(pcSubDir, 0o755).catch(() => {});
    const blogsEntries = await fs.readdir(path.join(projectPath, 'blogs')).catch(() => []);
    for (const name of blogsEntries) {
      if (name.startsWith('.deleting-')) {
        await fs.chmod(path.join(projectPath, 'blogs', name, 'sub'), 0o755).catch(() => {});
      }
    }
  }
  await assert.rejects(() => getArtifact(projectId, rmArt.id), { statusCode: 404 });
});

test('Review fixes: sidecar collision checks preserve nested folders and existing sidecars', async () => {
  // Occupied sidecar file without matching .md must force next candidate name in createArtifact
  const blogsDir = path.join(projectPath, 'blogs');
  await fs.mkdir(blogsDir, { recursive: true });
  const existingSidecar = path.join(blogsDir, 'post.json');
  await fs.writeFile(existingSidecar, JSON.stringify({ note: 'keep-me' }), 'utf8');

  const post = await createArtifact(projectId, 'blog', 'Post');
  assert.strictEqual(post.id, 'blogs/post-2.md');
  assert.deepStrictEqual(JSON.parse(await fs.readFile(existingSidecar, 'utf8')), { note: 'keep-me' });

  // Occupied sidecar directory path without matching .md must also force next candidate name
  await fs.mkdir(path.join(blogsDir, 'dir-post.json'), { recursive: true });
  const dirPost = await createArtifact(projectId, 'blog', 'Dir Post');
  assert.strictEqual(dirPost.id, 'blogs/dir-post-2.md');

  // Ordinary nested folder with the same stem must NOT be treated as a collision
  await fs.mkdir(path.join(blogsDir, 'nested-name'), { recursive: true });
  await fs.writeFile(path.join(blogsDir, 'nested-name', 'child.md'), '# Child\n', 'utf8');
  const nestedStemArt = await createArtifact(projectId, 'blog', 'Nested Name');
  assert.strictEqual(nestedStemArt.id, 'blogs/nested-name.md');

  // Occupied sidecar in target subfolder must force next candidate name in convertFileToArtifact
  const blogs2026 = path.join(blogsDir, '2026');
  await fs.mkdir(blogs2026, { recursive: true });
  const existingDraftSidecar = path.join(blogs2026, 'draft.json');
  await fs.writeFile(existingDraftSidecar, JSON.stringify({ preserve: true }), 'utf8');
  await fs.writeFile(path.join(projectPath, 'draft.md'), '# Draft Body\n', 'utf8');

  const converted = await convertFileToArtifact(projectId, 'draft.md', 'blog', '2026');
  assert.strictEqual(converted.id, 'blogs/2026/draft-2.md');
  assert.deepStrictEqual(JSON.parse(await fs.readFile(existingDraftSidecar, 'utf8')), { preserve: true });
});

test('Review fixes: atomic writeManifest preserves previous manifest on create/save failure', async (t) => {
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    t.skip('Permission-based read-only test skipped when running as root');
    return;
  }

  const art = await createArtifact(projectId, 'blog', 'Stable Post');
  const metadataDir = path.join(projectPath, '.metadata');
  const manifestPath = path.join(metadataDir, 'artifacts.json');
  const originalManifest = await fs.readFile(manifestPath, 'utf8');

  await fs.chmod(metadataDir, 0o555);
  try {
    await assert.rejects(() => createArtifact(projectId, 'blog', 'Blocked Create'));
    await assert.rejects(() => saveArtifact({ ...art, content: '# Stable Post\nBlocked update\n' }));
  } finally {
    await fs.chmod(metadataDir, 0o755);
  }

  assert.strictEqual(await fs.readFile(manifestPath, 'utf8'), originalManifest);
  assert.ok(!(await fs.readdir(metadataDir)).some((name) => name.startsWith('.artifacts.json.tmp-')));
});

test('Review fixes: importArtifact holds one manifest lock so folder rename cannot split create and save', async () => {
  await fs.mkdir(path.join(projectPath, 'blogs', 'q3'), { recursive: true });
  const sourceVtt = path.join(tempRoot, 'meeting-atomic.vtt');
  await fs.writeFile(
    sourceVtt,
    'WEBVTT\n\n00:00:00.000 --> 00:00:03.000\nAlice: Full imported meeting transcript\n',
    'utf8'
  );

  let releaseBarrier;
  const barrierPromise = new Promise((resolve) => {
    releaseBarrier = resolve;
  });
  let markConverted;
  const convertedPromise = new Promise((resolve) => {
    markConverted = resolve;
  });
  let markLockHeld;
  const lockHeldPromise = new Promise((resolve) => {
    markLockHeld = resolve;
  });

  const holderPromise = withManifestLock(projectId, async () => {
    markLockHeld();
    await barrierPromise;
  });
  await lockHeldPromise;

  const origImportDocument = FileService.importDocument;
  FileService.importDocument = async (...args) => {
    const res = await origImportDocument.apply(FileService, args);
    markConverted();
    return res;
  };

  let importPromise;
  let renamePromise;
  try {
    importPromise = importArtifact(projectId, 'blog', sourceVtt, 'q3');
    await convertedPromise;
    await new Promise((resolve) => setTimeout(resolve, 50));
    renamePromise = renameProjectFolder(projectId, 'blogs/q3', 'blogs/q4');
    releaseBarrier();
    await Promise.all([holderPromise, importPromise, renamePromise]);
  } finally {
    FileService.importDocument = origImportDocument;
    releaseBarrier?.();
  }

  const imported = await importPromise;
  const fileName = path.posix.basename(imported.id);
  const renamedRel = `blogs/q4/${fileName}`;

  await assert.rejects(() => fs.access(path.join(projectPath, 'blogs', 'q3')));
  const renamedContent = await fs.readFile(path.join(projectPath, renamedRel), 'utf8');
  assert.ok(renamedContent.includes('Full imported meeting transcript'));

  const manifest = JSON.parse(await fs.readFile(path.join(projectPath, '.metadata', 'artifacts.json'), 'utf8'));
  assert.strictEqual(manifest.filter((item) => item.path.startsWith('blogs/q3/')).length, 0);
  const renamedEntry = manifest.find((item) => item.path === renamedRel);
  assert.ok(renamedEntry, 'Manifest should contain renamed imported artifact');

  const renamedSidecar = JSON.parse(
    await fs.readFile(path.join(projectPath, renamedRel.replace(/\.md$/, '.json')), 'utf8')
  );
  assert.strictEqual(renamedSidecar.id, renamedRel);
  assert.strictEqual(renamedSidecar.resource, renamedRel);
});

test('Review fixes: canonical v2 comment storage is isolated from legacy namespaces', async () => {
  // 1. Root collision: notes.md canonical storage vs f_notes.md legacy-flat key
  const notesPath = path.join(projectPath, 'notes.md');
  const fNotesPath = path.join(projectPath, 'f_notes.md');
  await fs.writeFile(notesPath, 'notes anchor content', 'utf8');
  await fs.writeFile(fNotesPath, 'completely unrelated file content', 'utf8');

  const notesCanonical = await writeCommentsForPath(projectPath, 'notes.md', [
    { id: 'c-notes', text: 'Keep me', anchorText: 'notes anchor', status: 'open' },
  ]);
  assert.ok(notesCanonical.includes(`${path.sep}.metadata${path.sep}comments-v2${path.sep}`));

  assert.strictEqual((await readCommentsForPath(projectPath, 'f_notes.md')).exists, false);

  // Watcher editing f_notes.md must NOT resolve or delete notes.md's comments
  await watcherService.handleFileEvent('change', projectId, fNotesPath);
  const notesAfterWatcher = await readCommentsForPath(projectPath, 'notes.md');
  assert.strictEqual(notesAfterWatcher.exists, true);
  assert.strictEqual(notesAfterWatcher.comments[0].id, 'c-notes');
  assert.strictEqual(notesAfterWatcher.comments[0].status, 'open');
  assert.strictEqual((await readCommentsForPath(projectPath, 'f_notes.md')).exists, false);

  // Save, move, and remove on f_notes.md must NOT affect notes.md's canonical comments
  await writeCommentsForPath(projectPath, 'f_notes.md', [{ id: 'c-fnotes', text: 'Own comment' }]);
  assert.strictEqual((await readCommentsForPath(projectPath, 'notes.md')).comments[0].id, 'c-notes');
  assert.strictEqual((await readCommentsForPath(projectPath, 'f_notes.md')).comments[0].id, 'c-fnotes');

  await moveCommentsForPath(projectPath, 'f_notes.md', 'moved/f_notes.md');
  assert.strictEqual((await readCommentsForPath(projectPath, 'notes.md')).comments[0].id, 'c-notes');
  assert.strictEqual((await readCommentsForPath(projectPath, 'moved/f_notes.md')).comments[0].id, 'c-fnotes');

  await removeCommentsForPath(projectPath, 'moved/f_notes.md');
  assert.strictEqual((await readCommentsForPath(projectPath, 'notes.md')).comments[0].id, 'c-notes');
  assert.strictEqual((await readCommentsForPath(projectPath, 'moved/f_notes.md')).exists, false);

  // 2. Nested collision: blogs/post.md canonical storage vs d_blogs/f_post.md legacy-nested key
  const blogPostPath = path.join(projectPath, 'blogs', 'post.md');
  const aliasNestedPath = path.join(projectPath, 'd_blogs', 'f_post.md');
  await fs.mkdir(path.dirname(blogPostPath), { recursive: true });
  await fs.mkdir(path.dirname(aliasNestedPath), { recursive: true });
  await fs.writeFile(blogPostPath, 'blog anchor content', 'utf8');
  await fs.writeFile(aliasNestedPath, 'different nested file', 'utf8');

  await writeCommentsForPath(projectPath, 'blogs/post.md', [
    { id: 'c-blog', text: 'Blog comment', anchorText: 'blog anchor', status: 'open' },
  ]);

  assert.strictEqual((await readCommentsForPath(projectPath, 'd_blogs/f_post.md')).exists, false);

  await watcherService.handleFileEvent('change', projectId, aliasNestedPath);
  const blogAfterWatcher = await readCommentsForPath(projectPath, 'blogs/post.md');
  assert.strictEqual(blogAfterWatcher.exists, true);
  assert.strictEqual(blogAfterWatcher.comments[0].id, 'c-blog');
  assert.strictEqual(blogAfterWatcher.comments[0].status, 'open');

  await renameCommentsForFolder(projectPath, 'd_blogs', 'd_blogs_renamed', ['d_blogs_renamed/f_post.md']);
  assert.strictEqual((await readCommentsForPath(projectPath, 'blogs/post.md')).comments[0].id, 'c-blog');
  assert.strictEqual((await readCommentsForPath(projectPath, 'd_blogs_renamed/f_post.md')).exists, false);

  await removeCommentsForFolder(projectPath, 'd_blogs_renamed', ['d_blogs_renamed/f_post.md']);
  assert.strictEqual((await readCommentsForPath(projectPath, 'blogs/post.md')).comments[0].id, 'c-blog');
});

test('Review fixes: legacy-only comment store migrates and deletes before comments-v2 exists', async () => {
  const legacyDir = path.join(projectPath, '.metadata', 'comments');
  const v2Dir = path.join(projectPath, '.metadata', 'comments-v2');
  await fs.mkdir(legacyDir, { recursive: true });
  await assert.rejects(() => fs.access(v2Dir));

  const legacyFlat = path.join(legacyDir, 'blogs__old__doc.md.json');
  await fs.writeFile(legacyFlat, JSON.stringify([{ id: 'c-leg-only', text: 'Legacy only' }]), 'utf8');

  await renameCommentsForFolder(projectPath, 'blogs/old', 'blogs/new', ['blogs/new/doc.md']);
  await assert.rejects(() => fs.access(legacyFlat));
  const migrated = await readCommentsForPath(projectPath, 'blogs/new/doc.md');
  assert.strictEqual(migrated.exists, true);
  assert.strictEqual(migrated.comments[0].id, 'c-leg-only');

  // Legacy-only removal also works when comments-v2 does not exist
  await fs.rm(v2Dir, { recursive: true, force: true });
  const legacyFlatDel = path.join(legacyDir, 'blogs__del__doc.md.json');
  await fs.writeFile(legacyFlatDel, JSON.stringify([{ id: 'c-leg-del', text: 'Delete me' }]), 'utf8');
  await removeCommentsForFolder(projectPath, 'blogs/del', ['blogs/del/doc.md']);
  await assert.rejects(() => fs.access(legacyFlatDel));
});

test('Review fixes: enrichRelational rereads latest sidecar under lock before merging sourceRefs', async (t) => {
  // Use a dedicated projectId so sidecarScanCache (5s TTL keyed by projectId) from earlier tests doesn't mask these files
  const relProjectId = 'test-proj-enrich-reread';
  const relProjectPath = path.join(tempProjectsDir, relProjectId);
  await fs.mkdir(path.join(relProjectPath, '.metadata'), { recursive: true });
  await fs.writeFile(
    path.join(relProjectPath, '.metadata', 'project.json'),
    JSON.stringify({ id: relProjectId, name: 'Enrich Reread Test' })
  );

  const artA = await createArtifact(relProjectId, 'blog', 'Launch Plan');
  const artB = await createArtifact(relProjectId, 'blog', 'Launch Retrospective');
  clearEnrichmentQueue();
  await drainEnrichmentQueue();

  const sidecarAPath = path.join(relProjectPath, artA.id.replace(/\.md$/, '.json'));
  const sidecarBPath = path.join(relProjectPath, artB.id.replace(/\.md$/, '.json'));

  const sidecarA = JSON.parse(await fs.readFile(sidecarAPath, 'utf8'));
  sidecarA.silentLearner = { ...(sidecarA.silentLearner || {}), relatedConcepts: ['launch'] };
  await fs.writeFile(sidecarAPath, JSON.stringify(sidecarA, null, 2), 'utf8');

  const initialSidecarB = JSON.parse(await fs.readFile(sidecarBPath, 'utf8'));
  initialSidecarB.resource = artB.id;
  initialSidecarB.sourceRefs = ['existing-ref.md'];
  initialSidecarB.silentLearner = { ...(initialSidecarB.silentLearner || {}), relatedConcepts: ['launch'] };
  await fs.writeFile(sidecarBPath, JSON.stringify(initialSidecarB, null, 2), 'utf8');

  const resolvedSidecarBPath = path.resolve(sidecarBPath);
  const canonicalSidecarBPath = await fs.realpath(sidecarBPath);
  const originalReadFile = fs.readFile.bind(fs);

  let markOriginalSidecarBRead;
  const originalSidecarBReadPromise = new Promise((resolve) => {
    markOriginalSidecarBRead = resolve;
  });
  let sidecarBReadCount = 0;

  const readFileMock = t.mock.method(fs, 'readFile', async (...args) => {
    const result = await originalReadFile(...args);
    const targetPath =
      typeof args[0] === 'string'
        ? path.resolve(args[0])
        : args[0] instanceof URL
          ? path.resolve(fileURLToPath(args[0]))
          : '';
    if (targetPath === resolvedSidecarBPath || targetPath === canonicalSidecarBPath) {
      sidecarBReadCount += 1;
      if (sidecarBReadCount === 1) {
        const parsed = JSON.parse(Buffer.isBuffer(result) ? result.toString('utf8') : String(result));
        if (parsed.title === initialSidecarB.title && !parsed.sourceRefs.includes('manual-ref.md')) {
          markOriginalSidecarBRead();
        }
      }
    }
    return result;
  });

  let releaseBarrier;
  const barrierPromise = new Promise((resolve) => {
    releaseBarrier = resolve;
  });
  let markLockHeld;
  const lockHeldPromise = new Promise((resolve) => {
    markLockHeld = resolve;
  });

  const holderPromise = withManifestLock(relProjectId, async () => {
    markLockHeld();
    await barrierPromise;
  });

  try {
    await lockHeldPromise;

    const relPromise = enrichRelational(relProjectId, artA.id, sidecarA);
    // Wait until enrichRelational has actually read artifact B's original sidecar contents
    let readWaitTimer;
    try {
      await Promise.race([
        originalSidecarBReadPromise,
        relPromise.then(() => {
          throw new Error('enrichRelational completed before reading original sidecar B');
        }),
        new Promise((_, reject) => {
          readWaitTimer = setTimeout(() => {
            reject(new Error('Timed out waiting for enrichRelational to read original sidecar B'));
          }, 5000);
        }),
      ]);
    } finally {
      clearTimeout(readWaitTimer);
    }

    // Simulate concurrent metadata update to artB's sidecar while lock is held
    const updatedSidecarB = {
      ...initialSidecarB,
      title: 'Updated Launch Retrospective',
      confidence: 0.95,
      sourceRefs: ['existing-ref.md', 'manual-ref.md'],
    };
    await fs.writeFile(sidecarBPath, JSON.stringify(updatedSidecarB, null, 2), 'utf8');

    releaseBarrier();
    await Promise.all([holderPromise, relPromise]);
  } finally {
    releaseBarrier();
    readFileMock.mock.restore();
  }

  assert.ok(sidecarBReadCount >= 2, 'enrichRelational should reread sidecar B under lock');
  const finalSidecarB = JSON.parse(await fs.readFile(sidecarBPath, 'utf8'));
  assert.strictEqual(finalSidecarB.title, 'Updated Launch Retrospective');
  assert.strictEqual(finalSidecarB.confidence, 0.95);
  assert.ok(finalSidecarB.sourceRefs.includes('existing-ref.md'));
  assert.ok(finalSidecarB.sourceRefs.includes('manual-ref.md'));
  assert.ok(finalSidecarB.sourceRefs.includes(artA.id));
});
