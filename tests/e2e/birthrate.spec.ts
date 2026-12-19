import { expect, test, type Page } from '@playwright/test';

const path = '/quality?topic=birthrate&fiscalYear=2025';
const toggle = (page: Page) => page.getByRole('button', { name: '少子化対策の関連事業', exact: true });
const count = (page: Page) => page.getByTestId('quality-match-count');
const rows = (page: Page) => page.locator('tbody tr').filter({ has: page.getByRole('button', { name: '詳細', exact: true }) });
const row = (page: Page, pid: string) => rows(page).filter({ has: page.getByRole('cell', { name: pid, exact: true }) });
const match = (page: Page, name: RegExp) => page.getByRole('group', { name: '一致した言葉' }).getByRole('button', { name });
const year = (page: Page) => page.getByRole('combobox', { name: '年度', exact: true });
const ministry = (page: Page) => page.getByRole('combobox', { name: '府省庁の絞り込み' });
const clear = (page: Page) => page.getByRole('button', { name: '条件をクリア', exact: true }).filter({ visible: true });
async function checkPosition(page: Page) {
  // 狭い画面ではテーマボタンが複数行に並ぶ。グループの直下で絞り込む。
  const button = await page.getByRole('group', { name: '政策テーマの関連事業' }).boundingBox();
  const controls = await page.getByRole('group', { name: '一致した言葉' }).boundingBox();
  const gap = controls!.y - button!.y - button!.height;
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThanOrEqual(10);
  expect(Math.abs(controls!.x - button!.x)).toBeLessThan(2);
}

test.beforeEach(async ({ page }) => {
  await page.route('**/api/projects/*/comments?*', r => r.fulfill({ json: { comments: [], total: 0, nextCursor: null } }));
});

test('政策テーマを選んだときだけ対応年版を取得し、切り替えると前テーマの言葉を解除する', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', req => { if (req.url().includes('/quality-topics/')) requests.push(new URL(req.url()).pathname); });
  await page.goto('/quality?fiscalYear=2025');
  await expect(count(page)).toHaveText('5,826');
  expect(requests).toEqual([]);
  const topics = page.getByRole('group', { name: '政策テーマの関連事業' });
  const keyword = page.getByRole('combobox', { name: '一致した関連語' });
  await topics.getByRole('button', { name: 'デジタル化の関連事業' }).click();
  await expect(count(page)).toHaveText('238');
  expect(requests).toEqual(['/quality-topics/digital-2026.json']);
  await expect(rows(page).first().getByRole('cell').first()).toHaveText('3649');
  await keyword.selectOption('ガバメントAI');
  await expect(count(page)).toHaveText('7');
  await expect(row(page, '21422')).toContainText('0円');
  await expect(row(page, '7632')).toContainText('原票の金額欄が空欄');
  await expect(row(page, '22378')).toContainText('対象年度の行なし');
  await page.reload();
  await expect(keyword).toHaveValue('ガバメントAI');
  await row(page, '21422').getByRole('button', { name: /根拠・原票/ }).click();
  await expect(page.locator('tbody mark').first()).toHaveText('ガバメントAI');
  await expect(page.getByRole('link', { name: '原票を開く' })).toHaveAttribute('href', /rssystem\.go\.jp\/project\//);
  await topics.getByRole('button', { name: '防災の関連事業' }).click();
  await expect(count(page)).toHaveText('344');
  await expect(keyword).toHaveValue('');
  await match(page, /明記 240件/).click();
  await expect(count(page)).toHaveText('240');
  await year(page).selectOption('2025');
  await expect(count(page)).toHaveText('219');
  await topics.getByRole('button', { name: '脱炭素の関連事業' }).click();
  await expect(count(page)).toHaveText('310');
  await expect(page).toHaveURL(url => url.searchParams.get('topic') === 'decarbonization'
    && url.searchParams.get('fiscalYear') === '2024' && !url.searchParams.has('term') && !url.searchParams.has('match'));
  await expect(rows(page).first().getByRole('cell').first()).toHaveText('3522');
  await expect(page.getByText(/脱炭素に充てた分を特定できない/)).toBeVisible();
  await clear(page).click();
  await expect(page).toHaveURL(url => !url.searchParams.has('topic'));
});

test('脱炭素の中で再エネ関連を事業単位で絞り、年度変更と再読み込みでも条件を保つ', async ({ page }) => {
  await page.goto('/quality?topic=decarbonization&fiscalYear=2025');
  await expect(count(page)).toHaveText('286');
  const terms = page.getByLabel('一致した関連語');
  await terms.selectOption('renewable');
  await expect(count(page)).toHaveText('103');
  await expect(row(page, '1900')).toHaveCount(1);
  await row(page, '1900').getByRole('button', { name: /根拠・原票/ }).click();
  await expect(page.locator('tbody mark').first()).toHaveText('再エネ');
  await page.reload();
  await expect(terms).toHaveValue('renewable');
  await expect(count(page)).toHaveText('103');
  await year(page).selectOption('2025');
  await expect(count(page)).toHaveText('113');
  await page.getByRole('button', { name: '学校教育の関連事業' }).click();
  await expect(terms).toHaveValue('');
  await expect(count(page)).toHaveText('187');
  await expect(terms.locator('option[value="renewable"]')).toHaveCount(0);
  await page.getByRole('button', { name: '公的年金の関連事業' }).click();
  await expect(count(page)).toHaveText('26');
  await terms.selectOption('基礎年金');
  await expect(page).toHaveURL(url => url.searchParams.get('topic') === 'pension' && url.searchParams.get('term') === '基礎年金');
  await expect(rows(page).first().getByRole('button', { name: /根拠・原票/ })).toBeVisible();
});

test('テーマの読込失敗を該当なしと区別し、再試行と連続したテーマ変更に対応する', async ({ page }) => {
  await page.route('**/quality-topics/digital-2026.json', r => r.abort(), { times: 1 });
  await page.goto('/quality?topic=digital&term=育休&fiscalYear=2025');
  const error = page.getByRole('alert').filter({ hasText: '関連事業を読み込めませんでした' });
  await expect(error).toBeVisible();
  await expect(page.getByText('条件に合う事業がありません')).toHaveCount(0);
  await error.getByRole('button', { name: '再読み込み' }).click();
  await expect(count(page)).toHaveText('238');
  await expect(page).toHaveURL(url => !url.searchParams.has('term'));
  let finish!: () => void;
  const delayed = new Promise<void>(resolve => { finish = resolve; });
  await page.route('**/quality-topics/disaster-2026.json', async route => {
    await delayed;
    await route.continue().catch(() => {});
  });
  const pending = page.waitForRequest('**/quality-topics/disaster-2026.json');
  await page.getByRole('button', { name: '防災の関連事業' }).click();
  await pending;
  await page.getByRole('button', { name: '脱炭素の関連事業' }).click();
  finish();
  await expect(count(page)).toHaveText('286');
  await expect(page.getByRole('region', { name: '脱炭素の絞り込み' })).toBeVisible();
  await expect(error).toHaveCount(0);
});

test('トップに専用ページの入口を追加せず、評価一覧の同じ表で絞り込み・根拠・原票・詳細を利用できる', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: /少子化対策/ })).toHaveCount(0);
  await page.goto('/quality?fiscalYear=2025');
  await expect(count(page)).toHaveText('5,826');
  await expect(page.getByRole('link', { name: /少子化対策/ })).toHaveCount(0);
  const first = rows(page).first().getByRole('cell').first();
  const original = await first.textContent();
  await toggle(page).click();
  await expect(page).toHaveURL(url => url.pathname === '/quality' && url.searchParams.get('topic') === 'birthrate');
  await expect(page).toHaveTitle(/^評価一覧｜/);
  await expect(count(page)).toHaveText('71');
  await checkPosition(page);
  await expect(rows(page)).toHaveCount(50);
  await expect(first).toHaveText('2617');
  await expect(page.getByRole('columnheader', { name: /予算.*↓/ })).toHaveCount(1);
  await expect(page.getByText(/少子化対策に充てた分を特定できない/)).toBeVisible();
  const rules = page.getByText('検索した欄・関連語・除外語を見る');
  await rules.click();
  await expect(page.getByText(/特別児童扶養手当、子育て支援法/)).toBeVisible();
  await expect(page.getByText(/現状と課題を検索/)).toBeVisible();
  await rules.click();

  await match(page, /明記 5件/).click();
  await expect(count(page)).toHaveText('5');
  await expect(rows(page).locator('td:first-child')).toHaveText(['6474', '6472', '6466', '21756', '21811']);
  const region = row(page, '6474');
  const reason = region.getByRole('button', { name: /根拠・原票/ });
  await reason.click();
  await expect(reason).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('tbody mark').first()).toHaveText('少子化対策');
  await expect(page.getByRole('table').getByText('結婚支援', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '原票を開く' })).toHaveAttribute(
    'href', 'https://rssystem.go.jp/project/ecee3ffd-92c5-46ae-bd87-a2be07bf0027');
  await expect(page.locator('tbody tr')).toHaveCount(6);
  await region.getByRole('button', { name: '詳細', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('地域少子化対策強化事業');
  await expect(page).toHaveURL(url => url.searchParams.get('detail') === '6474' && url.searchParams.get('match') === 'direct');
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(count(page)).toHaveText('5');
  await match(page, /関連語のみ 66件/).click();
  await expect(count(page)).toHaveText('66');
  await expect(region).toHaveCount(0);
  await expect(row(page, '6494')).toContainText('関連語「児童手当」');
  await toggle(page).click();
  await expect(count(page)).toHaveText('5,826');
  await expect(first).toHaveText(original!);
  await expect(clear(page)).toBeDisabled();
  await expect(page).toHaveURL(url => !url.searchParams.has('topic') && !url.searchParams.has('match'));
});

test('検索・府省庁・金額条件・順位を組み合わせ、テーマ単独の解除とすべての解除を区別する', async ({ page }) => {
  await page.goto('/quality?fiscalYear=2025');
  await expect(count(page)).toHaveText('5,826');
  await page.getByRole('columnheader', { name: /PID/ }).click();
  await expect(page.getByRole('columnheader', { name: /PID.*↑/ })).toBeVisible();
  await ministry(page).selectOption('こども家庭庁');
  const before = await count(page).textContent();
  await toggle(page).click();
  await page.getByLabel('一致した関連語').selectOption('児童手当');
  await expect(count(page)).toHaveText('2');
  const min = page.getByLabel('予算の下限', { exact: true });
  await min.fill('1兆');
  await expect(count(page)).toHaveText('1');
  await expect(rows(page)).toContainText('6494');
  await min.fill('');
  const search = page.getByPlaceholder('事業名・PID・組織名で検索...');
  await search.fill('６４９４');
  await expect(count(page)).toHaveText('1');
  await expect(match(page, /関連語のみ 1件/)).toBeVisible();
  await search.fill('');
  await expect(count(page)).toHaveText('2');
  await toggle(page).click();
  await expect(ministry(page)).toHaveValue('こども家庭庁');
  await expect(count(page)).toHaveText(before!);
  await expect(page.getByRole('columnheader', { name: /PID.*↑/ })).toBeVisible();
  await toggle(page).click();
  await expect(page.getByLabel('一致した関連語')).toHaveValue('');
  await clear(page).click();
  await expect(count(page)).toHaveText('5,826');
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(ministry(page)).toHaveValue('');
  await expect(clear(page)).toBeDisabled();
  await expect(page).toHaveURL(url => !url.searchParams.has('topic') && !url.searchParams.has('ministry'));
});

test('スマホでも候補を絞り、再読込と事業詳細からの戻る操作で条件を維持する', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(path);
  const list = page.getByRole('list', { name: '事業の評価' });
  const keyword = page.getByRole('combobox', { name: '一致した関連語' });
  await expect(count(page)).toHaveText('71');
  await checkPosition(page);
  await expect(page.getByLabel('並び順')).toHaveValue('budgetAmount');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await keyword.selectOption('児童手当');
  await page.getByRole('button', { name: '絞り込みと分布' }).click();
  await ministry(page).selectOption('こども家庭庁');
  await page.getByRole('button', { name: '結果を見る（2件）' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await match(page, /明記/).click();
  await expect(page.getByText('条件に合う事業がありません')).toBeVisible();
  await match(page, /関連語のみ/).click();
  await expect(count(page)).toHaveText('2');
  await page.reload();
  const selectedMinistry = page.getByRole('button', { name: '府省庁の絞り込みを解除（こども家庭庁）' });
  await expect(selectedMinistry).toBeVisible();
  await expect(keyword).toHaveValue('児童手当');
  await expect(match(page, /関連語のみ/)).toHaveAttribute('aria-pressed', 'true');
  const target = list.getByRole('listitem').filter({ hasText: 'PID 6494' });
  await target.getByRole('button', { name: /根拠・原票/ }).click();
  await expect(target.locator('mark').first()).toHaveText('児童手当');
  const source = target.getByRole('link', { name: '原票を開く' });
  await source.scrollIntoViewIfNeeded();
  await expect(source).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await target.getByRole('button', { name: '評価・支出先の詳細' }).click();
  await expect(page.getByRole('dialog', { name: /児童手当等交付金/ })).toBeVisible({ timeout: 30_000 });
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(keyword).toHaveValue('児童手当');
  await selectedMinistry.click();
  await expect(page).toHaveURL(url => !url.searchParams.has('ministry') && url.searchParams.get('term') === '児童手当');
  await clear(page).click();
  await expect(count(page)).toHaveText('5,826');
  await expect(keyword).toHaveCount(0);
  await expect(selectedMinistry).toHaveCount(0);
});

test('年度別の候補で0円と空欄を区別し、要求年度や別の表示単位に隠れた条件を残さない', async ({ page }) => {
  await page.goto('/quality?fiscalYear=2024');
  await toggle(page).click();
  await expect(count(page)).toHaveText('71');
  await expect(match(page, /明記 6件/)).toBeVisible();
  await year(page).selectOption('2024');
  await expect(page).toHaveURL(/fiscalYear=2023/);
  await expect(count(page)).toHaveText('71');
  await expect(match(page, /明記 5件/)).toBeVisible();
  await year(page).selectOption('2026');
  await expect(count(page)).toHaveText('71');
  await page.getByRole('button', { name: '次へ', exact: true }).click();
  await expect(rows(page)).toHaveCount(21);
  // 正の予算54件、0円1件、空欄9件と年度行なし7件。先頭の50件は1ページ目。
  await expect(rows(page).nth(4).getByRole('cell').first()).toHaveText('561');
  await expect(row(page, '561').getByRole('button', { name: /根拠・原票/ })).toContainText('0円');
  await expect(row(page, '21756')).toContainText('原票の金額欄が空欄');
  await expect(row(page, '22958')).toContainText('対象年度の行なし');
  await page.getByLabel('金額の記載状況').selectOption('budgetBlank');
  await expect(count(page)).toHaveText('9');
  await page.getByLabel('金額の記載状況').selectOption('noRow');
  await expect(count(page)).toHaveText('7');
  await page.getByLabel('金額の記載状況').selectOption('all');
  await match(page, /明記/).click();
  await year(page).selectOption('r2027');
  await expect(toggle(page)).toHaveCount(0);
  await expect(clear(page)).toBeDisabled();
  await expect(page).toHaveURL(url => !url.searchParams.has('topic') && !url.searchParams.has('match'));
  await page.goBack();
  await expect(count(page)).toHaveText('5');
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('group', { name: '表示単位' }).getByRole('button', { name: '項', exact: true }).click();
  await expect(page).toHaveURL(url => !url.searchParams.has('topic') && url.searchParams.get('mode') === 'section');
  await page.goBack();
  await expect(count(page)).toHaveText('5');
});

test('旧パスと旧表示のURLから同じ評価一覧に復元し、対象外の実績年度を明示する', async ({ page }) => {
  await page.goto('/quality/birthrate?fiscalYear=2024&mode=direct');
  await expect(page).toHaveURL(url => url.pathname === '/quality' && url.searchParams.get('topic') === 'birthrate'
    && url.searchParams.get('match') === 'direct' && !url.searchParams.has('mode'));
  await expect(count(page)).toHaveText('6');
  await page.goto('/quality?view=birthrate&year=2026&ministry=こども家庭庁&term=児童手当&mode=related');
  await expect(count(page)).toHaveText('2');
  await expect(year(page)).toHaveValue('2026');
  await expect(ministry(page)).toHaveValue('こども家庭庁');
  await expect(page).toHaveURL(url => url.searchParams.get('fiscalYear') === '2025' && !url.searchParams.has('view'));
  await page.goto('/quality?view=birthrate&fiscalYear=2027');
  const alert = page.getByRole('alert').filter({ hasText: /指定年度の実績は対象外/ });
  await expect(alert).toHaveCount(1);
  await expect(alert).toBeVisible();
  await expect(year(page)).toHaveValue('2026');
  await expect(count(page)).toHaveText('71');
});

test('狭い画面でも表示単位を選ぶ欄が隠れず、事業に戻ると少子化対策の条件が戻る', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(path + '&match=direct');
  await expect(count(page)).toHaveText('5');
  const mode = page.getByRole('combobox', { name: '表示単位', exact: true });
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 568 });
    await expect(mode).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: '絞り込みと分布' })).toBeInViewport({ ratio: 0.95 });
    expect(await mode.evaluate(el => {
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    })).toBe(true);
  }
  await page.setViewportSize({ width: 320, height: 568 });
  for (const target of ['section', 'policy']) {
    await mode.selectOption(target);
    await expect(page).toHaveURL(url => url.searchParams.get('mode') === target && !url.searchParams.has('topic'));
    await expect(mode).toHaveValue(target);
    await page.goBack();
    await expect(mode).toHaveValue('project');
    await expect(count(page)).toHaveText('5');
    await expect(match(page, /明記/)).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(url => url.searchParams.get('topic') === 'birthrate' &&
      url.searchParams.get('match') === 'direct' && !url.searchParams.has('mode'));
  }
  await page.reload();
  await expect(count(page)).toHaveText('5');
});
