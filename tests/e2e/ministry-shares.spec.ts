import { expect, test, type Page } from '@playwright/test';

async function openMinistry(page: Page, params: Record<string, string> = {}) {
  const query = new URLSearchParams({ year: '2026', b: 'initial', sel: 'min-総務省', ...params });
  await page.goto('/budget-sankey?' + query);
  const panel = page.getByTestId('unified-side-panel');
  const rows = panel.getByRole('tabpanel');
  await expect(rows).toBeVisible({ timeout: 45_000 });
  return { panel, rows };
}

test('所管の内訳は図の件数を変えても同じ。歳入や按分した事業には率を付けない', async ({ page }) => {
  const { panel, rows } = await openMinistry(page, { tse: '1' });
  await expect(panel.getByRole('tab', { name: /^項/ })).toHaveAttribute('aria-selected', 'true');
  await expect(rows).toContainText('総務省の表示対象額 21.27兆円');
  await expect(rows).toContainText('2026年度 当初予算 · 一般会計');
  const grant = rows.getByRole('button', { name: /^地方交付税交付金/ });
  await expect(grant).toContainText('94.32%');
  await expect(rows.getByRole('button')).toHaveCount(36);
  await page.getByLabel('項の件数を増やす').click();
  await expect(page.getByLabel('項の表示件数')).toHaveText('2');
  await expect(grant).toContainText('94.32%');
  await panel.getByRole('tab', { name: /^会計/ }).click();
  await expect(rows.getByRole('button', { name: /^一般会計/ })).toContainText('100%');
  for (const name of [/^歳入/, /^事業/]) {
    await panel.getByRole('tab', { name }).click();
    await expect(rows.getByRole('button').first()).toBeVisible();
    await expect(rows).not.toContainText(/構成比|%/);
  }
});

test('組織を表示したときの直下は組織。項を絞って再配分された場合も項には率を付けない', async ({ page }) => {
  const { panel, rows } = await openMinistry(page, { cols: 'rv,ac,mi,or,se,pr' });
  await expect(rows.getByRole('button', { name: /^総務本省/ })).toContainText('99.85%');
  await panel.getByRole('tab', { name: /^項/ }).click();
  await expect(rows).toContainText('地方交付税交付金');
  await expect(rows).not.toContainText(/構成比|%/);
  await openMinistry(page, { fq: '地方交付税' });
  await expect(rows).toContainText('絞り込んだ事業だけの合計とは異なる場合があります。');
  await panel.getByRole('tab', { name: /^項/ }).click();
  await expect(rows.getByRole('button')).toHaveCount(1);
  await expect(rows).not.toContainText(/構成比|%/);
});

test('厚生労働省の会計を絞ると対象額、範囲、構成比が一緒に切り替わる', async ({ page }) => {
  const sel = 'min-厚生労働省';
  const { rows } = await openMinistry(page, { sel });
  const first = rows.getByRole('button').first();
  await expect(rows).toContainText('表示対象額 145.60兆円');
  await expect(rows).toContainText('一般・特別会計（繰入を含む総額）');
  await expect(first).toContainText('基礎年金給付費');
  await expect(first).toContainText('19.81%');
  await rows.evaluate(el => { el.scrollTop = 1_000; });
  expect(await rows.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await page.getByLabel('絞り込みを開く').click();
  await page.getByLabel('特別会計', { exact: true }).check();
  await page.getByLabel('絞り込みを閉じる').click();
  await expect(rows).toContainText('表示対象額 110.56兆円');
  await expect(rows.getByText('絞り込み中 · 2026年度 当初予算 · 特別会計')).toBeInViewport();
  expect(await rows.evaluate(el => el.scrollTop)).toBe(0);
  await expect(first).toContainText('基礎年金給付費');
  await expect(first).toContainText('26.1%');
});

test('府省庁基準で300件を超える内訳は全件を分母にする', async ({ page }) => {
  const { rows } = await openMinistry(page, { year: '2024', b: 'ministry', sel: 'min-rs-厚生労働省' });
  await expect(rows).toContainText('2024年度 歳出予算現額 · RS事業（0円超のみ）');
  await expect(rows).toContainText('全1,042件で計算し、上位300件を表示しています。');
  await expect(rows.getByRole('button')).toHaveCount(300);
  await expect(rows.getByRole('button').first()).toContainText('32.19%');
});

test('幅320pxで最初の割合と所管情報を確認し、項を選ぶと構成比は消える', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const { panel, rows } = await openMinistry(page);
  await expect(rows.getByText('94.32%')).toBeInViewport({ ratio: 0.95 });
  expect(await rows.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const toggle = panel.getByRole('button', { name: '所管・評価' });
  const overview = panel.locator('#ministry-overview');
  await expect(overview).toBeHidden();
  await toggle.click();
  await expect(overview).toBeVisible();
  await toggle.click();
  await expect(overview).toBeHidden();
  await rows.getByRole('button', { name: /^地方交付税交付金/ }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('sel')).not.toBe('min-総務省');
  await expect(rows).toBeVisible();
  await expect(rows).not.toContainText('構成比');
});

test('幅320pxで支出先まで6タブが並ぶ補正後予算でも、先頭の割合が見える', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const { panel, rows } = await openMinistry(page, { year: '2025', b: 'supplementary', sel: 'min-厚生労働省' });
  await expect(panel.getByRole('tab')).toHaveCount(6);
  await expect(rows).toContainText('2025年度 補正後（改予算額）');
  await expect(rows.getByText('19.64%')).toBeInViewport({ ratio: 0.95 });
  await expect(panel.getByRole('tab', { name: /^支出先/ })).toBeInViewport({ ratio: 0.95 });
});
