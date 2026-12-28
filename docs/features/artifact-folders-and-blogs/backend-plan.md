# Backend Plan: Artifact Sub-folders & Blog Artifact Type

## 1. API Spec

### New Endpoints
1. `GET /api/artifacts/folders?project_id=<id>[&artifact_type=<type>]`
   - **200**: `string[]` of project-relative subfolder paths (depth >= 2, e.g., `["blogs/2026", "prds/q3", "prds/q3/mobile"]`), sorted lexicographically.
   - **400**: Missing/invalid `project_id` or unknown `artifact_type`.
2. `POST /api/artifacts/move`
   - Body: `{ project_id: string, artifact_id: string, target_folder?: string }`
   - **200**: Updated `Artifact` JSON (`id`, `path`, `updated`, etc.). Broadcasts `'artifacts-changed'`.
   - **400**: Missing `project_id`/`artifact_id`, or invalid `target_folder` (traversal, dot-segments, null bytes).
   - **404**: Artifact not found in manifest/project.
   - **409**: Destination file already exists on disk or in manifest (unless identical path no-op).

### Updated Endpoints
- `POST /api/artifacts/create`: Accepts optional `subfolder` (or `folder`). Validates `project_id`, `artifact_type`, `title`.
- `POST /api/artifacts/import`: Accepts optional `subfolder` (or `folder`).
- `POST /api/artifacts/convert`: Accepts optional `subfolder` (or `folder`). Preserves `.md`-only guard.
- `POST /api/folders/create`: Rejects invalid segments (`..`, `.`, leading `.` dot-dirs, null bytes); returns `409` if a non-directory file exists at target; broadcasts `'artifacts-changed'` if inside an artifact folder.
- `POST /api/folders/rename`:
  - Rejects renaming canonical artifact root folders (`prds`, `blogs`, etc.) with `400`.
  - Rejects moving a folder into itself or a descendant with `400`.
  - Rejects moving an artifact subfolder outside its canonical artifact root folder with `400`.
  - Returns `404` if source folder doesn't exist or isn't a directory.
  - Returns `409` if destination already exists (allowing case-only renames on case-insensitive FS).
  - Calls `handleFolderRename` to update manifest, nested `.json` sidecars, and `.metadata/comments/*.json`, and broadcasts `'artifacts-changed'`.
- `DELETE /api/folders/delete`:
  - Rejects deleting project root or canonical artifact root folders (`prds`, `blogs`, etc.) with `400`.
  - Calls `handleFolderDelete` to prune manifest entries and orphaned `.metadata/comments/*.json`, and broadcasts `'artifacts-changed'`.
- `POST /api/files/rename`: Returns `409` if target already exists (allowing case-only renames).

## 2. Data Model Changes & Migrations
- `TYPE_DIRS` adds `blog: 'blogs'`.
- `normalizeArtifactFolder` maps `'blog'`, `'blogs'`, `'blog-post'`, `'blog-posts'`, `'blog_post'`, `'blog_posts'` -> `'blogs'`.
- Manifest entries (`id`, `path`) continue using project-relative paths (e.g., `prds/q3/spec.md`, `blogs/launch.md`). No breaking schema migration required.
- `getProjectFiles` in `node-backend/lib/projects.mjs` adds `'blogs'` to `ignoreDirs` so `blogs/` never duplicates in the Files panel.
- `ALLOWED_TEMPLATE_TYPES` in `node-backend/lib/project-settings.mjs` adds `'blog'`.
- Recursive `walkMarkdownFiles` replaces flat `fs.readdir` in `readManifest` fallback, `discoverNewArtifacts`, and `migrateLegacyArtifacts`.
- `SilentLearner` modules (`index-generator.mjs`, `scoring.mjs`, `content-classifier.mjs`, `capture-hook.mjs`, `index.mjs`, `memory-pack.mjs`) support `blog` and nested artifact paths; `src/lib/artifactQuality.js` adds `blog` detection (folder prefix first) and quality rules.
- `FileWatcherService` (`watcher.mjs`) handles `addDir` and `unlinkDir` inside artifact folders to emit `artifacts-changed`.

## 3. Validation & Auth Rules
- `normalizeArtifactSubfolder(subfolder)`: accepts category-relative inputs (for example, `subfolder: 'q3'` for a PRD creates under `prds/q3`), rejects non-strings, null bytes, control chars, `.`, `..`, segments starting with `.`, leading/trailing segment whitespace, colons/Windows drive letters, and reserved `node_modules` segments.
- All filesystem access goes through `safeJoin(project.path, ...)` so symlinks escaping project root or dangling symlinks are blocked.
- `updateArtifactMetadata` resolves exact `id`/`path` match before falling back to stem match so sibling subfolders with identical filenames never collide.

## 4. Performance Considerations
- `listArtifactFolders` and `walkMarkdownFiles` skip `.` directories, `node_modules`, and symlinks, keeping directory traversal bounded.
- Watcher `addDir`/`unlinkDir` uses existing `enqueueReconcile` / orchestrator broadcasts without polling.

## 5. Observability
- Logs warnings/errors with `[Artifacts]`, `[Watcher]`, `[Server]` prefixes; records knowledge log events (`move`, `rename-folder`, `delete-folder`) without logging raw document contents.

## 6. Backward Compatibility Notes
- Flat artifacts (`prds/spec.md`) and legacy slug-only `artifactId` lookups in `updateArtifactMetadata` and `getArtifactFilePath` remain 100% supported.
- Existing `artifacts` manifest entries require zero manual migration.

---

## Standard Handoff Contract
- **Summary**: Designed backend APIs, recursive discovery/migration, folder lifecycle synchronization, `blog` type integration, and security guards.
- **Decisions made**: Stored subfolders natively on the filesystem under `TYPE_DIRS[type]/...` with full relative paths as `id`/`path`; synchronized `.json` sidecars and `.metadata/comments/` files atomically after FS operations; protected canonical artifact roots from rename/delete.
- **Open risks**: Case-only rename handling on macOS APFS requires checking `fs.stat` inode/realpath identity rather than simple `fs.access` existence check.
- **Artifacts produced**: `docs/features/artifact-folders-and-blogs/backend-plan.md`.
- **Handoff to next agent**: Backend implementation in `node-backend/` and `src/lib/artifactQuality.js`.
- **Blockers**: None.
