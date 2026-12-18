import { expect, test, type Page } from '@playwright/test';

const portrait = { width: 390, height: 664 };
const landscape = { width: 750, height: 340 };

test.use({ hasTouch: true, isMobile: true, viewport: portrait });
test.beforeEach(async ({ page }) => {
  await page.route('**/api/projects/*/comments?*', route => route.fulfill({
    json: { comments: [], total: 0, nextCursor: null },
  }));
});

test('図の列を選んで支出先まで進み、倍率と選択状態を変えず歳入に戻れる', async ({ page }) => {
  await page.goto('/budget-sankey');
  const picker = page.getByRole('combobox', { name: '左端に表示する列' });
  const chart = page.getByTestId('unified-canvas');
  await expect(picker).toBeVisible({ timeout: 45_000 });
  await expect(picker.locator('option:checked')).toContainText('歳入');
  const start = (await chart.boundingBox())!;
  await page.getByRole('button', { name: '右の列へ 会計' }).tap();
  await expect(picker.locator('option:checked')).toContainText('会計');
  const options = await picker.locator('option').allTextContents();
  await picker.selectOption({ label: options.find(name => name.endsWith('支出先'))! });
  await expect(picker.locator('option:checked')).toContainText('支出先');
  const end = (await chart.boundingBox())!;
  expect(end.x).toBeLessThan(start.x - portrait.width);
  expect(end.width).toBe(start.width);
  expect(end.y).toBe(start.y);
  await expect(page.getByTestId('unified-side-panel')).toHaveCount(0);
  await picker.selectOption('0');
  expect((await chart.boundingBox())!.x).toBeCloseTo(start.x);
  const headers = chart.locator('g > g > text').filter({ hasText: /^(歳入|会計)_/ });
  await expect(headers).toHaveCount(2);
  // WebKit の boundingBox() は SVG の text で親の座標を返すため、描画後の両見出しを同時に測る。
  const [left, right] = await headers.evaluateAll(nodes => nodes.map(node => {
    const { left, right, top, width } = node.getBoundingClientRect();
    return { left, right, top, width };
  }));
  expect(left.width).toBeGreaterThan(0);
  expect(right.width).toBeGreaterThan(0);
  expect(left.left).toBeGreaterThanOrEqual(0);
  expect(left.right).toBeLessThan(right.left);
  expect(right.right).toBeLessThanOrEqual(portrait.width);
  const nav = (await page.getByRole('group', { name: '図の列を移動' }).boundingBox())!;
  expect(nav.y + nav.height).toBeLessThan(Math.min(left.top, right.top));
});

async function openDetails(page: Page, sel: string) {
  const query = new URLSearchParams({ year: '2024', b: 'initial', sel });
  await page.goto('/budget-sankey?' + query);
  const panel = page.getByTestId('unified-side-panel');
  const details = panel.getByRole('region', { name: /の詳細$/ }).first();
  await expect(details).toBeVisible({ timeout: 35_000 });
  return { panel, details };
}

test('歳入の件数が隣のタブに重ならず、文字拡大時も最後の支出先を開ける', async ({ page }) => {
  const { panel, details } = await openDetails(page, 'revenue-acct-general|tax|相続税');
  const tabs = panel.getByRole('tab');
  await expect(tabs).toHaveCount(6);
  for (const size of ['100%', '135%']) {
    await page.evaluate(s => { document.documentElement.style.fontSize = s; }, size);
    expect(await tabs.evaluateAll(items => items.every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true);
    expect(await details.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(portrait.width);
  }
  await panel.getByRole('tab', { name: /^支出先/ }).tap();
  const rows = panel.getByRole('tabpanel');
  await rows.scrollIntoViewIfNeeded();
  await expect(rows.getByRole('button').first()).toBeInViewport();
});

test('長い支出先名の選択を保って横向きで図と詳細を切り替え、縦向きに戻れる', async ({ page }) => {
  const { panel, details } = await openDetails(page, 'r-3894');
  await expect(details).toContainText('能登半島地震');
  // 回転直後に一瞬だけPC用パネルに戻ると、高さが31〜84pxに縮み、見出しで金額が切れる。
  const sample = await details.evaluateHandle(el => {
    const heights: number[] = [];
    const observer = new ResizeObserver(() => heights.push(el.clientHeight));
    observer.observe(el);
    return { observer, heights };
  });
  await page.setViewportSize(landscape);
  await page.evaluate(() => { document.documentElement.style.fontSize = '135%'; });
  const collapse = panel.getByRole('button', { name: /図を見る（詳細を畳む）/ });
  await expect(collapse).toBeInViewport({ ratio: 0.95 });
  // 同額の内訳行に先立つ、見出しの受取額を確認する。
  const amount = details.getByText('4999.50万円', { exact: true }).first();
  await expect(amount).toBeInViewport({ ratio: 0.95 });
  await page.setViewportSize({ width: 640, height: 340 });
  await expect(amount).toBeInViewport({ ratio: 0.95 });
  await page.setViewportSize(landscape);
  await expect(panel.getByRole('button', { name: '詳細を大きく表示' })).toHaveCount(0);
  const heights = await sample.evaluate(({ observer, heights }) => {
    observer.disconnect();
    return heights;
  });
  expect(heights.length).toBeGreaterThan(0);
  expect(Math.min(...heights)).toBeGreaterThan(100);
  await collapse.tap();
  await expect(details).toBeHidden();
  await panel.getByRole('button', { name: '詳細を表示', exact: true }).tap();
  await expect(details).toBeVisible();
  await panel.getByRole('tab').last().tap();
  const rows = panel.getByRole('tabpanel');
  await rows.scrollIntoViewIfNeeded();
  await expect(rows.getByRole('button').first()).toBeInViewport();
  await page.setViewportSize(portrait);
  await panel.getByRole('button', { name: '詳細を大きく表示' }).tap();
  await expect(panel.getByRole('button', { name: '詳細を小さく表示' })).toBeVisible();
  await expect(details).toContainText('能登半島地震');
  expect(await details.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('横向きの事業詳細で年度比較と選択解除の操作が切れない', async ({ page }) => {
  const { panel } = await openDetails(page, 'project-budget-1503');
  for (const size of [landscape, { width: 568, height: 320 }]) {
    await page.setViewportSize(size);
    await expect(panel.getByRole('button', { name: /図を見る/ })).toBeInViewport();
    await expect(panel.getByRole('button', { name: '詳細を大きく表示' })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: '年度比較' })).toBeInViewport({ ratio: 0.95 });
  }
  const clear = panel.getByRole('button', { name: '選択を解除' });
  await expect(clear).toBeInViewport({ ratio: 0.95 });
  await clear.tap();
  await expect(panel).toHaveCount(0);
});
