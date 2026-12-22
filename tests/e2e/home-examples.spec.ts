import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/projects/*/comments?*', route => route.fulfill({
    json: { comments: [], total: 0, nextCursor: null },
  }));
});

// リンクで強調するのは最初に表示する位置だけ。スマホとPCの通常の本文・目次の順序は保つ。
async function expectSectionOrder(page: Page) {
  const detail = page.getByRole('dialog');
  const desktop = page.viewportSize()!.width >= 1024;
  const ids = desktop
    ? ['pd-ai', 'pd-money', 'pd-about', 'pd-recipients']
    : ['pd-ai', 'pd-about', 'pd-money', 'pd-recipients'];
  const sections = detail.locator('#pd-ai, #pd-money, #pd-about, #pd-recipients');
  await expect(sections).toHaveCount(ids.length);
  expect(await sections.evaluateAll(elements => elements.map(el => el.id))).toEqual(ids);
  const nav = detail.getByRole('navigation', { name: 'この事業の目次' });
  await expect(nav.getByRole('button').first()).toHaveText('AI 評価');
  await expect(nav.getByRole('button').last()).toHaveText('支出先と委託構造');
}

async function delayProjectDetails(page: Page, pid: number) {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**/api/project-details/${pid}?*`, async route => {
    await gate;
    await route.continue();
  });
  return release;
}

async function openExample(page: Page, name: RegExp) {
  await page.goto('/');
  const examples = page.getByRole('region', { name: '気になることから調べる' });
  await expect(examples.getByRole('link')).toHaveCount(3);
  await examples.getByRole('link', { name }).click();
}

test('年金の例から歳入の内訳を開き、選択を解除して全体に戻れる', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openExample(page, /年金特別会計の歳入/);
  const panel = page.getByRole('region', { name: '年金の詳細', exact: true });
  await expect(panel.getByText('年金', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(url => url.searchParams.get('year') === '2026' && url.searchParams.get('sel') === 'acct-sp-年金');
  await expect(panel.getByText(/^特別会計は、/)).toBeInViewport();
  await expect(panel.getByText('歳出予算額', { exact: true })).toBeVisible();
  await expect(panel.getByText('歳入予算額', { exact: true })).toBeVisible();
  await expect(panel.getByRole('tab', { name: /歳入/, selected: true })).toBeVisible();
  await expect(panel.getByRole('tabpanel').getByText('保険収入（年金）')).toBeInViewport();
  await panel.getByRole('button', { name: '選択を解除', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect(page).toHaveURL(url => !url.searchParams.has('sel'));
  await expect(page.getByRole('img', { name: /歳入から会計/ })).toBeVisible();
});

test('一般会計の決算は歳入・歳出を決算の項目名で表示する', async ({ page }) => {
  await page.goto('/budget-sankey?year=2024&b=settlement&sel=acct-general');
  const panel = page.getByRole('region', { name: '一般会計の詳細', exact: true });
  // 決算は事業の執行・支出先まで含む。大きいグラフの初回読み込みだけを待つ。
  await expect(panel).toBeVisible({ timeout: 45_000 });
  await expect(panel.getByText(/^一般会計は、/)).toBeVisible();
  await expect(panel.getByText('支出済歳出額', { exact: true })).toBeVisible();
  await expect(panel.getByText('収納済歳入額', { exact: true })).toBeVisible();
  await panel.getByText('歳入・歳出と帯の太さ').click();
  await expect(panel.getByText(/金額を合わせる補正/)).toBeVisible();
});

test('児童手当の例は推移を最初に開き、共有・再読み込みでも同じ節を開く', async ({ page, context, browserName }) => {
  // WebKit はクリック時に書き込めるが clipboard-write の権限指定は受け付けない。
  await context.grantPermissions(browserName === 'webkit' ? ['clipboard-read'] : ['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 390, height: 844 });
  await openExample(page, /児童手当等交付金/);
  const detail = page.getByRole('dialog', { name: /児童手当等交付金/ });
  const history = detail.getByRole('region', { name: '予算・執行額の推移' });
  await expect(history.locator('svg')).toBeInViewport({ ratio: 0.95 });
  await expectSectionOrder(page);
  await expect(detail.getByRole('button', { name: '予算・執行の推移', exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(history.getByRole('button', { name: '2023年度の金額' })).toBeVisible();
  await history.getByRole('button', { name: '2026年度の金額' }).focus();
  await expect(page.getByRole('tooltip')).toContainText('未確定');
  await detail.getByRole('button', { name: '詳細URLをコピー' }).click();
  await expect(detail.getByText('詳細URLをコピーしました')).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toBe(page.url());
  expect(link).toMatch(/\/quality\?fiscalYear=2025&detail=6494#pd-money$/);
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.reload();
  await expect(history.locator('svg')).toBeInViewport();
  await expect(detail.locator('#pd-money')).toHaveCount(1);
  await expectSectionOrder(page);
  await expect(detail.getByRole('button', { name: '予算・執行の推移', exact: true })).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  await expect(page).toHaveURL(/\/quality\?fiscalYear=2025$/);
  await expect(page.getByPlaceholder('事業名・PID・組織名で検索...')).toHaveValue('');
});

test('学校の端末整備の例は通常の並びのまま支出先を表示し、一覧から開き直すと先頭を表示する', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openExample(page, /公立学校向け補助の支出先/);
  const detail = page.getByRole('dialog', { name: /公立学校情報機器整備費補助/ });
  const search = detail.getByRole('textbox', { name: '支出先名で検索' });
  await expect(search).toBeInViewport({ ratio: 1 });
  await expectSectionOrder(page);
  await expect(detail.getByRole('button', { name: '支出先と委託構造', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(page).toHaveURL(/\/quality\?fiscalYear=2025&detail=1503#pd-recipients$/);
  await expect(detail.getByRole('button', { name: '支出先と委託構造', exact: true })).toHaveAttribute('aria-current', 'true');
  const recipients = detail.locator('#pd-recipients');
  await expect(recipients).toHaveCount(1);
  await expect(recipients).toContainText('岡山県');
  await expect(detail.getByRole('button', { name: /成果目標・実績.*アウトカム指標/ })).toBeVisible();
  const body = detail.getByRole('navigation', { name: 'この事業の目次' }).locator('..');
  expect(await body.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await search.fill('神奈川');
  await expect(recipients).toContainText('神奈川県');
  await expect(recipients).not.toContainText('岡山県');
  await detail.getByRole('button', { name: '検索語を消す' }).click();
  await expect(recipients).toContainText('岡山県');
  await detail.getByRole('button', { name: '閉じる（Esc）' }).click();
  await expect(page).toHaveURL(/\/quality\?fiscalYear=2025$/);
  await expect(detail).toHaveCount(0);
  await page.goBack();
  await expect(search).toBeInViewport();
  await page.goForward();
  await expect(detail).toHaveCount(0);
  await page.setViewportSize({ width: 1366, height: 820 });
  const listSearch = page.getByPlaceholder('事業名・PID・組織名で検索...');
  await expect(listSearch).toHaveValue('');
  await listSearch.fill('1503');
  await page.getByRole('row').filter({ hasText: '公立学校情報機器整備費補助' }).getByRole('button', { name: '詳細', exact: true }).click();
  await expect(detail.getByRole('button', { name: 'AI 評価', exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(page).toHaveURL(url => url.hash === '');
  await expectSectionOrder(page);
});

test('画面幅や同じ事業内のリンクが変わっても、指定した節と目次の現在地が見える', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 760 });
  await page.goto('/quality?fiscalYear=2025&detail=1503#pd-recipients');
  const detail = page.getByRole('dialog');
  const recipients = detail.getByRole('button', { name: '支出先と委託構造', exact: true });
  const search = detail.getByRole('textbox', { name: '支出先名で検索' });
  await expect(search).toBeInViewport({ ratio: 1 });
  await expect(recipients).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(recipients).toBeInViewport({ ratio: 1 });
  await expect(search).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1366, height: 820 });
  await expect(detail.locator('#pd-recipients-heading')).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => { location.hash = 'pd-money'; });
  await expect(detail.getByRole('button', { name: '予算・執行の推移', exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(detail.locator('#pd-money')).toBeInViewport();
  await expectSectionOrder(page);
  await page.goBack();
  await expect(recipients).toHaveAttribute('aria-current', 'true');
  await expect(search).toBeInViewport({ ratio: 1 });
  await expectSectionOrder(page);
});

for (const scrollAway of [false, true]) {
  test(`支出先リンクで上の節が後から届いても${scrollAway ? '手動で戻った位置を保つ' : '元の並びで支出先を表示する'}`, async ({ page }) => {
    await page.setViewportSize(scrollAway ? { width: 390, height: 844 } : { width: 1366, height: 820 });
    const release = await delayProjectDetails(page, 1503);
    const dialog = page.getByRole('dialog');
    const nav = dialog.getByRole('navigation', { name: 'この事業の目次' });
    const recipients = dialog.getByRole('heading', { name: '支出先と委託構造', exact: true });
    const selected = nav.getByRole('button', { name: '支出先と委託構造' });
    const ai = nav.getByRole('button', { name: 'AI 評価' });
    try {
      await page.goto('/quality?fiscalYear=2025&detail=1503#pd-recipients');
      await expect(dialog.locator('#pd-about')).toContainText('事業内容を読み込み中');
      await expect(dialog.getByRole('textbox', { name: '支出先名で検索' })).toBeInViewport({ ratio: 1 });
      await expect(recipients).toBeInViewport({ ratio: 1 });
      await expect(selected).toHaveAttribute('aria-current', 'true');
      await expectSectionOrder(page);
      if (scrollAway) {
        await recipients.hover();
        await page.mouse.wheel(0, -10000);
        await expect(ai).toHaveAttribute('aria-current', 'true');
      }
    } finally {
      release();
    }
    await expect(dialog.locator('#pd-about').getByText('目的', { exact: true })).toBeVisible();
    if (scrollAway) {
      await expect(ai).toHaveAttribute('aria-current', 'true');
      await expect(recipients).not.toBeInViewport();
    } else {
      await expect(recipients).toBeInViewport({ ratio: 1 });
      await expect(selected).toHaveAttribute('aria-current', 'true');
      await ai.click();
      await expect(dialog.locator('#pd-ai')).toBeInViewport();
      await expect(ai).toHaveAttribute('aria-current', 'true');
    }
  });
}

for (const scrollAway of [false, true]) {
  test(`事業内容が後から届いても${scrollAway ? '手動で戻った位置を優先する' : '目次で選んだ推移を表示する'}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const release = await delayProjectDetails(page, 6494);
    const dialog = page.getByRole('dialog');
    const history = dialog.getByRole('region', { name: '予算・執行額の推移' }).locator('svg');
    const money = dialog.getByRole('button', { name: '予算・執行の推移', exact: true });
    const ai = dialog.getByRole('button', { name: 'AI 評価', exact: true });
    try {
      await page.goto('/quality?fiscalYear=2025&detail=6494');
      await expect(dialog.locator('#pd-about')).toContainText('事業内容を読み込み中');
      await expect(history).toBeVisible();
      await money.click();
      await expect(money).toHaveAttribute('aria-current', 'true');
      await expect(history).toBeInViewport({ ratio: 0.95 });
      if (scrollAway) {
        await history.hover();
        await page.mouse.wheel(0, -2000);
        await expect(ai).toHaveAttribute('aria-current', 'true');
      }
    } finally {
      release();
    }
    await expect(dialog.locator('#pd-about').getByText('目的', { exact: true })).toBeVisible();
    await expect(scrollAway ? ai : money).toHaveAttribute('aria-current', 'true');
    if (scrollAway) await expect(history).not.toBeInViewport();
    else await expect(history).toBeInViewport({ ratio: 0.95 });
  });
}
