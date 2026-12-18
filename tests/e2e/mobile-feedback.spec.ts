import { expect, test, type Locator, type Page } from '@playwright/test';

const portrait = { width: 320, height: 568 };
const landscape = { width: 812, height: 375 };
test.use({ viewport: portrait, hasTouch: true, isMobile: true });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/projects/*/comments?*', route => route.fulfill({
    json: { comments: [], total: 0, nextCursor: null },
  }));
});

async function rotate(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  await expect.poll(() => page.evaluate(() => {
    const root = document.documentElement;
    const header = document.querySelector('header')!.getBoundingClientRect();
    const reserved = parseFloat(getComputedStyle(root).getPropertyValue('--app-header-h'));
    return Math.abs(reserved - header.height) < 1 && root.scrollWidth <= window.innerWidth;
  })).toBe(true);
  await page.getByRole('button', { name: 'AIに聞く', exact: true }).tap({ trial: true });
  await page.getByRole('button', { name: 'ページ切替メニュー' }).tap({ trial: true });
}

async function help(page: Page, id: string) {
  const trigger = page.locator('[aria-controls="' + id + '"]');
  const dialog = page.locator('#' + id);
  await trigger.tap();
  await expect(dialog).toBeInViewport({ ratio: 0.99 });
  await expect(dialog).toBeFocused();
  expect(await dialog.evaluate(el => {
    el.scrollTop = el.scrollHeight;
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.right - 20, r.bottom - 20)) && el.scrollWidth <= el.clientWidth + 1;
  })).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
}

// 通常の変換中と、確定時に isComposing だけ先に false になる場合の両方を再現。
async function imeKey(input: Locator, key: 'Enter' | 'Escape') {
  await input.evaluate((element, key) => {
    for (const isComposing of [true, false]) {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, isComposing });
      if (!isComposing) Object.defineProperty(event, 'keyCode', { value: 229 });
      element.dispatchEvent(event);
    }
  }, key);
}

test('文字拡大と回転の後も年度・説明・再エネの条件を操作できる', async ({ page }) => {
  await page.goto('/quality?topic=decarbonization&term=renewable&fiscalYear=2025');
  const count = page.getByTestId('quality-match-count');
  await expect(count).toHaveText('103');
  await page.addStyleTag({ content: 'html { font-size: 135% !important; }' });
  for (const viewport of [portrait, landscape, { width: 640, height: 340 }, { width: 375, height: 812 }]) {
    await rotate(page, viewport);
    const year = page.getByLabel('年度', { exact: true });
    await expect(year).toBeInViewport({ ratio: 0.99 });
    await year.tap({ trial: true });
    await help(page, 'quality-help');
    await expect(page.getByLabel('一致した関連語')).toHaveValue('renewable');
    await expect(count).toHaveText('103');
  }
  await page.getByLabel('年度', { exact: true }).selectOption('2025');
  await expect(count).toHaveText('113');
});

test('概算要求は全タブから説明を読め、変換中の送信で検索しない', async ({ page }) => {
  await page.goto('/budget-requests');
  await expect(page.locator('[aria-controls="budget-requests-help"]')).toBeVisible();
  await page.addStyleTag({ content: 'html { font-size: 135% !important; }' });
  await rotate(page, landscape);
  await expect(page.locator('table').first()).toBeVisible();
  await help(page, 'budget-requests-help');
  for (const label of ['資料と取得状況', '明細行を検索']) {
    await page.getByRole('button', { name: label, exact: true }).tap();
    await help(page, 'budget-requests-help');
  }
  await expect(page.getByRole('button', { name: '次のページ' })).toBeVisible();
  await rotate(page, portrait);
  const search = page.getByRole('searchbox', { name: '名前で検索' });
  await search.tap();
  await search.dispatchEvent('compositionstart');
  await search.fill('ガバメント');
  await search.evaluate(el => (el as HTMLInputElement).form!.requestSubmit());
  await expect(page).toHaveURL(url => !url.searchParams.has('q'));
  await search.dispatchEvent('compositionend');
  await search.press('Enter');
  await expect(page).toHaveURL(url => url.searchParams.get('q') === 'ガバメント');
});

test('事業者名の変換を確定しても全件検索に切り替わらず、回転後のEnterで検索できる', async ({ page }) => {
  await page.goto('/vendors?fiscalYear=2025');
  const input = page.getByRole('textbox', { name: '事業者名・法人番号で検索' });
  await input.tap();
  await input.fill('南海放送');
  await expect(page).toHaveURL(url => url.searchParams.get('q') === '南海放送');
  await imeKey(input, 'Enter');
  await rotate(page, landscape);
  await expect(page).toHaveURL(url => !url.searchParams.has('search'));
  await expect(input).toHaveValue('南海放送');
  await input.press('Enter');
  await expect(page).toHaveURL(url => url.searchParams.get('search') === 'all');
  await expect(page.locator('tr[data-vendor]').first()).toContainText('南海放送');
  await rotate(page, portrait);
  await expect(input).toHaveValue('南海放送');
});

test('サンキー図の変換中は候補を決定せず、Escで選択中の事業も消さない', async ({ page }) => {
  await page.goto('/budget-sankey?year=2024&b=settlement&cols=mi,pr,ps,re&fnrs=0');
  await expect(page.getByTestId('unified-node').first()).toBeAttached({ timeout: 45_000 });
  const input = page.getByLabel('事業や支出先を検索');
  await input.tap();
  await input.fill('1503');
  const candidate = page.getByRole('button', { name: /GIGAスクール構想/ }).first();
  await expect(candidate).toBeVisible();
  await imeKey(input, 'Enter');
  await imeKey(input, 'Escape');
  await expect(candidate).toBeVisible();
  await expect(page).toHaveURL(url => !url.searchParams.has('sel'));
  await input.press('Enter');
  const clear = page.getByLabel('選択を解除', { exact: true });
  await expect(clear).toBeVisible();
  await expect(page).toHaveURL(url => url.searchParams.get('sel') === 'project-budget-1503');
  await imeKey(page.locator('body'), 'Escape');
  await rotate(page, landscape);
  await expect(clear).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(clear).toBeHidden();
});
