# Unit Test Plan: Artifact Sub-folders & Blog Artifact Type

## 1. Unit Test Plan by Module
- **`node-backend/lib/artifacts.mjs` (`artifact-folders-and-blogs.test.mjs`)**:
  - `TYPE_DIRS.blog`, `normalizeArtifactFolder` aliases, `isCanonicalArtifactRoot`, `normalizeArtifactSubfolder`.
  - `createArtifact` with multi-level subfolders and disk/manifest collision suffixing.
  - `reconcileArtifacts` recursive discovery, manifest reconstruction from deleted `artifacts.json`, recursive legacy migration without overwriting canonical files, deep `artifactType` alignment.
  - `listArtifactFolders` (empty + populated subfolders, dot-folder exclusion, type filtering, invalid type 400).
  - `moveArtifact` (root <-> nested subfolder, sidecar & `.metadata/comments/` sync, metadata preservation, 409 collision).
  - `updateArtifactMetadata` exact-match priority when sibling subfolders share filename stems.
  - `deleteArtifact` nested sidecar cleanup & `convertFileToArtifact` subfolder + `.md`-only validation.
- **`node-backend/lib/projects.mjs` & `project-settings.mjs`**:
  - `getProjectFiles` excludes `blogs/` and `blogs/**`; `getProjectArtifactTemplates` loads `.templates/blog.md`.
- **`node-backend/server.mjs` (HTTP integration in `artifact-folders-and-blogs.test.mjs`)**:
  - `/api/folders/create`, `/api/folders/rename` (incl. case-only rename, 400 canonical root/self-move/category-escape), `/api/folders/delete`, `/api/artifacts/folders`, `/api/artifacts/create`, `/api/artifacts/move`.
- **`src/lib/artifactQuality.js` (`tests/artifact-quality.test.mjs`)**:
  - `detectArtifactKind` directory-prefix priority for nested `blogs/` and `prds/` paths; `validateArtifactQuality` for `blog`.

## 2. Required Fixtures & Mocks
- Isolated temporary directories (`fs.mkdtemp`) with `HOME`, `APP_DATA_DIR`, `PROJECTS_DIR`, `SKILLS_DIR`, `NODE_ENV=test`, and `ALLOW_UNENCRYPTED_SECRETS_FOR_TESTS=true` so real user data and OS keychains are never touched.
- Live `node-backend/server.mjs` child process bound to `127.0.0.1:0` (ephemeral free port) for HTTP route tests.

## 3. Coverage Targets
- 100% pass rate across all 356 tests in `npm test` (existing 348 + 8 new test cases/suites).

## 4. Test Implementation Summary
- Implemented `node-backend/tests/services/artifact-folders-and-blogs.test.mjs` (6 comprehensive unit + HTTP integration tests).
- Expanded `tests/artifact-quality.test.mjs` (+2 assertions/tests for `blog` detection and quality validation).

## 5. Gaps Explicitly Listed
- `watcher.mjs` `addDir`/`unlinkDir` chokidar OS-event timing is verified indirectly via `reconcileArtifacts` and live E2E server runs rather than a dedicated chokidar unit test (to avoid OS filesystem watcher flakiness in unit runs).
- React component unit tests (e.g., Jest/Vitest) are not configured in this repository; UI behavior is verified via TypeScript strict compilation (`npm run build`) and Playwright E2E (`e2e/artifacts.spec.ts`).

---

## Standard Handoff Contract
- **Summary**: Documented unit and HTTP integration test coverage, isolated test fixtures, and explicit gaps.
- **Decisions made**: Used real ephemeral `node-backend/server.mjs` instances over mocked `http` req/res objects to test end-to-end route validation, filesystem side effects, and SSE/manifest behavior accurately.
- **Open risks**: None.
- **Artifacts produced**: `docs/features/artifact-folders-and-blogs/unit-test-plan.md`, `node-backend/tests/services/artifact-folders-and-blogs.test.mjs`, `tests/artifact-quality.test.mjs`.
- **Handoff to next agent**: E2E Test Agent to verify UI journeys.
- **Blockers**: None.
