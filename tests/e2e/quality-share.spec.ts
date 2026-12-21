import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/projects/*/comments?*', route => route.fulfill({
    json: { comments: [], total: 0, nextCursor: null },
  }));
});

test('複数ブロックの事業では委託構造から支出先を絞り込み、解除して全件に戻れる', async ({ page }) => {
  await page.goto('/quality?fiscalYear=2025&detail=1503');
  const section = page.locator('#pd-recipients');
  const first = section.getByRole('tab').first();
  await expect(first).toHaveText('ブロック・再委託');
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await section.getByRole('button', { name: /^B.*支出先/ }).click();
  await expect(section.getByRole('tab', { name: /支出先一覧/ })).toHaveAttribute('aria-selected', 'true');
  await expect(section).toContainText('仙台市');
  await expect(section).not.toContainText('岡山県');
  await section.getByRole('button', { name: /^すべて/ }).click();
  await expect(section).toContainText('岡山県');
});

test('再委託のない単一ブロックの事業は支出先一覧から開く', async ({ page }) => {
  await page.goto('/quality?fiscalYear=2025&detail=100');
  const section = page.locator('#pd-recipients');
  await expect(section.getByRole('tab', { name: /支出先一覧/ })).toHaveAttribute('aria-selected', 'true');
  await expect(section.getByRole('textbox', { name: '支出先名で検索' })).toBeVisible();
});

test('opening, copying, reloading and navigating history preserve the selected detail', async ({ page, context, browserName }) => {
  // WebKit はクリック時に書き込めるが clipboard-write の権限指定は受け付けない。
  await context.grantPermissions(browserName === 'webkit' ? ['clipboard-read'] : ['clipboard-read', 'clipboard-write']);
  await page.goto('/quality?year=2025&pid=1503#list');
  const search = page.getByPlaceholder('事業名・PID・組織名で検索...');
  await expect(search).toHaveValue('1503');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('row').filter({ hasText: 'GIGA' }).getByRole('button', { name: '詳細', exact: true }).click();
  const detail = page.getByRole('dialog', { name: /GIGA.*の詳細/ });
  await expect(detail).toBeVisible();
  await expect(page).toHaveURL(/year=2025&pid=1503&detail=1503#list$/);
  await detail.getByRole('button', { name: '詳細URLをコピー', exact: true }).click();
  // 推移の読み込み中も role=status が出るので、コピーの通知だけを見る
  await expect(detail.getByText('詳細URLをコピーしました')).toBeVisible();
  const shareUrl = await page.evaluate(() => navigator.clipboard.readText());
  expect(new URL(shareUrl).pathname + new URL(shareUrl).search).toBe('/quality?fiscalYear=2024&detail=1503');
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(search).toHaveValue('1503');
  await page.goForward();
  await expect(detail).toBeVisible();
  await page.reload();
  await expect(detail).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/year=2025&pid=1503#list$/);
  await page.goto(shareUrl);
  await expect(detail).toBeVisible();
});

for (const [year, pid] of [['2024', '2826'], ['2025', '1503'], ['2026', '1503'], ['r2026', '1503']]) {
  test(`shared detail opens for ${year} without changing its year`, async ({ page }) => {
    const badResponses: string[] = [];
    page.on('response', response => {
      if (response.url().includes('/api/') && response.status() >= 400) badResponses.push(response.url());
    });
    await page.goto(`/quality?year=${year}&detail=${pid}`);
    const detail = page.getByRole('dialog');
    await expect(detail).toBeVisible();
    await expect(detail.getByText(`PID ${pid}`, { exact: true })).toBeVisible();
    if (year === '2026' || year === 'r2026') await expect(detail.getByText(/2026年度は予算要求の表示です。以下の事業概要/)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`year=${year}&detail=${pid}$`));
    await detail.getByRole('button', { name: '閉じる（Esc）', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`year=${year}$`));
    expect(badResponses).toEqual([]);
  });
}

test('実績と要求の共有リンクで、再採点していない費用対内容の所見保留と点数算入が伝わる', async ({ page }) => {
  const label = '所見保留・点数算入';
  // 836には対面・オンラインの研修実績がある。成果2軸の再採点後も旧所見を復活させない。
  for (const [fiscalYear, width] of [[2025, 1366], [2027, 390]]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/quality?fiscalYear=${fiscalYear}&q=836&detail=836`);
    const detail = page.getByRole('dialog');
    await expect(detail.getByText('PID 836', { exact: true })).toBeVisible();
    await expect(detail).toContainText('2026年版に基づく');
    await expect(detail.getByText(label, { exact: true })).toBeVisible();
    await expect(detail).toContainText('原票の活動実績と評価時の説明が一致しないため、所見を保留しています。');
    await expect(detail).not.toContainText('研修人数・コース数の実績なし');
    await page.keyboard.press('Escape');
    await expect(detail).toHaveCount(0);
    const badge = page.getByText(label, { exact: true }).filter({ visible: true });
    await expect(badge).toHaveAttribute('title', /点数は総合点に含まれています/);
    await badge.scrollIntoViewIfNeeded();
    await expect(badge).toBeInViewport();
  }
});

test('clipboard failure leaves a selectable share URL and unknown detail can return to the list', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { throw new Error('unavailable'); } } });
  });
  await page.goto('/quality?year=r2026&detail=1503');
  const detail = page.getByRole('dialog');
  await detail.getByRole('button', { name: '詳細URLをコピー', exact: true }).click();
  const fallback = detail.getByLabel('事業詳細の共有URL');
  await expect(fallback).toHaveValue(/\/quality\?fiscalYear=2026&detail=1503$/);
  await fallback.focus();
  expect(await fallback.evaluate((input: HTMLInputElement) => input.selectionEnd! - input.selectionStart!)).toBe((await fallback.inputValue()).length);
  await page.goto('/quality?year=r2026&detail=999999999');
  await expect(page.getByRole('status')).toContainText('指定された事業（PID 999999999）は見つかりませんでした');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: '一覧に戻る', exact: true }).click();
  await expect(page).toHaveURL(/year=r2026$/);
  await expect(page.getByPlaceholder('事業名・PID・組織名で検索...')).toBeVisible();
});

test('history across years restores the detail from the correct dataset', async ({ page }) => {
  await page.goto('/quality?year=r2026&detail=1503');
  await expect(page.getByRole('dialog')).toContainText('2026年度は予算要求の表示です');
  await page.keyboard.press('Escape');
  await page.getByLabel('年度', { exact: true }).selectOption('2024');
  await expect(page.getByLabel('年度', { exact: true })).toHaveValue('2024');
  await page.getByPlaceholder('事業名・PID・組織名で検索...').fill('2826');
  await page.getByRole('row').filter({ hasText: '基礎年金' }).getByRole('button', { name: '詳細', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('PID 2826');
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const search = page.getByPlaceholder('事業名・PID・組織名で検索...');
  await expect(search).toHaveValue('2826');
  await expect(page).toHaveURL(url => url.searchParams.get('q') === '2826');
  await page.goBack();
  await expect(page.getByLabel('年度', { exact: true })).toHaveValue('r2026');
  await page.goBack();
  await expect(page.getByRole('dialog')).toContainText('PID 1503');
  await expect(page.getByRole('dialog')).toContainText('2026年度は予算要求の表示です');
  // 別の履歴で入力した検索語が当初の要求年度に漏れない。進むと入力時の状態に戻る。
  await expect(search).toHaveValue('');
  await page.goForward();
  await page.goForward();
  await expect(search).toHaveValue('2826');
  await expect(page.getByLabel('年度', { exact: true })).toHaveValue('2024');
});
