import { test, expect, previewedFrame, previewFrame } from './extension';

// 公開リポジトリの PR。HTML ファイル 1 件だけを変更している。
// ログインしていないブラウザには旧 UI（/pull/N/files）が返る。新 UI の DOM は test/unit/pull.test.ts で見ている。
const PR = process.env.GITIFACT_E2E_PR ?? 'https://github.com/mdn/learning-area/pull/729/files';
const prButton = (page: import('@playwright/test').Page) => page.locator('[data-gitifact="pr-preview-button"]');
const diffButton = (page: import('@playwright/test').Page) => page.locator('[data-gitifact="pr-diff-button"]');

test('PR の Files changed で HTML ファイルに「Diff | Preview」を出し、差分と切り替えられる', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.goto(PR, { waitUntil: 'domcontentloaded' });
  const btn = prButton(page);
  await expect(btn).toHaveCount(1);
  await expect(btn).toBeVisible();
  // 差分を見るページなので自動では開かない。
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
  await expect(diffButton(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.gitifact-panel')).toHaveCount(0);
  const diff = page.locator('.file .js-file-content').first();
  await expect(diff).toBeVisible();

  await btn.click();
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
  await expect(diffButton(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.gitifact-panel')).toHaveCount(1);
  // 選択中の Preview をもう一度押しても閉じない。
  await btn.click();
  await expect(page.locator('.gitifact-panel')).toHaveCount(1);
  await expect(diff).toBeHidden();
  const inner = await previewedFrame(page, extensionId);
  await expect(inner.locator('table')).toHaveCount(1);
  // PR の head コミット時点のファイルを見ている。
  const pf = previewFrame(page, extensionId);
  expect(new URL(pf.url()).searchParams.get('ref')).toMatch(/^[0-9a-f]{40}$/);
  await expect(pf.locator('#ref')).toHaveText(/^[0-9a-f]{7}$/);

  // Diff を押すと差分に戻る。
  await diffButton(page).click();
  await expect(page.locator('.gitifact-panel')).toHaveCount(0);
  await expect(diff).toBeVisible();
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
  await expect(btn).toHaveCount(1);
});

test('PR の Conversation タブにはボタンを出さない', async ({ context }) => {
  const page = await context.newPage();
  await page.goto(PR.replace(/\/files$/, ''), { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  await expect(prButton(page)).toHaveCount(0);
});
