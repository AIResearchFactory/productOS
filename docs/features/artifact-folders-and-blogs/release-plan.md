# Release Plan: Artifact Sub-folders & Blog Artifact Type

## 1. CI/CD Updates
- Existing CI workflow (`.github/workflows/`) runs `npm test`, `npm run build`, and Playwright E2E (`npm run test:e2e:ci`). No workflow YAML modifications required; new unit/HTTP tests in `node-backend/tests/services/artifact-folders-and-blogs.test.mjs` and expanded `tests/artifact-quality.test.mjs` and `e2e/artifacts.spec.ts` are automatically picked up by existing globs.

## 2. Env / Config Changes
- None. No new environment variables, database migrations, or secrets required.
- `package.json` updates `semver` to `^7.8.6` with scoped overrides for `@remotion/cli`, `@remotion/studio`, and `@remotion/studio-server` (`npm audit`: 0 vulnerabilities).

## 3. Feature Flag Strategy
- No runtime feature flag needed; backward compatible with flat artifacts and existing `.metadata/artifacts.json` manifests. Projects without `blogs/` or subfolders see zero UI clutter (`activeArtifactTypes` only displays types with existing artifacts or folders).

## 4. Rollout Plan
1. Complete independent code review on branch `feat/artifact-folders-and-blogs` and resolve any findings.
2. Verify `npm audit` (0 vulnerabilities), `npm run build`, `npm test`, and `e2e/artifacts.spec.ts` are green.
3. Push `feat/artifact-folders-and-blogs` to GitHub and open PR into `main` after CI passes.

## 5. Rollback Plan
- **Code rollback**: Revert the PR merge commit on `main` (for example, `git revert -m 1 <merge-commit-sha>`), or check out an explicit pre-merge revision SHA.
- **Data safety**: Artifacts stored inside subfolders (`prds/<subfolder>/<file>.md`) and `blogs/<file>.md` remain standard Markdown + JSON sidecar files on disk and are non-destructive. Moving files externally on disk does not move their review comments (stored under `.metadata/comments/<relative-path>.json`, or legacy `.metadata/comments/<path-with-__>.json`), so either move artifacts back to the category root inside the app before reverting or move/rename the matching `.metadata/comments/` file to the new path key so review comments remain visible.

## 6. Post-Release Monitoring Checklist
- [ ] Verify `npm audit` stays at 0 vulnerabilities in CI.
- [ ] Confirm zero `[Artifacts] Failed` or unhandled `ENOENT` errors in server logs during watcher reconciliation.
- [ ] Spot-check creating a `Blog` artifact, creating/renaming/deleting an artifact subfolder, and moving an artifact in a live workspace.

---

## Standard Handoff Contract
- **Summary**: Documented CI/CD alignment, dependency audit status, zero-migration rollout strategy, rollback path, and post-release monitoring checks.
- **Decisions made**: Shipped without a feature flag because the storage format (`<type-dir>/<subfolder>/<slug>.md` + manifest `relPath` IDs) is backward-compatible with existing workspaces.
- **Open risks**: None.
- **Artifacts produced**: `docs/features/artifact-folders-and-blogs/release-plan.md`.
- **Handoff to next agent**: Documentation review & Independent Code Review before pushing.
- **Blockers**: None.
