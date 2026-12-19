import { expect, test } from '@playwright/test';
import type { SankeyChatContext } from '../../types/sankey-ai-chat';

test('Esc は検索候補、年度比較、AI、図の選択を一度に閉じない', async ({ page }) => {
  await page.route('**/api/ai/sankey-chat', route => route.fulfill({ json: { enabled: true } }));
  await page.goto('/budget-sankey?year=2024&b=initial&sel=project-budget-1');
  const panel = page.getByTestId('unified-side-panel');
  const open = panel.getByRole('button', { name: '年度比較' });
  await expect(open).toBeVisible({ timeout: 45_000 });
  await page.getByTestId('ai-assistant-open').click();
  const ai = page.getByRole('dialog', { name: 'AIに聞く' });
  await ai.locator('textarea').fill('下書き');
  const search = page.getByLabel('事業や支出先を検索');
  await search.fill('モニ タス');
  const result = page.getByRole('button', { name: /株式会社モニタス.*マイナンバー制度の推進/ });
  await expect(result).toBeVisible();
  await search.press('Escape');
  await expect(result).toHaveCount(0);
  await expect(ai).toBeVisible();
  await open.press('Enter');
  const modal = page.getByRole('dialog', { name: /研修事業.*年度比較/ });
  await expect(modal).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(ai.locator('textarea')).toHaveValue('下書き');
  await ai.locator('textarea').press('Escape');
  await expect(ai).toHaveCount(0);
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
});

for (const [column, label] of [['recipient', '支出先'], ['award', '落札']] as const) {
  test(`${label}選択時のAI自動添付は年度・基準・列・注記に限る`, async ({ page }) => {
    const requests: SankeyChatContext[] = [];
    await page.route('**/api/ai/sankey-chat', route => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { enabled: true } });
      requests.push(route.request().postDataJSON().context);
      return route.fulfill({ json: { message: '送信内容を確認' } });
    });
    await page.goto('/budget-sankey?year=2025&b=initial&cols=mi,pr,ps,re,aw');
    const node = page.locator(`[data-column="${column}"]`).first();
    await node.getByTestId('unified-node-body').click({ timeout: 45_000 });
    await expect(node).toHaveAttribute('data-selected', 'true');
    await page.getByTestId('ai-assistant-open').click();
    const dialog = page.getByRole('dialog', { name: 'AIに聞く' });
    await dialog.locator('textarea').fill('この列の意味は？');
    await dialog.getByRole('button', { name: '送信する' }).click();
    await expect(dialog.getByText('送信内容を確認')).toBeVisible();
    expect(JSON.parse(requests[0].pageState!)).toEqual({
      予算年度: 2025, 表示基準: '当初予算', 列: label, 注記: expect.any(String),
    });
  });
}

test('府省庁基準では図・詳細・AIの選択列と関連列を統一する', async ({ page }) => {
  const requests: SankeyChatContext[] = [];
  await page.route('**/api/ai/sankey-chat', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { enabled: true } });
    requests.push(route.request().postDataJSON().context);
    return route.fulfill({ json: { message: '表示名確認' } });
  });
  await page.goto('/budget-sankey?year=2024&b=ministry&sel=total-rs');
  const panel = page.getByTestId('unified-side-panel');
  await expect(panel).toContainText('予算総計', { timeout: 45_000 });
  await expect(panel).toContainText('府省庁');
  await expect(panel.getByText('会計', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('unified-canvas')).toContainText('予算総計_2024');
  await page.getByTestId('ai-assistant-open').click();
  const dialog = page.getByRole('dialog', { name: 'AIに聞く' });
  await dialog.locator('textarea').fill('この金額の意味は？');
  await dialog.getByRole('button', { name: '送信する' }).click();
  await expect(dialog.getByText('表示名確認')).toBeVisible();
  expect(JSON.parse(requests[0].pageState!)).toMatchObject({
    表示基準: '府省庁基準', 列: '予算総計', 表示額: 147625005687732, 関連タブ: { 列: '府省庁' },
  });
});

test('保険収入の選択をAIへ渡し、解除後は送信しない', async ({ page }) => {
  const requests: SankeyChatContext[] = [];
  await page.route('**/api/ai/sankey-chat', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { enabled: true } });
    requests.push(route.request().postDataJSON().context);
    return route.fulfill({ json: { message: 'テスト応答' + requests.length } });
  });
  const params = new URLSearchParams({ year: '2024', b: 'initial', sel: 'revenue-acct-sp-年金|insurance|保険収入' });
  await page.goto(`/budget-sankey?${params}`);
  const panel = page.getByTestId('unified-side-panel');
  await expect(panel).toContainText('保険収入（年金）', { timeout: 45000 });
  await expect(panel).toContainText('国民年金勘定 1.23兆円、厚生年金勘定 35.23兆円');
  const dialog = page.getByRole('dialog', { name: 'AIに聞く' });
  async function ask() {
    const index = requests.length + 1;
    await page.getByTestId('ai-assistant-open').click();
    await dialog.locator('textarea').fill('この保険収入の内訳は？');
    await dialog.getByRole('button', { name: '送信する' }).click();
    await expect(dialog.getByText('テスト応答' + index)).toBeVisible();
    await page.keyboard.press('Escape');
  }
  await ask();
  expect(requests[0].page).toBe('サンキー図');
  expect(JSON.parse(requests[0].pageState!)).toMatchObject({
    予算年度: 2024, 選択項目: '保険収入（年金）', 表示額: 52680440676000,
    単位: '円', 会計から先は按分: true,
    特別会計の内訳: {
      年度と基準: '2024年度 当初予算',
      保険料収入の内訳: { 国民年金勘定: 1232219496000, 厚生年金勘定: 35228459917000 },
    },
  });
  await panel.getByRole('button', { name: '選択を解除' }).click();
  await expect(panel).toHaveCount(0);
  await ask();
  await expect.poll(() => requests.length).toBe(2);
  expect(requests[1].pageState).toBeUndefined();
});
