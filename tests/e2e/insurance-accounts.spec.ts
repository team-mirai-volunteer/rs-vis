import { test, expect } from '@playwright/test';
import type { SankeyChatContext } from '../../types/sankey-ai-chat';

test('国の税収から同年度の当初予算へ移り、世帯条件を共有URLに含めない', async ({ page, browserName, context }) => {
  await context.grantPermissions(browserName === 'webkit' ? ['clipboard-read'] : ['clipboard-read', 'clipboard-write']);
  await page.goto('/tax-burden');
  await page.getByRole('button', { name: '国の税収', exact: true }).click();
  await expect(page.getByRole('heading', { name: '一般会計の租税・印紙収入' })).toBeVisible();
  await page.getByRole('button', { name: '同年度の年金・労働保険を見る' }).click();
  await expect(page.getByRole('heading', { name: '2025年度 当初予算 · 年金特別会計' })).toBeVisible();
  await expect(page).toHaveURL(/tax-burden\?view=insurance&period=2025-initial&account=pension$/);
  await expect(page.getByText('差の内訳は未確認', { exact: false })).toHaveCount(0);
  await page.getByLabel('年度・基準').selectOption('2026-initial');
  await page.getByRole('button', { name: '労働保険特別会計' }).click();
  await expect(page).toHaveURL(/tax-burden\?view=insurance&period=2026-initial&account=labor$/);
  await page.getByRole('button', { name: 'この条件を共有する' }).click();
  await expect(page.getByText('共有URLをコピーしました。')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
  await page.reload();
  await expect(page.getByRole('heading', { name: '2026年度 当初予算 · 労働保険特別会計' })).toBeVisible();
  await expect(page.getByText('主な給付（2項目）')).toBeVisible();
  await expect(page.getByText(/差の内訳は未確認/)).toBeVisible();
  await page.getByRole('button', { name: 'データについて' }).click();
  const dialog = page.getByRole('dialog', { name: 'データと計算条件' });
  await expect(dialog).toContainText('労働保険特別会計');
  await expect(dialog).not.toContainText('選択世帯');
  await expect(dialog.getByRole('link', { name: /原表を入手/ })).toHaveAttribute('href', 'https://www.bb.mof.go.jp/server/2026/csv/DL202612001.zip');
  await expect(dialog.getByRole('link', { name: /制度変更/ })).toHaveAttribute('href', /2025_kakuron_7\.pdf$/);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '世帯の負担カーブ' }).click();
  await expect(page.getByRole('heading', { name: '年収と、税・保険料・給付の関係' })).toBeVisible();
});

test('未収録の年度は警告し、AIの同一ページ内の移動でも年度と会計を更新する', async ({ page }) => {
  await page.route('**/api/ai/sankey-chat', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { enabled: true } });
    return route.fulfill({ json: { message: '決算を開きます',
      navigate: { key: 'tax-burden', href: '/tax-burden?view=insurance&period=2023-settlement&account=labor', label: '国民負担' } } });
  });
  await page.goto('/tax-burden?view=insurance&period=2026-settlement&account=pension');
  await expect(page.getByText(/未収録のため/)).toBeVisible();
  await expect(page.getByRole('heading', { name: '2024年度 決算 · 年金特別会計' })).toBeVisible();
  await page.getByTestId('ai-assistant-open').click();
  const dialog = page.getByRole('dialog', { name: 'AIに聞く' });
  await dialog.locator('textarea').fill('2023年度決算の労働保険の内訳を見せて');
  await dialog.getByRole('button', { name: '送信する' }).click();
  await expect(page).toHaveURL(/view=insurance&period=2023-settlement&account=labor$/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: '2023年度 決算 · 労働保険特別会計' })).toBeVisible();
  await expect(page.getByText(/未収録のため/)).toHaveCount(0);
});

test('決算原表の勘定と給付を円単位で読み、表示中の会計だけをAIに渡す', async ({ page }) => {
  const requests: SankeyChatContext[] = [];
  await page.route('**/api/ai/sankey-chat', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { enabled: true } });
    requests.push(route.request().postDataJSON().context);
    return route.fulfill({ json: { message: '内訳テスト' } });
  });
  const modelRequests: string[] = [];
  await page.route('**/api/tax-burden/**', route => {
    modelRequests.push(route.request().url());
    return route.abort();
  });
  await page.goto('/tax-burden?view=insurance');
  await expect(page.getByRole('heading', { name: '2024年度 決算 · 年金特別会計' })).toBeVisible();
  await page.getByLabel('円単位で表示').check();
  await expect(page.getByText('37,753,361,896,274円')).toBeVisible();
  await expect(page.getByText('49,881,316,555,629円')).toBeVisible();
  await page.getByText('勘定間の資金移動', { exact: true }).click();
  await expect(page.getByText('業務勘定 → 健康勘定')).toBeVisible();
  await expect(page.getByText('64,618,000円')).toBeVisible();
  await page.getByText('その他の歳出', { exact: true }).click();
  await expect(page.getByText(/うち 保険料等交付金/)).toBeVisible();
  await page.getByRole('button', { name: '労働保険特別会計' }).click();
  await expect(page.getByText(/一般会計からの財源の受入、未経過保険料・支払備金の受入、雇用保険の印紙納付金/)).toBeVisible();
  await page.getByText(/図に含まれる全/).click();
  await expect(page.getByText('労災勘定・徴収勘定より受入')).toBeVisible();
  await expect(page.getByText('雇用勘定・育児休業給付金')).toBeVisible();
  await page.getByTestId('ai-assistant-open').click();
  const dialog = page.getByRole('dialog', { name: 'AIに聞く' });
  await dialog.locator('textarea').fill('保険料収入はどれ？');
  await dialog.getByRole('button', { name: '送信する' }).click();
  await expect(dialog.getByText('内訳テスト')).toBeVisible();
  expect(JSON.parse(requests[0].pageState!)).toMatchObject({
    年度と基準: '2024年度 決算', 会計: '労働保険特別会計', 保険料収入: 4189229929962, 図の保険収入: 8698816413762,
  });
  expect(requests[0].pageState).not.toMatch(/世帯|年収|国民年金勘定/);
  expect(modelRequests).toEqual([]);
});

test('モバイルで労働保険の決算からサンキー図へ移り、同じ内訳に戻る', async ({ page }) => {
  test.setTimeout(100000);
  await page.setViewportSize({ width: 320, height: 568 });
  const destination = '/tax-burden?view=insurance&period=2024-settlement&account=labor';
  await page.goto(destination);
  await page.getByLabel('円単位で表示').check();
  await page.getByText(/図に含まれる全/).click();
  expect(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('link', { name: 'サンキー図で保険収入を見る' }).click();
  const panel = page.getByTestId('unified-side-panel');
  await expect(panel).toContainText('保険収入（労働保険）', { timeout: 45000 });
  await expect(panel).toContainText('うち保険料収入 4.19兆円');
  await expect(panel).toContainText('按分した推計');
  const back = panel.getByRole('link', { name: /2024年度 決算の保険料・給付の内訳を見る/ });
  await expect(panel.getByRole('link', { name: '決算書の出典' })).toHaveAttribute('href', /DL202478001.zip$/);
  for (const [width, height] of [[390, 844], [360, 740], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await expect(back).toBeInViewport({ ratio: 0.95 });
  }
  await back.click();
  await expect(page).toHaveURL(destination);
  await expect(page.getByRole('heading', { name: '2024年度 決算 · 労働保険特別会計' })).toBeVisible();
});
