import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 320, height: 668 }, hasTouch: true, isMobile: true });

async function checkYear(page: Page) {
  const year = page.getByLabel('年度', { exact: true });
  await expect(year).toBeInViewport({ ratio: 1 });
  await year.evaluate(el => {
    const controls = el.closest('.overflow-x-auto')!;
    controls.scrollLeft = controls.scrollWidth;
  });
  await expect(year).toBeInViewport({ ratio: 1 });
  await year.tap({ trial: true });
}

// レイアウト幅・高さは保ったまま、キーボードで見える範囲だけが変わる場合。
async function visibleHeight(page: Page, height: number) {
  await page.evaluate(value => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, 'height', { configurable: true, value });
    viewport.dispatchEvent(new Event('resize'));
  }, height);
}

test('評価一覧の説明を狭い画面でも最後まで読める', async ({ page }) => {
  await page.goto('/quality?fiscalYear=2025');
  await expect(page.getByText(/本サイト独自の基準で、AIが行政事業レビューシートを評価/)).toBeVisible();
  await expect(page.getByText(/政府の公式評価ではなく、人によるレビューも未実施/)).toBeVisible();
  await page.getByRole('button', { name: '説明', exact: true }).tap();
  const help = page.getByRole('dialog', { name: '評価一覧の説明' });
  await expect(help).toContainText('2026年版の行政事業レビューシート（2025年度実績）');
  for (const width of [320, 375, 640, 820]) {
    await page.setViewportSize({ width, height: 668 });
    await expect(help).toBeInViewport({ ratio: 1 });
    await expect.poll(() => help.evaluate(panel => {
      const box = panel.getBoundingClientRect();
      return panel.contains(document.elementFromPoint(box.left + 16, box.top + 16));
    })).toBe(true);
  }
  await page.setViewportSize({ width: 320, height: 668 });
  const prompt = help.getByRole('button', { name: /評価に使ったプロンプト/ });
  await prompt.scrollIntoViewIfNeeded();
  await prompt.tap({ trial: true });
});

test('委託構造で事業名の下に金額を表示し、横に動かしても名前を残す', async ({ page }) => {
  await page.goto('/subcontracts');
  const row = page.locator('tbody tr').first();
  const name = row.locator('a[href^="/subcontracts/"]').first();
  await expect(name).toBeVisible();
  await expect(row.locator('dl')).toContainText('予算額');
  await expect(row.locator('dl')).toContainText('執行額');
  for (const width of [320, 375, 390]) {
    await page.setViewportSize({ width, height: 668 });
    await row.evaluate(el => { el.closest('.overflow-auto')!.scrollLeft = 0; });
    await expect(row.locator('dl')).toBeInViewport({ ratio: 1 });
    await row.evaluate(el => { el.closest('.overflow-auto')!.scrollLeft = 300; });
    await expect(name).toBeInViewport({ ratio: 1 });
    await expect(row.locator('dl')).toBeInViewport({ ratio: 1 });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(row.locator('dl')).toHaveCount(0);
});

test('バブルの年度を固定し、キーボードの上で支出先を検索できる', async ({ page }) => {
  await page.goto('/project-bubble');
  await expect(page.locator('canvas').first()).toBeVisible();
  await checkYear(page);
  await page.getByRole('button', { name: '絞り込みと表示切替' }).tap();
  const input = page.getByPlaceholder('支出先名で検索').filter({ visible: true });
  await input.tap();
  await visibleHeight(page, 360);
  await expect.poll(async () => {
    const box = (await input.boundingBox())!;
    return box.y + box.height;
  }).toBeLessThanOrEqual(360);
  await input.fill('日本');
  await visibleHeight(page, 668);
  await expect(input).toHaveValue('日本');
});

test('サンキーの年度を固定し、検索候補の高さをキーボードに合わせる', async ({ page }) => {
  await page.goto('/budget-sankey?year=2024');
  await expect(page.getByTestId('unified-node').first()).toBeAttached({ timeout: 45000 });
  await checkYear(page);
  const input = page.getByLabel('事業や支出先を検索');
  await input.tap();
  await input.fill('年金');
  const list = page.getByRole('button', { name: /年金/ }).first().locator('../..');
  await expect(list).toBeVisible();
  await visibleHeight(page, 360);
  await expect.poll(() => list.evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(360);
  await visibleHeight(page, 668);
  await expect.poll(() => list.evaluate(el => el.getBoundingClientRect().bottom)).toBeGreaterThan(360);
});
