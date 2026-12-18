import { test, expect } from '@playwright/test';

test('shared values open the optimization panel with the saved conditions', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async () => { throw new Error('Clipboard unavailable'); },
    } });
  });
  await page.goto('/fiscal-space?mode=detail');
  await page.getByRole('button', { name: '価値の重み・自動最適化', exact: true }).click();
  const panel = page.getByRole('dialog', { name: '価値の重み・自動最適化', exact: true });
  await panel.getByLabel('評価する時点', { exact: true }).selectOption('15:terminal');
  await panel.getByLabel('子どもの貧困率（直接効果）・重み', { exact: true }).fill('30');
  await panel.getByLabel('追加の財政措置の上限（兆円／年）', { exact: true }).fill('8');
  await panel.getByLabel('実質GDP・望ましい方向', { exact: true }).selectOption('target');
  await panel.getByLabel('実質GDP・目標値', { exact: true }).fill('700');
  await panel.getByLabel('実質GDP・基準となる改善幅', { exact: true }).fill('20');
  await panel.getByRole('checkbox').first().uncheck();
  await panel.getByRole('button', { name: 'この価値観のURLをコピー', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('下のURLをコピー');
  const url = await panel.getByLabel('最適化の共有URL', { exact: true }).inputValue();
  expect(new URL(url).searchParams.get('panel')).toBe('optimization');
  expect(new URL(url).hash).toMatch(/^#scenario=s2\./);
  expect(url.length).toBeLessThan(1500);
  await panel.getByLabel('子どもの貧困率（直接効果）・重み', { exact: true }).fill('20');
  await expect(panel.getByLabel('最適化の共有URL', { exact: true })).toHaveCount(0);
  await page.goto(url);
  await expect(panel).toBeVisible();
  await expect(panel.getByLabel('評価する時点', { exact: true })).toHaveValue('15:terminal');
  await expect(panel.getByLabel('子どもの貧困率（直接効果）・重み', { exact: true })).toHaveValue('30');
  await expect(panel.getByLabel('追加の財政措置の上限（兆円／年）', { exact: true })).toHaveValue('8');
  await expect(panel.getByLabel('実質GDP・目標値', { exact: true })).toHaveValue('700');
  await expect(panel.getByLabel('実質GDP・基準となる改善幅', { exact: true })).toHaveValue('20');
  await expect(panel.getByRole('checkbox').first()).not.toBeChecked();
  await expect(panel.getByRole('button', { name: 'この価値観で自動探索', exact: true })).toBeEnabled();
  await expect(panel.getByRole('region', { name: '自動探索の結果', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'この条件のURLをコピー', exact: true }).click();
  const normalUrl = await page.getByLabel('共有URL', { exact: true }).inputValue();
  expect(new URL(normalUrl).searchParams.has('panel')).toBe(false);
  await page.goto(normalUrl);
  await expect(panel).not.toBeVisible();
});

test('weighted search previews, invalidates, applies and shares preferences', async ({ page }) => {
  await page.goto('/fiscal-space?mode=detail');
  await expect(page.getByTestId('annual-total')).toHaveText('0.0兆円');
  await page.getByRole('button', { name: '価値の重み・自動最適化', exact: true }).click();
  const panel = page.getByRole('dialog', { name: '価値の重み・自動最適化', exact: true });
  await expect(panel.getByLabel('評価する時点', { exact: true })).toHaveValue('5:terminal');
  await expect(panel.getByLabel('評価する時点', { exact: true }).locator('option')).toHaveText(['5年目', '5年間の平均', '15年目', '15年間の平均']);
  await panel.getByLabel('追加の財政措置の下限（兆円／年）', { exact: true }).fill('1');
  await panel.getByLabel('追加の財政措置の上限（兆円／年）', { exact: true }).fill('1');
  await panel.getByLabel('相対的貧困率（直接効果）・重み', { exact: true }).fill('4');
  await panel.getByLabel('国民負担率（GDP比）・重み', { exact: true }).fill('12');
  await expect(panel.getByLabel('輸出（名目）・重み', { exact: true })).toHaveValue('5');
  await expect(panel.getByLabel('輸入（名目）・重み', { exact: true })).toHaveValue('5');
  await panel.getByLabel('子どもの貧困率（直接効果）・重み', { exact: true }).fill('18');
  await panel.getByLabel('実質可処分所得（固定価格・中央値）・重み', { exact: true }).fill('13');
  await panel.getByRole('button', { name: 'この価値観で自動探索', exact: true }).click();
  const result = panel.getByRole('region', { name: '自動探索の結果', exact: true });
  await expect(result).toContainText('候補：1兆円／年', { timeout: 60_000 });
  await expect(result.getByRole('region', { name: '指標と点数の比較', exact: true })).toContainText('国民負担率（GDP比）');
  await expect(result.getByRole('region', { name: '指標と点数の比較', exact: true })).toContainText('子どもの貧困率（直接効果）');
  await expect(result.getByRole('region', { name: '指標と点数の比較', exact: true })).toContainText('実質可処分所得（固定価格・中央値）');
  await expect(page.getByTestId('annual-total')).toHaveText('0.0兆円');
  await panel.getByLabel('評価する時点', { exact: true }).selectOption('15:terminal');
  await panel.getByLabel('実質GDP・重み', { exact: true }).fill('2');
  await expect(result).toContainText('条件が変わったため');
  await expect(result.getByRole('button', { name: 'この配分を適用', exact: true })).toBeDisabled();
  await panel.getByRole('button', { name: 'この価値観で自動探索', exact: true }).click();
  await expect(result).toContainText('候補：1兆円／年', { timeout: 60_000 });
  await expect(result.getByRole('region', { name: '指標と点数の比較', exact: true })).toContainText('15年目の指標');
  await result.getByRole('button', { name: 'この配分を適用', exact: true }).click();
  await expect(result.getByRole('button', { name: 'この配分を適用しました', exact: true })).toBeDisabled();
  await expect(page.getByTestId('annual-total')).toHaveText('1.0兆円');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'この条件のURLをコピー', exact: true }).click();
  const url = await page.getByLabel('共有URL', { exact: true }).inputValue();
  await page.goto(url);
  await page.getByRole('button', { name: '価値の重み・自動最適化', exact: true }).click();
  await expect(panel.getByLabel('実質GDP・重み', { exact: true })).toHaveValue('2');
  await expect(panel.getByLabel('評価する時点', { exact: true })).toHaveValue('15:terminal');
  await expect(panel.getByLabel('相対的貧困率（直接効果）・重み', { exact: true })).toHaveValue('4');
  await expect(panel.getByLabel('国民負担率（GDP比）・重み', { exact: true })).toHaveValue('12');
  await expect(panel.getByLabel('子どもの貧困率（直接効果）・重み', { exact: true })).toHaveValue('18');
  await expect(panel.getByLabel('実質可処分所得（固定価格・中央値）・重み', { exact: true })).toHaveValue('13');
  await expect(panel.getByLabel('追加の財政措置の下限（兆円／年）', { exact: true })).toHaveValue('1');
});

test('search can be stopped and invalid budgets cannot change the allocation', async ({ page }) => {
  await page.goto('/fiscal-space?mode=detail');
  await page.getByRole('button', { name: '価値の重み・自動最適化', exact: true }).click();
  const panel = page.getByRole('dialog', { name: '価値の重み・自動最適化', exact: true });
  await panel.getByRole('button', { name: 'この価値観で自動探索', exact: true }).click();
  await panel.getByRole('button', { name: '探索を中止', exact: true }).click();
  await expect(panel.getByRole('alert')).toContainText('探索を中止しました');
  await expect(page.getByTestId('annual-total')).toHaveText('0.0兆円');
  await panel.getByLabel('追加の財政措置の下限（兆円／年）', { exact: true }).fill('20');
  await panel.getByRole('button', { name: 'この価値観で自動探索', exact: true }).click();
  await expect(panel.getByRole('alert')).toContainText('予算の範囲');
  await expect(page.getByTestId('annual-total')).toHaveText('0.0兆円');
});

test('optimization opens beside the example without opening mobile policy controls', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/fiscal-space?mode=detail');
  const actions = page.getByRole('region', { name: '条件の共有と配分例', exact: true });
  const trigger = actions.getByRole('button', { name: '価値の重み・自動最適化', exact: true });
  await expect(trigger).toBeVisible();
  await expect(page.getByRole('button', { name: /^政策を調整/ })).toHaveAttribute('aria-expanded', 'false');
  await trigger.click();
  const panel = page.getByRole('dialog', { name: '価値の重み・自動最適化', exact: true });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('region', { name: '価値の重み', exact: true })).toHaveAttribute('tabindex', '0');
  await page.screenshot({ path: 'test-results/optimization-mobile.png' });
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
});
