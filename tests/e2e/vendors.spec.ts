import { expect, test, type Page } from '@playwright/test';

const status = (page: Page) => page.getByRole('status', { name: '事業者の絞り込み結果' });
const search = (page: Page) => page.getByRole('textbox', { name: '事業者名・法人番号で検索' });
const payment = (page: Page) => page.getByRole('combobox', { name: '明細区分' });
const rows = (page: Page) => page.locator('tr[data-vendor]');

test('単年表示でも事業者の年度比較を表示し、記載なしは0円や0%にしない', async ({ page }) => {
  await page.goto('/vendors?fiscalYear=2025&q=1020001071491&vendor=1020001071491&search=all');
  const comparison = page.getByRole('table', { name: '同じ条件での年度比較' });
  await expect(comparison.locator('[aria-current=true]')).toHaveText('2025年度', { timeout: 30_000 });
  const cells = (label: string) => comparison.getByRole('row').filter({ has: page.getByRole('rowheader', { name: label, exact: true }) }).getByRole('cell');
  await expect(cells('契約額').first()).toHaveText('1962.31億円');
  await expect(cells('契約額').last()).toContainText('+60.42億円');
  await expect(cells('補助金・交付金')).toHaveText(['—', '—', '—']);
  await expect(cells('1者応札率').last()).toContainText('88.49%');
  await expect(cells('1者応札率').last()).toContainText('-0.02pt');
  await expect(cells('1者／記載あり').last()).toHaveText('123／139件');
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/vendors?fiscalYear=2025&kind=npo&route=direct&ministry=文化庁&vendor=6140005005140');
  await expect(cells('1者応札率')).toHaveText(['—', '—', '—']);
  await expect(cells('補助金・交付金').last()).toContainText('+20万円');
  expect(await comparison.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('通常一覧で補助金の列を並べ替え、契約なしの事業者を選んで交付元を確認できる', async ({ page }) => {
  await page.goto('/vendors?fiscalYear=all');
  await expect(status(page)).toContainText('15,047事業者', { timeout: 30_000 });
  const header = page.getByRole('columnheader', { name: /補助金・交付金（直接）/ });
  await header.click();
  await expect(page.getByLabel('並び順')).toHaveValue('directGrantAmount');
  await expect(rows(page).first()).toHaveAttribute('data-vendor', '2020005008480');
  await header.click();
  await expect(page).toHaveURL(url => url.searchParams.get('order') === 'asc');
  await expect(rows(page).first().getByRole('cell').nth(2)).toHaveText('0円');

  await payment(page).selectOption('funding:grantOnly');
  await expect(status(page)).toContainText('1,800事業者');
  await expect(status(page)).not.toContainText('契約額');
  await expect(page.getByRole('group', { name: '論点で絞り込む' })).toHaveCount(0);
  await expect(page.getByLabel('並び順').locator('option[value=singleRatio]')).toHaveCount(0);
  await search(page).fill('7021005012294');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText('日本波力発電普及推進協会');
  await expect(rows(page)).toContainText('1.00億円');
  await rows(page).first().click();
  await expect(page.getByRole('heading', { name: '補助金・交付金の交付元（直接・全年度）' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: /普及推進協会 の詳細/ })).toContainText('内閣府');
  await expect(page).toHaveURL(url => url.searchParams.get('funding') === 'grantOnly' && !url.searchParams.has('kind'));
});

test('NPO絞り込みと交付条件を重ね、契約と直接交付を別の列で確認して該当年度の明細を開く', async ({ page }) => {
  await page.goto('/vendors?fiscalYear=all&funding=grant');
  await expect(status(page)).toContainText('3,139事業者', { timeout: 30_000 });
  await page.getByLabel('法人種別', { exact: true }).selectOption('npo');
  await expect(status(page)).toContainText('144事業者');
  await expect(page.locator('#vendor-totals')).toContainText('975.55億円');
  await payment(page).selectOption('funding:grantOnly');
  await expect(status(page)).toContainText('116事業者');
  await payment(page).selectOption('funding:both');
  await expect(status(page)).toContainText('28事業者');
  await search(page).fill('6140005005140');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).getByRole('cell').nth(1)).toHaveText('3975.00万円');
  await expect(rows(page).getByRole('cell').nth(2)).toHaveText('780.00万円');
  await rows(page).first().click();
  await expect(page).toHaveURL(url => url.searchParams.get('funding') === 'both' && url.searchParams.get('vendor') === '6140005005140');
  await page.reload();
  await expect(payment(page)).toHaveValue('funding:both');
  const detail = page.getByRole('complementary', { name: /ダンスボックス/ });
  await expect(detail.getByRole('region', { name: '支出明細' })).toContainText('4,000,000円');
  await expect(detail.getByRole('region', { name: '支出明細' })).toContainText('12,750,000円');
  await expect(detail.getByRole('link', { name: /原票 2026年版/ }).first()).toHaveAttribute('href', 'https://rssystem.go.jp/download-csv/2026');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('スマホで全事業者を検索し、金額基準に届かない補助金の受け手も共有・再読込できる', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/vendors?fiscalYear=all&kind=npo&funding=grantOnly');
  await expect(status(page)).toContainText('116事業者');
  await page.getByLabel('法人種別', { exact: true }).selectOption('');
  await expect(status(page)).toContainText('1,800事業者');
  await search(page).fill('6500001002963');
  await expect(status(page)).toHaveText('表示 0事業者');
  await page.getByRole('button', { name: '全事業者から検索' }).click();
  await expect(status(page)).toContainText('表示 1事業者');
  await expect(rows(page).getByRole('cell').first()).toContainText('補助金・交付金 999.30万円');
  await rows(page).getByRole('cell').first().click();
  await expect(page).toHaveURL(url => url.searchParams.get('search') === 'all' && url.searchParams.get('vendor') === '6500001002963');
  await page.reload();
  await expect(page.getByRole('heading', { name: '南海放送株式会社' })).toBeVisible();
  await page.getByRole('button', { name: '選択を解除', exact: true }).click();
  await expect(rows(page)).toContainText('999.30万円');
  await expect(page.locator('[aria-label="支出の種類"]')).toHaveCount(0);
  await payment(page).selectOption('funding:contract');
  await expect(status(page)).toContainText('表示 0事業者');
  await search(page).fill('');
  await expect(page).toHaveURL(url => !url.searchParams.has('search'));
  expect(await page.getByRole('main').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('明細だけの絞り込みと事業者全体の絞り込みを直接切り替え、非表示の条件を残さない', async ({ page }) => {
  await page.goto('/vendors?kind=npo&fiscalYear=all&funding=both');
  await expect(status(page)).toContainText('28事業者');
  await payment(page).selectOption('grant');
  await expect(page).toHaveURL(url => url.searchParams.get('payment') === 'grant' && !url.searchParams.has('funding'));
  await expect(page.getByRole('columnheader', { name: /契約額/ })).toHaveCount(0);
  await payment(page).selectOption('funding:both');
  await expect(page).toHaveURL(url => url.searchParams.get('funding') === 'both' && !url.searchParams.has('payment'));
  await expect(status(page)).toContainText('28事業者');
  await expect(page.getByRole('columnheader', { name: /契約額/ })).toBeVisible();
  await page.getByLabel('支出経路', { exact: true }).selectOption('onward');
  await expect(payment(page)).toHaveValue('');
  await expect(payment(page).locator('option[value^="funding:"]')).toHaveCount(0);
  await expect(page).toHaveURL(url => !url.searchParams.has('funding'));
});

test('全事業者検索の通信失敗を0件と区別し再試行できる', async ({ page }) => {
  await page.route('**/api/vendors?list=1&*search=all*', route => route.fulfill({ status: 503, json: {} }), { times: 1 });
  await page.goto('/vendors?search=all&q=6500001002963&funding=grant');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('全事業者の検索結果を読み込めませんでした');
  await expect(status(page)).toHaveCount(0);
  await page.getByRole('button', { name: '再試行する' }).click();
  await expect(rows(page)).toContainText('999.30万円');
});
