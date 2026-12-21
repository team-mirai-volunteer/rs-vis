import { expect, test } from '@playwright/test';

test('読み込みが遅くても編集した依頼文とコピー、ChatGPT・Claudeのリンクが一致する', async ({ page }) => {
  // 実際のクリップボードを変更したり、外部のサービスに送ったりしない。
  await page.addInitScript(() => {
    let copied = '';
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async (text: string) => { copied = text; },
      readText: async () => copied,
    } });
  });
  let resume!: () => void;
  const waiting = new Promise<void>(resolve => { resume = resolve; });
  await page.route('**/_next/**', async route => {
    if (route.request().resourceType() === 'script') await waiting;
    await route.continue();
  });
  const question = page.getByTestId('prompt-question');
  const copy = page.getByTestId('copy-prompt');
  try {
    await page.goto('/analyze', { waitUntil: 'commit' });
    await expect(question).toBeVisible();
    await expect(question).not.toBeEditable();
    await expect(copy).toBeDisabled();
  } finally {
    resume();
  }
  await expect(question).toBeEditable();
  await question.fill('国の予算 & 花粉症対策\n2021〜2026年度の推移 #点検');
  await copy.click();
  await expect(copy).toHaveText('コピーしました');
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt.split('\n')).toHaveLength(3);
  expect(prompt).toContain('国の予算 & 花粉症対策 2021〜2026年度の推移 #点検');
  for (const id of ['chatgpt', 'claude']) {
    const href = await page.getByTestId(`try-${id}`).getAttribute('href');
    expect(new URL(href!).searchParams.get('q')).toBe(prompt);
  }
  await question.fill('   ');
  await expect(copy).toHaveText('この文をコピー');
  await copy.click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('花粉症対策に国はいくら');
});

for (const width of [320, 768, 1390]) {
  test(`補正予算の作例を幅${width}pxで読み、空欄と0円を区別して検索する`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/analyze');
    await page.getByRole('link', { name: /レポートを読む/ }).click();
    await expect(page).toHaveURL(/\/examples\/supplementary-budget$/);
    await expect(page.locator('#meeting-list li')).toHaveCount(19);
    await expect(page.locator('#dots .z')).toHaveCount(95);
    await expect(page.locator('#dots .missing')).toHaveCount(86);
    await expect(page.locator('#dots .paid')).toHaveCount(113);
    await page.locator('#meeting-source summary').first().click();
    await page.locator('#data-source summary').first().click();
    for (const key of ['pol', 'prj', 'amt', 'nw']) {
      const chip = page.locator(`#mChips [data-k="${key}"]`);
      await chip.click();
      await expect(chip).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await expect(page.locator('#mx .row[data-i]')).toHaveCount(73);
    if (width <= 760) await page.locator('#mxMore').click();
    else await expect(page.locator('#mxMore')).toBeHidden();
    await page.locator('#mx .row[data-i] button').last().click();
    await expect(page.locator('#mx .row[data-i]').last()).toHaveClass(/sel/);
    await expect(page.locator('#exCnt')).toHaveText(/^30事業/);
    await page.locator('#exZ').check();
    await expect(page.locator('#exCnt')).toHaveText(/^2事業/);
    await expect(page.locator('#exT tr')).toHaveCount(3);
    await page.locator('#exZ').uncheck();
    await page.locator('#exMore').click();
    await expect(page.locator('#exT tr')).toHaveCount(31);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(errors).toEqual([]);
  });
}
