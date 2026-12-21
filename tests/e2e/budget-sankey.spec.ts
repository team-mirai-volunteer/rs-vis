import { expect, test, type Page } from '@playwright/test';
import { UNIFIED_BASES_BY_YEAR, unifiedGraphFileName } from '../../types/unified-budget';

/**
 * 統合ビュー（/budget-sankey）の E2E。
 *
 * /sankey-svg を統合ビューで置き換えるための安全網として、sankey-svg.spec.ts が押さえている
 * 操作（検索 → 選択、サイドパネル、表示件数、深いリンク、年度切替、ズーム）を統合ビューの
 * セレクタで検証する。2024 年度のグラフは 20MB 近いので、描画待ちは長めに取る。
 */

const CANVAS = '[data-testid="unified-canvas"]';
const RENDER_TIMEOUT = 60_000;

test('selected project survives year changes, including cached years and years without spending', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const errors = await openPage(page, 'year=2024&b=initial&cols=mi,pr,ps,re&sel=project-spending-20464');
  await expect(page.locator('[data-selected="true"]')).toContainText('芸術家等の尊厳');
  // 2025 は支出側の事業のまま。支出先の無い 2026 で予算側の事業へ移り、以後はそのまま
  for (const [year, kind] of [['2025', 'spending'], ['2026', 'budget'], ['2025', 'budget'], ['2024', 'budget']]) {
    await page.getByLabel('年度', { exact: true }).selectOption(year);
    await expect(page).toHaveURL(new RegExp(`year=${year}`), { timeout: RENDER_TIMEOUT });
    await expect(page).toHaveURL(new RegExp(`sel=project-${kind}-20464`));
    const selected = page.locator('[data-selected="true"]');
    await expect(selected).toContainText('芸術家等の尊厳');
    const panel = page.getByTestId('unified-side-panel');
    await expect(panel).toContainText('芸術家等の尊厳');
    await expect.poll(async () => (await selected.locator('rect').first().boundingBox())!.x)
      .toBeGreaterThan((await panel.boundingBox())!.width);
    const marker = (await selected.locator('rect').first().boundingBox())!;
    expect(marker.y).toBeGreaterThan(0);
    expect(marker.y).toBeLessThan(1000);
  }
  expect(errors).toEqual([]);
});

test('year without the selected project clears selection and the previous display offset', async ({ page }) => {
  const errors = await openPage(page, 'year=2024&b=initial&cols=mi,pr,ps,re&opr=4248&sel=project-budget-20464');
  await expect(page.locator('[data-selected="true"]')).toContainText('芸術家等の尊厳');
  await page.getByLabel('年度', { exact: true }).selectOption('2023');
  await expect(page).toHaveURL(/year=2023/, { timeout: RENDER_TIMEOUT });
  await expect(page).not.toHaveURL(/[?&](sel|opr)=/);
  await expect(page.locator('[data-selected="true"]')).toHaveCount(0);
  await expect(page.getByTestId('unified-node').first()).toBeAttached();
  await page.getByLabel('年度', { exact: true }).selectOption('2024');
  await expect(page).toHaveURL(/year=2024/);
  await expect(page).not.toHaveURL(/[?&](sel|opr)=/);
  expect(errors).toEqual([]);
});

test('既存の fr=1 URLでも周辺と選択位置が見え、再読込後も保つ', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const errors = await openPage(page, 'year=2024&b=initial&cols=mi,pr,ps,re&opr=4248&sel=project-budget-20464&fr=1&ld=all&fnrs=0');
  for (let attempt = 0; attempt < 2; attempt++) {
    const selected = page.locator('[data-testid="unified-node"][data-selected="true"]');
    await expect(selected).toContainText('芸術家等の尊厳');
    await expect(page).not.toHaveURL(/[?&]fr=1/);
    await expect.poll(() => page.locator('[data-testid="unified-node"][data-column="program"]').count()).toBeGreaterThan(1);
    const panelBox = (await page.getByTestId('unified-side-panel').boundingBox())!;
    await expect.poll(async () => (await selected.locator('rect').first().boundingBox())!.x).toBeGreaterThan(panelBox.x + panelBox.width);
    const marker = (await selected.locator('rect').first().boundingBox())!;
    expect(marker.y).toBeGreaterThan(0);
    expect(marker.y).toBeLessThan(900);
    await expect(page.getByRole('button', { name: /周辺も表示|関連する流れだけ表示|選択位置に戻る/ })).toHaveCount(0);
    await expect(page).toHaveURL(/sel=project-budget-20464/);
    if (attempt === 0) await page.reload();
  }
  await page.getByRole('button', { name: '表示設定を開く' }).click();
  await expect(page.getByText('選択時に関連ノードのみ表示')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('入口は支出実績を追える最新年度。決算を明示した場合は最新の決算年度を使う', async ({ page }) => {
  await page.goto('/budget-sankey');
  await expect(page.getByLabel('年度', { exact: true })).toHaveValue('2025');
  await expect(page.getByLabel('基準', { exact: true })).toHaveValue('initial');
  await expect(columnHeader(page, '事業_2025').first()).toContainText('当初予算', { timeout: RENDER_TIMEOUT });
  await expect(columnHeader(page, '支出先_2025').first()).toContainText('支出額');
  await page.goto('/budget-sankey?b=settlement');
  await expect(page.getByLabel('年度', { exact: true })).toHaveValue('2024');
  await expect(page.getByLabel('基準', { exact: true })).toHaveValue('settlement');
  await expect(page).toHaveURL(/[?&]b=settlement/);
  await expect(columnHeader(page, '事業_2024').first()).toContainText('執行額');
  await page.getByLabel('基準', { exact: true }).selectOption('initial');
  await expect(page).toHaveURL(/[?&]b=initial/);
  await page.reload();
  await expect(page.getByLabel('基準', { exact: true })).toHaveValue('initial');
  await expect(columnHeader(page, '事業_2024').first()).toContainText('当初予算');
});

test('再訪時は同じURLの統合グラフと金額の記載状態を両方とも再検証する', async ({ page }) => {
  // page.route はHTTPキャッシュを無効化するため、実際の fetch の設定を記録する。
  await page.addInitScript(() => {
    const modes: Record<string, RequestCache> = {};
    Object.assign(window, { graphCacheModes: modes });
    const original = window.fetch;
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href);
      if (url.pathname.startsWith('/data/')) modes[url.pathname] = new Request(input, init).cache;
      return original(input, init);
    };
  });
  await page.goto('/budget-sankey?year=2025&b=initial&sel=project-spending-20464');
  await expect(columnHeader(page, '支出先_2025').first()).toContainText('支出額', { timeout: RENDER_TIMEOUT });
  await expect(page).toHaveURL(/sel=project-spending-20464/);
  const modes = await page.evaluate(() => (window as Window & { graphCacheModes?: Record<string, RequestCache> }).graphCacheModes);
  expect(modes).toMatchObject({
    '/data/unified-budget-2025-initial-graph.json': 'no-cache',
    '/data/rs2026-amount-status.json': 'no-cache',
  });
});

test('range track clicks step once and holding accelerates to the pointer', async ({ page }) => {
  const errors = await openPage(page, 'year=2024&cols=mi,pr,ps,re');
  const slider = page.getByRole('slider', { name: '事業の表示開始位置', exact: true });
  const box = (await slider.boundingBox())!;
  // WebKit はポインター座標の小数部を切り捨てる。操作と期待値に同じ整数ピクセルを使う。
  const x = Math.round(box.x + box.width * 0.8);
  const y = box.y + box.height / 2;
  await page.mouse.click(x, y);
  await expect(slider).toHaveAttribute('aria-valuenow', '1');
  await page.waitForTimeout(500);
  await expect(slider).toHaveAttribute('aria-valuenow', '1');
  const target = await slider.evaluate((el, clientX) => {
    const { left, width } = el.getBoundingClientRect();
    const thumb = el.firstElementChild!.getBoundingClientRect().width;
    const max = Number(el.getAttribute('aria-valuemax'));
    return Math.round(((clientX - left - thumb / 2) / (width - thumb)) * max);
  }, x);
  await page.mouse.down();
  await expect.poll(async () => Number(await slider.getAttribute('aria-valuenow')), { timeout: 10000 }).toBe(target);
  await page.mouse.up();
  await page.waitForTimeout(400);
  await expect(slider).toHaveAttribute('aria-valuenow', String(target));
  await page.mouse.click(box.x + 2, y);
  await expect(slider).toHaveAttribute('aria-valuenow', String(target - 1));
  await slider.press('Home');
  await expect(slider).toHaveAttribute('aria-valuenow', '0');
  await page.mouse.move(box.x + 3, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.up();
  await expect.poll(async () => Number(await slider.getAttribute('aria-valuenow'))).toBeGreaterThan(1);
  expect(errors).toEqual([]);
});

test('GIGA budget label retains the initial budget when spending is larger', async ({ page }) => {
  await openPage(page, 'year=2024&b=initial&sel=project-budget-1503');
  await expect(page.getByTestId('unified-label').filter({ hasText: 'GIGA' }).filter({ hasText: '5.08億円' })).toBeVisible();
});

for (const basis of ['initial', 'ministry']) {
  test(`MyKey spending remains visible with no individual budget (${basis})`, async ({ page }) => {
    const errors = await openPage(page, `year=2024&b=${basis}&sel=project-budget-56&fr=1`);
    const panel = page.getByTestId('unified-side-panel');
    await expect(panel).toContainText('マイキープラットフォーム関連システム');
    await expect.poll(() => page.locator('[data-testid="unified-node"][data-column="program"]').count()).toBeGreaterThan(1);
    await expect.poll(() => page.locator('[data-testid="unified-node"][data-column="program-spending"]').count()).toBeGreaterThan(1);
    await expect(page.getByTestId('unified-label').filter({ hasText: 'マイキー' }).filter({ hasText: '9.38億円' })).toBeVisible();
    await panel.getByRole('tab', { name: /^支出先/ }).click();
    await expect(panel.getByRole('tabpanel').getByRole('button').first()).toBeVisible();
    await page.getByLabel('事業や支出先を検索').fill('マイキー');
    await expect(searchResults(page).filter({ hasText: 'マイキー' }).first()).toBeVisible();
    expect(errors).toEqual([]);
  });
}

/** ページを開いて図が出るまで待つ。ページエラーは呼び出し側で検証できるよう配列に集める */
async function openPage(page: Page, query = 'year=2024'): Promise<string[]> {
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  // 既存の金額・並び順の検証は当初予算を明示し、入口の既定値と切り離す。
  const params = new URLSearchParams(query);
  if (!params.has('b')) params.set('b', 'initial');
  await page.goto(`/budget-sankey?${params}`);
  await page.waitForSelector(CANVAS, { timeout: RENDER_TIMEOUT });
  await expect(page.getByTestId('unified-node').first()).toBeAttached({ timeout: RENDER_TIMEOUT });
  return pageErrors;
}

test('決算の事業額と金額条件には目からの流入額を使わずシートの執行額を使う', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const errors = await openPage(page, 'year=2024&b=settlement&cols=mi,pr,ps,re&fpid=1&fbmin=10395000&fbmax=10395000&sel=project-budget-1');
  const panel = page.getByTestId('unified-side-panel');
  await expect(panel).toContainText('内閣人事局経費');
  await expect(panel).toContainText('執行額');
  await expect(panel).toContainText('10,395,000円');
  await expect(panel).toContainText('予算書の目から対応づけた額');
  expect(errors).toEqual([]);
});

test('金額の記載状態だけが取得できない時にも図を表示し、再読み込みで復旧する', async ({ page }) => {
  await page.route('**/rs2025-amount-status.json', route => route.fulfill({ status: 503 }), { times: 1 });
  const errors = await openPage(page, 'year=2024&b=ministry&cols=mi,pr,ps,re');
  const notice = page.getByRole('status').filter({ hasText: '0円と未記載' });
  await expect(notice).toBeVisible();
  await notice.getByRole('button', { name: '再読み込み' }).click();
  await expect(page.getByTestId('unified-node').first()).toBeAttached({ timeout: RENDER_TIMEOUT });
  await expect(notice).toHaveCount(0);
  expect(errors).toEqual([]);
});

/** 列見出し（`事業_2024` のような `<text>`）。tspan の測定量は含めずに前方一致で探す */
function columnHeader(page: Page, label: string) {
  return page.locator(`${CANVAS} text`).filter({ hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) });
}

/** 列見出しの並び（x 座標順）を返す */
async function headerOrder(page: Page): Promise<string[]> {
  return page.locator(`${CANVAS} text`).evaluateAll(nodes =>
    nodes
      .filter(n => /^(歳入|会計|所管|組織\/勘定|項|目|事業|事業\(支出\)|支出先)_\d{4}/.test(n.textContent ?? ''))
      .map(n => ({ x: Number(n.getAttribute('x')), text: (n.textContent ?? '').split(' ')[0] }))
      .sort((a, b) => a.x - b.x)
      .map(n => n.text)
  );
}

/** 検索結果ボタン（列名の小さいラベル + ノード名 + 金額） */
function searchResults(page: Page) {
  return page.locator('button').filter({ has: page.locator('span.truncate') });
}

/** 図のノード（data-column 付き）の数 */
function nodeCount(page: Page, column?: string): Promise<number> {
  return page.locator(column ? `[data-testid="unified-node"][data-column="${column}"]` : '[data-testid="unified-node"]').count();
}

/** ラベル（`<text data-testid="unified-label">`）のテキスト一覧。切り詰め前の名前とは一致しないことがある */
function labelTexts(page: Page): Promise<string[]> {
  return page.getByTestId('unified-label').evaluateAll(nodes => nodes.map(n => n.textContent ?? ''));
}

/** 現在の URL のクエリ */
function urlParams(page: Page): URLSearchParams {
  return new URL(page.url()).searchParams;
}

test.describe('budget-sankey (統合ビュー)', () => {
  test('every enabled budget dataset is deployed as browser-readable JSON', async ({ request }) => {
    const files = new Set(Object.entries(UNIFIED_BASES_BY_YEAR).flatMap(([year, bases]) =>
      bases.map(basis => unifiedGraphFileName(Number(year), basis))));
    for (const file of files) {
      const response = await request.get(`/data/${file}`);
      expect(response.status(), file).toBe(200);
      expect(response.headers()['content-type'], file).toContain('application/json');
      const graph = await response.json();
      expect(graph.nodes.length, file).toBeGreaterThan(0);
    }
  });

  test('2026 supplementary budget opens through the selector and a direct link', async ({ page }) => {
    const errors = await openPage(page, 'year=2026');
    await page.getByLabel('基準', { exact: true }).selectOption('supplementary');
    await expect(columnHeader(page, '会計_2026').first()).toHaveText('会計_2026 補正後（改予算額）');
    await expect(page.getByTestId('unified-label').filter({ hasText: /^一般会計/ })).toContainText('125.42兆円');
    expect(urlParams(page).get('b')).toBe('supplementary');
    await page.reload();
    await expect(columnHeader(page, '会計_2026').first()).toHaveText('会計_2026 補正後（改予算額）');
    await expect(page.getByTestId('unified-label').filter({ hasText: /^一般会計/ })).toContainText('125.42兆円');
    expect(errors).toEqual([]);
  });

  test('range row button moves the window back to the first item', async ({ page }) => {
    await openPage(page);
    const slider = page.getByRole('slider', { name: '歳入の表示開始位置' });
    const reset = page.getByRole('button', { name: '歳入を先頭から表示' });
    await expect(slider).toHaveAttribute('aria-valuenow', '0');
    await expect(reset).toBeDisabled();
    await slider.focus();
    await page.keyboard.press('End');
    await expect(slider).not.toHaveAttribute('aria-valuenow', '0');
    await expect(reset).toBeEnabled();
    await reset.click();
    await expect(slider).toHaveAttribute('aria-valuenow', '0');
    await expect(reset).toBeDisabled();
  });

  test('renders nodes and column headers without page errors', async ({ page }) => {
    const pageErrors = await openPage(page);

    expect(await nodeCount(page)).toBeGreaterThan(0);
    // 既定プリセット「統合」の列（組織/勘定・目は畳まれている）
    expect(await headerOrder(page)).toEqual(['歳入_2024', '会計_2024', '所管_2024', '項_2024', '事業_2024', '事業(支出)_2024', '支出先_2024']);
    // 事業列は「何年度の・何の額か」を添える
    await expect(columnHeader(page, '事業_2024').first()).toHaveText(/^事業_2024 (歳出予算現額|当初予算)$/);
    await expect(columnHeader(page, '支出先_2024').first()).toHaveText('支出先_2024 支出額');
    expect(pageErrors).toEqual([]);
  });

  test('search lists matches and choosing one selects the node and opens the side panel', async ({ page }) => {
    await openPage(page);
    const sidePanel = page.getByTestId('unified-side-panel');

    await page.getByLabel('事業や支出先を検索').fill('基礎年金');
    const results = searchResults(page);
    await expect(results.first()).toBeVisible({ timeout: 10_000 });
    expect(await results.count()).toBeGreaterThan(1);
    for (const text of await results.allInnerTexts()) expect(text).toContain('基礎年金');

    // 結果は「列名チップ + ノード名」。チップ（先頭の span）を除いた部分がノード名
    const chosenName = await results.first().locator('span.truncate').evaluate(el => {
      const chip = el.firstElementChild?.textContent ?? '';
      return (el.textContent ?? '').slice(chip.length);
    });
    await results.first().click();

    await expect(page).toHaveURL(/[?&]sel=/);
    await expect(sidePanel).toBeVisible();
    await expect(sidePanel.locator('.font-semibold').first()).toContainText(chosenName.slice(0, 6));
    // 検索欄は選択後に空に戻る
    await expect(page.getByLabel('事業や支出先を検索')).toHaveValue('');
  });

  test('RS project side panel shows sections in order and 選択を解除 closes it', async ({ page }) => {
    await openPage(page, 'year=2024&sel=project-budget-2826');
    const sidePanel = page.getByTestId('unified-side-panel');

    await expect(sidePanel).toBeVisible();
    await expect(sidePanel.getByText('基礎年金給付に必要な経費').first()).toBeVisible({ timeout: 10_000 });
    await expect(sidePanel.getByText('政策評価', { exact: true }).first()).toBeVisible({ timeout: 30_000 });

    // セクション見出しの並び。みんなの意見は Supabase 未配布の環境では出ないので任意
    const headings = await sidePanel
      .locator('span, div')
      .evaluateAll(nodes =>
        nodes
          .map(n => (n.childElementCount === 0 ? (n.textContent ?? '').trim() : ''))
          .filter(t => ['みんなの意見', '政策評価', '事業概要'].includes(t))
      );
    const expected = ['みんなの意見', '政策評価', '事業概要'];
    const withoutComments = expected.filter(h => h !== 'みんなの意見');
    expect([expected, withoutComments]).toContainEqual([...new Set(headings)]);

    const budgetTab = sidePanel.getByRole('tab', { name: /^予算\s*\(/ });
    const tabNames = await sidePanel.getByRole('tab').allTextContents();
    const budgetIndex = tabNames.findIndex(name => name.startsWith('予算('));
    expect(tabNames[budgetIndex + 1]).toMatch(/^事業\(支出\)/);
    await budgetTab.click();
    await expect(budgetTab).toHaveAttribute('aria-selected', 'true');
    await expect(sidePanel.getByRole('tabpanel').getByText('会計', { exact: true }).first()).toBeVisible();
    await sidePanel.getByRole('tab', { name: /^支出先/ }).click();
    await expect(budgetTab).toHaveAttribute('aria-selected', 'false');
    await expect(sidePanel.getByRole('tabpanel').getByRole('button').first()).toBeVisible();
    await budgetTab.click();
    await expect(sidePanel.getByRole('tabpanel').getByText('会計', { exact: true }).first()).toBeVisible();

    // 政策評価は 6 軸（総合点 + 5 軸）で出る
    for (const axis of ['総合点', '成果設計', '検証可能性', '執行透明性', '費用対内容', '代替困難性']) {
      await expect(sidePanel.getByText(axis, { exact: true }).first()).toBeVisible();
    }
    await expect(sidePanel.getByText('図には出ていません')).toHaveCount(0);

    await sidePanel.getByLabel('選択を解除').click();
    await expect(page).not.toHaveURL(/[?&]sel=/);
    await expect(sidePanel.getByText('基礎年金給付に必要な経費')).toHaveCount(0);
  });

  test('スマホの検索候補にズームボタンが重ならない', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await openPage(page, 'year=2024');
    await page.getByLabel('事業や支出先を検索').fill('年金');
    const results = page.getByRole('button', { name: /年金/ });
    await expect(results.first()).toBeVisible();
    await expect.poll(() => results.evaluateAll(rows => rows.some(row => {
      const rect = row.getBoundingClientRect();
      const y = rect.y + rect.height / 2;
      return y > 440 && y < 505 && row.contains(document.elementFromPoint(288, y));
    }))).toBe(true);
  });

  test('検索欄にすぐ戻ったとき、前の操作で新しい候補が閉じない', async ({ page }) => {
    await openPage(page);
    const search = page.getByLabel('事業や支出先を検索');
    await search.fill('モニ タス');
    await expect(page.getByRole('button', { name: /株式会社モニタス.*マイナンバー制度の推進/ })).toBeVisible();
    await page.clock.install();
    await search.evaluate(input => {
      input.blur();
      input.focus();
    });
    await search.fill('個人A');
    // 候補のクリックを待つための遅延が過ぎても、再入力した候補から選択できる。
    await page.clock.fastForward(300);
    const result = searchResults(page).filter({ hasText: /^支出先個人A[0-9]/ }).first();
    await expect(result).toBeVisible();
    await result.click();
    await expect(page.locator('[data-selected="true"][data-column="recipient"]')).toHaveCount(1);
  });

  test('再委託先を検索すると該当事業のブロックが開き、一致した事業者を強調する', async ({ page }) => {
    await openPage(page, 'year=2024');
    const search = page.getByLabel('事業や支出先を検索');
    await search.fill('モニ タス');
    await page.getByRole('button', { name: /株式会社モニタス.*マイナンバー制度の推進/ }).click();
    await expect(page).toHaveURL(/sel=project-budget-7(&|$)/);
    const panel = page.getByTestId('unified-side-panel');
    await expect(panel.getByRole('tab', { name: /^支出先/ })).toHaveAttribute('aria-selected', 'true');
    await expect(panel.getByRole('tabpanel')).toContainText('ブロック I');
    await expect(panel.locator('mark')).toHaveText('株式会社モニタス');
    await panel.getByRole('button', { name: '選択を解除' }).click();
    await expect(panel).toHaveCount(0);
    // 検索し直すと絞り込みが明示的に初期化されるため、履歴から同じ事業を開き直す。
    await page.goBack();
    await expect(page).toHaveURL(/sel=project-budget-7(&|$)/);
    await panel.getByRole('tab', { name: /^支出先/ }).click();
    await expect(panel.getByRole('tabpanel')).not.toContainText('ブロック I');
    await expect(panel.locator('mark')).toHaveCount(0);
    await search.fill('マイナンバー制度の推進');
    await search.press('Enter');
    await expect(panel.locator('mark')).toHaveCount(0);
  });

  test('project blocks are integrated between spending and recipients', async ({ page }) => {
    await openPage(page, 'year=2024&sel=project-budget-56');
    const panel = page.getByTestId('unified-side-panel');
    const names = await panel.getByRole('tab').allTextContents();
    const budgetIndex = names.findIndex(name => name.startsWith('予算'));
    expect(budgetIndex).toBeGreaterThanOrEqual(0);
    expect(names.slice(budgetIndex, budgetIndex + 4).map(name => name.replace(/\(\d+\)$/, '')))
      .toEqual(['予算', '事業(支出)', 'ブロック', '支出先']);
    await expect(panel.getByText('再委託', { exact: true })).toHaveCount(0);
    await panel.getByRole('tab', { name: /^ブロック/ }).click();
    const content = panel.getByRole('tabpanel');
    await expect(content.getByRole('link', { name: /フローを見る/ })).toHaveAttribute('href', '/subcontracts/56?fiscalYear=2024');
    const response = await page.request.get('/api/subcontracts/56?year=2025');
    expect(response.ok()).toBe(true);
    const graph = await response.json();
    expect(graph.blocks.length).toBeGreaterThan(0);
    const block = graph.blocks[0];
    await content.getByRole('button').first().click();
    await expect(panel.getByRole('tab', { name: /^支出先/ })).toHaveAttribute('aria-selected', 'true');
    await expect(content.getByText(`ブロック ${block.blockId} ${block.blockName}`, { exact: true })).toBeVisible();
    const balance = content.getByRole('region', { name: 'ブロックの差額' });
    await expect(balance).toBeVisible();
    await expect(balance).toContainText('差額（ブロック単位）');
    await expect(balance.getByText('差額（ブロック単位）', { exact: true })).toHaveAttribute('title', /このブロックの記載額 − 直下の再委託先の記載額/);
    if (block.recipients.length) await expect(content.getByText(block.recipients[0].name, { exact: true }).first()).toBeVisible();
    await content.getByRole('button', { name: '絞り込みを解除', exact: true }).click();
    await expect(content.getByText(`ブロック ${block.blockId} ${block.blockName}`, { exact: true })).toHaveCount(0);
  });

  test('項 side panel shows the weighted-average policy evaluation block', async ({ page }) => {
    await openPage(page);

    await page.getByLabel('事業や支出先を検索').fill('基礎年金');
    const sectionResult = searchResults(page).filter({ has: page.locator('span.text-\\[10px\\]', { hasText: /^項$/ }) }).first();
    await expect(sectionResult).toBeVisible({ timeout: 10_000 });
    await sectionResult.click();

    await expect(page).toHaveURL(/[?&]sel=sec-/);
    const sidePanel = page.getByTestId('unified-side-panel');
    await expect(sidePanel.getByText('項', { exact: true }).first()).toBeVisible();
    await expect(sidePanel.getByText('配下の RS事業の金額加重平均')).toBeVisible({ timeout: 30_000 });
    await expect(sidePanel.getByText('総合点', { exact: true }).first()).toBeVisible();
  });

  test('TopN stepper increments the count and URL param; holding repeats', async ({ page }) => {
    await openPage(page);
    const countButton = page.getByLabel('項の表示件数');
    const increase = page.getByLabel('項の件数を増やす');

    await expect(countButton).toHaveText('40');
    await increase.click();
    await expect(countButton).toHaveText('41');
    await expect.poll(() => urlParams(page).get('tse')).toBe('41');

    // 押し続けると連続で増える（約 1 秒後から加速）
    const box = await increase.boundingBox();
    if (!box) throw new Error('増やすボタンが見つかりません');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(1_500);
    await page.mouse.up();
    const held = Number(await countButton.innerText());
    expect(held).toBeGreaterThan(42);
    await expect.poll(() => urlParams(page).get('tse')).toBe(String(held));
  });

  test('deep link to a low-ranked 項 reveals it in the graph via offset', async ({ page, request }) => {
    const res = await request.get('/api/quality-sections?year=2026');
    expect(res.ok()).toBeTruthy();
    const body = (await res.json()) as { items: Array<{ id: string; sectionName: string }> };
    const target = body.items[300];
    expect(target.id).toMatch(/^sec-/);

    await openPage(page, `year=2026&sel=${encodeURIComponent(target.id)}`);
    const sidePanel = page.getByTestId('unified-side-panel');

    await expect(sidePanel.getByText(target.sectionName).first()).toBeVisible({ timeout: 10_000 });
    // 表示位置が自動で動いて図に出る
    await expect.poll(() => urlParams(page).get('ose'), { timeout: 15_000 }).not.toBeNull();
    await expect(sidePanel.getByText('図には出ていません')).toHaveCount(0);
    const labelPrefix = target.sectionName.slice(0, 6);
    await expect.poll(async () => (await labelTexts(page)).some(t => t.startsWith(labelPrefix))).toBe(true);
  });

  test('year switch updates the column header year and falls back to 当初予算', async ({ page }) => {
    await openPage(page, 'year=2024&b=settlement');
    const basisSelect = page.getByLabel('基準');
    await expect(basisSelect).toHaveValue('settlement');

    await page.getByLabel('年度', { exact: true }).selectOption('2026');
    await expect(page.getByLabel('年度', { exact: true })).toHaveValue('2026');
    await expect(columnHeader(page, '事業_2026').first()).toBeAttached({ timeout: RENDER_TIMEOUT });
    await expect(columnHeader(page, '事業_2024')).toHaveCount(0);
    await expect(page).toHaveURL(/[?&]year=2026/);

    // 2026 には決算が無いので当初予算へ戻り、決算の選択肢は disabled（補正は第1号が出ているので選べる）
    await expect(basisSelect).toHaveValue('initial');
    await expect(basisSelect.locator('option[value="settlement"]')).toBeDisabled();
    await expect(basisSelect.locator('option[value="supplementary"]')).toBeEnabled();
    await expect(page).toHaveURL(/[?&]b=initial/);
  });

  test('basis switch to 決算 changes the header measure text', async ({ page }) => {
    await openPage(page);
    await expect(columnHeader(page, '項_2024').first()).toContainText('当初予算');

    await page.getByLabel('基準').selectOption('settlement');
    await expect(page).toHaveURL(/[?&]b=settlement/);
    await expect(columnHeader(page, '項_2024').first()).toContainText('支出済額', { timeout: RENDER_TIMEOUT });
    await expect(columnHeader(page, '事業_2024').first()).toContainText('執行額');
  });

  test('spending columns return after selecting a preset in 2026 and reloading', async ({ page }) => {
    await openPage(page, 'year=2026');
    await page.getByLabel('表示プリセット').selectOption('rs');
    await expect(columnHeader(page, '支出先_2026')).toHaveCount(0);
    await expect.poll(() => urlParams(page).get('cols')).toBe('mi,pr,ps,re');
    await page.reload();
    await expect(columnHeader(page, '事業_2026').first()).toBeAttached({ timeout: RENDER_TIMEOUT });
    await page.getByLabel('年度', { exact: true }).selectOption('2024');
    await expect(columnHeader(page, '支出先_2024').first()).toBeAttached({ timeout: RENDER_TIMEOUT });
    expect(await headerOrder(page)).toEqual(['所管_2024', '事業_2024', '事業(支出)_2024', '支出先_2024']);
  });

  test('editing available columns in 2026 preserves hidden spending preferences', async ({ page }) => {
    await openPage(page, 'year=2024&cols=mi,pr,ps,re');
    await page.getByLabel('年度', { exact: true }).selectOption('2026');
    await expect(columnHeader(page, '事業_2026').first()).toBeAttached({ timeout: RENDER_TIMEOUT });
    await page.getByRole('button', { name: '表示設定を開く', exact: true }).click();
    await page.getByRole('button', { name: '項', exact: true }).click();
    await expect.poll(() => urlParams(page).get('cols')).toBe('mi,se,pr,ps,re');
    await page.getByLabel('年度', { exact: true }).selectOption('2024');
    await expect(columnHeader(page, '支出先_2024').first()).toBeAttached({ timeout: RENDER_TIMEOUT });
    await expect(columnHeader(page, '事業(支出)_2024').first()).toBeAttached();
  });

  test('explicitly hidden spending columns stay hidden across years', async ({ page }) => {
    await openPage(page, 'year=2024&cols=mi,pr');
    await page.getByLabel('年度', { exact: true }).selectOption('2026');
    await expect(columnHeader(page, '事業_2026').first()).toBeAttached({ timeout: RENDER_TIMEOUT });
    await page.reload();
    await expect(columnHeader(page, '事業_2026').first()).toBeAttached({ timeout: RENDER_TIMEOUT });
    await page.getByLabel('年度', { exact: true }).selectOption('2024');
    await expect(columnHeader(page, '事業_2024').first()).toBeAttached({ timeout: RENDER_TIMEOUT });
    await expect(columnHeader(page, '事業(支出)_2024')).toHaveCount(0);
    await expect(columnHeader(page, '支出先_2024')).toHaveCount(0);
  });

  test('preset RSのみ hides 会計 and starts with 所管; URL cols updates', async ({ page }) => {
    await openPage(page);
    expect((await headerOrder(page))[0]).toBe('歳入_2024');

    await page.getByLabel('表示プリセット').selectOption('rs');
    await expect(page.getByLabel('表示プリセット')).toHaveValue('rs');
    await expect(columnHeader(page, '会計_2024')).toHaveCount(0);
    await expect.poll(() => urlParams(page).get('cols')).toBe('mi,pr,ps,re');
    expect(await headerOrder(page)).toEqual(['所管_2024', '事業_2024', '事業(支出)_2024', '支出先_2024']);
    // RSのみ では非事業ノードを出さない
    await expect(page).toHaveURL(/[?&]fnrs=0/);
  });

  test('filter panel: unchecking 一般会計 leaves only 特別会計; clicking outside closes it', async ({ page }) => {
    await openPage(page);
    const before = await nodeCount(page);
    const accountNodesBefore = await nodeCount(page, 'account');

    await page.getByLabel('絞り込みを開く').click();
    await expect(page.getByLabel('絞り込みを閉じる')).toBeVisible();
    await expect(page).toHaveURL(/[?&]ffp=1/);

    // 会計区分は「チェックした区分だけ」に絞る。特別会計だけをオンにする
    await page.getByLabel('特別会計', { exact: true }).check();
    await expect(page).toHaveURL(/[?&]fac=special/);
    await expect.poll(() => nodeCount(page)).not.toBe(before);
    const accountLabels = await page
      .locator('[data-testid="unified-node"][data-column="account"] [data-testid="unified-label"]')
      .evaluateAll(nodes => nodes.map(n => n.textContent ?? ''));
    expect(accountLabels.length).toBeGreaterThan(0);
    expect(accountLabels.length).toBeLessThan(accountNodesBefore);
    expect(accountLabels.some(t => t.startsWith('一般会計'))).toBe(false);

    // 図の外側（ノードでない場所）を押すとパネルが閉じる
    const canvas = page.locator(CANVAS);
    const canvasBox = await canvas.boundingBox();
    if (!canvasBox) throw new Error('canvas が見つかりません');
    await page.mouse.click(canvasBox.x + canvasBox.width / 2, canvasBox.y + 8);
    await expect(page.getByLabel('絞り込みを開く')).toBeVisible();
    await expect(page.getByLabel('名前で絞り込み')).toHaveCount(0);
    await expect(page).not.toHaveURL(/[?&]ffp=1/);
  });

  test('表示設定 popover closes on outside click', async ({ page }) => {
    await openPage(page);
    const dialog = page.getByRole('dialog', { name: '表示設定' });

    await page.getByLabel('表示設定を開く').click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('文字サイズ')).toBeVisible();

    const canvasBox = await page.locator(CANVAS).boundingBox();
    if (!canvasBox) throw new Error('canvas が見つかりません');
    await page.mouse.click(canvasBox.x + canvasBox.width / 2, canvasBox.y + 8);
    await expect(dialog).toHaveCount(0);
    await expect(page.getByLabel('表示設定を開く')).toHaveAttribute('aria-expanded', 'false');
  });

  test('filter button applies the current node search and clear resets it', async ({ page }) => {
    await openPage(page, 'year=2024');
    const search = page.getByLabel('事業や支出先を検索');
    await search.fill('  マイキー  ');
    await page.getByLabel('絞り込みを開く').click();
    await expect(page.getByLabel('名前で絞り込み')).toHaveValue('マイキー');
    await expect.poll(() => urlParams(page).get('fq')).toBe('マイキー');
    await expect(page.getByTestId('unified-label').filter({ hasText: 'マイキー' }).first()).toBeAttached();
    // 条件に一致しない場合は、検索候補の有無にかかわらず空の結果に絞る。
    await search.fill('存在しない事業xyz987654321');
    await page.getByLabel('絞り込みを閉じる').click();
    await expect(page.getByTestId('unified-node')).toHaveCount(0);
    await page.getByLabel('絞り込みを解除').click();
    await expect(search).toHaveValue('');
    await expect.poll(() => urlParams(page).get('fq')).toBeNull();
    await expect(page.getByTestId('unified-node').first()).toBeAttached();
    // 空白だけの入力では、条件を追加せず従来どおりパネルを開く。
    await search.fill('   ');
    await page.getByLabel('絞り込みを開く').click();
    await expect(page.getByLabel('名前で絞り込み')).toHaveValue('');
    await expect(page.getByTestId('unified-node').first()).toBeAttached();
  });

  test('deep link restores year, preset, TopN/offset and selection', async ({ page }) => {
    // 選択した事業（事業列の 1 位）が窓に入るよう、事業列の表示位置は 0 のままにし、支出先列で表示位置を確認する。
    // 支出先の列があるのは 2024 年度（執行年度）のみ
    const pageErrors = await openPage(page, 'year=2024&cols=mi,pr,ps,re&tpr=25&tre=30&ore=5&sel=project-budget-2826');

    await expect(page.getByLabel('年度', { exact: true })).toHaveValue('2024');
    await expect(page.getByLabel('表示プリセット')).toHaveValue('rs');
    await expect(page.getByLabel('事業の表示件数')).toHaveText('25');
    await expect(page.getByLabel('支出先の表示件数')).toHaveText('30');
    await expect(page.getByLabel('支出先の表示開始位置')).toHaveAttribute('aria-valuenow', '5');
    expect(await headerOrder(page)).toEqual(['所管_2024', '事業_2024', '事業(支出)_2024', '支出先_2024']);

    const sidePanel = page.getByTestId('unified-side-panel');
    await expect(sidePanel.getByText('基礎年金給付に必要な経費').first()).toBeVisible({ timeout: 10_000 });
    await expect(sidePanel.getByText('事業', { exact: true }).first()).toBeVisible();
    await expect(page).toHaveURL(/sel=project-budget-2826/);
    await expect(page).toHaveURL(/tpr=25/);
    await expect(page).toHaveURL(/ore=5/);
    expect(pageErrors).toEqual([]);
  });

  test('recipient hover shows what was paid for (contract summary), including masked names', async ({ page, request }) => {
    const api = await (await request.get('/api/recipient-contracts?year=2025&name=' + encodeURIComponent('個人A') + '&pids=1335')).json();
    expect(api.entries[0].contracts).toContain('在クロアチア日本国大使公邸の不動産購入');
    await openPage(page);
    await page.getByLabel('事業や支出先を検索').fill('個人A');
    await searchResults(page).filter({ hasText: /^支出先個人A[0-9]/ }).first().click();
    const node = page.locator('[data-column="recipient"]').filter({ hasText: /^個人A \(/ }).first();
    // 選択枠は装飾で pointer-events:none。ホバー対象はノード本体。
    const box = (await node.getByTestId('unified-node-body').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 5));
    await expect(page.getByText('主な契約', { exact: true })).toBeVisible();
    await expect(page.getByText('在外公館施設：', { exact: true })).toBeVisible();
    await expect(page.getByText('在クロアチア日本国大使公邸の不動産購入', { exact: false }).first()).toBeVisible();
  });

  test('hovering a recipient row in the side panel shows its contract without changing the selection', async ({ page }) => {
    await openPage(page, 'year=2024&sel=project-budget-1335');
    const panel = page.getByTestId('unified-side-panel');
    await panel.getByRole('tab', { name: /^支出先/ }).click();
    await panel.getByRole('tabpanel').getByRole('button', { name: /^個人A/ }).first().hover();
    const card = page.getByRole('tooltip');
    await expect(card).toContainText('在クロアチア日本国大使公邸の不動産購入');
    await expect(page).toHaveURL(/sel=project-budget-1335/);
    // カードは常にポインタの上側に出る（画面下端近くの行でも見切れない）
    const rows = panel.getByRole('tabpanel').getByRole('button');
    // 行はタブ領域（overflow-y: auto）に収まる範囲だけが見える。上段の中身や画面の高さでタブ領域の大きさは変わるので、
    // 直前のホバーでスクロールした後のタブ領域に全体が入っている行の、最初と最後で確かめる
    const tabpanel = (await panel.getByRole('tabpanel').boundingBox())!;
    const boxes = await rows.evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }));
    const inside = boxes.map((box, index) => ({ box, index })).filter(({ box }) => box.top >= tabpanel.y && box.bottom <= tabpanel.y + tabpanel.height);
    expect(inside.length).toBeGreaterThan(0);
    for (const index of [inside[0].index, inside[inside.length - 1].index]) {
      const row = (await rows.nth(index).boundingBox())!;
      const pointerY = row.y + row.height / 2;
      await page.mouse.move(row.x + 40, pointerY);
      await expect(card).toBeVisible();
      await expect.poll(async () => { const b = await card.boundingBox(); return b ? b.y >= 0 && b.y + b.height <= pointerY : false; }).toBe(true);
    }
    await page.mouse.move(2, 2);
    await expect(card).toHaveCount(0);
  });

  test('with a recipient selected, hovering a project row shows what that project paid it for', async ({ page }) => {
    await openPage(page);
    await page.getByLabel('事業や支出先を検索').fill('個人A');
    await searchResults(page).filter({ hasText: /^支出先個人A[0-9]/ }).first().click();
    const panel = page.getByTestId('unified-side-panel');
    await panel.getByRole('tab', { name: /^事業\(支出\)/ }).click();
    await panel.getByRole('tabpanel').getByRole('button', { name: /^在外公館施設/ }).first().hover();
    const card = page.getByRole('tooltip');
    await expect(card).toContainText('→ 個人A');
    await expect(card).toContainText('8.19億円');
    await expect(card).toContainText('在クロアチア日本国大使公邸の不動産購入');
  });

  test('link tooltip appears when hovering a ribbon', async ({ page }) => {
    await openPage(page);
    const links = page.getByTestId('unified-link');
    await expect(links.first()).toBeAttached();

    // 全ラベル表示ではリボンの外接矩形の中心が画面外になるため、画面内の実際の塗りを探す。
    const point = await page.evaluate(() => {
      for (let y = 150; y < innerHeight - 60; y += 12) {
        for (let x = 30; x < innerWidth - 30; x += 12) {
          if (document.elementFromPoint(x, y)?.getAttribute('data-testid') === 'unified-link') return { x, y };
        }
      }
      return null;
    });
    expect(point).not.toBeNull();
    await page.mouse.move(point!.x, point!.y);
    await expect(page.getByTestId('unified-link-tooltip')).toContainText('→');
  });
});

test('落札の列: 支出先の右に落札が並び、推定の帯は点線、落札を選ぶと照合した RS の契約と事業だけが出る', async ({ page, request }) => {
  const graph = await (await request.get(`/data/${unifiedGraphFileName(2025, 'initial')}`)).json() as { nodes: Array<{ id: string; col: string; value: number; award?: { tier: string; contracts: Array<{ projectId: number }> } }> };
  // 一致の落札のうち金額が最大のもの（表示件数の窓に必ず入る）
  const award = graph.nodes.filter(n => n.col === 'award' && n.award?.tier === 'exact').sort((a, b) => b.value - a.value)[0]!;
  const pids = new Set(award.award!.contracts.map(c => c.projectId));
  const errors = await openPage(page, `year=2025&cols=mi,pr,ps,re,aw&sel=${award.id}`);
  // 落札列はプリセットの外の追加列なので、付けていても RSのみ のまま
  await expect(page.getByLabel('表示プリセット')).toHaveValue('rs');
  await expect(columnHeader(page, '落札')).toBeVisible();
  expect(await page.locator('[data-estimated="true"]').count()).toBeGreaterThan(0);
  const panel = page.getByTestId('unified-side-panel');
  await expect(panel).toContainText('落札価格');
  await expect(panel.getByTestId('unified-award-contracts').locator('li')).toHaveCount(award.award!.contracts.length);
  // 関連の事業は照合した契約の事業だけ（支出先を通して他の事業へ按分しない）
  await expect(panel.getByRole('tab', { name: `事業 (${pids.size})`, exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('落札の列（支払いの記載が未公開の 2026 年度）: 事業から前年度の契約をもとに推定でつなぎ、パネルにその旨と前年度の契約が出る', async ({ page, request }) => {
  const graph = await (await request.get(`/data/${unifiedGraphFileName(2026, 'initial')}`)).json() as { nodes: Array<{ id: string; col: string; value: number; award?: { basis?: string } }> };
  const award = graph.nodes.filter(n => n.col === 'award').sort((a, b) => b.value - a.value)[0]!;
  expect(award.award?.basis).toBe('prior-year');
  const errors = await openPage(page, `year=2026&cols=mi,pr,aw&sel=${award.id}`);
  await expect(columnHeader(page, '落札_2026')).toBeVisible();
  expect(await page.locator('[data-estimated="true"]').count()).toBeGreaterThan(0);
  const panel = page.getByTestId('unified-side-panel');
  await expect(panel).toContainText('まだ公開されていない');
  await expect(panel).toContainText('手がかりにした前年度の RS の契約');
  await expect(panel.getByRole('tab', { name: '事業 (1)', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('前年度からの推定しかない年度で一致のみに絞った場合、理由を表示し候補に戻せる', async ({ page }) => {
  const errors = await openPage(page, 'year=2026&b=initial');
  const popup = page.locator('[data-search-panel]');
  const search = popup.getByLabel('事業や支出先を検索');
  await search.fill('博報堂');
  await popup.getByRole('button', { name: '落札（4件）' }).click();
  await popup.getByLabel('一致のみ').check();
  await popup.getByLabel('絞り込みを開く').click();
  await popup.getByLabel('絞り込みを閉じる').click();
  await expect(page.getByText('この年度の落札と事業の対応はすべて推定です。')).toBeVisible();
  const slider = page.getByRole('slider', { name: '落札の表示開始位置' });
  await expect(slider).toHaveAttribute('aria-valuetext', '0件');
  await expect(slider).toHaveText('0件');
  await page.getByRole('button', { name: '推定を含めて探す' }).click();
  await expect.poll(() => nodeCount(page, 'award')).toBe(4);
  await expect(page).toHaveURL(url => url.searchParams.get('faw') === 'awards' && url.searchParams.get('fq') === '博報堂');
  expect(errors).toEqual([]);
});

test('落札から絞込を開くと同名の支出先への別事業を含めず、照合条件と年度を共有できる', async ({ page }) => {
  const errors = await openPage(page, 'year=2025&cols=mi,pr,ps,re&tpr=80&taw=80');
  const popup = page.locator('[data-search-panel]');
  const search = popup.getByLabel('事業や支出先を検索');
  await search.fill('富士通');
  await popup.getByRole('button', { name: '落札（38件）' }).click();
  const only = popup.getByLabel('一致のみ', { exact: true });
  await only.check();
  await expect(popup.getByRole('button', { name: '落札（24件）' })).toBeVisible();
  await popup.getByLabel('絞り込みを開く').click();
  await expect.poll(() => nodeCount(page, 'program')).toBe(16);
  await expect.poll(() => nodeCount(page, 'award')).toBe(24);
  await expect(page).toHaveURL(url => url.searchParams.get('faw') === 'exact' && url.searchParams.get('fq') === '富士通');
  const name = popup.getByLabel('名前で絞り込み');
  await name.fill('博報堂');
  await expect.poll(() => nodeCount(page, 'award')).toBe(8);
  await popup.getByLabel('絞り込みを閉じる').click();
  await popup.getByLabel('絞り込みを開く').click();
  await expect(name).toHaveValue('博報堂');
  await name.fill('富士通');
  await expect(page).toHaveURL(url => url.searchParams.get('fq') === '富士通');
  await page.reload();
  const scope = popup.getByLabel('名前の検索対象');
  await expect(scope).toHaveValue('exact', { timeout: RENDER_TIMEOUT });
  await scope.selectOption('awards');
  await expect.poll(() => nodeCount(page, 'award')).toBe(38);
  await expect.poll(() => nodeCount(page, 'program')).toBe(28);
  await popup.getByLabel('絞り込みを閉じる').click();
  await expect(page).toHaveURL(url => url.searchParams.get('faw') === 'awards');
  await popup.getByLabel('絞り込みを解除').click();
  await expect(page).toHaveURL(url => !url.searchParams.has('faw') && !url.searchParams.has('fq'));
  expect(errors).toEqual([]);
});

test('落札の一覧末尾から戻ると表示件数・位置・検索語が戻り、法人番号で支出年度の事業者を開ける', async ({ page }) => {
  const errors = await openPage(page, 'year=2025&cols=mi,pr,ps,re&taw=2');
  const popup = page.locator('[data-search-panel]');
  const search = popup.getByLabel('事業や支出先を検索');
  await search.fill('富士通');
  const tab = popup.getByRole('button', { name: '落札（38件）' });
  await tab.click();
  await popup.getByRole('button', { name: /落札をさらに表示/ }).click();
  const rows = popup.getByRole('button', { name: /^落札者/ });
  await expect(rows).toHaveCount(38);
  await rows.last().scrollIntoViewIfNeeded();
  const position = () => rows.first().evaluate(el => el.parentElement!.parentElement!.scrollTop);
  const top = await position();
  expect(top).toBeGreaterThan(0);
  await rows.last().click();
  const panel = page.getByTestId('unified-side-panel');
  const back = panel.getByRole('button', { name: '検索結果に戻る' });
  await back.click();
  await expect(search).toHaveValue('富士通');
  await expect(tab).toHaveAttribute('aria-pressed', 'true');
  await expect(rows).toHaveCount(38);
  await expect.poll(position).toBe(top);
  await search.fill('富士通 e-Gov');
  const hit = rows.filter({ hasText: 'e-Gov審査支援サービス' });
  await expect(hit).toContainText('2023年度落札');
  await hit.click();
  await expect(panel).toContainText('落札年度2023年度');
  const link = panel.getByRole('link', { name: '事業者別で見る（2025年度実績）' });
  await link.click();
  await expect(page).toHaveURL(url => url.pathname === '/vendors' && url.searchParams.get('fiscalYear') === '2025'
    && url.searchParams.get('vendor') === '1020001071491');
  await expect(page.getByRole('complementary', { name: /富士通株式会社/ })).toContainText('年度比較', { timeout: RENDER_TIMEOUT });
  await page.goBack();
  await expect(back).toBeVisible({ timeout: RENDER_TIMEOUT });
  await back.click();
  await expect(search).toHaveValue('富士通 e-Gov');
  await expect(rows).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('落札者の法人番号が当該年度の明細にないときは同名候補を自動選択しない', async ({ page }) => {
  const errors = await openPage(page, 'year=2025');
  const popup = page.locator('[data-search-panel]');
  await popup.getByLabel('事業や支出先を検索').fill('6030001012325');
  await popup.getByRole('button', { name: /^落札者.*エイチ・エーエル/ }).first().click();
  const panel = page.getByTestId('unified-side-panel');
  await expect(panel).toContainText('2025年度の明細に同じ法人番号がありません');
  await panel.getByRole('link', { name: '事業者別で同名の候補を探す' }).click();
  await expect(page).toHaveURL(url => url.pathname === '/vendors' && !url.searchParams.has('vendor')
    && url.searchParams.get('q') === '株式会社エイチ・エーエル');
  await expect(page.locator('tr[data-vendor]')).toHaveCount(1, { timeout: RENDER_TIMEOUT });
  await expect(page.locator('tr[data-vendor]')).toHaveAttribute('aria-selected', 'false');
  await expect(page.getByRole('complementary', { name: /の詳細$/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('落札者名で支出先と落札を区別し、件名で絞って非表示列・表示範囲外の案件を開ける', async ({ page }) => {
  const errors = await openPage(page, 'year=2025&cols=mi,pr,ps,re&taw=1');
  const search = page.getByLabel('事業や支出先を検索');
  const popup = page.locator('[data-search-panel]');
  await search.fill('富士通');
  const recipient = popup.getByRole('button', { name: /支出先.*富士通株式会社/ });
  await expect(recipient).toBeVisible();
  const awards = popup.getByRole('button', { name: /^落札（38件）/ });
  await awards.click();
  await expect(awards).toHaveAttribute('aria-pressed', 'true');
  await expect(recipient).toHaveCount(0);
  const candidates = popup.getByRole('button', { name: /^落札者/ });
  await expect(candidates).toHaveCount(30);
  await popup.getByRole('button', { name: /落札をさらに表示/ }).click();
  await expect(candidates).toHaveCount(38);
  await search.fill('富士通 e-Gov');
  await expect(popup.getByRole('button', { name: '落札（2件）' })).toHaveAttribute('aria-pressed', 'true');
  await search.fill('富士通');
  await popup.getByRole('button', { name: 'すべて', exact: true }).click();
  await expect(recipient).toBeVisible();
  await search.fill('富士通　ｅ－Ｇｏｖ');
  const match = popup.getByRole('button', { name: /落札者.*富士通株式会社.*e-Gov審査支援サービス/ });
  await expect(match).toHaveCount(1);
  await expect(match).toContainText('事業は推定');
  await expect(match).toContainText('落札価格（税抜）8.80億円');
  await expect(columnHeader(page, '落札')).toHaveCount(0);
  await match.click();
  await expect(search).toHaveValue('');
  await expect(page.locator('[data-selected="true"][data-column="award"]')).toHaveCount(1);
  await expect.poll(() => urlParams(page).get('sel')).toBe('aw-2023-32011');
  expect(urlParams(page).get('cols')).toBe('mi,pr,ps,re,aw');
  expect(Number(urlParams(page).get('oaw'))).toBeGreaterThan(0);
  const panel = page.getByTestId('unified-side-panel');
  await expect(panel).toContainText('富士通株式会社（1020001071491）');
  await expect(panel).toContainText('879,700,000円');
  await expect(panel.getByRole('tab', { name: /^事業\(支出\)/ })).toHaveAttribute('aria-selected', 'true');
  await page.goBack();
  await expect(columnHeader(page, '落札')).toHaveCount(0);
  await expect.poll(() => urlParams(page).get('sel')).toBeNull();
  await page.goForward();
  await expect(panel).toContainText('e-Gov審査支援サービス');
  await page.reload();
  await expect(panel).toContainText('富士通株式会社（1020001071491）', { timeout: RENDER_TIMEOUT });
  // 落札列の表示中も、通常の名前検索と落札枠で同じ件名を二重に並べない。
  await search.fill('e-Gov審査支援サービスの運用');
  await expect(popup.getByRole('button', { name: /e-Gov審査支援サービスの運用/ })).toHaveCount(1);
  await search.press('Escape');
  await expect(panel).toBeVisible();
  expect(errors).toEqual([]);
});

for (const scenario of [
  { basis: 'year=2025&b=initial', query: '２０１２８０１０１４１４２ 共通情報検索', vendor: '株式会社コンフィック（2012801014142）' },
  { basis: 'year=2024&b=settlement', query: '1010001201446 建物設備維持管理業務', vendor: 'ＮＴＴアノードエナジー株式会社（1010001201446）' },
]) {
  test(`落札者の法人番号で予算側の帯が無い案件をキーボードで開く（${scenario.basis}）`, async ({ page }) => {
    const errors = await openPage(page, `${scenario.basis}&cols=mi,pr`);
    const search = page.getByLabel('事業や支出先を検索');
    await search.fill(scenario.query);
    await expect(page.getByRole('button', { name: /^落札者/ }).first()).toBeVisible();
    await search.press('ArrowDown');
    await search.press('Enter');
    await expect(page.getByTestId('unified-side-panel')).toContainText(scenario.vendor);
    await expect(page.locator('[data-selected="true"][data-column="award"]')).toHaveCount(1);
    expect(urlParams(page).get('cols')).toBe('mi,pr,ps,aw');
    expect(errors).toEqual([]);
  });
}

test('落札者検索は所管と名前の絞り込みに従い、共通の支出先の別事業を含めない', async ({ page }) => {
  const errors = await openPage(page, 'year=2025&cols=mi,pr,ps,re,aw&fmi=デジタル庁');
  const search = page.getByLabel('事業や支出先を検索');
  await search.fill('富士通');
  await expect(page.getByRole('button', { name: '落札（3件）' })).toBeVisible();
  await search.fill('富士通 e-Gov');
  await page.getByLabel('絞り込みを開く').click();
  await expect(page.getByLabel('名前で絞り込み')).toHaveValue('富士通 e-Gov');
  await expect.poll(() => nodeCount(page, 'award')).toBe(2);
  await expect.poll(() => nodeCount(page, 'program')).toBe(2);
  await page.getByLabel('絞り込みを解除').click();
  await expect(search).toHaveValue('');
  await expect.poll(() => urlParams(page).get('fq')).toBeNull();
  expect(errors).toEqual([]);
});

test('事業の落札タブで落札者名・法人番号を検索し、同じ支出先に払った別事業の案件は出さない', async ({ page }) => {
  const errors = await openPage(page, 'year=2025&cols=mi,pr,ps,re,aw&sel=project-budget-15');
  const panel = page.getByTestId('unified-side-panel');
  await panel.getByRole('tab', { name: '落札 (7)', exact: true }).click();
  const search = panel.getByLabel(/この一覧の落札者名/);
  await search.fill('富士通');
  await panel.getByLabel('一致のみ', { exact: true }).check();
  await expect(panel.getByText('一致する落札はありません')).toBeVisible();
  await panel.getByLabel('一致のみ', { exact: true }).uncheck();
  const rows = panel.getByRole('tabpanel').getByRole('button', { name: /^落札者/ });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('e-Gov審査支援サービス');
  await expect(rows).toContainText('関連額 5.92億円');
  await search.fill('富士通 該当なし');
  await expect(panel.getByText('一致する落札はありません')).toBeVisible();
  await search.press('Escape');
  await expect(rows).toHaveCount(7);
  await search.fill('1020001071491');
  await rows.click();
  await expect.poll(() => urlParams(page).get('sel')).toBe('aw-2023-32011');
  await expect(panel.getByTestId('unified-award-contracts')).toBeVisible();
  await panel.getByRole('button', { name: '検索結果に戻る' }).click();
  await expect(search).toHaveValue('1020001071491');
  await expect(rows).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('幅320pxでも落札の絞り込みを表示設定に重ならず解除できる', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const errors = await openPage(page, 'year=2025&faw=awards&fq=富士通');
  const clear = page.getByLabel('絞り込みを解除');
  const settings = page.getByLabel('表示数と表示設定');
  await expect(clear).toBeVisible();
  await expect(settings).toBeVisible();
  const bounds = (await clear.boundingBox())!;
  expect(bounds.x + bounds.width).toBeLessThanOrEqual((await settings.boundingBox())!.x);
  await clear.click();
  await expect(page).toHaveURL(url => !url.searchParams.has('faw') && !url.searchParams.has('fq'));
  await expect(settings).toHaveAttribute('aria-expanded', 'false');
  expect(errors).toEqual([]);
});

test('スマホでも落札者を検索でき、前年度の契約から推定した案件と分かる', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const errors = await openPage(page, 'year=2026&cols=mi,pr');
  await page.getByLabel('事業や支出先を検索').fill('博報堂');
  await page.getByRole('button', { name: /^落札（/ }).click();
  const only = page.locator('[data-search-panel]').getByLabel('一致のみ', { exact: true });
  await only.check();
  await expect(page.getByText(/一致する落札はありません。/)).toBeVisible();
  await only.uncheck();
  const match = page.getByRole('button', { name: /^落札者.*博報堂.*前年度から推定/ }).first();
  await expect(match).toBeInViewport();
  const box = (await match.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  await match.click();
  const panel = page.getByTestId('unified-side-panel');
  await expect(panel).toContainText('手がかりにした前年度の RS の契約');
  await expect(panel.getByRole('link', { name: /参考 事業者別で見る（2025年度実績）/ })).toHaveAttribute('href', /fiscalYear=2025/);
  const details = panel.getByRole('region', { name: /の詳細$/ });
  await expect(details).toBeVisible();
  await panel.getByRole('button', { name: '図を見る（詳細を畳む）' }).click();
  await expect(details).toBeHidden();
  // 選択IDが変わらなくても、検索から選んだら詳細をもう一度開く。
  await page.getByLabel('事業や支出先を検索').fill('博報堂');
  await page.getByRole('button', { name: /^落札（/ }).click();
  await match.click();
  await expect(details).toBeVisible();
  expect(errors).toEqual([]);
});

test('支出先名の共有URLを2025年度実績で開くと半角のNTTデータでも原表記の会社が残る', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const errors = await openPage(page, 'year=2025&b=ministry&cols=mi,pr,ps,re&frq=NTTデータ&fnrs=0');
  const recipients = page.locator('[data-testid="unified-node"][data-column="recipient"]');
  await expect(recipients.filter({ hasText: 'ＮＴＴデータ' }).first()).toBeAttached();
  const names = await recipients.allTextContents();
  expect(names.length).toBeGreaterThan(0);
  expect(names.every(name => name.normalize('NFKC').includes('NTTデータ'))).toBe(true);
  expect(errors).toEqual([]);
});
