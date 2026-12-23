import { expect, test, type Page } from '@playwright/test';

async function openRequest(page: Page, pid: string) {
  await page.goto('/quality?fiscalYear=2027&detail=' + pid + '#pd-money');
  return page.getByRole('dialog').locator('#pd-money').getByRole('region', { name: '2027年度概算要求' });
}

test('幅320pxで事業額と出典が先に読め、科目を開くと事業の内訳と原資料の目全体を区別できる', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const block = await openRequest(page, '5516');
  await expect(block).toContainText('2027年度の事業要求額', { timeout: 35_000 });
  await expect(block.locator('strong')).toHaveText('297,977,000円');
  await expect(block.getByRole('link', { name: /RS 2026年版/ })).toHaveAttribute('href', 'https://rssystem.go.jp/download-csv/2026');
  const toggle = block.getByRole('button', { name: /関連する予算科目と原資料（3件）/ });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  const item = block.getByRole('listitem').filter({ hasText: '地方創生支援委託費' });
  await expect(item).toContainText('目全体 261,865,000円');
  await expect(item).toContainText('2026年度予算 573,055,000円');
  await expect(item).toContainText('要求額1行');
  await expect(item).not.toContainText('%');
  await expect(item).toContainText('2026年度当初 記載なし');
  await expect(item).toContainText('2027年度要求 295,194,000円');
  await expect(item.getByRole('link')).toHaveAttribute('href', 'https://www.cao.go.jp/yosan/soshiki/r09/pdf/22.pdf#page=2');
  expect(await block.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await toggle.click();
  await expect(item).toHaveCount(0);
  await expect(block.locator('strong')).toHaveText('297,977,000円');
});

test('PCで概算要求の科目を開閉しても、目次は予算・執行の推移を選択したままにする', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 820 });
  const block = await openRequest(page, '5516');
  const nav = page.getByRole('dialog').getByRole('navigation', { name: 'この事業の目次' });
  const money = nav.getByRole('button', { name: '予算・執行の推移', exact: true });
  const toggle = block.getByRole('button', { name: /関連する予算科目と原資料/ });
  await expect(money).toHaveAttribute('aria-current', 'true');
  await toggle.click();
  const item = block.getByRole('listitem').filter({ hasText: '地方創生支援委託費' });
  await item.scrollIntoViewIfNeeded();
  await expect(item).toBeInViewport({ ratio: 1 });
  await expect(money).toHaveAttribute('aria-current', 'true');
  await toggle.click();
  await expect(item).toHaveCount(0);
  await expect(money).toHaveAttribute('aria-current', 'true');
  await nav.getByRole('button', { name: 'AI 評価', exact: true }).click();
  await expect(money).not.toHaveAttribute('aria-current', 'true');
});

test('事業の要求額は対応科目がなくても読め、0円・空欄・年度行なしを区別できる', async ({ page }) => {
  for (const [pid, value, note] of [
    ['715', '75,220,560,000円', '明細表で対応する目を確認できませんでした'],
    ['5510', '41,815,000円', '照合に使える当初予算の目がありません'],
    ['4347', '要求欄が空欄', ''],
    ['3954', '2026年度の行なし', ''],
    ['773', '0円', ''],
  ]) {
    const block = await openRequest(page, pid);
    await expect(block.locator('strong')).toHaveText(value, { timeout: 30_000 });
    if (note) {
      await expect(block).toContainText(note);
      await expect(block.getByRole('button')).toHaveCount(0);
    }
  }
});

test('別事業の概算要求は表示せず、同じ詳細から再取得できる', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true }));
  const path = '**/api/budget-request-links/5516';
  await page.route(path, async route => {
    const response = await route.fetch();
    await route.fulfill({ json: { ...await response.json(), pid: '97' } });
  });
  const block = await openRequest(page, '5516');
  const dialog = page.getByRole('dialog').locator('#pd-money');
  await expect(dialog.getByRole('alert')).toContainText('概算要求を取得できませんでした');
  await expect(block).toHaveCount(0);
  await page.unroute(path);
  await dialog.getByRole('button', { name: '概算要求を再取得' }).click();
  await expect(block.locator('strong')).toHaveText('297,977,000円');
});
