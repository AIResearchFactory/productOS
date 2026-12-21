# Frontend Plan: Artifact Sub-folders & Blog Artifact Type

## 1. Component Plan
- **`src/api/contracts.ts`, `src/api/server.ts`, `src/api/runtime.ts`**:
  - Extend `ArtifactType` union with `'blog'`.
  - Add `listArtifactFolders` and `moveArtifact` API methods; add optional `subfolder` parameter to `createArtifact`, `importArtifact`, `convertFileToArtifact`.
- **NEW `src/lib/artifacts.ts`**:
  - Centralize `ARTIFACT_DIRECTORY_MAP`, `ALL_ARTIFACT_TYPES`, `getArtifactDirectory`, `getArtifactFilePath`, `isArtifactFilePath`, `getArtifactTypeFromPath`, and `stripArtifactTypePrefix` to eliminate duplicated switch statements and prefix lists across 5+ components.
- **`src/lib/artifact-templates.ts`, `ArtifactSettings.tsx`, `ProjectSettings.tsx`, `ProductHome.tsx`, `ChatPanel.tsx`**:
  - Add `blog` template, configuration metadata (`Newspaper` icon), labels, and shared helper usage.
- **`src/components/workspace/CreateArtifactDialog.tsx`**:
  - Add `blog` label and optional `initialSubfolder` + `existingFolders` props to render a Folder selector.
- **`src/components/ui/MoveFileDialog.tsx`**:
  - Add optional `displayTitle` and `rootLabel` props so artifact moves display clean titles and category-scoped root labels while keeping Files moves unchanged.
- **`src/components/workspace/Sidebar.tsx` & `ArtifactList.tsx`**:
  - Render hierarchical subfolder trees inside each active artifact type section in `Outputs (Artifacts)` using `buildArtifactTree`.
  - Persist expanded artifact folders in `localStorage` (`productos:artifact-folders:${projectId}`).
  - Add `FolderPlus` header dropdown (`new-artifact-folder-button`), per-type hover/context actions, subfolder context menu (`New <Type> in Folder`, `New Subfolder`, `Rename Folder`, `Delete Folder`), and artifact `Move to Folder...` context menu.
  - Handle `productos:open-move-file-dialog` and `productos:reveal-file-in-sidebar` for artifacts as well as regular files.
- **`src/components/workspace/MainPanel.tsx`, `src/hooks/useFileWatcherEvents.ts`, `src/pages/Workspace.tsx`**:
  - Enable tab `Move to Folder...` for artifacts, sync `artifactFolders` state via watcher events and initial/fallback loads, and update open tabs/active document on move, folder rename, folder delete, and artifact delete.

## 2. State & Event Model
- `Workspace.tsx` holds `artifactFolders: string[]` alongside `artifacts: Artifact[]`, refreshed on project switch, `artifacts-changed` SSE event, `productos:refresh-files`, and folder/artifact mutations.
- `Sidebar.tsx` holds `expandedArtifactFolders: Set<string>` persisted in `localStorage` and `artifactMoveDialog` / `artifactFolderDialog` / `renameDialog` / `deleteDialog` states.
- `MainPanel.tsx` dispatches `productos:open-move-file-dialog` and `productos:reveal-file-in-sidebar`; `Sidebar.tsx` routes artifact paths to artifact-scoped dialogs and tree expansion.

## 3. API Contract Usage
- `appApi.listArtifactFolders(projectId)` -> populates sidebar folder tree (including empty folders) and dialog folder pickers.
- `appApi.createArtifact(projectId, type, title, subfolder)` -> creates artifact directly in subfolder.
- `appApi.moveArtifact(projectId, artifactId, targetSubfolder)` -> moves artifact within its category.
- `appApi.createFolder` / `renameFolder` / `deleteFolder` -> manages artifact subfolder directories.

## 4. Responsive Behavior Notes
- Sidebar tree rows use `min-w-0 flex-1 truncate` with full-path `title` attributes and `pl-3` indentation per nesting level so nested trees stay readable even at the minimum sidebar width.
- Dialogs use `sm:max-w-[425px]` / `sm:max-w-[480px]` with scrollable folder lists (`ScrollArea`).

## 5. Implementation Notes & Risks
- Strict TypeScript (`strict: true`) requires exhaustive `Record<ArtifactType, ...>` entries everywhere `ArtifactType` is keyed (`ArtifactSettings`, `CreateArtifactDialog`, `Sidebar`, `ArtifactList`, `src/lib/artifacts.ts`).
- When moving/renaming an artifact or subfolder, `openDocuments` and `activeDocument` in `Workspace.tsx` must rewrite both `id` and `name` so the editor does not point to a stale path.

## 6. PR-Ready Checklist
- [ ] `tsc && vite build` succeeds with zero errors
- [ ] Zero native browser `prompt`/`confirm`/`alert` calls
- [ ] Accessible `<button type="button" aria-expanded>` controls on all collapsible folder rows
- [ ] No duplicated `getArtifactDirectory` switch statements

---

## Standard Handoff Contract
- **Summary**: Planned centralized artifact registry, dialog extensions, hierarchical sidebar tree, tab integration, and workspace state synchronization.
- **Decisions made**: Consolidated all artifact directory mapping into `src/lib/artifacts.ts`; extended `MoveFileDialog` and `CreateArtifactDialog` via optional props for clean reuse; persisted artifact folder collapse state separately from Files folders.
- **Open risks**: Stale `openDocuments` tab IDs after folder rename/move; mitigated by prefix-rewriting all matching `openDocuments` and `activeDocument` in `Workspace.tsx`.
- **Artifacts produced**: `docs/features/artifact-folders-and-blogs/frontend-plan.md`.
- **Handoff to next agent**: Proceed with parallel/ordered Backend & Frontend implementation.
- **Blockers**: None.
