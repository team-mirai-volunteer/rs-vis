import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  // クリック座標だけを固定し、事業詳細・評価・支出先は実際のAPIで確認する。
  await page.route('**/api/project-map?*', route => route.fulfill({ json: {
    year: Number(new URL(route.request().url()).searchParams.get('year')),
    model: 'test', generatedAt: '', quality: { kmeansAriVsPolicyCategory: 0 },
    bounds: { minX: -1, maxX: 1, minY: -1, maxY: 1 }, clusters: [],
    points: [{ pid: '1503', name: 'GIGAスクール構想', ministry: '文部科学省', x: 0, y: 0, c: 0,
      budget: 508000000, exec: 600000000, score: 50, prop: 50, nec: 50, years: 5, cat: null, rec: null }],
    summary: { total: 1, ministries: [{ name: '文部科学省', count: 1 }], scored: 1 },
  } }));
  await page.route('**/api/projects/*/comments?*', route => route.fulfill({ json: { comments: [], total: 0, nextCursor: null } }));
});

test('実データで予算未記載と執行未記載を別に表示し、金額0円を補わない', async ({ page }) => {
  await page.unroute('**/api/project-map?*');
  await page.goto('/project-bubble?fiscalYear=2025&v=map&pid=11');
  const panel = page.getByRole('region', { name: /の詳細$/ });
  await expect(panel.getByText('PID 11', { exact: false })).toBeVisible({ timeout: 45_000 });
  await expect(panel.getByText('記載なし', { exact: true }).first()).toBeVisible();
  await panel.getByRole('tab', { name: '事業(支出)' }).click();
  await expect(panel.getByRole('tabpanel')).toContainText('2.46億円');
  await page.goto('/project-bubble?fiscalYear=2025&v=map&pid=160');
  await expect(panel.getByText('PID 160', { exact: false })).toBeVisible({ timeout: 45_000 });
  await panel.getByRole('tab', { name: '事業(支出)' }).click();
  await expect(panel.getByRole('tabpanel')).toContainText('記載なし');
});

test('共有URLの年度だけを取りに行き、事業の選択をその年度で復元する', async ({ page }) => {
  const years: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/project-map') years.push(url.searchParams.get('year')!);
  });
  await page.goto('/project-bubble?fiscalYear=2024&v=map&pid=1503');
  await expect(page.getByRole('region', { name: /GIGA.*の詳細/ })).toBeVisible();
  await expect(page.getByLabel('年度', { exact: true })).toHaveValue('2025');
  expect(years).toEqual(['2025']);
});

test('前の年度の通信を中止し、読込中だったURLの選択を次の年度に引き継がない', async ({ page }) => {
  let release!: () => void;
  const paused = new Promise<void>(resolve => { release = resolve; });
  const path = '**/api/project-map?year=2026';
  await page.route(path, async route => {
    await paused;
    await route.fallback();
  });
  const pending = page.waitForRequest(path);
  try {
    await page.goto('/project-bubble?fiscalYear=2025&v=map&pid=1503');
    const previous = await pending;
    await page.getByLabel('年度', { exact: true }).selectOption('2025');
    await expect(page.locator('canvas')).toBeVisible();
    release();
    await expect.poll(() => previous.failure()).not.toBeNull();
    await expect(page).toHaveURL(/fiscalYear=2024/);
    await expect(page).not.toHaveURL(/pid=/);
    await expect(page.getByRole('region', { name: /GIGA.*の詳細/ })).toHaveCount(0);
    await expect(page.getByText(/読み込みに失敗しました/)).toHaveCount(0);
  } finally {
    release();
  }
});

test('支出先の応答前に事業のみへ往復しても同じ年度の支出先は1回だけ取得する', async ({ page }) => {
  let release!: () => void;
  const paused = new Promise<void>(resolve => { release = resolve; });
  const years: number[] = [];
  await page.route('**/api/project-map/spending?*', async route => {
    const year = Number(new URL(route.request().url()).searchParams.get('year'));
    years.push(year);
    await paused;
    await route.fulfill({ json: { year, recipients: [], placeholders: [], projectSpending: {},
      summary: { recipients: 0, links: 0, excludedPlaceholders: 0 } } });
  });
  try {
    await page.goto('/project-bubble?fiscalYear=2025');
    const view = page.getByLabel('ビュー', { exact: true });
    const loading = page.getByText('支出先を読み込み中…');
    await expect.poll(() => years.length).toBe(1);
    await view.selectOption('map');
    await expect(loading).toBeHidden();
    await view.selectOption('spending');
    await expect(loading).toBeVisible();
    release();
    await expect(loading).toBeHidden();
    await expect(page.getByText(/支出先の読み込みに失敗しました/)).toHaveCount(0);
    await page.getByLabel('年度', { exact: true }).selectOption('2025');
    await expect.poll(() => years).toEqual([2026, 2025]);
    await expect(loading).toBeHidden();
  } finally {
    release();
  }
});

test('支出先の失敗後に同年度で再試行でき、成功後は再取得しない', async ({ page }) => {
  const years: string[] = [];
  await page.route('**/api/project-map/spending?*', route => {
    const year = new URL(route.request().url()).searchParams.get('year')!;
    years.push(year);
    if (years.length <= 2) return route.fulfill({ status: 503, json: {} });
    return route.fulfill({ json: { year: Number(year), recipients: [], placeholders: [], projectSpending: {},
      summary: { recipients: 0, links: 0, excludedPlaceholders: 0 } } });
  });
  await page.goto('/project-bubble?fiscalYear=2025');
  const retry = page.getByRole('button', { name: '支出先を再試行' });
  const view = page.getByLabel('ビュー', { exact: true });
  await expect(retry).toBeVisible();
  expect(years).toEqual(['2026']);
  await view.selectOption('map');
  await expect(retry).toBeHidden();
  await view.selectOption('spending');
  await expect(retry).toBeVisible();
  expect(years).toEqual(['2026', '2026']);
  await retry.click();
  await expect.poll(() => years.length).toBe(3);
  await expect(retry).toBeHidden();
  await expect(page.getByText('支出先を読み込み中…')).toHaveCount(0);
  await view.selectOption('map');
  await view.selectOption('spending');
  await expect(page.locator('canvas')).toBeVisible();
  expect(years).toEqual(['2026', '2026', '2026']);
});

test('選択と異なる年度の応答を事業や支出先のデータに使わない', async ({ page }) => {
  await page.route('**/api/project-map?year=2026', route => route.fulfill({ json: { year: 2024 } }));
  await page.route('**/api/project-map/spending?*', route => route.fulfill({ json: { year: 2026 } }));
  await page.goto('/project-bubble?fiscalYear=2025');
  await expect(page.getByText(/選択した年度と事業のデータが一致しません/)).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(0);
  await page.getByLabel('年度', { exact: true }).selectOption('2025');
  await expect(page.locator('canvas')).toBeVisible();
  await expect(page.getByText(/選択した年度と支出先のデータが一致しません/)).toBeVisible();
  await expect(page.getByText(/選択した年度と事業のデータが一致しません/)).toHaveCount(0);
});

test('バブル図の年度比較は実績年度で開き、閉じても事業の選択を保つ', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/project-bubble?v=map&fiscalYear=2024');
  await page.locator('canvas').click();
  const panel = page.getByRole('region', { name: /GIGA.*の詳細/ });
  const open = panel.getByRole('button', { name: '年度比較' });
  await expect(open).toBeVisible();
  await open.click();
  const dialog = page.getByRole('dialog', { name: /GIGA.*の年度比較/ });
  await expect(dialog.getByRole('combobox', { name: '比較する年度' })).toHaveValue('2024');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  await expect(page).toHaveURL(/pid=1503/);
});

test.describe('スマホの絞り込み', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 568 } });

  test('事業と支出先を検索し、狭い画面でも条件を保って図に戻れる', async ({ page }) => {
    await page.goto('/project-bubble?fiscalYear=2024');
    await expect(page.locator('canvas')).toBeVisible();
    const toggle = page.getByRole('button', { name: /^絞り込みと表示切替/ });
    await toggle.tap();
    const search = page.getByPlaceholder('事業名・事業IDで検索');
    await search.tap();
    await search.fill('該当なし');
    await expect(toggle).toContainText('0事業');
    await search.fill('GIGA');
    await expect(toggle).toContainText('1事業');
    await page.getByPlaceholder('支出先名で検索').filter({ visible: true }).tap();
    await toggle.tap();
    await expect(search).toBeHidden();
    await expect(page).toHaveURL(/q=GIGA/);
    await toggle.tap();
    await expect(search).toHaveValue('GIGA');
    await search.press('Enter');
    await expect(search).toBeHidden();
  });
});

for (const width of [1440, 900, 390]) {
  test(`bubble detail floats alongside controls or opens as a sheet without the size legend (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/project-bubble?v=map&fiscalYear=2024');
    const canvas = page.locator('canvas');
    await expect(canvas).toBeVisible();
    await canvas.click();
    const panel = page.getByRole('region', { name: /GIGA.*の詳細/ });
    await expect(panel).toBeVisible();
    await expect(page).toHaveURL(/pid=1503/);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(panel.getByText('検証可能性', { exact: true })).toBeVisible();
    const bounds = (await panel.boundingBox())!;
    const search = width >= 1280 ? (await page.getByPlaceholder('事業名・事業IDで検索').boundingBox())! : null;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    if (width >= 1280) {
      expect(bounds.x).toBeGreaterThan(search!.x + search!.width);
    } else {
      // 1024px 未満では左の列を畳み、詳細を開いている間は表示切替（大きさ）のカードを隠して詳細だけを出す
      await expect(page.getByLabel('バブルの大きさ')).toBeHidden();
      expect(bounds.y).toBeGreaterThanOrEqual(0);
    }
    const toggle = panel.getByRole('button', { name: '事業概要', exact: true });
    await toggle.scrollIntoViewIfNeeded();
    const label = (await toggle.locator('span').boundingBox())!;
    const icon = (await toggle.locator('svg').boundingBox())!;
    const button = (await toggle.boundingBox())!;
    expect(Math.abs(label.x - button.x)).toBeLessThan(1);
    expect(icon.x - label.x - label.width).toBeLessThan(8);
    await toggle.click();
    await expect(panel.getByText('目的', { exact: true })).toBeVisible();
    const detail = await (await page.request.get('/api/project-details/1503?year=2025')).json();
    if (detail.url && /^https?:\/\//.test(detail.url)) {
      await expect(panel.getByRole('link', { name: '事業概要URL', exact: true })).toHaveAttribute('href', detail.url);
    }
    await expect(panel.getByRole('tab')).toHaveText(['予算', '事業(支出)', 'ブロック', '支出先']);
    await panel.getByRole('tab', { name: 'ブロック', exact: true }).click();
    await expect(panel.getByRole('link', { name: /フローを見る/ })).toHaveAttribute('href', '/subcontracts/1503?fiscalYear=2024');
    await panel.getByRole('tabpanel').getByRole('button').first().click();
    await expect(panel.getByRole('region', { name: 'ブロックの差額' })).toBeVisible();
    await page.screenshot({ path: `test-results/bubble-detail-${width}.png` });
    await panel.getByRole('button', { name: '選択を解除', exact: true }).click();
    await expect(panel).toHaveCount(0);
    await expect(page).not.toHaveURL(/pid=/);
    await expect(canvas).toBeVisible();
  });
}

test('table selection and a shared URL open the same floating panel', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/project-bubble?v=map&tb=1');
  await page.getByRole('button', { name: 'GIGAスクール構想', exact: true }).click();
  const panel = page.getByRole('region', { name: /GIGA.*の詳細/ });
  await expect(panel).toBeVisible();
  await expect(page).toHaveURL(/pid=1503/);
  await page.reload();
  await expect(panel).toBeVisible();
  await panel.focus();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
});

test('mobile reading key follows the actual view, colors, size, filters and recipient kind', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const requests: string[] = [];
  page.on('request', req => {
    if (req.url().includes('/api/project-map/spending?')) requests.push(req.url());
  });
  await page.goto('/project-bubble?fiscalYear=2024&v=map');
  const note = page.getByRole('note', { name: '図の読み方' });
  const filters = page.getByRole('button', { name: /^絞り込みと表示切替/ });
  const view = page.getByLabel('ビュー', { exact: true });
  await expect(note).toContainText('丸は事業、色は府省庁');
  await expect(note).toContainText('予算額（円）');
  await expect(note).not.toContainText('菱形');
  await page.getByRole('button', { name: '拡大', exact: true }).click();
  const zoom = page.getByText(/^×\d\.\d$/);
  await expect(zoom).toBeVisible();
  await filters.click();
  await expect(note).toBeHidden();
  await page.getByLabel('色の塗り分け').selectOption('policyGroup');
  await page.getByLabel('バブルの大きさ').selectOption('inverseScore');
  await page.getByPlaceholder('事業名・事業IDで検索').fill('GIGA');
  await filters.click();
  await expect(note).toContainText('色は政策分野');
  await expect(note).toContainText('総合点（点）が低いほど丸が大きい');
  await expect(filters).toContainText('1事業');
  expect(requests).toHaveLength(0);
  await view.selectOption('spending');
  await expect(note).toContainText('菱形は支出先');
  await expect(note).toContainText('受取額（円）');
  await filters.click();
  await page.getByLabel('支出先の種類').filter({ visible: true }).selectOption('placeholder');
  await page.getByLabel('バブルの大きさ').selectOption('years');
  await filters.click();
  await expect(note).toContainText('菱形は匿名・集約表記');
  await expect(note).toContainText('継続年数（年）');
  await expect(note).not.toContainText('受取額');
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 640 });
    await expect(note).toBeInViewport({ ratio: 1 });
    const key = (await note.boundingBox())!;
    const button = (await filters.boundingBox())!;
    expect(key.x).toBeGreaterThanOrEqual(button.x + button.width);
    expect(key.x + key.width).toBeLessThanOrEqual(width);
    expect(await note.evaluate(el => getComputedStyle(el).pointerEvents)).toBe('none');
  }
  await view.selectOption('map');
  await expect(note).not.toContainText('菱形');
  await expect(zoom).toBeVisible();
  await expect(filters).toContainText('1事業');
  await view.selectOption('spending');
  await expect(note).toContainText('菱形は匿名・集約表記');
  expect(requests).toHaveLength(1);
  await page.reload();
  await expect(note).toContainText('色は政策分野');
  await expect(note).toContainText('継続年数（年）');
  await expect(note).toContainText('菱形は匿名・集約表記');
});

test('desktop scale indicates ranks, matching units and missing block metrics', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 850 });
  await page.route('**/api/project-sort-metrics?*', route => route.fulfill({ status: 503, body: 'unavailable' }));
  await page.goto('/project-bubble?fiscalYear=2024');
  const size = page.getByLabel('バブルの大きさ');
  await expect(page.getByText('菱形は支出先、線は事業からの支出')).toBeVisible();
  await expect(page.getByRole('note', { name: '図の読み方' })).toBeHidden();
  await expect(page.getByText('大きさは全事業の予算額（円）の順位').filter({ visible: true })).toBeVisible();
  await size.selectOption('exec');
  await expect(page.getByText('大きさは全事業の執行額（円）の順位').filter({ visible: true })).toBeVisible();
  await size.selectOption('inverseProp');
  await expect(page.getByText('費用対内容（点）が低いほど丸が大きい').filter({ visible: true })).toBeVisible();
  await size.selectOption('uniform');
  await expect(page.getByText('全事業 同じ大きさ')).toBeVisible();
  await size.selectOption('blockDiffRatio');
  await expect(page.getByText(/差額を取得できませんでした/)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('note', { name: '図の読み方' })).toContainText('ブロック差額率を取得できませんでした');
});
