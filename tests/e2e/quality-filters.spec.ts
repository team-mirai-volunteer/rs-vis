import { test, expect, type Page } from '@playwright/test';

const start = async (page: Page) => {
  await page.goto('/quality?fiscalYear=2025');
  await expect(page.getByTestId('quality-match-count')).toHaveText('5,826');
};
const clearAll = (page: Page) => page.getByRole('button', { name: '条件をクリア', exact: true }).filter({ visible: true }).click();

test('別表記・説明文・政策テーマは選択した場合だけ適用し、通常の検索条件と区別する', async ({ page }) => {
  await start(page);
  const count = page.getByTestId('quality-match-count');
  const query = page.getByPlaceholder('事業名・PID・組織名で検索...');
  const details = page.getByRole('checkbox', { name: '目的・概要・現状の課題も検索' });
  const requests: string[] = [];
  page.on('request', request => {
    if (request.url().includes('/api/search/projects?')) requests.push(request.url());
  });
  await query.fill('子ども');
  await expect(count).toHaveText('7');
  await page.getByRole('button', { name: 'こども', exact: true }).click();
  await expect(query).toHaveValue('こども');
  await expect(count).toHaveText('47');
  await query.fill('少子化対策');
  await expect(count).toHaveText('1');
  expect(requests).toHaveLength(0);
  await details.check();
  await expect(count).toHaveText('5');
  await expect(page).toHaveURL(/scope=details/);
  await page.reload();
  await expect(details).toBeChecked();
  await expect(count).toHaveText('5');
  await page.getByRole('button', { name: '検索語を外して「少子化対策」の関連事業を見る' }).click();
  await expect(count).toHaveText('71');
  await expect(query).toHaveValue('');
  await expect(page).not.toHaveURL(/scope=|[?&]q=/);
  await clearAll(page);
  await expect(count).toHaveText('5,826');
});

test('スマホの検索候補を選択でき、説明文の取得失敗時に通常検索を残す', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/quality?fiscalYear=2025');
  const query = page.getByRole('textbox', { name: '事業を検索', exact: true });
  await query.fill('学校の端末');
  await page.getByRole('button', { name: 'GIGAスクール', exact: true }).click();
  await expect(query).toHaveValue('GIGAスクール');
  await expect(page.getByRole('status').filter({ hasText: /^2件$/ })).toBeVisible();
  await page.route('**/api/search/projects?**', route => route.fulfill({ status: 503 }), { times: 1 });
  await page.getByRole('checkbox', { name: '目的・概要・現状の課題も検索' }).check();
  await expect(page.getByRole('alert').filter({ hasText: '通常の検索結果を表示中' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /^2件$/ })).toBeVisible();
  await page.getByRole('button', { name: '再試行', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: /^13件$/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('原表の0円・合計欄の空欄・年度行なしをPCとスマホで区別する', async ({ page }) => {
  await start(page);
  const count = page.getByTestId('quality-match-count');
  const status = page.getByLabel('金額の記載状況');
  await page.getByLabel('執行の上限', { exact: true }).fill('０');
  await expect(count).toHaveText('99');
  await expect(page.locator('tbody tr').first()).toContainText('0円');
  await clearAll(page);
  await page.getByLabel('予算の上限', { exact: true }).fill('0');
  await expect(count).toHaveText('91');
  await clearAll(page);
  for (const [key, n] of [['noRow', '506'], ['budgetBlank', '487'], ['executionBlank', '527']]) {
    await status.selectOption(key);
    await expect(count).toHaveText(n);
  }
  await page.getByPlaceholder('事業名・PID・組織名で検索...').fill('原子力防災体制等構築事業');
  await expect(count).toHaveText('1');
  await expect(page.locator('tbody tr').first()).toContainText('合計欄が空欄');
  await page.setViewportSize({ width: 390, height: 844 });
  const list = page.getByRole('list', { name: '事業の評価' });
  await expect(list.locator('dt').filter({ hasText: /^執行額$/ }).locator('..').locator('dd')).toHaveText('合計欄が空欄');
  await list.getByRole('button', { name: '評価・支出先の詳細' }).click();
  const detail = page.getByRole('dialog');
  await expect(detail.locator('#pd-money')).toContainText('合計欄が空欄');
  await expect(detail.getByText('合計欄が空欄', { exact: true })).toHaveCount(2);
  await page.keyboard.press('Escape');
  await clearAll(page);
  await expect(page.getByRole('status').filter({ hasText: '5,826件' })).toBeVisible();
});

test('直接支出を確認できない事業は実質支出の上限0円の条件から外し、明記された0円を残す', async ({ page }) => {
  await start(page);
  const count = page.getByTestId('quality-match-count');
  const query = page.getByPlaceholder('事業名・PID・組織名で検索...');
  const max = page.getByLabel('実質の上限', { exact: true });
  for (const [pid, status] of [['20105', '金額未記載'], ['21269', '経路未確認']]) {
    await query.fill(pid);
    await expect(count).toHaveText('1');
    await expect(page.locator('tbody tr').first()).toContainText(status);
    await max.fill('0');
    await expect(count).toHaveText('0');
    await clearAll(page);
  }
  await max.fill('0');
  await expect(count).toHaveText('80');
  await expect(page.locator('tbody')).not.toContainText(/経路未確認|金額未記載/);
  await clearAll(page);
  await page.getByLabel('支出先の上限', { exact: true }).fill('0');
  await expect(count).toHaveText('85');
});

test('要求年度と実績年度で記載状況を混ぜず、軽量APIと同じ「記載なし」を選べる', async ({ page, request }) => {
  await start(page);
  const status = page.getByLabel('金額の記載状況');
  const year = page.getByLabel('年度', { exact: true });
  await status.selectOption('noRow');
  await year.selectOption('r2027');
  await expect(status).toHaveValue('all');
  await status.selectOption('requestBlank');
  await expect(page.getByTestId('quality-match-count')).toHaveText('1,316');
  await expect(page.locator('tbody tr').first()).toContainText('記載なし');
  await page.locator('tbody tr').first().getByRole('cell').first().click();
  const expanded = page.locator('tbody tr').nth(1);
  await expect(expanded).toContainText('2027年度');
  await expect(expanded).toContainText('実質支出額（2025年度実績）');
  await expect(expanded).not.toContainText(/前年度|執行率|2024年度は公表版/);
  const res = await request.get('/api/quality-scores?year=r2027&pids=11,773');
  expect((await res.json()).items).toMatchObject([
    { pid: '11', requestAmountMissing: true, budgetAmount: 0 },
    { pid: '773', requestAmountMissing: false, budgetAmount: 0 },
  ]);
  for (const pid of ['11', '773']) {
    const single = await request.get(`/api/quality-scores/${pid}?year=r2027`);
    expect((await single.json()).score.requestAmountMissing).toBe(pid === '11');
  }
  for (const [filter, count] of [['requestPositive', '4,418'], ['requestZero', '92'], ['requestEmpty', '1,266'], ['requestNoRow', '50']]) {
    await status.selectOption(filter);
    await expect(page.getByTestId('quality-match-count')).toHaveText(count);
    await expect(page).toHaveURL(new RegExp('amount=' + filter));
  }
  await page.reload();
  await expect(status).toHaveValue('requestNoRow');
  await expect(page.locator('tbody tr').first()).toContainText('前年度の行なし');
  await year.selectOption('2026');
  await expect(status).toHaveValue('all');
  await expect(page.getByTestId('quality-match-count')).toHaveText('5,826');
});

test('終了欄の併記、開始予定、終了予定年度を一覧・詳細・要求表示で区別する', async ({ page }) => {
  await start(page);
  const query = page.getByPlaceholder('事業名・PID・組織名で検索...');
  const row = page.locator('tbody tr').first();
  const note = '終了欄に2025年度と「終了予定なし」を併記';
  await query.fill('第三国輸送に着眼した航空旅客動態');
  await expect(page.getByTestId('quality-match-count')).toHaveText('1');
  const duration = row.getByTitle(new RegExp(note));
  await expect(duration).toContainText('—併記');
  await expect(duration).not.toContainText('★');
  await page.getByLabel('年数の下限').fill('1');
  await expect(page.getByTestId('quality-match-count')).toHaveText('0');
  await page.getByLabel('年数の下限').fill('');
  await query.fill('第一期政府共通プラットフォーム');
  await expect(row.getByTitle('2021年度開始 / 終了（予定）年度は2025年度')).toHaveText(/^5/);
  await query.fill('道路占用料の見直しに関する調査検討経費');
  await expect(row.getByTitle(/2027年度開始予定/)).toHaveText(/^—/);
  await page.getByLabel('年度', { exact: true }).selectOption('r2027');
  await expect(row.getByTitle('2027年度開始 / 終了（予定）年度は2027年度')).toHaveText(/^1/);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/quality?fiscalYear=2025&q=7434');
  const card = page.getByRole('list', { name: '事業の評価' }).getByRole('listitem').filter({ hasText: 'PID 7434' });
  await expect(card).toContainText(note);
  await card.getByRole('button', { name: '評価・支出先の詳細' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(note + '。継続年数は確定できません。');
  await expect(dialog).not.toContainText('継続年数 3年');
});

test('採点した実績年度より後の開始と、目標値がある指標の実績欄の空欄を区別する', async ({ page }) => {
  const startNote = '原票の開始年度は2027年度です。評価が参照する2025年度の実績から、開始後の成果は判断できません。';
  await page.goto('/quality?fiscalYear=2025&q=22826');
  const row = page.locator('tbody tr').first();
  await expect(row).toContainText('見直し候補');
  await expect(row.getByTitle(startNote)).toContainText('2027年度開始');
  for (const width of [1366, 1024, 768]) {
    await page.setViewportSize({ width, height: 768 });
    await expect(row).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  }
  const tableScroll = page.locator('table').filter({ has: row }).locator('..');
  await tableScroll.evaluate(el => { el.scrollLeft = el.scrollWidth; });
  await expect(row.getByTitle(/2027年度開始予定/)).toBeInViewport();
  expect(await page.evaluate(() => window.scrollX)).toBe(0);
  await tableScroll.evaluate(el => { el.scrollLeft = 0; });
  await row.getByRole('button', { name: '詳細', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(startNote);
  await expect(dialog).toContainText('成果指標あり。2025年度の成果実績値は空欄。2027年度に目標値。');
  await expect(dialog).not.toContainText('登録指標は空欄');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/quality?year=r2027&q=22826');
  const list = page.getByRole('list', { name: '事業の評価' });
  await expect(list.getByTitle(startNote)).toContainText('2027年度開始');
  await list.getByRole('button', { name: '評価・支出先の詳細' }).click();
  await expect(dialog).toContainText(startNote);
});

test('project, ministry, amount, score and year filters apply separately and together', async ({ page }) => {
  await start(page);
  const count = page.getByTestId('quality-match-count');
  const query = page.getByPlaceholder('事業名・PID・組織名で検索...');
  const ministry = page.getByLabel('府省庁の絞り込み');
  const min = page.getByLabel('予算の下限');
  const max = page.getByLabel('予算の上限');
  await query.fill('ＧＩＧＡ');
  await expect(count).toHaveText('2');
  await clearAll(page);
  await expect(count).toHaveText('5,826');
  await ministry.selectOption('文部科学省');
  await expect(count).toHaveText('427');
  await clearAll(page);
  for (const value of ['100億', '１００億円']) {
    await min.fill(value);
    await expect(count).toHaveText('621');
  }
  await max.fill('２００億');
  await expect(count).toHaveText('210');
  await page.getByRole('button', { name: '予算の範囲を解除' }).click();
  await max.fill('５，０００万円');
  // 合計欄が空欄の487件と、対象年度行がない506件を除く。
  await expect(count).toHaveText('1,281');
  await clearAll(page);
  await min.fill('１円');
  await min.press('ArrowUp');
  await expect(min).toHaveValue('0.10000001億');
  await min.press('ArrowDown');
  await expect(min).toHaveValue('1円');
  await expect(min).toHaveAttribute('aria-invalid', 'false');
  await clearAll(page);
  await page.getByLabel('総合の下限').fill('８０');
  // 2026年版の再採点後は80点が80件、81点以上が269件。下限を含む。
  await expect(count).toHaveText('349');
  await page.getByLabel('総合の上限').fill('８０');
  await expect(count).toHaveText('80');
  await clearAll(page);
  await page.getByLabel('年数の下限').fill('２０');
  await expect(count).toHaveText('1,833');
  await clearAll(page);
  await ministry.selectOption('文部科学省');
  await query.fill('GIGA');
  await min.fill('1万円');
  await max.fill('1000億');
  await page.getByLabel('総合の下限').fill('１');
  await page.getByLabel('総合の上限').fill('１００');
  await expect(count).toHaveText('1');
  await expect(page.getByRole('row').filter({ hasText: /ＧＩＧＡ|GIGA/ })).toHaveCount(1);
  await clearAll(page);
  await expect(count).toHaveText('5,826');
  await expect(query).toHaveValue('');
  await expect(ministry).toHaveValue('');
});

test('invalid ranges are identified separately from valid zero results and do not disable other filters', async ({ page }) => {
  await start(page);
  const count = page.getByTestId('quality-match-count');
  const min = page.getByLabel('予算の下限');
  const max = page.getByLabel('予算の上限');
  await page.getByLabel('府省庁の絞り込み').selectOption('文部科学省');
  await min.fill('1.2.3億');
  await expect(min).toHaveAttribute('aria-invalid', 'true');
  await expect(min).toHaveAccessibleDescription(/予算の範囲は未適用/);
  await expect(count).toHaveText('427');
  await min.fill('２億');
  await max.fill('1億');
  await expect(max).toHaveAccessibleDescription(/下限を上限以下/);
  await expect(count).toHaveText('427');
  await min.fill('1');
  await max.fill('1');
  await expect(count).toHaveText('0');
  await expect(page.getByText('条件に合う事業がありません')).toBeVisible();
  await expect(page.getByText(/未適用/)).toHaveCount(0);
  await page.getByRole('button', { name: 'すべての絞り込みを解除' }).click();
  await expect(count).toHaveText('5,826');
});

test('execution filters are suspended during request years, and a missing request is never counted as zero', async ({ page }) => {
  await start(page);
  const count = page.getByTestId('quality-match-count');
  const year = page.getByLabel('年度', { exact: true });
  const clear = page.getByRole('button', { name: '条件をクリア', exact: true }).filter({ visible: true });
  const execution = page.getByLabel('執行の下限');
  await execution.fill('100億');
  await expect(count).toHaveText('525');
  await page.getByRole('button', { name: '次へ', exact: true }).click();
  await expect(page.getByText(/51–100 件目/)).toBeVisible();
  for (const [value, zero] of [['r2026', '108'], ['r2027', '92']]) {
    await year.selectOption(value);
    await expect(page.getByLabel('要求額の上限')).toBeVisible();
    await expect(execution).toHaveCount(0);
    await expect(count).toHaveText('5,826');
    await expect(page.getByRole('button', { name: '前へ', exact: true })).toBeDisabled();
    await expect(clear).toBeDisabled();
    await page.getByLabel('要求額の上限').fill('０');
    await expect(count).toHaveText(zero);
    await expect(clear).toBeEnabled();
    await expect(page.locator('tbody tr').first()).toContainText('0円');
    await expect(page.locator('tbody')).not.toContainText('記載なし');
    await clearAll(page);
    await expect(clear).toBeDisabled();
  }
  await year.selectOption('2026');
  await expect(execution).toHaveValue('100億');
  await expect(count).toHaveText('525');
  await clearAll(page);
  await expect(count).toHaveText('5,826');
});

for (const width of [320, 390]) {
  test(`mobile filters and the results button remain usable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await start(page);
    const toggle = page.getByRole('button', { name: '絞り込みと分布' });
    await toggle.click();
    const min = page.getByLabel('予算の下限');
    const max = page.getByLabel('予算の上限');
    await min.fill('１００億円');
    await max.fill('200億');
    const show = page.getByRole('button', { name: '結果を見る（210件）' });
    await expect(show).toBeVisible();
    await max.scrollIntoViewIfNeeded();
    await expect(max).toBeInViewport({ ratio: 1 });
    const field = (await max.boundingBox())!;
    expect(field.x + field.width).toBeLessThanOrEqual(width);
    expect(field.y + field.height).toBeLessThanOrEqual((await show.boundingBox())!.y + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await show.click();
    await expect(page.getByText('210件', { exact: true })).toBeVisible();
    await toggle.click();
    await max.fill('あ');
    await expect(max).toHaveAttribute('aria-invalid', 'true');
    await toggle.click();
    await expect(page.getByText('予算の範囲は未適用です。')).toBeVisible();
    await clearAll(page);
    await expect(page.getByText('予算の範囲は未適用です。')).toHaveCount(0);
  });
}

test('児童手当の予算・執行・実質支出と延べ額をPCとスマホで区別できる', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/quality?fiscalYear=2025&q=6494');
  const row = page.getByRole('row').filter({ hasText: '児童手当等交付金に必要な経費' });
  await expect(row).toBeVisible();
  const col = async (label: RegExp) => {
    const header = page.getByRole('columnheader', { name: label });
    return row.getByRole('cell').nth(await header.evaluate(th => (th as HTMLTableCellElement).cellIndex));
  };
  const sort = page.getByRole('combobox', { name: '並び順' });
  await expect(sort).toHaveValue('spendNetTotal');
  await expect(page.getByRole('columnheader', { name: /実質支出額/ })).toHaveAttribute('aria-sort', 'descending');
  for (const [label, value] of [[/^予算額/, '2.17兆'], [/^執行額/, '2.00兆'], [/^実質支出額/, '2.00兆']] as const) {
    const cell = await col(label);
    await expect(cell).toHaveText(value);
    await expect(cell).toBeInViewport({ ratio: 0.98 });
  }
  await expect(await col(/^支出先合計.*重複注意/)).toHaveText('4.00兆');
  await sort.selectOption('execAmount');
  await expect(page.getByRole('columnheader', { name: /^執行額/ })).toHaveAttribute('aria-sort', 'ascending');
  await page.setViewportSize({ width: 768, height: 768 });
  await expect(page.getByRole('button', { name: '絞り込みと分布' })).toBeVisible();
  await expect(await col(/^実質支出額/)).toBeInViewport({ ratio: 0.98 });
  await page.setViewportSize({ width: 650, height: 768 });
  await expect(page.getByRole('list', { name: '事業の評価' })).toBeVisible();
  await expect(page.getByText('実質支出額', { exact: true }).filter({ visible: true }).last()).toBeInViewport();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(sort).toHaveValue('execAmount');
  const card = page.getByRole('list', { name: '事業の評価' }).getByRole('listitem').first();
  const amount = (text: string) => card.getByText(text, { exact: true }).locator('..').locator('dd');
  await expect(amount('執行額')).toHaveText('2.00兆');
  await expect(amount('実質支出額')).toHaveText('2.00兆');
  await expect(amount('支出先合計（重複注意）')).toHaveText('4.00兆');
  await page.goto('/quality?year=r2027&q=1503&sort=execAmount');
  await expect(sort).toHaveValue('budgetAmount');
  await expect(amount('予算額（要求）')).toHaveText('784.7億');
  await expect(amount('執行額')).toHaveText('未収録');
  await expect(card).toContainText('2025年度実績の支出');
  await expect(amount('実質支出額')).toHaveText('558.1億');
});
