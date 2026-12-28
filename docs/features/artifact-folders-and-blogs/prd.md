# PRD: Artifact Sub-folders & Blog Artifact Type

## 1. Problem Statement
Users organizing product artifacts in ProductOS currently have flat type-level directories (`prds/`, `competitive-research/`, `roadmaps/`, etc.). While the main **Files** section supports nested subfolders, moving, renaming, and deleting folders via dedicated dialogs and tree views, **Outputs (Artifacts)** only supports a flat list grouped by artifact type. As a product grows, users accumulate many PRDs, competitive analyses, user stories, and insights across quarters, features, or competitors and cannot organize them into subfolders.

Additionally, product teams frequently write product announcement blogs, launch posts, and thought-leadership articles as structured outputs, but `blog` is not yet a first-class artifact type.

## 2. Target User & Persona
- **Product Manager / Founder / Product Marketing Manager**: Manages multi-quarter PRDs, competitor deep-dives, insights, and launch blog posts inside a single ProductOS product workspace.

## 3. User Stories
1. **Create Artifact Subfolders**: As a PM, I want to create subfolders (and nested subfolders) inside any artifact category (e.g., `prds/q3-launch/mobile`, `competitive-research/ai-tools`) from the sidebar so I can organize artifacts cleanly.
2. **Create Artifacts Inside Subfolders**: As a PM, I want to create a new artifact directly inside a chosen subfolder (or select a subfolder in the Create Artifact dialog) so new documents land in the right place immediately.
3. **Move Artifacts Across Subfolders**: As a PM, I want to move an existing artifact between the category root and any subfolder within its artifact type (from the sidebar context menu or editor tab context menu), while preserving its metadata, confidence, sidecar, and review comments.
4. **Rename & Delete Artifact Subfolders**: As a PM, I want to rename or delete artifact subfolders using app dialogs, with all nested artifacts, manifest entries, sidecars, comments, and open editor tabs staying synchronized.
5. **Blog Artifact Type**: As a PM / PMM, I want `Blog` (`blog` -> `blogs/`) as a first-class artifact type with its own default template, quality rules, sidebar section, settings template editor, and subfolder organization—without appearing as duplicate entries in the main Files tree.

## 4. Scope
### In Scope
- `blog` artifact type (`TYPE_DIRS.blog = 'blogs'`), default markdown template, quality detection & rules, Silent Learner classification/scoring/index labels, Settings UI (Global & Project), ProductHome stats, Sidebar & ArtifactList support.
- Nested subfolder support for all artifact types (including `blogs/`):
  - Empty and populated subfolders listed and rendered hierarchically in Sidebar under each artifact type.
  - Create artifact in subfolder, import/convert into subfolder, move artifact within same artifact type, rename subfolder, delete subfolder.
  - Recursive artifact discovery & manifest reconstruction (`reconcileArtifacts`) + recursive legacy folder migration.
  - Sidecar (`.json`), `.metadata/artifacts.json`, and `.metadata/comments/` synchronization on move/rename/delete.
  - Chokidar watcher `addDir`/`unlinkDir` events for live empty-folder updates.
- Preserving all prior security & bug fixes (`72ce3adb`, `7311a78a`, `657b59da`, `be9f1e21`, `bca281bb`, `cd73faf9`, `65f5eed7`, `3a977072`, `459d96f3`).

### Out of Scope
- Drag-and-drop reordering in the sidebar tree (context menus and Move dialog cover all moves).
- Cross-category artifact moves via Move dialog (an artifact stays in its artifact type; users use "Rename" or file move if changing raw directories, and `reconcileArtifacts` aligns types).
- Multi-select bulk artifact moves.

## 5. Acceptance Criteria (Testable)
1. **AC-1 (`blog` type)**: Creating a `blog` artifact creates `blogs/<slug>.md` and `blogs/<slug>.json`, updates `.metadata/artifacts.json` with `artifactType: 'blog'`, renders under **Blog** in Outputs (Artifacts), and does **not** appear in **Files**.
2. **AC-2 (Blog template & quality)**: `DEFAULT_TEMPLATES.blog` is available in Global & Project Settings template editors, `.templates/blog.md` overrides it if present, and `detectArtifactKind('blogs/2026/prd-retro.md')` returns `'blog'` (folder prefix takes precedence over filename keywords).
3. **AC-3 (Create subfolder & empty folder visibility)**: Creating a subfolder inside `prds` (e.g. `q3-launch` or `q3-launch/mobile`) succeeds via `POST /api/folders/create`, appears in `GET /api/artifacts/folders`, and renders hierarchically in Sidebar showing `"Empty folder"` when empty.
4. **AC-4 (Create in subfolder)**: Creating an artifact with `subfolder: 'q3-launch'` creates `prds/q3-launch/<slug>.md`, updates manifest & sidecar, and resolves filename collisions (`-2.md`) both in manifest and on disk without overwriting.
5. **AC-5 (Move artifact)**: Moving `prds/spec.md` to `q3-launch` (and back to root `''`) moves `.md`, `.json` sidecar (`id`, `path`, `resource`), and `.metadata/comments/*.json`, preserves `title`/`confidence`/`created`, updates open editor tabs, and returns `409` on filename collision.
6. **AC-6 (Rename & Delete subfolder)**: Renaming `prds/q3` -> `prds/q4` updates all nested manifest entries, sidecars, comments, and open tabs; deleting `prds/q3` removes manifest entries, comments, and closes open tabs. Canonical roots (`prds`, `blogs`, etc.) cannot be renamed or deleted (`400`).
7. **AC-7 (Recursive reconciliation & lookup safety)**: Deleting `.metadata/artifacts.json` reconstructs all nested artifacts with their full `relPath` IDs. Calling `updateArtifactMetadata` when two subfolders share a filename (`prds/q1/overview.md` and `prds/q2/overview.md`) updates only the exact targeted artifact.
8. **AC-8 (Security)**: Path traversal (`..`, null bytes, dot-segments like `.metadata`), symlinks escaping project root, moving a folder into itself/descendant, or escaping an artifact type root on folder rename are rejected with `400`/error.

## 6. Edge Cases
- Deeply nested subfolders (`a/b/c/d`).
- Empty folders persisted across reloads before any artifact is added.
- Identical filenames in sibling subfolders (`prds/q1/spec.md` and `prds/q2/spec.md`).
- Case-only folder or file rename on case-insensitive macOS APFS (`prds/q3` -> `prds/Q3`).
- External filesystem creation/deletion of folders or nested `.md` files while workspace is open.
- Moving or deleting a folder containing currently open tabs in `MainPanel`.
- Non-Markdown files inside artifact folders ignored during reconciliation; `convertFileToArtifact` continues rejecting non-`.md` files.

## 7. Dependencies
- Existing `safeJoin`, `assertSafeId`, `getSidecarPath` in `node-backend/lib/paths.mjs`.
- Existing `MoveFileDialog`, `RenameDialog`, `ConfirmationDialog`, `CreateArtifactDialog` UI primitives.
- Chokidar watcher in `node-backend/lib/watcher.mjs`.

## 8. Prioritized Implementation Slices
- **MVP**: `blog` artifact type end-to-end + backend recursive discovery/create/move/folder CRUD + `Sidebar` hierarchical artifact tree + `CreateArtifactDialog` folder picker + `MoveFileDialog` artifact scoping.
- **V2 (included in this feature)**: Comment file migration on move/rename/delete, watcher `addDir`/`unlinkDir` live sync, editor tab context-menu Move & Reveal in Sidebar support, full regression & E2E coverage.

## 9. API / Contract Assumptions
- `GET /api/artifacts/folders?project_id=...&artifact_type=...` -> `string[]` (project-relative subfolder paths, depth >= 2).
- `POST /api/artifacts/move` `{ project_id, artifact_id, target_folder }` -> `Artifact` (`409` on collision, `404` if missing, `400` on invalid path).
- `POST /api/artifacts/create`, `/import`, `/convert` accept optional `subfolder` string.
- `POST /api/folders/create`, `/rename`, `DELETE /api/folders/delete` enforce canonical artifact root protection and sync artifact manifest/sidecars/comments.

---

## Standard Handoff Contract
- **Summary**: Defined product scope, user stories, acceptance criteria, edge cases, and API assumptions for nested artifact subfolders and the `blog` artifact type.
- **Decisions made**: Scoped artifact moves within their canonical type directory; represented `blog` under `blogs/` with full parity alongside existing artifact types; required comment and sidecar synchronization on move/rename/delete.
- **Open risks**: Case-insensitive filesystem collisions on macOS during case-only renames; deep nesting UX in narrow sidebars (mitigated by `pl-3` indentation and full-path tooltips).
- **Artifacts produced**: `docs/features/artifact-folders-and-blogs/prd.md`.
- **Handoff to next agent**: UX Agent to design flows, empty/loading/error states, accessibility semantics, and dialog interactions from AC-1 through AC-8.
- **Blockers**: None.
