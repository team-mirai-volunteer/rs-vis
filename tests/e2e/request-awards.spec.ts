import { expect, test, type Page } from '@playwright/test';

const budget = '/budget-sankey?year=2027&b=request';
const awards = budget + '&faw=awards';
const column = (page: Page, name: string) => page.locator(`[data-testid="unified-node"][data-column="${name}"]`);
const search = (page: Page) => page.getByLabel('事業や支出先を検索');
const panel = (page: Page) => page.getByTestId('unified-side-panel');
const scope = (page: Page) => page.getByLabel('対象年度の根拠', { exact: true });
const openAward = (page: Page, name: string) => column(page, 'award').filter({ hasText: name }).getByTestId('unified-node-body').click();

test('既存の表示設定で落札だけ追加・非表示にでき、予算側のノード・価格・並びを保つ', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(budget + '&tse=21');
  const general = column(page, 'account').filter({ hasText: '一般会計' });
  await expect(general).toContainText('143.07兆円', { timeout: 60000 });
  const otherNodes = () => page.locator('[data-testid="unified-node"]:not([data-column="award"])')
    // 列幅に合わせて省略される名称は、表示文字数に依存しないIDで比較する。
    .evaluateAll(nodes => nodes.map(n => [n.getAttribute('data-node-id'), n.textContent?.match(/\(([^()]+)\)$/)?.[1],
      n.querySelector('[data-testid="unified-node-body"]')?.getAttribute('y')]));
  const before = await otherNodes();
  await expect(page.getByLabel('表示プリセット')).toHaveValue('full');
  await expect(page.getByLabel('表示プリセット').locator('option[value="awards"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /落札 34件|概算要求に戻る/ })).toHaveCount(0);
  await page.getByLabel('表示設定を開く').click();
  const toggle = page.getByRole('button', { name: '落札', exact: true });
  await toggle.click();
  await expect(column(page, 'award')).toHaveCount(34);
  await expect(page.locator('[data-award-office="true"]')).toHaveCount(34);
  await expect(page.getByTestId('unified-canvas')).toContainText('落札_2027');
  await expect(page.getByTestId('unified-canvas')).toContainText('34件（単価契約を含む）');
  await expect(page.getByLabel('表示プリセット')).toHaveValue('full');
  await expect(column(page, 'recipient')).toHaveCount(0);
  await expect(column(page, 'award').filter({ hasText: 'A4' })).toContainText('1,900円');
  expect(await otherNodes()).toEqual(before);
  await expect(page).not.toHaveURL(/faw=/);
  await page.reload();
  await expect(column(page, 'award')).toHaveCount(34);
  await page.getByLabel('表示設定を開く').click();
  await toggle.click();
  await expect(column(page, 'award')).toHaveCount(0);
  expect(await otherNodes()).toEqual(before);
  await expect(page.getByLabel('項の表示件数')).toHaveText('21');
});

test('既存の絞り込みで所管の予算と落札を一緒に表示し、原資料に遡れる', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(budget);
  await page.getByLabel('絞り込みを開く').click();
  await page.getByLabel('名前の検索対象').selectOption('awards');
  await expect(page).toHaveURL(/faw=awards/);
  await expect(column(page, 'award')).toHaveCount(34);
  await page.getByLabel('一般会計', { exact: true }).check();
  await expect(column(page, 'award')).toHaveCount(0);
  await expect(page.getByText('落札の会計・事業は未確認です。会計区分や事業の条件を外して検索できます。')).toBeVisible();
  await page.getByLabel('一般会計', { exact: true }).uncheck();
  await expect(column(page, 'award')).toHaveCount(34);
  for (const [value, count] of [['period', 27], ['archive', 3], ['budget', 4]] as const) {
    await scope(page).selectOption(value);
    await expect(column(page, 'award')).toHaveCount(count);
    await expect(page).toHaveURL(new RegExp('fevidence=' + value));
  }
  await page.getByLabel('絞り込みを閉じる').click();
  for (const c of ['account', 'ministry', 'section', 'program']) await expect(column(page, c).first()).toBeAttached();
  await openAward(page, '防衛省');
  const detail = panel(page);
  for (const fact of ['2027年度向け', '予算条件に年度明記', '落札年度', '2026年度', '2026-12-16', '2,405,180円', '2027-04-25', '年度別の負担額は未確認']) {
    await expect(detail).toContainText(fact);
  }
  await expect(detail.getByRole('link', { name: '防衛省の公告' })).toHaveAttribute('href', /^https:\/\/www\.mod\.go\.jp\/.+\.pdf$/);
  await expect(detail.getByRole('link', { name: '官公需情報ポータルサイトの検索APIを使用' })).toHaveAttribute('href', 'https://www.kkj.go.jp/s/');
  await expect(detail.getByTestId('unified-award-contracts')).toHaveCount(0);
  await expect(detail.getByRole('tab', { name: /会計|事業/ })).toHaveCount(0);
  await expect(page).toHaveURL(/sel=aw-fy-0000000000000636695/);
  await page.getByLabel('選択を解除', { exact: true }).click();
  await page.getByLabel('絞り込みを解除', { exact: true }).click();
  await expect(column(page, 'award')).toHaveCount(34);
  await expect(column(page, 'account')).toHaveCount(13);
});

test('概算要求で落札者を検索して同じ案件を復元し、法人番号・案件番号から絞れる', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 830 });
  await page.goto(budget);
  await search(page).fill('近藤商会');
  const hit = page.getByRole('button').filter({ hasText: '近藤商会' }).filter({ hasText: 'A4' });
  await expect(hit).toContainText('掲載記録から推定');
  await hit.click();
  await expect(page.locator('[data-selected="true"]')).toContainText('1,900円');
  await expect(panel(page)).toContainText('2026-12-22');
  await expect(panel(page)).toContainText('単価契約');
  await expect(panel(page).getByRole('link', { name: /落札実績/ })).toHaveAttribute('href', /diff_20261223\.zip/);
  await panel(page).getByRole('button', { name: '検索結果に戻る' }).click();
  await expect(hit).toBeVisible();
  await expect(page).not.toHaveURL(/faw=awards/);
  await search(page).fill('2440001000639');
  await page.getByLabel('絞り込みを開く').click();
  await expect(column(page, 'award')).toHaveCount(2);
  await page.getByLabel('名前で絞り込み').fill('633835');
  await expect(column(page, 'award')).toHaveCount(1);
  await expect(column(page, 'award')).toContainText('1,900円');
  await page.getByLabel('絞り込みを閉じる').click();
  await page.getByLabel('絞り込みを解除', { exact: true }).click();
  await expect(column(page, 'award')).toHaveCount(34);
  await column(page, 'ministry').filter({ hasText: /^厚生労働省/ }).getByTestId('unified-node-body').click();
  const tab = panel(page).getByRole('tab', { name: /^落札/ });
  await expect(tab).toContainText('(20)');
  await tab.click();
  await expect(panel(page)).not.toContainText('一致のみ');
  await expect(panel(page).getByRole('button').filter({ hasText: '落札者株式会社グロップ' }).first()).toContainText('履行期間から推定');
  await page.getByLabel('選択を解除', { exact: true }).click();
  await page.getByLabel('表示プリセット').selectOption('full');
  await expect(column(page, 'account')).toHaveCount(13);
});

test('通常の所管の落札タブから関連する機関をまとめて表示し、案件から一覧に戻れる', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(budget);
  await column(page, 'ministry').filter({ hasText: /^法務省/ }).getByTestId('unified-node-body').click();
  await expect(page).toHaveURL(/sel=min-/);
  const detail = panel(page);
  const tab = detail.getByRole('tab', { name: /^落札/ });
  await expect(tab).toContainText('(5)');
  await tab.click();
  await expect(detail).toContainText('会計・事業との対応は未確認');
  await expect(detail.getByRole('tabpanel')).toContainText('静岡地方検察庁');
  await expect(detail.getByRole('tabpanel')).not.toContainText('一致のみ');
  await expect(column(page, 'account')).toHaveCount(13);
  await expect(column(page, 'award')).toHaveCount(0);
  await detail.getByRole('button').filter({ hasText: '静岡地方検察庁' }).click();
  await expect(detail).toContainText('令和９年度静岡地方検察庁');
  await expect(detail).toContainText('掲載記録から推定');
  await detail.getByRole('button', { name: '検索結果に戻る' }).click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(column(page, 'award')).toHaveCount(0);
  await expect(page.getByLabel('表示プリセット')).toHaveValue('full');
  await expect(page).not.toHaveURL(/faw=/);
  await page.goto(awards + '&fmi=法務省&fmi=検察庁');
  await expect(column(page, 'award')).toHaveCount(5);
  await expect(column(page, 'ministry')).toHaveCount(1);
  await expect(column(page, 'program').first()).toBeAttached();
});

async function expectAwardLabelVisible(page: Page) {
  // WebKitでは移動したSVGのtextが表示中でもIntersectionObserverが0を返す。
  // ラベルの両端が画面内にあり、詳細シートに隠れず実際にタップできるか調べる。
  const label = page.locator('[data-selected="true"]').getByTestId('unified-label');
  await expect.poll(() => label.evaluate(el => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    const panel = document.querySelector('[data-testid="unified-side-panel"]')?.getBoundingClientRect();
    return !!panel && (bottom <= panel.top || left >= panel.right)
      && left >= 0 && right <= window.innerWidth && top > 0 && bottom < window.innerHeight
      && el.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
  })).toBe(true);
}

test('タブレットでも選択した落札の価格が詳細パネルと画面右端の間に収まる', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1000 });
  await page.goto(budget + '&sel=aw-fy-0000000000000626513');
  await expect(panel(page)).toContainText('九州技術事務所', { timeout: 60000 });
  for (const width of [820, 640, 1024]) {
    await page.setViewportSize({ width, height: 1000 });
    await expectAwardLabelVisible(page);
  }
});

test('小さな画面で落札の列へ移動・再読み込み・ほかの年度への切替ができる', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(awards + '&fevidence=archive');
  await expect(column(page, 'award')).toHaveCount(3);
  await page.getByLabel('左端に表示する列').selectOption('3');
  await page.getByRole('button', { name: '右の列へ 落札', exact: true }).click();
  await openAward(page, 'A4');
  await expect(panel(page)).toContainText('掲載記録から推定');
  await expect(page).toHaveURL(/sel=aw-fy-0000000000000633835/);
  await page.reload();
  await expect(page).toHaveURL(/fevidence=archive/);
  await expect(page.locator('[data-selected="true"]')).toContainText('1,900円');
  await expect(panel(page)).toContainText('2026-12-22');
  await expectAwardLabelVisible(page);
  await page.getByLabel('選択を解除', { exact: true }).click();
  await page.getByLabel('絞り込みを解除', { exact: true }).click();
  await expect(column(page, 'award')).toHaveCount(34);
  await expect(page.getByLabel('左端に表示する列')).toHaveValue('4');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByLabel('年度', { exact: true }).selectOption('2026');
  await expect(page.getByLabel('基準', { exact: true })).toHaveValue('initial', { timeout: 60000 });
  await expect(page).not.toHaveURL(/faw=|fevidence=|sel=aw-fy-/);
  await expect(page.getByTestId('unified-canvas')).toContainText('落札_2026');
  await expect(page.getByTestId('unified-canvas')).toContainText('歳入_2026');
  await expect(scope(page)).toHaveCount(0);
});
