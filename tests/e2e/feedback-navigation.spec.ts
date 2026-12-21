import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 1600, height: 960 } });
test.beforeEach(async ({ page }) => {
  await page.route('**/api/projects/*/comments?*', route => route.fulfill({
    json: { comments: [], total: 0, nextCursor: null },
  }));
});

const status = (page: Page) => page.getByRole('status', { name: '事業者の絞り込み結果' });
const headerLink = (page: Page, path: string) => page.locator('header nav[aria-label="主要ビュー"] a[href^="' + path + '?"]');
const panel = (page: Page) => page.getByTestId('unified-side-panel');

test('絞り込み前の母集団で同点順位を示し、所見の保留と執行透明性の未評価を別に説明する', async ({ page }) => {
  await page.goto('/quality?fiscalYear=2024&q=1158&detail=1158');
  await expect(page.getByTestId('quality-match-count')).toHaveText('1');
  const detail = page.getByRole('dialog');
  await expect(detail).toContainText('5,794事業中5,720位（同点19事業）');
  await expect(detail).toContainText('所見保留・点数算入');
  await expect(detail).toContainText('推奨は再確認が必要');
  await expect(detail).toContainText('執行額が0円のため未評価');
});

test('執行透明性0点でも間接経費の記載があれば執行額との一致・差額を確認できる', async ({ page }) => {
  for (const [id, text] of [['425', '18,195,000円で、執行額と一致します'], ['2209', '74,000円で、執行額とは400円の差があります']]) {
    await page.goto('/quality?fiscalYear=2025&detail=' + id);
    const detail = page.getByRole('dialog');
    await expect(detail).toContainText('支出先明細（RS 5-1）がないため、本サイトの基準で0点');
    await expect(detail).toContainText(text);
  }
});

test('同じ年度の評価一覧・事業者別・サンキー図を行き来して事業と一覧の検索条件を保つ', async ({ page }) => {
  await page.goto('/quality?fiscalYear=2024');
  const search = page.getByPlaceholder('事業名・PID・組織名で検索...');
  const min = page.getByLabel('予算の下限', { exact: true });
  await search.fill('ＧＩＧＡ');
  await min.fill('1億');
  await page.getByRole('columnheader', { name: /PID/ }).click();
  const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: '1503', exact: true }) });
  await row.getByRole('button', { name: '詳細', exact: true }).click();
  const detail = page.getByRole('dialog').filter({ hasText: 'GIGA' });
  await detail.getByRole('link', { name: /事業者別で見る/ }).click();
  await expect(status(page)).toContainText('26事業者・明細30件');
  await expect(page).toHaveURL(url => url.searchParams.get('fiscalYear') === '2024' && url.searchParams.get('project') === '1503');
  await page.goBack();
  await detail.getByRole('link', { name: /サンキー図で見る/ }).click();
  await expect(panel(page).getByRole('link', { name: '事業者別', exact: true })).toHaveAttribute('href', /fiscalYear=2024&project=1503/);
  await expect(panel(page).getByRole('link', { name: '評価一覧', exact: true })).toHaveAttribute('href', /fiscalYear=2024&detail=1503/);
  await expect(headerLink(page, '/vendors')).toHaveAttribute('href', /project=1503/);
  await headerLink(page, '/quality').click();
  await expect(search).toHaveValue('ＧＩＧＡ');
  await expect(min).toHaveValue('1億');
  await expect(page.getByRole('columnheader', { name: /PID.*↑/ })).toBeVisible();
  await expect(row).toBeVisible();
  await expect(detail).toBeHidden();
  await expect(page).toHaveURL(url => url.searchParams.get('fiscalYear') === '2024' && !url.searchParams.has('detail'));
});

test('明細から図に移動し、ブラウザの戻るでは事業者を、ヘッダーでは一覧だけを復元する', async ({ page }) => {
  const number = '6500001002963';
  await page.goto('/vendors?fiscalYear=2025&kind=company&route=direct&search=all&q=' + number);
  await expect(status(page)).toContainText('1事業者・明細1件');
  await page.locator('tr[data-vendor] button').first().click();
  const heading = page.getByRole('heading', { name: '南海放送株式会社' });
  await expect(heading).toBeVisible();
  const link = page.getByRole('region', { name: '支出明細' }).getByRole('link', { name: 'サンキー図で見る' });
  await link.click();
  await expect(panel(page)).toBeVisible();
  await expect(page).toHaveURL(url => url.searchParams.get('year') === '2025' && url.searchParams.get('sel') === 'project-budget-807');
  await page.goBack();
  await expect(heading).toBeVisible();
  await link.click();
  await expect(panel(page)).toBeVisible();
  await headerLink(page, '/vendors').click();
  await expect(status(page)).toContainText('1事業者・明細1件');
  await expect(page).toHaveURL(url => !url.searchParams.has('vendor') && url.searchParams.get('kind') === 'company'
    && url.searchParams.get('route') === 'direct' && url.searchParams.get('q') === number && url.searchParams.get('search') === 'all');
  await expect(heading).toBeHidden();
});

test('ページ切替メニューでも図の条件を同年度でだけ復元する', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/budget-sankey?year=2024&b=settlement&fpq=GIGA&cols=mi,pr,ps,re&fnrs=0');
  await expect(page.getByTestId('unified-node').first()).toBeAttached({ timeout: 45_000 });
  const menu = page.getByRole('button', { name: 'ページ切替メニュー' });
  const nav = page.getByRole('navigation', { name: '全ページ' });
  await menu.click();
  await nav.locator('a[href="/quality?fiscalYear=2024"]').click();
  const year = page.getByLabel('年度', { exact: true });
  await expect(year).toHaveValue('2025');
  await year.selectOption('2026');
  await menu.click();
  const link = nav.locator('a[href^="/budget-sankey?"]');
  await expect(link).toHaveAttribute('href', '/budget-sankey?year=2025');
  await page.keyboard.press('Escape');
  await year.selectOption('2025');
  await menu.click();
  await expect(link).toHaveAttribute('href', /fpq=GIGA/);
  await link.click();
  await expect(page.getByTestId('unified-node').first()).toBeAttached({ timeout: 45_000 });
  await expect(page).toHaveURL(url => url.searchParams.get('year') === '2024' && url.searchParams.get('fpq') === 'GIGA');
});
