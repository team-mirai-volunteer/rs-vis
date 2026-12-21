import { expect, test, type Page } from '@playwright/test';

const years = (page: Page) => page.getByRole('combobox', { name: '年度', exact: true });
const funds = (page: Page) => page.locator('tr[data-fund]');
const vendors = (page: Page) => page.getByRole('status', { name: '事業者の絞り込み結果' });

test('評価・バブル図・委託構造は最新シートの実績年度を初期表示する', async ({ page }) => {
  for (const path of ['/quality', '/project-bubble', '/subcontracts']) {
    await page.goto(path);
    await expect(years(page)).toHaveValue('2026');
    await expect(years(page).locator('option:checked')).toHaveText('2025年度実績');
    await expect(page.locator('header a[href="/vendors?fiscalYear=2025"]').first()).toBeVisible();
  }
});

test('予算書は最新実績と同じ年度を開き、指定した年度を再読込後も保つ', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('mof-kou:year', '2023'));
  for (const path of ['/mof-budget-overview', '/mof-kou']) {
    await page.goto(path);
    const y = years(page);
    await expect(y).toHaveValue('2025');
    await y.selectOption('2024');
    await expect(y).toHaveValue('2024');
    await expect(page).toHaveURL(url => url.searchParams.get('year') === '2024');
    await page.reload();
    await expect(years(page)).toHaveValue('2024');
    await page.goto(path);
    await expect(years(page)).toHaveValue('2025');
  }
});

test('予算全体図と会計間の繰入は2023年度に切り替えて再読込できる', async ({ page }) => {
  for (const path of ['/mof-budget-overview', '/mof-budget-overview/transfer-detail']) {
    await page.goto(path + '?year=2024');
    await expect(years(page)).toHaveValue('2024');
    await years(page).selectOption('2023');
    await expect(page).toHaveURL(url => url.searchParams.get('year') === '2023');
    const heading = page.getByRole('heading', { level: 1, name: '2023年度（令和5年度）当初予算' });
    await expect(heading).toBeVisible();
    await page.reload();
    await expect(years(page)).toHaveValue('2023');
    await expect(heading).toBeVisible();
  }
});

for (const path of ['/vendors', '/funds']) {
  test(path + ' の実績年度はヘッダーのAIのすぐ左で、最新の実績から選べる', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 850 });
    await page.goto(path);
    const y = years(page);
    await expect(y).toHaveCount(1);
    await expect(y.locator('option')).toHaveText(['2025実績', '2024実績', '2023実績', path === '/vendors' ? '3年累計' : '過年度含む']);
    await expect(y).toHaveValue('2025');
    await expect(page).toHaveURL(url => url.searchParams.get('fiscalYear') === '2025');
    const left = (await y.boundingBox())!;
    const ai = (await page.getByTestId('ai-assistant-open').boundingBox())!;
    expect(Math.abs(left.y - ai.y)).toBeLessThan(3);
    expect(ai.x - (left.x + left.width)).toBeGreaterThan(0);
    expect(ai.x - (left.x + left.width)).toBeLessThanOrEqual(16);
    await y.selectOption('2024');
    await expect(page).toHaveURL(url => url.searchParams.get('fiscalYear') === '2024');
    await page.reload();
    await expect(y).toHaveValue('2024');
    const next = path === '/vendors' ? '/funds' : '/vendors';
    const link = page.locator('header a[href="' + next + '?fiscalYear=2024"]').first();
    await expect(link).toBeVisible();
    await link.click();
    await expect(page).toHaveURL(url => url.pathname === next && url.searchParams.get('fiscalYear') === '2024');
    await expect(years(page)).toHaveValue('2024');
    await years(page).selectOption('all');
    await expect(page).toHaveURL(url => url.searchParams.get('fiscalYear') === 'all');
    await page.reload();
    await expect(years(page)).toHaveValue('all');
    await expect(page.locator('header a[href="' + path + '?fiscalYear=all"]').first()).toBeVisible();
    await expect(page.locator('header a[href="/quality?fiscalYear=all"]')).toHaveCount(0);
  });
}

test('基金は最終掲載年度ごとに1行。過年度を含めても残高を合算せず、年指定で掲載分だけを表示する', async ({ page }) => {
  await page.goto('/funds');
  const header = page.getByRole('heading', { level: 1 }).locator('..');
  await expect(funds(page)).toHaveCount(328);
  await expect(header).toContainText('2025年度末の残高 計16.65兆円');
  await years(page).selectOption('all');
  await expect(funds(page)).toHaveCount(354);
  expect(await funds(page).evaluateAll(rows => new Set(rows.map(r => r.getAttribute('data-fund'))).size)).toBe(354);
  await expect(header).not.toContainText('残高 計');
  await expect(page.getByRole('main').getByRole('status')).not.toContainText('残高 計');
  await expect(page.getByRole('complementary').getByRole('button', { name: /残高が支出の10年分/ })).not.toContainText('円');
  // 同名の別基金があるため、2023年度にだけ掲載された基金をキーで指定する。
  const old = page.locator('tr[data-fund="0df238c4-d4d1-4892-a3aa-27d5dff7ebd4"]');
  await expect(old).toContainText('2023年度実績');
  await old.click();
  await expect(page.getByRole('complementary', { name: /担い手支援貸付原資基金/ })).toContainText('2023年度末の残高');
  for (const [fy, n, balance] of [['2025', 328, '16.65兆円'], ['2024', 340, '17.65兆円'], ['2023', 322, '18.80兆円']] as const) {
    await years(page).selectOption(fy);
    await expect(funds(page)).toHaveCount(n);
    await expect(header).toContainText(fy + '年度末の残高 計' + balance);
    await expect(page).toHaveURL(url => url.searchParams.get('fiscalYear') === fy && !url.searchParams.has('fund'));
  }
  // 推移パネルからも共通セレクトと同じ年度にする
  await page.getByRole('region', { name: '残高と支出の推移' }).getByRole('button', { name: /2024年度/ }).click();
  await expect(years(page)).toHaveValue('2024');
  await years(page).selectOption('all');
  await expect(funds(page)).toHaveCount(354);
  await expect(page).toHaveURL(/\/funds\?fiscalYear=all$/);
});

test('年度別の基金一覧・詳細・推移は、明記した0円と記載がない金額を区別する', async ({ page }) => {
  await page.goto('/funds?fiscalYear=2025');
  const zero = page.locator('tr[data-fund="13511ccf-7e55-4ae6-9df8-d906dfcfa9be"]');
  await expect(zero.getByRole('cell').nth(6)).toHaveText('0円');
  const missing = page.locator('tr[data-fund="63545cc0-fba1-44b1-a2a4-ca046199e985"]');
  await expect(missing.getByRole('cell').nth(6)).toHaveText('—');
  await zero.click();
  const detail = page.getByRole('complementary', { name: /グリーンイノベーション基金/ });
  await expect(detail.locator('dt').filter({ hasText: /^国庫返納$/ }).locator('..').locator('dd')).toHaveText('0円');
  await page.keyboard.press('Escape');
  await page.getByRole('group', { name: '論点で絞り込む' }).getByRole('button', { name: /出資状況表/ }).click();
  const status = page.getByRole('main').getByRole('status');
  await expect(status).toHaveText('表示 37基金');
  await page.goto('/funds?fiscalYear=2025&q=日中植林・植樹国際連帯事業');
  await expect(status).toHaveText('表示 1基金');
  const trend = page.getByRole('region', { name: '残高と支出の推移' });
  await expect(trend.getByRole('button', { name: /2025年度/ })).toContainText('—1.03億円');
});

test('基金の旧シート年版・過年度を含めるリンクを読み、年度指定で過去年の数字を混ぜない', async ({ page }) => {
  await page.goto('/funds?year=2025&pid=3275');
  await expect(years(page)).toHaveValue('2024');
  const old = funds(page).filter({ hasText: '加工原料乳生産者積立金' });
  await expect(old).toHaveCount(1);
  await years(page).selectOption('2025');
  await expect(old).toHaveCount(0);
  await expect(page).toHaveURL(url => url.searchParams.get('pid') === '3275' && !url.searchParams.has('year'));
  await page.goto('/funds?older=1');
  await expect(years(page)).toHaveValue('all');
  await expect(funds(page)).toHaveCount(354);
  await page.goto('/funds?fund=0df238c4-d4d1-4892-a3aa-27d5dff7ebd4');
  await expect(years(page)).toHaveValue('2023');
  await expect(page.getByRole('complementary', { name: /担い手支援貸付原資基金/ })).toBeVisible();
});

test('会社・自治体の経由明細も同じ操作で開き、年・経路ごとに件数と原票を切り替える', async ({ page }) => {
  await page.goto('/vendors?kind=company&route=direct&fiscalYear=2025&q=6500001002963');
  await expect(vendors(page)).toContainText('9,993,000円');
  await page.getByRole('button', { name: '南海放送株式会社' }).click();
  const info = page.getByRole('complementary', { name: /南海放送株式会社 の詳細/ });
  await expect(info.getByRole('region', { name: '支出明細' })).toContainText('9,993,000円');
  await expect(info.getByRole('link', { name: 'この事業の支出先を見る →' })).toHaveAttribute('href', /fiscalYear=2025/);
  await expect(info.getByRole('link', { name: /NPO法人ポータル/ })).toHaveCount(0);
  await info.getByRole('button', { name: '選択を解除' }).click();
  await page.getByRole('textbox', { name: '事業者名・法人番号で検索' }).fill('');
  await page.getByLabel('支出経路', { exact: true }).selectOption('onward');
  await page.getByLabel('明細区分', { exact: true }).selectOption('grant');
  await expect(vendors(page)).toContainText('1,937事業者・明細2,308件');
  await expect(vendors(page)).not.toContainText('円');
  await page.locator('tr[data-vendor]').first().getByRole('button').click();
  const details = page.getByRole('region', { name: '支出明細' });
  await expect(details).toContainText('他の支出先を経由');
  await expect(details).toContainText('2025年度');
  await page.reload();
  await expect(details).toContainText('他の支出先を経由');
  await expect(details.getByRole('link', { name: /原票/ }).first()).toHaveAttribute('href', /download-csv\/2026$/);
  await page.getByRole('button', { name: '選択を解除' }).click();
  await page.getByLabel('法人種別', { exact: true }).selectOption('public');
  await page.getByLabel('支出経路', { exact: true }).selectOption('direct');
  await expect(vendors(page)).toContainText('717事業者・明細5,662件');
  await expect(page.locator('tr[data-vendor]').first()).toContainText('東京都');
});

test('複数年の論点が単年への変更で解除され、年度に合わせて一覧と選択中の詳細を更新する', async ({ page }) => {
  await page.goto('/vendors?signal=repeatSingle&sort=repeatSingle&vendor=1020001071491');
  const side = page.getByRole('complementary', { name: '富士通株式会社 の詳細' });
  await expect(side).toContainText('同じ事業で複数年度に1者応札', { timeout: 30000 });
  await years(page).selectOption('2024');
  await expect(page).toHaveURL(url => !url.searchParams.has('signal') && !url.searchParams.has('sort'));
  await expect(side).toContainText('契約額（2024年度）');
  await expect(side.getByRole('region', { name: '支出明細' })).not.toContainText('2025年度');
  await expect(page.getByRole('group', { name: '論点で絞り込む' })).not.toContainText('複数年度');
  await side.getByRole('button', { name: '次の明細' }).click();
  await expect(page).toHaveURL(url => url.searchParams.get('paymentPage') === '2');
  await expect(side.getByRole('navigation', { name: '明細ページ' })).toContainText('2 /');
  await expect(side.getByRole('region', { name: '支出明細' }).getByRole('listitem')).toHaveCount(30);
});

test('幅320pxの基金の共通セレクトと各年度の一覧を操作できる', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/funds');
  await years(page).selectOption('2025');
  await expect(funds(page)).toHaveCount(328);
  await expect(funds(page).first().getByRole('cell').nth(1)).toBeInViewport({ ratio: 0.9 });
  await expect(page.getByRole('combobox', { name: '論点で絞り込む' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('基金の表示年に支出先明細がなければ他年度の支出先を自動で表示しない', async ({ page }) => {
  const cases = [
    ['8567c109-9b95-4b85-990f-a9de7f028d0a', '2024', '2025'],
    ['6a2558df-12e0-4d41-b862-87616d6c9a08', '2025', '2024'],
  ];
  for (const [key, missing, available] of cases) {
    await page.goto('/funds?fund=' + key + '&fiscalYear=' + missing);
    const detail = page.getByRole('region', { name: '基金の支出先' });
    await expect(detail).toContainText(missing + '年度の支出先明細はありません');
    const choice = detail.getByRole('combobox', { name: '支出先の年度' });
    await expect(choice).toHaveValue(String(Number(missing) + 1));
    await choice.selectOption(String(Number(available) + 1));
    await expect(detail).toContainText('グループ（A・B…）');
    await expect(years(page)).toHaveValue(missing);
  }
});
