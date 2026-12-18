# E2E Test Plan: Artifact Sub-folders & Blog Artifact Type

## 1. E2E Scenarios (`e2e/artifacts.spec.ts`)
- **Smoke Checks**:
  - `artifacts panel is accessible`
  - `artifact type categories are listed`
  - `artifact create and folder buttons exist in panel`
- **Full End-to-End Lifecycle (`create blog artifact, manage artifact subfolders, and move artifacts between folders`)**:
  1. Create a `Blog` artifact via `artifact-create-button` -> `artifact-create-type-blog` -> `CreateArtifactDialog` -> verify `artifact-item-blogs/launch-announcement.md` appears under Outputs and does **not** appear in `panel-files`.
  2. Create an empty PRD subfolder (`q3-launch`) via `new-artifact-folder-button` -> `new-artifact-folder-type-prd` -> `RenameDialog` -> verify `artifact-folder-item-prds/q3-launch` and `"Empty folder"` render.
  3. Create a root PRD (`Mobile Checkout`), right-click -> `Move to Folder...`, move into `q3-launch` via `MoveFileDialog`, verify `artifact-item-prds/q3-launch/mobile-checkout.md` renders inside the folder.
  4. Create a second PRD (`Checkout Telemetry`) directly inside `q3-launch` using `CreateArtifactDialog`'s `create-artifact-folder-select` dropdown, verify `artifact-item-prds/q3-launch/checkout-telemetry.md` renders.
  5. Right-click `q3-launch` -> `Rename Folder` -> rename to `q4-launch` -> verify `artifact-folder-item-prds/q4-launch` and `artifact-item-prds/q4-launch/mobile-checkout.md` render.
  6. Right-click `q4-launch` -> `Delete Folder` -> confirm in `ConfirmationDialog` -> verify folder and nested artifacts are removed.

## 2. Stability Rules (Waits / Retries / Selectors)
- Use explicit `data-testid` selectors (`new-artifact-folder-button`, `artifact-create-type-blog`, `artifact-folder-item-*`, `artifact-item-*`, `create-artifact-folder-select`, `rename-dialog`, `move-file-dialog`, `confirm-move-file-btn`).
- Run with `workers: 1`, `retries: 1` (configured in `playwright.config.ts`) and `disableAnimations(page)` from `e2e/helpers.ts`.
- Always delete the temporary E2E project in a `finally` block via `deleteProjectViaUI`.

## 3. CI Runtime Impact
- Total `e2e/artifacts.spec.ts` runtime: ~36.5s locally (4 tests).

## 4. Flakiness Mitigation Notes
- Resolved `DropdownMenuContent` viewport clipping on 720px viewports (`src/components/ui/dropdown-menu.tsx`) so bottom menu items like `Blog` are always reachable without scrolling past the viewport edge.
- Scoped dialog inputs/buttons inside `getByTestId('rename-dialog')` and `getByTestId('move-file-dialog')`.

## 5. Fail-Fast Triage Guidance
- Inspect `test-results/*/error-context.md` and `test-failed-1.png` first to distinguish UI visibility/positioning issues from backend API errors (which appear in `[WebServer]` logs).

---

## Standard Handoff Contract
- **Summary**: Documented E2E scenarios, stability selectors, runtime impact, and flakiness mitigations for artifact subfolders and blogs.
- **Decisions made**: Consolidated the multi-step folder/blog lifecycle into a single isolated project test with guaranteed `finally` cleanup to minimize project creation overhead.
- **Open risks**: Full cross-spec E2E suite (`npm run test:e2e`) was not run; `e2e/artifacts.spec.ts` (4/4) and all backend/unit tests (`npm test`, 356/356) passed.
- **Artifacts produced**: `docs/features/artifact-folders-and-blogs/e2e-plan.md`, `e2e/artifacts.spec.ts`.
- **Handoff to next agent**: DevOps Agent for release & rollback planning.
- **Blockers**: None.
