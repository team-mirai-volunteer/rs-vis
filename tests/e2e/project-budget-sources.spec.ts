import { expect, test, type APIRequestContext } from '@playwright/test';

test('花粉の作例から終了事業を開き、2021・2022年度の予算を原単位で確認できる', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/analyze');
  const example = page.getByRole('img', { name: /花粉症対策の予算の推移/ });
  await expect(example).toHaveAccessibleName(/2021年度.*2022年度.*2026年度/);
  expect(await example.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.getByRole('link', { name: '2021・2022年度の事業を見る' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('花粉発生源対策推進事業');
  const history = dialog.getByRole('region', { name: '予算・執行額の推移' });
  for (const [year, amount] of [[2021, '107,000,000円'], [2022, '109,000,000円']] as const) {
    await history.getByRole('button', { name: `${year}年度の金額` }).press('Enter');
    const details = history.locator('details').filter({ hasText: '予算内訳' });
    if (!await details.evaluate(el => el.hasAttribute('open'))) await details.locator('summary').click();
    await expect(details).toContainText(amount);
  }
});

test('最古の収録版にだけ残る事業を選ぶと2024年版の履歴と出典が開く', async ({ page }) => {
  await page.goto('/quality?fiscalYear=2023&detail=42#pd-money');
  const detail = page.getByRole('dialog').locator('#pd-money');
  await expect(detail).toContainText('2024年版の記載だけで比較', { timeout: 45_000 });
  await expect(detail.getByRole('combobox', { name: '比較する年度' })).toHaveValue('2023');
  const history = detail.getByRole('region', { name: '予算・執行額の推移' });
  await expect(history.getByRole('link', { name: '出典' })).toHaveAttribute('href', 'https://rssystem.go.jp/download-csv/2024');
  await expect(history.getByRole('button', { name: '2021年度の金額' })).toBeVisible();
  await expect(history.getByRole('button', { name: '2022年度の金額' })).toBeVisible();
});

test('JICA への出資の支出先に借入金・回収金を含めず、ブロックでは別財源を確認できる', async ({ page }) => {
  await page.goto('/budget-sankey?year=2024&b=settlement&sel=project-budget-1406');
  const panel = page.getByTestId('unified-side-panel');
  await panel.getByRole('tab', { name: /^支出先/ }).click({ timeout: 40_000 });
  await expect(panel).toContainText('一般会計出資金');
  await expect(panel).toContainText('813.30億円');
  await expect(panel).not.toContainText(/財政投?融資資金借入金|回収金等/);
  await panel.getByRole('tab', { name: /^ブロック/ }).click();
  await expect(panel).toContainText('別財源');
  await expect(panel).toContainText('回収金等');
});

test('幅320pxで補正・前年度繰越の円額を開き、グラフと一緒に年度を変えられる', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/quality?fiscalYear=2024&detail=20868#pd-money');
  const history = page.getByRole('dialog').getByRole('region', { name: '予算・執行額の推移' });
  await history.getByRole('button', { name: '2024年度の金額' }).focus({ timeout: 40_000 });
  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toContainText('56.35億円');
  await expect(tooltip).toContainText('59.97億円');
  const details = history.locator('details').filter({ hasText: '予算内訳' });
  await details.locator('summary').click();
  await expect(details.getByText('5,634,710,000円', { exact: true })).toBeVisible();
  await expect(details).toContainText('5,996,829,580円');
  await expect(details).toContainText('11,631,539,580円');
  await expect(details).toContainText('2026年版に項目なし');
  await expect(details).toContainText('記載なし');
  expect(await history.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await history.getByRole('button', { name: '2025年度の金額' }).press('Enter');
  await expect(details).toContainText('5,504,931,911円');
  await expect(details).not.toContainText('5,996,829,580円');
  await history.getByRole('combobox', { name: '比較する年度' }).selectOption('2027');
  await expect(details).toHaveCount(0);
});

async function callTool(request: APIRequestContext, name: string, args: Record<string, unknown>) {
  const response = await request.post('/api/mcp', {
    headers: { Accept: 'application/json, text/event-stream' },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
  });
  expect(response.ok()).toBe(true);
  const body = await response.text();
  const message = body.split('\n').find(line => line.startsWith('data:'))?.slice(5) ?? body;
  const { result } = JSON.parse(message);
  expect(result.isError).toBeFalsy();
  return JSON.parse(result.content[0].text);
}

test('MCP で直接支出と予算の内訳を取得でき、事業別・年度別とも REST と一致する', async ({ request }) => {
  const query = await callTool(request, 'run_sankey_query', { year: '2025', query: { filter: { projectIds: ['1406'] } } });
  expect(query.summary.projects.spendingTotal).toBe(81_330_000_000);
  const history = await callTool(request, 'get_project_budget_history', { pid: '20868' });
  const api = await (await request.get('/api/project-budget-history/20868')).json();
  expect(history.projectName).toBe('花粉の少ない森林への転換促進緊急総合対策');
  expect(api).toMatchObject(history);
  const stats = await callTool(request, 'get_stats', { by: 'fiscal_year', q: '花粉' });
  const { rows, meta } = await (await request.get('/api/stats?by=fiscal_year&q=花粉')).json();
  expect(stats.rows).toEqual(rows);
  expect(stats.meta.sources).toEqual(meta.sources);
  expect(rows).toContainEqual(expect.objectContaining({ fiscalYear: 2021, sheetYear: 2024, totalBudget: 107_000_000 }));
  expect(rows).toContainEqual(expect.objectContaining({ fiscalYear: 2022, sheetYear: 2024, totalBudget: 109_000_000 }));
  expect(rows).toContainEqual(expect.objectContaining({ fiscalYear: 2024, sheetYear: 2025, supplementaryBudget: 5_655_474_000, carryoverToNext: 5_504_931_911 }));
  expect(rows).toContainEqual(expect.objectContaining({ fiscalYear: 2025, sheetYear: 2026, carryoverToNext: null }));
  const ended = await callTool(request, 'get_stats', { by: 'fiscal_year', q: '花粉発生源対策推進事業', year: '2026' });
  expect(ended.rows.map((r: { fiscalYear: number }) => r.fiscalYear)).toEqual([2021, 2022, 2023, 2024]);
});
