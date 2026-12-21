import { expect, test } from '@playwright/test';

test('予算0円の絞り込みは合計欄が空欄の事業を除き、原票に明記された0円を表示する', async ({ page }) => {
  await page.goto('/subcontracts?fiscalYear=2025&bmin=0&bmax=0');
  await expect(page.getByText('91件表示', { exact: true })).toBeVisible();
  await expect(page.getByText('0円', { exact: true }).first()).toBeVisible();
  await expect(page.locator('a[href^="/subcontracts/11?"]')).toHaveCount(0);
  const response = await page.request.get('/api/subcontracts/11?year=2026');
  expect(response.ok()).toBeTruthy();
  expect(await response.json()).toMatchObject({ budgetAmountStatus: 'blank', execAmountStatus: 'reported', execution: 246336727 });
});

test('委託構造は一覧の支出先名を検索し、開いた事業だけ明細を読む', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => requests.push(new URL(request.url()).pathname));
  // 遷移が200msを超えても、検索条件の遅延保存に遷移を取り消させない。
  await page.route('**/subcontracts/1?*', async route => {
    if (route.request().headers().rsc === '1') await new Promise(resolve => setTimeout(resolve, 400));
    await route.continue();
  });
  await page.goto('/subcontracts?fiscalYear=2025');
  await expect(page.getByText('5,826件表示', { exact: true })).toBeVisible();
  await page.getByPlaceholder(/ブロック・支出先で検索/).fill('飯野海運株式会社');
  await expect(page.getByText('3件表示', { exact: true })).toBeVisible();
  const results = page.locator('a[href^="/subcontracts/"]');
  await expect(results).toHaveCount(3);
  const ids = await results.evaluateAll(links =>
    links.map(link => new URL((link as HTMLAnchorElement).href).pathname.split('/').pop()).sort());
  expect(ids).toEqual(['1', '3893', '6220']);
  expect(requests).toContain('/data/subcontracts-list-2026.json');
  expect(requests).not.toContain('/data/subcontracts-2026.json');
  expect(requests.filter(path => path.startsWith('/api/subcontracts/'))).toHaveLength(0);
  const response = page.waitForResponse(r => {
    const url = new URL(r.url());
    return url.pathname === '/api/subcontracts/1' && url.searchParams.get('year') === '2026';
  });
  await results.filter({ hasText: '内閣人事局経費' }).click();
  expect((await response).ok()).toBeTruthy();
  await expect(page.getByText(/内閣人事局経費/).first()).toBeVisible();
  await expect(page).toHaveURL(/\/subcontracts\/1\?/);
  await page.goBack();
  await expect(page.getByPlaceholder(/ブロック・支出先で検索/)).toHaveValue('飯野海運株式会社');
  await expect(page.getByText('3件表示', { exact: true })).toBeVisible();
});

test('旧データだけがある環境でも同じ支出先を検索できる', async ({ page }) => {
  await page.route('**/data/subcontracts-list-2026.json', route => route.fulfill({ status: 404 }));
  await page.goto('/subcontracts?fiscalYear=2025&q=' + encodeURIComponent('飯野海運株式会社'));
  await expect(page.getByText('3件表示', { exact: true })).toBeVisible();
  await expect(page.locator('a[href^="/subcontracts/1?"]')).toHaveText(/内閣人事局経費/);
});
