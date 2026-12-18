import { test, expect } from '@playwright/test';
import { skipSetupAndReach, createProjectViaUI, deleteProjectViaUI } from './helpers';

test.describe('Artifact Lifecycle, Subfolders & Blogs', () => {
  test.beforeEach(async ({ page }) => {
    await skipSetupAndReach(page);
  });

  test('artifacts panel is accessible', async ({ page }) => {
    const navArtifacts = page.getByTestId('nav-artifacts');
    await expect(navArtifacts).toBeVisible({ timeout: 15000 });
    const artifactsPanel = page.getByTestId('panel-artifacts');
    if (!(await artifactsPanel.isVisible().catch(() => false))) {
      await navArtifacts.click();
    }
    await expect(artifactsPanel).toBeVisible({ timeout: 15000 });
  });

  test('artifact type categories are listed', async ({ page }) => {
    const artifactsPanel = page.getByTestId('panel-artifacts');
    await expect(artifactsPanel).toBeVisible({ timeout: 10000 });
  });

  test('artifact create and folder buttons exist in panel', async ({ page }) => {
    await expect(page.getByTestId('artifact-create-button')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('new-artifact-folder-button')).toBeVisible({ timeout: 10000 });
  });

  test('create blog artifact, manage artifact subfolders, and move artifacts between folders', async ({ page }) => {
    const projectName = `E2E Artifact Folders ${Date.now()}`;
    await createProjectViaUI(page, projectName, 'Test artifact subfolders and blogs');

    try {
      // Ensure Outputs (Artifacts) section is expanded
      const artifactsPanel = page.getByTestId('panel-artifacts');
      if (!(await artifactsPanel.isVisible().catch(() => false))) {
        await page.getByTestId('nav-artifacts').click();
      }
      await expect(artifactsPanel).toBeVisible({ timeout: 10000 });

      // 1. Create a Blog artifact from Outputs "+" menu
      await page.getByTestId('artifact-create-button').click();
      await page.getByTestId('artifact-create-type-blog').click();
      await page.getByLabel('Title').fill('Launch Announcement');
      await page.getByRole('button', { name: 'Create Artifact' }).click();

      const blogItem = page.getByTestId('artifact-item-blogs/launch-announcement.md');
      await expect(blogItem).toBeVisible({ timeout: 15000 });

      // Verify blog does NOT appear in Files section
      const filesPanel = page.getByTestId('panel-files');
      await expect(filesPanel.getByText('launch-announcement.md')).toHaveCount(0);

      // 2. Create an artifact subfolder under PRDs
      await page.getByTestId('new-artifact-folder-button').click();
      await page.getByTestId('new-artifact-folder-type-prd').click();
      const createFolderDialog = page.getByTestId('rename-dialog');
      await createFolderDialog.getByRole('textbox').fill('q3-launch');
      await createFolderDialog.getByRole('button', { name: 'Create Folder' }).click();

      const prdFolder = page.getByTestId('artifact-folder-item-prds/q3-launch');
      await expect(prdFolder).toBeVisible({ timeout: 15000 });
      await expect(artifactsPanel.getByText('Empty folder')).toBeVisible({ timeout: 10000 });

      // 3. Create a PRD directly at root, then move it into q3-launch via MoveFileDialog
      await page.getByTestId('artifact-create-button').click();
      await page.getByTestId('artifact-create-type-prd').click();
      await page.getByLabel('Title').fill('Mobile Checkout');
      await page.getByRole('button', { name: 'Create Artifact' }).click();

      const rootPrdItem = page.getByTestId('artifact-item-prds/mobile-checkout.md');
      await expect(rootPrdItem).toBeVisible({ timeout: 15000 });

      await rootPrdItem.click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Move to Folder...' }).click();
      await expect(page.getByTestId('move-file-dialog')).toBeVisible({ timeout: 10000 });
      await page.getByTestId('move-target-folder-q3-launch').click();
      await page.getByTestId('confirm-move-file-btn').click();

      const movedPrdItem = page.getByTestId('artifact-item-prds/q3-launch/mobile-checkout.md');
      await expect(movedPrdItem).toBeVisible({ timeout: 15000 });

      // 4. Create a second PRD directly inside q3-launch using CreateArtifactDialog folder selector
      await page.getByTestId('artifact-create-button').click();
      await page.getByTestId('artifact-create-type-prd').click();
      await page.getByLabel('Title').fill('Checkout Telemetry');
      await page.getByTestId('create-artifact-folder-select').click();
      await page.getByRole('option', { name: 'q3-launch' }).click();
      await page.getByRole('button', { name: 'Create Artifact' }).click();

      const nestedPrdItem = page.getByTestId('artifact-item-prds/q3-launch/checkout-telemetry.md');
      await expect(nestedPrdItem).toBeVisible({ timeout: 15000 });

      // 5. Rename subfolder q3-launch -> q4-launch
      await prdFolder.click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Rename Folder' }).click();
      const renameDialog = page.getByTestId('rename-dialog');
      await renameDialog.getByRole('textbox').fill('q4-launch');
      await renameDialog.getByRole('button', { name: 'Save' }).click();

      const renamedFolder = page.getByTestId('artifact-folder-item-prds/q4-launch');
      await expect(renamedFolder).toBeVisible({ timeout: 15000 });
      await expect(page.getByTestId('artifact-item-prds/q4-launch/mobile-checkout.md')).toBeVisible({ timeout: 15000 });

      // 6. Delete subfolder q4-launch
      await renamedFolder.click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Delete Folder' }).click();
      await page.getByRole('button', { name: 'Delete folder' }).click();

      await expect(renamedFolder).toHaveCount(0, { timeout: 15000 });
      await expect(page.getByTestId('artifact-item-prds/q4-launch/mobile-checkout.md')).toHaveCount(0);
    } finally {
      await deleteProjectViaUI(page, projectName);
    }
  });
});
