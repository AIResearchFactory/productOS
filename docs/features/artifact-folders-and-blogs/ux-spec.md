# UX Spec: Artifact Sub-folders & Blog Artifact Type

## 1. Primary & Alternate User Flows

### Flow A: Creating an Artifact Folder
1. **From Outputs Header**: User clicks the `FolderPlus` icon button (`data-testid="new-artifact-folder-button"`) in the `Outputs (Artifacts)` header -> opens a dropdown listing all artifact types (PRD, Roadmap, Competitive Research, Blog, etc.). Selecting a type opens `RenameDialog` titled `New <Type> Folder`.
2. **From Type Header**: User hovers over an artifact type row (e.g., `PRD`) and clicks its `FolderPlus` button, OR right-clicks the type header -> `New Folder`.
3. **From Subfolder**: User hovers over an existing subfolder and clicks `FolderPlus`, OR right-clicks -> `New Subfolder`.
4. **Result**: Folder is created on disk, immediately expanded in the sidebar tree, and persisted in `localStorage` (`productos:artifact-folders:${projectId}`).

### Flow B: Creating a Blog or Subfolder Artifact
1. **Type + Folder**: User clicks `+` on a subfolder row or selects `Create` -> `<Artifact Type>` / `New Output` -> `Blog`.
2. **CreateArtifactDialog**: Shows Title input + optional **Folder** dropdown (`(Root)` plus all existing subfolders for that artifact type, pre-selected when triggered from a specific subfolder).
3. **Result**: Artifact is created inside the chosen folder, parent folders auto-expand, and the new document opens in `MainPanel`.

### Flow C: Moving an Artifact to a Subfolder
1. **Entry Points**:
   - Right-click an artifact in `Sidebar` -> `Move to Folder...`
   - Right-click an open artifact tab in `MainPanel` -> `Move to Folder...`
2. **MoveFileDialog (Artifact Mode)**:
   - Displays artifact title/name and current location (e.g., `PRDs (Root)` or `q3-launch`).
   - Lists `(Root)` for that artifact category and all existing subfolders in that category only.
   - Includes inline `New Folder` button so users can create a destination subfolder on the fly.
3. **Result**: Artifact moves cleanly; open tabs update their path/ID; destination folders expand; toast confirms move (or displays conflict error if a file with the same name exists in destination).

### Flow D: Renaming & Deleting Artifact Subfolders
1. **Rename Folder**: Right-click subfolder -> `Rename Folder` -> `RenameDialog` pre-filled with the subfolder's relative path inside the artifact type (e.g. `q3-launch`). Submitting updates the folder and all nested artifacts/tabs.
2. **Delete Folder**: Right-click subfolder -> `Delete Folder` -> `ConfirmationDialog` warning that the folder and all artifacts inside it will be deleted. Confirming deletes them and closes any affected open tabs.

## 2. Screen States
- **Empty Outputs**: Shows `"No outputs created yet"`.
- **Empty Subfolder**: Expanded folder with no children renders `"Empty folder"` in muted italic text (consistent with Files section).
- **Loading**: Shows `"Loading outputs..."` spinner while loading.
- **Error**: Server validation/conflict errors (e.g., duplicate filename `409`, invalid path `400`) trigger destructive toast notifications without closing or corrupting sidebar state.
- **Success**: Updated tree renders immediately; newly created/revealed artifact scrolls into view and highlights briefly (`ring-2 ring-primary`).

## 3. Accessibility Requirements
- **Tree & Expand Controls**: Folder toggle controls MUST be native `<button type="button">` elements with `aria-expanded={isExpanded}` (separate from sibling hover action buttons `<button type="button" aria-label="...">` so interactive elements are never nested).
- **Labels & Tooltips**: All icon-only action buttons (`FolderPlus`, `Plus`) include explicit `aria-label` and `title` attributes; truncated labels include `title` with full text/path.
- **Keyboard & Focus**: All operations use Radix `Dialog`, `DropdownMenu`, and `ContextMenu` with focus trapping, `Escape` dismissal, and `autoFocus` on primary inputs. Zero native `window.prompt` or `window.confirm`.
- **Contrast**: Uses existing Tailwind semantic tokens (`text-foreground`, `text-muted-foreground`, `text-primary`, `bg-primary/10`, `text-amber-500/80`).

## 4. Interaction Notes
- Folder expansion state persists per project in `localStorage` under `productos:artifact-folders:${projectId}`.
- Opening or revealing (`Reveal in Sidebar`) a nested artifact auto-expands `Outputs (Artifacts)` and all ancestor folders along its path.
- `CreateArtifactDialog` folder selector disables/prevents invalid traversal; `RenameDialog` trims leading/trailing slashes.

## 5. UI Copy Draft
- Create folder button tooltip: `"New Artifact Folder"`
- Type folder dialog title: `"New ${label} Folder"` / subfolder: `"New Subfolder in \"${relativePath}\""`
- Empty subfolder text: `"Empty folder"`
- Move menu item: `"Move to Folder..."`
- Delete folder confirmation: `"This will delete the folder \"${name}\" and all artifacts inside it. This action cannot be undone."`

## 6. Handoff Annotations for FE Agent
- Reuse `MoveFileDialog` with optional `displayTitle` and `rootLabel` props rather than duplicating a second move modal.
- Ensure `MainPanel` tab context menu enables `Move to Folder...` for artifact documents too.
- Centralize artifact type configs and directory helpers in `src/lib/artifacts.ts`.

---

## Standard Handoff Contract
- **Summary**: Specified user flows, screen states, accessibility rules, interaction persistence, and UI copy for artifact subfolders and `blog` artifacts.
- **Decisions made**: Scoped Move and Rename dialogs relative to the artifact's canonical type directory; avoided nested buttons on folder rows for keyboard/screen-reader accessibility; reused existing Radix dialog components.
- **Open risks**: Deeply nested folders in narrow 240px sidebars could truncate long names; mitigated with `truncate` and `title` tooltips.
- **Artifacts produced**: `docs/features/artifact-folders-and-blogs/ux-spec.md`.
- **Handoff to next agent**: Backend & Frontend Agents to implement contracts and UI in parallel.
- **Blockers**: None.
