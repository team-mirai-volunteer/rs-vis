import { test, expect } from '@playwright/test';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { REQUEST_DOWNLOAD_PATH, budgetRequestResponse, parseBudgetRequestFilters } from '../../app/lib/budget-requests';
import { IGOMUNI_URL, REQUEST_PUBLISHERS, REQUEST_TERMS_PATH } from '../../app/lib/budget-request-sources';
import catalog from '../../public/rs-csv-links.json';
import { requestDataset } from '../fixtures/budget-requests-ui';

test('スマホ幅でも公式ZIPと加工明細を選び、出典に戻れる', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/analyze');
  await page.locator('summary').filter({ hasText: '元のCSVや概算要求' }).click();
  for (const file of catalog.files.filter(f => f.code === '2-1')) {
    await expect(page.getByRole('link', { name: `${file.sheetYear}年版（ZIP）` })).toHaveAttribute('href', file.url);
  }
  const fileLink = page.getByRole('link', { name: '抽出した全明細' });
  await expect(fileLink).toHaveAttribute('href', REQUEST_DOWNLOAD_PATH);
  const [download] = await Promise.all([page.waitForEvent('download'), fileLink.click()]);
  const data = JSON.parse(gunzipSync(readFileSync(await download.path())).toString('utf8'));
  expect(data.records.length).toBeGreaterThan(0);
  expect(data.metadata.attribution.external.url).toBe(IGOMUNI_URL);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const terms = page.getByRole('link', { name: '掲載元別の利用条件' });
  await expect(terms).toHaveAttribute('href', REQUEST_TERMS_PATH);
  await terms.click();
  const sources = page.locator('#budget-request-sources');
  await expect(sources).toBeInViewport();
  await sources.locator('summary').click();
  await expect(sources.getByRole('link')).toHaveCount(REQUEST_PUBLISHERS.length);
  await expect(sources.getByRole('link', { name: '裁判所', exact: true })).toHaveAttribute('href', 'https://www.courts.go.jp/outline/index.html');
  await expect(page.locator(`a[href="${IGOMUNI_URL}"]`)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('概算要求の資料一覧で配布版と原資料の利用条件を確認できる', async ({ page }) => {
  const data = requestDataset();
  Object.assign(data.documents[0], {
    ministry: '経済産業省', url: 'https://www.meti.go.jp/test.pdf', validation: ['外部抽出: igomuni'],
  });
  await page.route(/\/api\/budget-requests\?/, route => route.fulfill({
    json: budgetRequestResponse(data, parseBudgetRequestFilters(new URL(route.request().url()).searchParams)),
  }));
  await page.goto('/budget-requests?view=documents&ministry=' + encodeURIComponent('経済産業省'));
  await expect(page.getByRole('link', { name: '抽出した全明細' })).toHaveAttribute('href', REQUEST_DOWNLOAD_PATH);
  const entry = page.getByTestId('request-document').filter({ has: page.locator(`a[href="${IGOMUNI_URL}"]`) }).first();
  await entry.locator('summary').click();
  await expect(entry.getByText('抽出データ公開日時')).toBeVisible();
  await expect(entry.getByRole('link', { name: '経済産業省の利用条件' })).toHaveAttribute('href', 'https://www.meti.go.jp/main/rules.html');
});
