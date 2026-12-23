import { expect, test, type Page } from '@playwright/test';

const route = '/budget-sankey?year=2027&b=request';
const node = (page: Page, column: string) => page.locator(`[data-testid="unified-node"][data-column="${column}"]`);
const title = (page: Page, text: string) => page.getByTestId('unified-canvas').locator('text').filter({ hasText: new RegExp('^' + text) });

async function open(page: Page, url = route) {
  await page.goto(url);
  await expect(page.getByTestId('unified-canvas')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('unified-node').first()).toBeAttached();
}

test('2027年度も統合の会計・所管・項・事業と同じ操作で全会計をたどれる', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 950 });
  await open(page, '/budget-sankey?year=2027');
  await expect(page.getByLabel('基準', { exact: true })).toHaveValue('request');
  await expect(page.getByLabel('表示プリセット')).toHaveValue('full');
  await expect(page).toHaveURL(/b=request/);
  const labels = await page.getByTestId('unified-canvas').locator('text').evaluateAll(all =>
    all.map(n => n.textContent?.split(' ')[0]).filter(t => t?.endsWith('_2027')));
  expect(labels).toEqual(['会計_2027', '所管_2027', '項_2027', '事業_2027']);
  await expect(title(page, '事業_2027')).toContainText('翌年度要求額');
  await expect(page.getByTestId('unified-basis-notice')).toHaveCount(0);
  await expect(node(page, 'account')).toHaveCount(13);
  await expect(node(page, 'account').filter({ hasText: '一般会計' })).toContainText('143.07兆円');
  await expect(node(page, 'account').filter({ hasText: '年金' })).toContainText('104.41兆円');
  await expect(node(page, 'ministry').filter({ hasText: /^防災庁/ })).toContainText('638.00億円');

  await page.getByLabel('表示設定を開く').click();
  await page.getByLabel(/国債整理基金特会・交付税特会を含める/).check();
  await expect(page).toHaveURL(/fbig=1/);
  await expect(node(page, 'account')).toHaveCount(15);
  await expect(node(page, 'account').filter({ hasText: /^国債整理基金/ })).toContainText('227.53兆円');
  await page.getByLabel('拡大', { exact: true }).click();
  await expect(page.getByTitle('クリックしてズーム率を入力')).not.toHaveText('100%');
  await page.getByLabel('全体を表示', { exact: true }).click();
  await expect(page.getByTitle('クリックしてズーム率を入力')).toHaveText('100%');
  await page.getByLabel('絞り込みを開く').click();
  await expect(page.getByLabel('名前の検索対象')).toHaveValue('all');
  await expect(page.getByLabel('名前の検索対象').locator('option[value="awards"]')).toHaveCount(1);
  await expect(page.getByLabel('名前の検索対象').locator('option[value="exact"]')).toHaveCount(0);
  await expect(page.getByText('要求額', { exact: true })).toBeVisible();
  await page.getByLabel('特別会計', { exact: true }).check();
  await expect(node(page, 'account')).toHaveCount(14);
  await expect(node(page, 'account').filter({ hasText: '一般会計' })).toHaveCount(0);
});

test('選択した事業の表示位置だけを合わせ、件数と列設定を保って年度を往復できる', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await open(page, '/budget-sankey?year=2026&b=initial&sel=project-budget-20464');
  await expect(title(page, '歳入_2026')).toBeVisible();
  await page.getByLabel('項の件数を増やす').click();
  await expect(page.getByLabel('項の表示件数')).toHaveText('41');
  for (const year of [2027, 2026, 2027]) {
    await page.getByLabel('年度', { exact: true }).selectOption(String(year));
    await expect(page).toHaveURL(new RegExp('year=' + year), { timeout: 60_000 });
    await expect(page.getByLabel('基準', { exact: true })).toHaveValue(year === 2027 ? 'request' : 'initial');
    await expect(title(page, '歳入_' + year)).toHaveCount(year === 2027 ? 0 : 1);
    await expect(page.getByLabel('項の表示件数')).toHaveText('41');
    await expect(page.locator('[data-selected="true"]')).toContainText('芸術家等の尊厳');
    await expect(page.getByTestId('unified-side-panel')).toContainText('予算事業ID 20464');
    await expect(page).toHaveURL(/sel=project-budget-20464/);
    await expect(page).toHaveURL(/opr=[1-9]/);
  }
  expect(errors).toEqual([]);
});

test('会計の内訳と原表、検索した項の出典を共通の詳細パネルから開ける', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  await node(page, 'account').filter({ hasText: '一般会計' }).getByTestId('unified-node-body').click();
  const panel = page.getByTestId('unified-side-panel');
  await expect(panel).toContainText('143兆656億円');
  await expect(panel).toContainText('12兆1,730億円');
  await expect(panel.getByRole('link', { name: '財務省の集計表' })).toHaveAttribute('href', /sy20260904\.pdf$/);
  await page.getByLabel('事業や支出先を検索').fill('基礎年金');
  const result = page.locator('button').filter({ has: page.locator('span.truncate') })
    .filter({ has: page.locator('span', { hasText: /^項$/ }) }).first();
  await result.click();
  await expect(page).toHaveURL(/sel=sec-/);
  await expect(panel.getByRole('link', { name: '概算要求の項を開く' })).toHaveAttribute('href', /^\/budget-requests\?kou=k/);
  await expect(panel.getByRole('link', { name: '概算要求の出典' })).toHaveAttribute('href', /^https:.*\.pdf#page=/);
  await page.getByLabel('表示プリセット').selectOption('section');
  await expect(title(page, '目_2027')).toBeAttached();
  await expect(title(page, '所管_2027')).toHaveCount(0);
});

test('翌年度要求額で事業を表示し、府省庁基準も同じデータで切り替える', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 960 });
  await open(page, route + '&sel=project-budget-1586');
  const panel = page.getByTestId('unified-side-panel');
  await expect(panel).toContainText('1,251,230,487,000円');
  await expect(panel).toContainText('帯を比例縮小');
  await expect(panel.getByRole('link', { name: '評価一覧（2027年度要求）' }))
    .toHaveAttribute('href', '/quality?fiscalYear=2027&detail=1586');
  await expect(page.locator('[data-request-scaled="true"]').first()).toBeAttached();
  await page.getByLabel('基準', { exact: true }).selectOption('ministry');
  await expect(title(page, '府省庁_2027')).toContainText('翌年度要求額');
  await expect(title(page, '会計_2027')).toHaveCount(0);
  await expect(panel).toContainText('国立大学法人の運営に必要な経費');
  await page.getByLabel('基準', { exact: true }).selectOption('request');
  await expect(title(page, '会計_2027')).toBeAttached();
  await expect(panel).toContainText('国立大学法人の運営に必要な経費');
});

test('旧リンクから特別会計を開き、再読込後にも選択とフィルターが復元される', async ({ page }) => {
  await open(page, route + '&account=special&sel=pension');
  await expect(page).toHaveURL(/sel=acct-sp-/);
  await expect(page).toHaveURL(/fac=special/);
  await expect(node(page, 'account')).toHaveCount(14);
  const panel = page.getByTestId('unified-side-panel');
  await expect(panel.getByRole('link', { name: '基礎年金勘定' })).toHaveAttribute('href', /\.pdf#page=/);
  await page.reload();
  await expect(page.locator('[data-selected="true"]')).toContainText('年金');
  await expect(panel).toContainText('勘定別の概算要求額');
});

test('スマートフォンでは同じ列送りと表示設定を使い、前年度の落札条件で図が空にならない', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, route + '&faw=exact&fq=落札者&fsmin=1000');
  await expect(page.getByRole('group', { name: '図の列を移動' })).toBeVisible();
  await expect(page.getByLabel('表示数と表示設定')).toBeVisible();
  await page.getByRole('button', { name: /^右の列へ 所管/ }).click();
  await expect(page.getByLabel('左端に表示する列')).toHaveValue('1');
  await page.getByLabel('左端に表示する列').selectOption('3');
  await expect(page.getByLabel('左端に表示する列')).toHaveValue('3');
  await expect(page).not.toHaveURL(/faw=|fsmin=/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('概算要求の明細画面からは全15会計を同じ図で開く', async ({ page }) => {
  await page.goto('/budget-requests');
  const link = page.getByRole('link', { name: '要望・投資枠を含む全体をサンキー図で見る' });
  await expect(link).toHaveAttribute('href', route + '&fbig=1');
  await link.click();
  await expect(node(page, 'account')).toHaveCount(15, { timeout: 60_000 });
  await expect(page.getByLabel('基準', { exact: true })).toHaveValue('request');
});

test('項の番号が変わっても、会計・所管・勘定の一致する基礎年金給付費を年度の往復で保持する', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 950 });
  const section = (code: string) => `sec-special|厚生労働省|年金|基礎年金勘定|${code}|基礎年金給付費`;
  await open(page, '/budget-sankey?year=2026&b=initial&sel=' + encodeURIComponent(section('01')));
  const selected = page.locator('[data-selected="true"]');
  await expect(selected).toContainText('基礎年金給付費');
  const widths = () => page.locator('header select').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().width));
  const initialWidths = await widths();
  expect(initialWidths.length).toBeGreaterThanOrEqual(3);
  for (const [year, code] of [['2027', '010'], ['2026', '01'], ['2027', '010']]) {
    await page.getByLabel('年度', { exact: true }).selectOption(year);
    await expect.poll(() => new URL(page.url()).searchParams.get('sel'), { timeout: 30_000 }).toBe(section(code));
    await expect.poll(widths).toEqual(initialWidths);
    await expect(selected).toContainText('基礎年金給付費');
    await expect(page.getByTestId('unified-side-panel')).toContainText('基礎年金勘定');
  }
});
