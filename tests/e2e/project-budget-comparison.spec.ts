import { expect, test } from '@playwright/test';

function requestData(amounts: (number | null)[][], missing = false) {
  const item = { ministry: '府省', organization: '本省', kou: '調査費', rsBudgetYen: 10, rsNextRequestYen: 15 };
  return {
    pid: '6494', requestedFY: 2027, sheetYear: 2026, rsNextRequestFY: 2027, coverage: 'linked',
    projectRequest: { sheetYear: 2026, fiscalYear: 2026, requestedFY: 2027, amountYen: 15, status: 'reported', sourceUrl: 'https://rssystem.go.jp/download-csv/2026' },
    items: amounts.map(([requestYen, previousYen], index) => ({
      ...item, moku: '調査項目' + index, requestYen, previousYen,
      rows: 1, page: 1, url: 'https://example.invalid/source.pdf', documentTitle: '概算要求', matchedBy: 'kou-moku',
    })),
    unmatched: missing ? [{ ...item, moku: '対応なし' }] : [],
  };
}

test('明細表の目は前年度0円からの増額を示し、欠損・未対応時は記載分だけを示す', async ({ page }) => {
  const cases = [
    { amounts: [[130, 100]], text: '2026年度予算比 +30%', rate: true },
    { amounts: [[130, 0]], text: '2026年度予算0円から +130円' },
    { amounts: [[0, 0]], text: '2026年度予算0円から 増減なし' },
    { amounts: [[130, 100], [null, 50]], text: '記載分の小計（1/2件） 130円', note: '要求額の記載なし1件' },
    { amounts: [[0, 40], [null, 100]], text: '記載分の小計（1/2件） 0円' },
    { amounts: [[130, null], [50, 100]], text: '180円', note: '前年度予算に記載のない項目' },
    { amounts: [[130, 100]], missing: true, text: '記載分の小計（1/2件） 130円', note: '明細表と一致しない項目1件' },
    { amounts: [[null, 100]], text: '記載なし', note: '要求額の記載なし1件' },
  ];
  let payload = requestData([]);
  await page.route('**/api/budget-request-links/6494', route => route.fulfill({ json: payload }));
  for (const [index, item] of cases.entries()) {
    payload = requestData(item.amounts, item.missing);
    if (index === 0) await page.goto('/quality?fiscalYear=2025&detail=6494#pd-money');
    else await page.reload();
    const line = page.getByRole('dialog').locator('#pd-money p[aria-label="2027年度概算要求"]');
    await expect(line).toContainText(item.text, { timeout: 30_000 });
    if (item.note) await expect(line).toContainText(item.note);
    if (!item.rate) await expect(line).not.toContainText(/%|新規|予算比/);
    if (item.amounts[0][0] === null) await expect(line).not.toContainText(/0円|小計/);
  }
});

test('収支を直接比較できない事業は、理由と確認対象を示し、機械計算の0円を表示しない', async ({ page }) => {
  for (const [pid, amount, reason] of [
    ['20105', '金額未記載', '合計額が未記載'],
    ['21269', '経路未確認', '直接支出を示す行がありません'],
    ['20361', '6.6億', '次の支出先への合計額と一致'],
  ]) {
    await page.goto(`/quality?fiscalYear=2025&detail=${pid}#pd-money`);
    const dialog = page.getByRole('dialog');
    const money = dialog.locator('#pd-money');
    await expect(money).toContainText(reason, { timeout: 45_000 });
    const value = money.locator('dt').filter({ hasText: '再委託を除く支出' }).locator('..').locator('dd');
    await expect(value).toContainText(amount);
    await expect(dialog).toContainText('支出経路確認');
    await expect(dialog).not.toContainText(/収支不一致|収支是正/);
  }
});

test('サンキー図の概算要求でも前年度0円と空欄を区別する', async ({ page }) => {
  await page.route('**/api/budget-request-links/1', route => route.fulfill({
    json: { ...requestData([[130, 0], [null, 50], [50, null]]), pid: '1' },
  }));
  await page.goto('/budget-sankey?year=2024&b=initial&sel=project-budget-1');
  const block = page.getByTestId('unified-side-panel').getByRole('region', { name: '2027年度概算要求' });
  await expect(block).toBeVisible({ timeout: 45_000 });
  await block.getByRole('button').click();
  const rows = block.getByRole('listitem');
  await expect(rows.nth(0)).toContainText('2026年度予算 0円・+130円');
  await expect(rows.nth(1)).toContainText('記載なし');
  await expect(rows.nth(2)).toContainText('2026年度予算 記載なし');
  await expect(block).not.toContainText(/%|新規/);
});

test('サンキー図で選んだ年度を起点に、グラフと選択欄の両方から比較対象を変えられる', async ({ page }) => {
  await page.goto('/budget-sankey?year=2024&b=initial&sel=project-budget-1');
  const panel = page.getByTestId('unified-side-panel');
  const open = panel.getByRole('button', { name: '年度比較' });
  await expect(open).toBeInViewport({ timeout: 45_000 });
  await open.click();
  const dialog = page.getByRole('dialog', { name: /研修事業.*年度比較/ });
  const picker = dialog.getByRole('combobox', { name: '比較する年度' });
  await expect(picker).toHaveValue('2024');
  const rows = dialog.getByRole('listitem');
  await expect(rows.nth(0)).toContainText('当初予算');
  await expect(rows.nth(0)).toContainText('+17万円');
  await expect(rows.nth(0)).toContainText('+0.51%');
  await expect(rows.nth(1)).toContainText('-80.58万円');
  await expect(rows.nth(1)).toContainText('-7.19%');
  await dialog.getByRole('button', { name: '2025年度の金額' }).click();
  await expect(picker).toHaveValue('2025');
  await expect(rows.nth(0)).toContainText('+98.4万円');
  await expect(dialog.getByText('2024年度執行額 → 2025年度概算要求')).toBeVisible();
  await dialog.getByRole('button', { name: '2026年度の金額' }).press('Enter');
  await expect(picker).toHaveValue('2026');
  await expect(rows.nth(1)).toContainText('未確定');
  await expect(rows.nth(1)).not.toContainText('%');
  await expect(dialog.getByText('2025年度執行額 → 2026年度概算要求')).toBeVisible();
  await expect(dialog.getByRole('list', { name: '同じ区分での前年比' })).toContainText('当初予算');
  await expect(dialog.getByText('参考', { exact: true })).toBeVisible();
  await expect(dialog).toContainText('実際に使った額と翌年度に求めた額の差です');
  await expect(dialog).toContainText('差額 +3381万円');
  await picker.selectOption('2027');
  await expect(dialog.getByRole('button', { name: '2027年度の金額' })).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog).toContainText('2026年度執行額 → 2027年度概算要求');
  await expect(dialog).not.toContainText(/差額|新規|%/);
  await expect(dialog).not.toContainText('実際に使った額と翌年度に求めた額の差です');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  await expect(page).toHaveURL(url => url.searchParams.get('year') === '2024' && url.searchParams.get('sel') === 'project-budget-1');
});

test('幅320pxで前年度0円・未記載・要求額の違いを表示し、閉じても元の事業に戻る', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.route('**/api/project-budget-history/1', route => route.fulfill({ json: {
    sheetYear: 2026, projectId: 1, retrievedAt: '2026-12-08', sourceUrl: 'https://rssystem.go.jp/download-csv/2026',
    points: [
      { fiscalYear: 2023, initialBudget: 0, totalBudget: 10000, executedAmount: null, nextYearRequest: 12000000000 },
      { fiscalYear: 2024, initialBudget: 10000000000, totalBudget: 20000000000, executedAmount: 8000000000, nextYearRequest: 15000000000 },
      { fiscalYear: 2025, initialBudget: 13000000000, totalBudget: 20000000000, executedAmount: 6000000000 },
      { fiscalYear: 2026, initialBudget: 12999999999, totalBudget: 20000000000, executedAmount: null },
    ],
  } }));
  await page.goto('/budget-sankey?year=2024&b=initial&sel=project-budget-1');
  const open = page.getByTestId('unified-side-panel').getByRole('button', { name: '年度比較' });
  await expect(open).toBeInViewport({ timeout: 45_000 });
  await open.click();
  const dialog = page.getByRole('dialog');
  const rows = dialog.getByRole('listitem');
  await expect(rows.first()).toContainText('+100億円');
  await expect(rows.first()).toContainText('率なし（前年0円）');
  await expect(rows.nth(1)).toContainText('記載なし');
  await expect(dialog).not.toContainText(/新規|%/);
  await dialog.getByRole('combobox', { name: '比較する年度' }).selectOption('2025');
  await expect(rows.first()).toContainText('+30億円');
  await expect(rows.first()).toContainText('+30%');
  await expect(rows.nth(1)).toContainText('-25%');
  await expect(dialog).toContainText('差額 +70億円');
  await expect(rows.first()).toBeInViewport({ ratio: 0.9 });
  await dialog.getByRole('combobox', { name: '比較する年度' }).selectOption('2026');
  await expect(rows.first()).toContainText('13,000,000,000円');
  await expect(rows.first()).toContainText('12,999,999,999円');
  await expect(rows.first()).toContainText('-1円');
  await expect(rows.first()).toContainText('0.01%未満の減少');
  const history = dialog.getByRole('region', { name: '予算・執行額の推移' });
  expect(await history.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.getByRole('button', { name: '年度比較を閉じる' }).click();
  await expect(open).toBeVisible();
});

test('評価一覧では年度比較を変えても、元の評価の年度と明細表の目の範囲を保つ', async ({ page }) => {
  await page.goto('/quality?fiscalYear=2025&detail=6494#pd-money');
  const detail = page.getByRole('dialog').locator('#pd-money');
  const picker = detail.getByRole('combobox', { name: '比較する年度' });
  await expect(picker).toHaveValue('2025', { timeout: 45_000 });
  await expect(detail).toContainText('+42.11%');
  await expect(detail).toContainText('+42.89%');
  await picker.selectOption('2026');
  await expect(detail).toContainText('2025年度実績の内訳');
  await expect(detail).toContainText('2025年度執行額 → 2026年度概算要求');
  await expect(detail).toContainText('差額 +1133.02億円');
  await expect(detail).toContainText('2027年度概算要求（目全体）');
  await expect(detail).toContainText('他の事業の分も含む場合があります');
  await expect(page).toHaveURL(/fiscalYear=2025&detail=6494#pd-money/);
});

test('要求年度は同じ年の要求を表示し、空欄を0円や未着手と解釈しない', async ({ page }) => {
  for (const [pid, value] of [['11', '記載なし'], ['773', '0円']]) {
    await page.goto('/quality?fiscalYear=2027&detail=' + pid + '#pd-money');
    const detail = page.getByRole('dialog').locator('#pd-money');
    await expect(detail.getByRole('combobox', { name: '比較する年度' })).toHaveValue('2027', { timeout: 40_000 });
    await expect(detail).toContainText('2026年度執行額 → 2027年度概算要求');
    await expect(detail.locator('dl dd').first()).toHaveText(value);
    await expect(detail.getByText('2026年度執行額 → 2027年度概算要求').locator('..')).toContainText(value);
    await expect(detail).not.toContainText('未着手');
    await expect(detail.getByRole('region', { name: '年度比較', exact: true })).not.toContainText(/新規|差額|%/);
  }
});

test('要求額の未記載と0円をPCとスマホの評価一覧でも区別する', async ({ page }) => {
  await page.goto('/quality?fiscalYear=2027');
  const search = page.getByPlaceholder('事業名・PID・組織名で検索...');
  await search.fill('第一期政府共通プラットフォーム');
  const missing = page.getByRole('row').filter({ hasText: '第一期政府共通プラットフォーム' });
  await expect(missing.getByRole('cell', { name: '記載なし', exact: true })).toBeVisible();
  await search.fill('地域ICT強靱化事業(本省)');
  const zero = page.getByRole('row').filter({ hasText: '地域ＩＣＴ強靱化事業' });
  await expect(zero.getByRole('cell', { name: '0円', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const list = page.getByRole('list', { name: '事業の評価' });
  await expect(list.getByRole('listitem').filter({ hasText: /PID 773\b/ }).locator('dd').first()).toHaveText('0円');
  await page.getByRole('textbox', { name: '事業を検索' }).fill('第一期政府共通プラットフォーム');
  await expect(list.getByRole('listitem').filter({ hasText: /PID 11\b/ }).locator('dd').first()).toHaveText('記載なし');
});

test.describe('タッチ操作', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('グラフをタップして比較年度を変更し、閉じると元の事業が残る', async ({ page }) => {
    await page.goto('/budget-sankey?year=2024&b=initial&sel=project-budget-1');
    const panel = page.getByTestId('unified-side-panel');
    const open = panel.getByRole('button', { name: '年度比較' });
    await open.tap();
    const dialog = page.getByRole('dialog', { name: /研修事業.*年度比較/ });
    const year = dialog.getByRole('button', { name: '2025年度の金額' });
    await year.tap();
    await expect(dialog.getByRole('combobox', { name: '比較する年度' })).toHaveValue('2025');
    await expect(dialog.getByRole('listitem').first()).toContainText('+98.4万円');
    await expect(page.getByRole('tooltip')).toContainText('1680.70万円');
    // タッチ後の互換マウスイベントや、寸法が変わらない通知で金額を消さない。
    await year.dispatchEvent('mouseout', { relatedTarget: null });
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    await expect(page.getByRole('tooltip')).toContainText('1680.70万円');
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await year.tap();
    await expect(page.getByRole('tooltip')).toContainText('1680.70万円');
    await dialog.getByRole('button', { name: '年度比較を閉じる' }).tap();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await expect(panel).toContainText('研修事業');
    await expect(open).toBeInViewport();
  });
});

test('評価で使った版と年度比較の版が異なるときに同一年度の両方の金額・率を示す', async ({ page }) => {
  for (const year of [2024, 2025]) {
    await page.goto(`/quality?fiscalYear=${year}&detail=719#pd-money`);
    const money = page.getByRole('dialog').locator('#pd-money');
    const note = money.getByRole('complementary', { name: '2024年度は公表版によって記載が異なります' });
    await expect(note).toBeVisible({ timeout: 45_000 });
    await expect(note).toContainText('2025年版（当時）');
    await expect(note).toContainText('429,298,327,000円');
    await expect(note).toContainText('85,859.67%');
    await expect(note).toContainText('2026年版');
    await expect(note).toContainText('429,298,000円');
    await expect(note).toContainText('85.86%');
    for (const source of [2025, 2026]) {
      await expect(note.getByRole('link', { name: new RegExp(source + '年版') }))
        .toHaveAttribute('href', `https://rssystem.go.jp/download-csv/${source}`);
    }
    await expect(money).not.toContainText('85860%');
    await expect(money.getByRole('combobox', { name: '比較する年度' })).toHaveValue(String(year));
    await page.keyboard.press('Escape');
    await page.getByPlaceholder('事業名・PID・組織名で検索...').fill('医療・介護・健康データ利活用基盤高度化事業');
    await page.getByRole('cell', { name: '719', exact: true }).click();
    const expanded = page.locator('tbody').getByRole('complementary', { name: '2024年度は公表版によって記載が異なります' });
    await expect(expanded).toContainText('85,859.67%');
    await expect(expanded).toContainText('85.86%');
    await expect(page.locator('tbody')).not.toContainText('85860%');
  }
});

test('予算現額が空欄でも執行額を表示し、矛盾した費用対内容の記述を出さない', async ({ page }) => {
  await page.goto('/quality?fiscalYear=2025&detail=6557#pd-money');
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('#pd-money')).toContainText('238.25億円', { timeout: 45_000 });
  await expect(dialog.locator('#pd-money')).toContainText('合計欄が空欄');
  await expect(dialog).toContainText('この所見は表示を保留');
  await expect(dialog).not.toContainText('予算・執行額が未提示');
  for (const width of [320, 1280, 1366]) {
    await page.setViewportSize({ width, height: 820 });
    const status = dialog.locator('#pd-money dd').filter({ hasText: '合計欄が空欄' });
    await expect(status).toBeVisible();
    expect(await status.evaluate(el => {
      const text = document.createRange();
      text.selectNodeContents(el);
      return text.getClientRects().length;
    })).toBe(1);
  }
});

test('最新版から掲載がなくなった過年度事業は、旧版内で2年分を比較する', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/quality?fiscalYear=2024&detail=18#pd-money');
  const detail = page.getByRole('dialog').locator('#pd-money');
  await expect(detail).toContainText('2025年版の記載だけで比較', { timeout: 45_000 });
  await expect(detail.getByRole('combobox', { name: '比較する年度' })).toHaveValue('2024');
  const pair = detail.getByRole('region', { name: '年度比較', exact: true }).getByRole('listitem').nth(1);
  await expect(pair).toContainText('28.01億円');
  await expect(pair).toContainText('2.09億円');
  await expect(detail.getByRole('region', { name: '予算・執行額の推移' }).getByRole('link', { name: '出典' })).toHaveAttribute('href', 'https://rssystem.go.jp/download-csv/2025');
  expect(await detail.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
});

test('別事業の推移を表示せず、同じ詳細を開いたまま再取得できる', async ({ page }) => {
  await page.route('**/api/project-budget-history/6494', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), projectId: 1 } });
  });
  await page.goto('/quality?fiscalYear=2025&detail=6494#pd-money');
  const detail = page.getByRole('dialog').locator('#pd-money');
  await expect(detail.getByRole('alert')).toContainText('取得できませんでした', { timeout: 45000 });
  await expect(detail.getByRole('region', { name: '年度比較', exact: true })).toHaveCount(0);
  await page.unroute('**/api/project-budget-history/6494');
  await detail.getByRole('button', { name: '再試行する' }).click();
  await expect(detail.getByRole('combobox', { name: '比較する年度' })).toHaveValue('2025');
  await expect(detail.getByRole('listitem').first()).toContainText('+42.11%');
});
