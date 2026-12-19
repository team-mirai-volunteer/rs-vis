import { expect, test, type Page } from '@playwright/test';
import { PRODUCT_NAME } from '../../app/lib/product';
import { budgetRequestResponse, parseBudgetRequestFilters } from '../../app/lib/budget-requests';
import { requestDataset, requestRecord } from '../fixtures/budget-requests-ui';

test('見出しだけが一致した場合も内訳を開いて原表を確認できる', async ({ page }) => {
  const data = requestDataset();
  const row = requestRecord();
  const heading = requestRecord({
    id: 'heading', projectName: 'ガバメントAI', aggregationFlag: 'subtotal', documentType: 'accounting_table',
    provenance: { ...row.provenance, extractionMethod: 'pdfjs-coordinate-standard-request-table-v1' },
    itemCodes: ['010', '020', '01-95', '006', '122'],
    amounts: { ...row.amounts, request: { status: 'blank', valueYen: null, raw: '' } },
  });
  data.records = [heading, { ...row, parentId: heading.id, itemCodes: [...heading.itemCodes, '01'], projectName: '情報処理業務庁費' }];
  await page.route(/\/api\/budget-requests\?/, route => route.fulfill({
    json: budgetRequestResponse(data, parseBudgetRequestFilters(new URL(route.request().url()).searchParams)),
  }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/budget-requests?view=records&q=ガバメントＡＩ');
  await page.locator('summary').filter({ hasText: 'ガバメントAI' }).click();
  await expect(page.getByTestId('request-record')).toContainText('情報処理業務庁費');
  await expect(page.getByText(/条件に一致する行はありません/)).toHaveCount(0);
  await expect(page.getByRole('link', { name: /原資料の見出し/ })).toHaveAttribute('href', /#page=3$/);
});

async function mockDataset(page: Page, retained = false) {
  const dataset = requestDataset();
  if (retained) dataset.documents[0].status = 'fetch_failed';
  await page.route(/\/api\/budget-requests(?:\?|$)/, route => route.fulfill({ json: budgetRequestResponse(dataset, parseBudgetRequestFilters(new URL(route.request().url()).searchParams)) }));
}

for (const width of [1440, 390]) {
  test(`概算要求を絞り込み、原文・失敗資料を確認して戻れる（${width}px）`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width, height: 900 });
    await mockDataset(page);
    await page.goto('/budget-requests?limit=1');
    await expect(page).toHaveTitle(`概算要求（試作）｜${PRODUCT_NAME}`);
    await expect(page.getByRole('heading', { name: '概算要求' })).toBeVisible();
    await expect(page.getByRole('button', { name: '項で見る' })).toHaveAttribute('aria-current', 'page');
    await page.locator('table tbody tr').first().getByRole('button').first().click();
    await expect(page.getByRole('region', { name: /の詳細$/ })).toBeVisible();
    await page.getByRole('button', { name: '詳細を閉じる' }).click();
    await page.getByRole('button', { name: '明細行を検索' }).click();
    const record = page.getByTestId('request-record');
    await expect(record).toHaveCount(1);
    await expect(page.getByLabel('府省・機関等', { exact: true })).toBeVisible();
    await expect(record).toContainText('0円');
    await expect(page.getByRole('combobox', { name: '記載のある金額区分' })).toHaveCount(0);
    await expect(record).not.toContainText('特別投資枠');
    await record.locator('summary').click();
    await expect(record).toContainText('テスト研究推進事業 0 事項要求');
    await expect(record.getByRole('link', { name: '原資料を開く' })).toHaveAttribute('href', 'https://example.go.jp/test.pdf#page=3');
    await record.locator('summary').click();
    await expect(record.getByText('テスト研究推進事業 0 事項要求', { exact: true })).not.toBeVisible();
    await page.getByRole('button', { name: '次のページ', exact: true }).click();
    await expect(record).toContainText('テスト整備事業');
    await expect(record).toContainText('1.2億円');
    await page.goBack();
    await expect(record).toContainText('テスト研究推進事業');
    await page.getByRole('searchbox', { name: '名前で検索' }).fill('研究');
    await page.getByRole('button', { name: '検索', exact: true }).click();
    await expect(record).toHaveCount(1);
    await expect(record).toContainText('テスト研究推進事業');
    await page.reload();
    await expect(page.getByRole('searchbox')).toHaveValue('研究');
    await expect(record).toHaveCount(1);
    await page.getByRole('searchbox').fill('');
    await page.getByRole('button', { name: '検索', exact: true }).click();
    await page.getByLabel('府省・機関等', { exact: true }).selectOption('別省');
    await expect(page.getByRole('combobox', { name: '府省・機関等', exact: true })).toHaveValue('別省');
    await expect(page.getByText('条件に一致する行はありません。')).toBeVisible();
    await page.getByRole('button', { name: /^資料と取得状況/ }).click();
    await page.getByRole('combobox', { name: '取得状況', exact: true }).selectOption('fetch_failed');
    const documentCard = page.getByTestId('request-document');
    await expect(documentCard).toHaveCount(1);
    await expect(documentCard).toContainText('テスト用取得失敗');
    await documentCard.locator('summary').click();
    await expect(documentCard.getByText('資料ハッシュ（SHA-256）')).toBeVisible();
    await expect(documentCard).toContainText('記録時の最終試行');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `test-results/budget-requests-${width}.png`, fullPage: true });
    expect(errors).toEqual([]);
  });
}

test('欠落データ・通信失敗は0件と混同せず、再試行できる', async ({ page }) => {
  let state: 'missing' | 'error' | 'ok' = 'missing';
  await page.route(/\/api\/budget-requests(?:\?|$)/, route => state === 'ok'
    ? route.fulfill({ json: budgetRequestResponse(requestDataset(), parseBudgetRequestFilters(new URLSearchParams())) })
    : route.fulfill({ status: state === 'missing' ? 404 : 500, json: { error: state === 'missing' ? 'missing' : 'テスト通信失敗' } }));
  await page.goto('/budget-requests?view=records');
  await expect(page.getByText('2027年度の概算要求データはまだ取得されていません。')).toBeVisible();
  await expect(page.getByTestId('request-record')).toHaveCount(0);
  state = 'error';
  await page.getByRole('button', { name: '再読み込み' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('テスト通信失敗');
  state = 'ok';
  await page.getByRole('button', { name: '再読み込み' }).click();
  await expect(page.getByTestId('request-record')).toHaveCount(2);
});

test('取得失敗時に残した行は過去の取得時点と明示する', async ({ page }) => {
  await mockDataset(page, true);
  await page.goto('/budget-requests?view=records');
  await expect(page.getByTestId('request-record').first()).toContainText('過去の取得');
  await page.getByRole('button', { name: /^資料と取得状況/ }).click();
  const document = page.getByTestId('request-document').filter({ hasText: 'テスト用概算要求概要' });
  await document.locator('summary').click();
  await expect(document).toContainText('test-hash');
});

test('概算要求の公開メタ情報と共有画像をJavaScriptなしで読める', async ({ request }) => {
  const response = await request.get('/budget-requests');
  expect(response.ok()).toBe(true);
  const html = await response.text();
  expect(html).toContain(`<title>概算要求（試作）｜${PRODUCT_NAME}</title>`);
  expect(html).toContain('項で見る');
  const image = await request.get('/og/budget-requests.png');
  expect(image.ok()).toBe(true);
  expect(image.headers()['content-type']).toContain('image/png');
  const bytes = await image.body();
  expect(bytes.readUInt32BE(16)).toBe(1200);
  expect(bytes.readUInt32BE(20)).toBe(630);
});
