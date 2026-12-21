import { expect, test, type Page } from '@playwright/test';

const number = '6140005005140';
const search = (page: Page) => page.getByRole('textbox', { name: '事業者名・法人番号で検索' });
const byProject = (page: Page) => page.getByRole('textbox', { name: '事業名・事業IDで検索' });
const rows = (page: Page) => page.locator('tr[data-vendor]');
const summary = (page: Page) => page.getByRole('status', { name: '事業者の絞り込み結果' });
const kind = (page: Page) => page.getByLabel('法人種別', { exact: true });
const year = (page: Page) => page.getByRole('combobox', { name: '年度', exact: true });
const route = (page: Page) => page.getByRole('combobox', { name: '支出経路' });
const payment = (page: Page) => page.getByRole('combobox', { name: '明細区分' });
const panel = (page: Page) => page.getByRole('complementary', { name: /の詳細$/ });
const close = (page: Page) => panel(page).getByRole('button', { name: '選択を解除', exact: true });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/projects/*/comments?*', route =>
    route.fulfill({ json: { comments: [], total: 0, nextCursor: null } }));
});

test('法人種別・支出経路・明細区分を論点のすぐ上で切り替える。別ビューや専用ボタンを置かない', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.goto('/vendors');
  await expect(summary(page)).toContainText('8,456事業者', { timeout: 30_000 });
  await expect(page.getByRole('button', { name: /NPO法人のみ|年度別の支出明細/ })).toHaveCount(0);
  await expect(kind(page).locator('option')).toHaveText(['法人種別（すべて）', '会社', '国・自治体', 'NPO法人', '独法・公益法人など', '不明（番号なしなど）']);
  const issues = await page.getByRole('group', { name: '論点で絞り込む' }).boundingBox();
  await expect(page.locator('[aria-label="支出の種類"]')).toHaveCount(0);
  const payments = await payment(page).boundingBox();
  expect((await kind(page).boundingBox())!.y).toBe(payments!.y);
  expect((await route(page).boundingBox())!.y).toBe(payments!.y);
  expect(issues!.y - payments!.y - payments!.height).toBeLessThanOrEqual(10);
  expect(issues!.y).toBeGreaterThan(payments!.y);
  await kind(page).selectOption('npo');
  await expect(summary(page)).toContainText('404事業者');
  const sources = page.locator('summary').filter({ hasText: '照合方法・出典' });
  await expect(sources).toContainText('集計対象外の候補（40組）');
  await year(page).selectOption('all');
  await expect(sources).toContainText('集計対象外の候補（136組）');
  const note = page.locator('#vendor-totals > div > p').filter({ hasText: '内閣府' });
  for (const width of [1024, 1366]) {
    await page.setViewportSize({ width, height: 820 });
    expect(Math.abs((await sources.boundingBox())!.y - (await note.boundingBox())!.y)).toBeLessThan(3);
  }
  await expect(summary(page)).toContainText('656事業者・明細1,694件');
  await expect(page.locator('#vendor-totals')).toContainText('92.49億円');
  await expect(rows(page)).toHaveCount(100);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await search(page).fill('日本波力発電普及推進協会');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).getByRole('cell').nth(1)).toHaveText('—');
  await expect(rows(page).getByRole('cell').nth(2)).toHaveText('1.00億円');
  await search(page).fill('7010005007413');
  await expect(rows(page)).toHaveAttribute('data-vendor', '7010005007413');
  await expect(rows(page).getByRole('cell').nth(2)).toHaveText('—');
});

test('共有URLで2ページ目の選択行までスクロールし、略称・正式名称のどちらからも法人を探せる', async ({ page }) => {
  const key = '9120005007788';
  await page.setViewportSize({ width: 1366, height: 848 });
  await page.goto('/vendors?fiscalYear=all&kind=npo&vendor=' + key);
  const selected = page.locator('tr[aria-selected="true"][data-vendor="' + key + '"]');
  await expect(selected.getByRole('cell').first()).toBeInViewport({ ratio: 0.95 });
  await page.getByRole('button', { name: '選択を解除' }).click();
  const q = page.getByLabel('事業者名・法人番号で検索');
  await q.fill('特定非営利活動法人');
  await expect(summary(page)).toContainText('656事業者');
  await q.fill('特定非営利活動法人 ＴＯＭＯＲＲＯＷ');
  await expect(summary(page)).toContainText('表示 1事業者');
  const row = page.locator('tr[data-vendor]');
  const number = await row.getAttribute('data-vendor');
  await q.fill('ＮＰＯ法人 tomorrow');
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAttribute('data-vendor', number!);
});

test('NPO法人の契約は金額に下限を設けず、通常の検索・府省・論点と組み合わせられる', async ({ page }) => {
  await page.goto('/vendors?fiscalYear=all');
  const kind = page.getByLabel('法人種別', { exact: true });
  const q = page.getByLabel('事業者名・法人番号で検索');
  const rows = page.locator('tr[data-vendor]');
  await expect(summary(page)).toContainText('15,047事業者', { timeout: 30_000 });
  await kind.selectOption('npo');
  await expect(summary(page)).toContainText('656事業者');
  await expect(page).toHaveURL(/\/vendors\?kind=npo&fiscalYear=all$/);
  await payment(page).selectOption('funding:contract');
  await expect(summary(page)).toContainText('308事業者');
  await expect(rows).toHaveCount(100);
  await page.getByRole('button', { name: '次の100件' }).click();
  await expect(page).toHaveURL(/page=2/);
  await q.fill('ＮＰＯ法人　みんなのコード');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('997.57万円');
  await rows.getByRole('cell').first().click();
  await expect(page).toHaveURL(url => url.searchParams.get('vendor') === '9011005007277');
  await page.reload();
  await expect(page.getByRole('heading', { name: /みんなのコード/ })).toBeVisible();
  await expect(kind).toHaveValue('npo');
  await page.getByRole('button', { name: '選択を解除' }).click();
  await q.fill('');
  await page.getByLabel('府省庁').selectOption('文化庁');
  await expect(summary(page)).toContainText('表示 13事業者');
  const signal = page.getByRole('group', { name: '論点で絞り込む' }).getByRole('button', { name: /1者応札が半数以上/ });
  await expect(signal).toContainText('1者応札が半数以上1');
  await signal.click();
  await expect(summary(page)).toContainText('表示 1事業者');
  await expect(rows).toContainText('映像産業振興機構');
  await expect(page).toHaveURL(url => url.searchParams.get('ministry') === '文化庁' && url.searchParams.get('signal') === 'singleMajority');
  await year(page).selectOption('2025');
  await expect(signal).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('group', { name: '論点で絞り込む' })).not.toContainText('複数年度');
  await expect(page.getByLabel('府省庁')).toHaveValue('文化庁');
});

test('詳細を閉じた直後の文字入力を、一覧の再取得やフォーカスの移動で妨げない', async ({ page }) => {
  await page.goto('/vendors?fiscalYear=all&kind=npo&funding=contract&q=みんなのコード&vendor=9011005007277');
  await expect(panel(page)).toBeVisible();
  const duplicate: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/vendors' && !url.searchParams.has('vendor') &&
        url.searchParams.get('q') === 'みんなのコード') duplicate.push(request.url());
  });
  await close(page).click();
  const q = search(page);
  await q.focus();
  await q.selectText();
  await expect(page.locator('main [aria-busy]').filter({ has: rows(page) })).toHaveAttribute('aria-busy', 'false');
  await expect(q).toBeFocused();
  await page.keyboard.press('Backspace');
  await page.getByRole('combobox', { name: '府省庁' }).selectOption('文化庁');
  await expect(q).toHaveValue('');
  await expect(summary(page)).toContainText('表示 13事業者');
  expect(duplicate).toEqual([]);
});

test('切り替え前の一覧が後から届いても別種別・別年度を混ぜない', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/vendors?list=1&fiscalYear=all', async r => {
    await pending;
    await r.fulfill({ json: { rows: [], summary: { vendors: 0 } } }).catch(() => {});
  });
  const first = page.waitForRequest(r => r.url().endsWith('/api/vendors?list=1&fiscalYear=all'));
  await page.goto('/vendors?fiscalYear=all');
  await first;
  await kind(page).selectOption('npo');
  await year(page).selectOption('2025');
  await route(page).selectOption('direct');
  try {
    await expect(summary(page)).toContainText('200事業者');
  } finally {
    release();
  }
  await expect(rows(page)).toHaveCount(100);
  await expect(summary(page)).toContainText('45,771,423,558円');
});

test('旧表示の種別、短い事業IDと法人番号の部分検索を区別する', async ({ page }) => {
  await page.goto('/vendors?view=npo&kind=grant&fiscalYear=2025&q=' + number);
  await expect(summary(page)).toContainText('4,000,000円');
  await expect(page).toHaveURL(url => url.searchParams.get('payment') === 'grant' && url.searchParams.get('kind') === 'npo');
  await page.goto('/vendors?view=npo&q=1782');
  await expect(byProject(page)).toHaveValue('1782');
  await expect(search(page)).toHaveValue('');
  await expect(summary(page)).toContainText('4事業者');
  await expect(summary(page)).toContainText('50,250,000円');
  await byProject(page).fill('');
  await search(page).fill('5005140');
  await expect(rows(page)).toHaveAttribute('data-vendor', number);
  await page.reload();
  await expect(search(page)).toHaveValue('5005140');
  await expect(byProject(page)).toHaveValue('');
  await expect(rows(page)).toHaveAttribute('data-vendor', number);
});

test('旧リンクで事業名と事業者名に一致した明細を復元し、条件の解除後は入力欄ごとに検索する', async ({ page }) => {
  const term = '障害者等による文化芸術活動';
  await page.goto('/vendors/npo?q=' + term + '&cn=' + number);
  await expect(summary(page)).toContainText('4事業者・明細4件・直接支出 計50,250,000円');
  await expect(panel(page).getByRole('region', { name: '支出明細' })).toContainText('事業ID 1782');
  await expect(panel(page).getByRole('region', { name: '支出明細' })).not.toContainText('事業ID 1786');
  await close(page).click();
  await expect(page).toHaveURL(url => url.searchParams.get('keyword') === term && !url.searchParams.has('vendor'));
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(rows(page).first().getByText(/明細 [\d,]+件/)).toBeInViewport();
  await page.setViewportSize({ width: 1366, height: 850 });
  await page.reload();
  await expect(summary(page)).toContainText('50,250,000円');
  await page.getByRole('button', { name: '事業者名・事業名の条件「' + term + '」を解除' }).click();
  await expect(summary(page)).toContainText('200事業者');
  await search(page).fill('文化');
  await expect(summary(page)).toContainText('3事業者・明細4件');
  await page.reload();
  await expect(search(page)).toHaveValue('文化');
  await expect(summary(page)).toContainText('3事業者・明細4件');
});

test('契約・補助・経由分と比較を同じ詳細パネルで確認し、閲覧条件を復元する', async ({ page }) => {
  await page.goto('/vendors?view=npo');
  await search(page).fill('ＮＰＯ法人　ダンスボックス');
  await page.getByRole('combobox', { name: '府省庁' }).selectOption('文化庁');
  await expect(summary(page)).toContainText('16,750,000円');
  const open = rows(page).getByRole('button', { name: /ダンスボックス/ });
  await open.click();
  const dialog = panel(page);
  await dialog.locator('summary').filter({ hasText: '直接支出の年度比較' }).click();
  await expect(dialog).toContainText('13,500,000円');
  await expect(dialog).toContainText('17,300,000円');
  await expect(dialog).toContainText('12,750,000円');
  await expect(dialog).toContainText('4,000,000円');
  await expect(dialog).not.toContainText('26,760,000円');
  await expect(dialog.getByRole('link', { name: /内閣府/ })).toHaveAttribute('href', 'https://www.npo-homepage.go.jp/npoportal/detail/115010878');
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  await payment(page).selectOption('contract');
  await expect(summary(page)).toContainText('12,750,000円');
  await payment(page).selectOption('grant');
  await expect(summary(page)).toContainText('4,000,000円');
  await route(page).selectOption('onward');
  await expect(summary(page)).not.toContainText('直接支出');
  await open.click();
  await expect(page).toHaveURL(url => url.searchParams.get('vendor') === number && url.searchParams.get('route') === 'onward');
  await page.reload();
  await expect(dialog).toContainText('26,760,000円');
  await expect(dialog).not.toContainText(/直接支出の年度比較|16,750,000円/);
  await expect(dialog.getByRole('link', { name: /この事業の支出先/ })).toHaveAttribute('href', /fiscalYear=2025&detail=\d+#pd-recipients/);
  await close(page).click();
  await expect(payment(page)).toHaveValue('grant');
  await expect(page.getByRole('combobox', { name: '府省庁' })).toHaveValue('文化庁');
});

test('法人の明細から委託構造まで同じ事業・年度で開き、一覧名の遅延反映後も事業名を保つ', async ({ page }) => {
  await page.goto('/vendors/npo?fiscalYear=2025&cn=' + number);
  await expect(page).toHaveURL(url => url.pathname === '/vendors' && url.searchParams.get('kind') === 'npo' && url.searchParams.get('route') === 'direct'
    && url.searchParams.get('fiscalYear') === '2025' && url.searchParams.get('vendor') === number);
  const dialog = page.getByRole('dialog');
  await panel(page).getByRole('link', { name: /この事業の支出先/ }).first().click();
  const flow = dialog.locator('#pd-recipients').getByRole('link', { name: /委託構造の図で見る/ });
  await expect(flow).toHaveAttribute('href', '/subcontracts/1782?fiscalYear=2025');
  await flow.click();
  await expect(page).toHaveURL(/\/subcontracts\/1782\?fiscalYear=2025/);
  await expect(page.getByLabel('年度', { exact: true })).toHaveValue('2026');
  const title = /^再委託 障害者等による文化芸術活動の推進/;
  await expect(page).toHaveTitle(title);
  // 初回の事業データ取得後に、親レイアウトが同じtitle要素を更新する順序を再現する。
  await page.evaluate(() => { document.title = '委託構造｜政府予算ビュー'; });
  await expect(page).toHaveTitle(title);
  await page.goBack();
  await expect(dialog).toContainText('PID 1782');
  await expect(page).toHaveTitle(/評価一覧/);
  await page.goBack();
  await expect(panel(page)).toContainText('ダンスボックス');
  await expect(page).toHaveTitle(/^事業者別｜/);
});

test('同名の法人を年度をまたいで合流させず、未確認分と根拠を示す', async ({ page }) => {
  await page.goto('/vendors?view=npo&q=特定非営利活動法人サンライズ');
  const open = rows(page).filter({ hasText: 'サンライズ' });
  await expect(open).toContainText('埼玉県');
  await open.click();
  const dialog = panel(page);
  await expect(dialog).toContainText('同名の別法人');
  await expect(dialog).toContainText('鹿児島県 9340005007097');
  await dialog.locator('summary').filter({ hasText: '直接支出の年度比較' }).click();
  await expect(dialog.getByText('該当明細なし')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await page.locator('summary').filter({ hasText: /集計対象外の候補（20組）/ }).click();
  await expect(page.getByRole('row').filter({ hasText: '法人番号なし' })).toContainText('23,000円');
  await expect(page.getByRole('row').filter({ hasText: '対象年度の法人状態' })).toContainText('7');
  await expect(page.getByRole('link', { name: /行政事業レビュー 2026/ })).toHaveAttribute('href', 'https://rssystem.go.jp/download-csv/2026');
  await year(page).selectOption('2024');
  await expect(open).toContainText('鹿児島県');
  await expect(open).not.toContainText('2030005002152');
  const source = page.locator('details').filter({ hasText: '集計対象外の候補' }).first();
  if (!(await source.evaluate(el => (el as HTMLDetailsElement).open))) await source.locator('summary').click();
  await expect(page.getByRole('link', { name: /行政事業レビュー 2025/ })).toHaveAttribute('href', 'https://rssystem.go.jp/download-csv/2025');
});

test('経路未確認を直接額に含めず、0円の明細と該当なしを区別する', async ({ page }) => {
  await page.goto('/vendors?view=npo&fiscalYear=2025&route=unknown');
  await expect(summary(page)).toContainText('9事業者・明細10件');
  await expect(summary(page)).not.toContainText('直接支出');
  await search(page).fill('1360005004190');
  await rows(page).getByRole('button').click();
  await expect(panel(page)).toContainText('24,404,141円');
  await page.keyboard.press('Escape');
  await route(page).selectOption('direct');
  await expect(summary(page)).toHaveText('表示 0事業者');
  await search(page).fill('1010005014068');
  await payment(page).selectOption('other');
  await expect(summary(page)).toContainText('1事業者・明細1件');
  await expect(summary(page)).toContainText('0円');
});

test('中間の画面幅でも解除ボタンが右端からはみ出さず、保留件数の範囲が分かる', async ({ page }) => {
  await page.goto('/vendors?view=npo&q=' + number);
  const reset = page.getByRole('button', { name: '条件をクリア' });
  await expect(page.locator('summary').filter({ hasText: '集計対象外の候補' })).toContainText('絞り込み前');
  for (const width of [640, 767, 768]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(reset).toBeInViewport({ ratio: 1 });
    expect(await page.getByRole('main').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await reset.click();
  await expect(kind(page)).toHaveValue('');
  await expect(year(page)).toHaveValue('2025');
  await expect(summary(page)).toContainText('8,456事業者');
});

test('データ取得に失敗しても0件や通常一覧で代用せずやり直せる', async ({ page }) => {
  await page.route('**/api/vendors?list=1&kind=npo*', r => r.fulfill({ status: 503, json: {} }), { times: 1 });
  await page.goto('/vendors?view=npo&fiscalYear=2024&q=' + number);
  await expect(page.getByRole('main').getByRole('alert')).toContainText('読み込めませんでした');
  await expect(summary(page)).toHaveCount(0);
  await page.getByRole('button', { name: '再試行する' }).click();
  await expect(summary(page)).toContainText('17,300,000円');
  await expect(search(page)).toHaveValue(number);
});

test.describe('スマホの支出先調査', () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 320, height: 568 } });
  test('幅320pxで種別・年度・経路を選び、先頭の事業者と明細件数を確認できる', async ({ page }) => {
    await page.goto('/vendors');
    await expect(summary(page)).toContainText('8,456事業者');
    await expect(rows(page).first().getByText(/明細 [\d,]+件/)).toBeInViewport();
    await kind(page).selectOption('npo');
    await year(page).selectOption('all');
    const sources = page.locator('summary').filter({ hasText: '集計対象外の候補（136組）' });
    await expect(sources).toBeVisible();
    expect((await sources.boundingBox())!.height).toBeLessThan(30);
    await year(page).selectOption('2025');
    await route(page).selectOption('onward');
    await expect(summary(page)).toContainText('224事業者・明細287件');
    await expect(rows(page).first().getByText(/明細 [\d,]+件/)).toBeInViewport();
    await expect(page.getByRole('columnheader', { name: /契約額|交付金/ })).toHaveCount(0);
  });

  test('幅320pxで法人の明細から支出先を開き、戻っても検索条件を残す', async ({ page }) => {
    await page.goto('/vendors?view=npo&fiscalYear=2025');
    await search(page).fill(number);
    await expect(rows(page)).toContainText('ダンスボックス');
    const main = page.getByRole('main');
    expect(await main.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await rows(page).getByRole('button').tap();
    const dialog = panel(page);
    await expect(dialog).toContainText('ブロック B');
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const details = dialog.getByRole('link', { name: /この事業の支出先/ }).first();
    await expect(details).toHaveAttribute('href', '/quality?fiscalYear=2025&detail=1782#pd-recipients');
    await details.tap();
    await expect(page).toHaveURL(/quality\?fiscalYear=2025&detail=1782#pd-recipients/);
    await expect(page.getByRole('dialog').locator('#pd-recipients')).toBeInViewport({ timeout: 35_000 });
    await page.goBack();
    await expect(dialog).toContainText('ダンスボックス');
    await close(page).tap();
    await expect(search(page)).toHaveValue(number);
    await page.locator('summary').filter({ hasText: /照合方法/ }).tap();
    await expect(page.getByRole('columnheader', { name: '理由' })).toBeVisible();
    expect(await main.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  });
});
