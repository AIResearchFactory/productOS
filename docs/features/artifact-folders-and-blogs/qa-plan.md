# QA Plan: Artifact Sub-folders & Blog Artifact Type

## 1. Risk-Based Test Matrix

| Priority | Area | Risk | Verification |
|---|---|---|---|
| **P0** | Data Integrity on Move/Rename/Delete | Lost `.md`, orphaned `.json` sidecars, stale `.metadata/artifacts.json`, or lost review comments | Unit + HTTP integration tests verifying `.md`, sidecar, comments, and manifest remain in sync |
| **P0** | Security & Path Traversal | `..`, null bytes, dot-folders (`.metadata`), symlink escapes, or deleting canonical roots (`prds/`, `blogs/`) | Negative tests on `normalizeArtifactSubfolder`, `createArtifact`, `moveArtifact`, `/api/folders/*` |
| **P0** | Regression of Past Fixes | `blogs/` leaking into Files (`72ce3adb`), stem collisions (`657b59da`), type drift (`7311a78a`), keyword overriding folder (`cd73faf9`), non-MD convert (`be9f1e21`) | Dedicated regression assertions in `artifact-folders-and-blogs.test.mjs` and `artifact-quality.test.mjs` |
| **P1** | UI & Tab Synchronization | Open editor tabs retaining stale IDs/paths after move/rename/delete, or dropdown clipping `Blog` on 720p screens | Playwright E2E (`e2e/artifacts.spec.ts`) + `DropdownMenuContent` viewport clamping |
| **P1** | Case-Insensitive FS (macOS APFS) | Case-only folder rename rejected as 409 collision | HTTP integration test renaming `prds/q4-launch` -> `prds/Q4-Launch` via inode comparison |
| **P2** | Empty Subfolder UX & Watcher Sync | Empty folders invisible until an artifact is added or not synced on external FS change | `listArtifactFolders` + `watcher.mjs` `addDir`/`unlinkDir` + E2E `"Empty folder"` assertion |

## 2. Functional Test Scenarios
- Create `blog` artifact from Sidebar (`+` -> `Blog`), verify `blogs/<slug>.md`, verify absent from Files.
- Create empty artifact subfolder via Header `FolderPlus` dropdown, Type header, and Subfolder hover/context menu.
- Create artifact directly inside subfolder via `CreateArtifactDialog` folder selector.
- Move artifact from root -> subfolder -> sibling subfolder -> root via `MoveFileDialog` (and inline `New Folder`).
- Rename and delete artifact subfolders via `RenameDialog` and `ConfirmationDialog`.

## 3. Regression Scope
- Full backend & unit test suite (`npm test` — 356 tests across 10 suites).
- TypeScript strict compile & Vite production bundle (`npm run build`).
- Playwright E2E artifact lifecycle (`e2e/artifacts.spec.ts`).

## 4. Negative / Pathological Cases
- Duplicate filename collision on `moveArtifact` (`409 Conflict` without overwriting destination).
- Attempting to rename or delete canonical root folders (`prds`, `blogs`) (`400`).
- Attempting to move a folder into itself/descendant or outside its artifact type root (`400`).
- Concurrent folder deletion while `watcherService` reconciliation runs (`ensureArtifactSidecars` ENOENT guard).

## 5. Exit Criteria for Release
- `npm audit` reports 0 vulnerabilities.
- `npm run build` exits 0 with zero TypeScript errors.
- `npm test` passes 100% (356/356, 0 skipped/failed).
- `e2e/artifacts.spec.ts` passes 100% (4/4).
- Independent code review complete with all valid findings resolved.

---

## Standard Handoff Contract
- **Summary**: Defined risk-based QA matrix, functional scenarios, negative/pathological checks, regression scope, and release exit criteria.
- **Decisions made**: Elevated concurrent reconciliation/delete races, case-only renames, and viewport dropdown clipping to explicit P0/P1 QA gates after observing them during verification.
- **Open risks**: Real-world cloud sync drives (OneDrive/Box) may introduce latency during recursive folder renames; existing retry/watcher debounce patterns mitigate this.
- **Artifacts produced**: `docs/features/artifact-folders-and-blogs/qa-plan.md`.
- **Handoff to next agent**: Unit & E2E Test Agents to trace implemented test coverage against exit criteria.
- **Blockers**: None.
