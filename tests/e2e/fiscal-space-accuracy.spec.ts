import { expect, test, type Page } from '@playwright/test';
import { defaults } from '../../client/lib/fiscal-space-form';
import { encodeSharedScenario } from '../../client/lib/fiscal-space-share';

const mode = (page: Page, name: 'かんたん' | '詳しく') =>
  page.getByRole('banner').getByRole('button', { name, exact: true }).click();

async function example(page: Page) {
  await page.goto('/fiscal-space');
  const simple = page.getByTestId('simple-fiscal-space');
  await simple.getByRole('button', { name: '3兆円', exact: true }).click();
  await simple.getByRole('combobox', { name: '政策', exact: true }).selectOption('cash');
  await simple.getByRole('button', { name: '1兆円', exact: true }).click();
  await expect(simple.getByTestId('simple-envelope')).toHaveText('9.5兆円／年');
}

test('詳しくの先頭で推移を読み、年を選んでも設定年額・参考上限と一般会計の規模は変わらない', async ({ page }) => {
  const form = defaults();
  form.amounts['public-investment'] = 3;
  form.amounts.cash = 1;
  await page.goto('/fiscal-space?mode=detail' + await encodeSharedScenario(form));
  const overview = page.getByTestId('input-overview');
  const bars = overview.getByRole('group', { name: '実質GDPの年別の差' });
  const budget = overview.getByTestId('general-account-budget');
  const limit = overview.getByTestId('recommended-envelope');
  await expect(overview.getByRole('heading').first()).toHaveText('5年間の推移');
  await expect(bars.getByRole('button')).toHaveCount(5);
  await expect(overview.getByTestId('year-policy-cost')).toContainText(/1年目の追加額.*4兆円/);
  await expect(limit).toHaveText('9.5兆円 / 年');
  await expect(budget).toContainText('125.42兆円');

  for (const [width, height] of [[1440, 900], [390, 844], [320, 640]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(bars).toBeInViewport({ ratio: 1 });
    // スマホの画面下に固定した「政策を調整」が年のラベルに重ならない。
    await expect.poll(() => bars.evaluate(el => {
      const toggle = document.querySelector('[aria-controls="fiscal-policy-controls"]')!.getBoundingClientRect();
      return el.getBoundingClientRect().bottom <= (toggle.height ? toggle.top : innerHeight);
    })).toBe(true);
  }

  await bars.getByRole('button', { name: /^4年目/ }).click();
  await expect(overview.getByTestId('year-policy-cost')).toContainText(/4年目の追加額.*0円/);
  await expect(overview).toContainText('4.00兆円 / 年');
  await expect(limit).toHaveText('9.5兆円 / 年');
  await expect(budget).toContainText('125.42兆円');
  await expect(overview.getByTestId('three-points')).toBeHidden();
  await overview.locator('summary').filter({ hasText: '上限の参考年・GDP効果ピーク年・最終年の比較' }).click();
  await expect(overview.locator('[data-point="terminal"]')).toBeVisible();
});

test('詳しくの15年間は共通の目盛りで全期間の差を表示し、選択年と実施額を連動させる', async ({ page }) => {
  const form = defaults();
  form.horizon = 15;
  form.amounts['public-investment'] = 3;
  form.amounts.cash = 1;
  await page.goto('/fiscal-space?mode=detail' + await encodeSharedScenario(form));
  const overview = page.getByTestId('input-overview');
  const chart = overview.getByRole('group', { name: '実質GDPの年別の差' });
  const bars = chart.getByRole('button');
  const previous = overview.getByRole('button', { name: '前年', exact: true });
  const next = overview.getByRole('button', { name: '翌年', exact: true });
  const value = overview.getByRole('status', { name: '実質GDPの選択年と差' });
  const costs = overview.getByTestId('year-policy-cost');
  await expect(bars).toHaveCount(15);
  await expect(previous).toBeDisabled();
  await expect(value).toHaveText('1年目+3.8兆円');
  await expect(costs).toContainText(/1年目の追加額.*4兆円/);
  await expect(bars.nth(4)).not.toHaveAttribute('aria-description');
  await expect(bars.nth(5)).toHaveAccessibleDescription('延長試算');
  const extension = (await overview.getByTestId('extended-years').boundingBox())!;
  expect(Math.abs(extension.x - (await bars.nth(5).boundingBox())!.x)).toBeLessThan(1);

  // 1画面で3年目から4年目の反転と、8年目に再びプラスになる年を確認できる。
  await bars.nth(3).click();
  await expect(value).toHaveText('4年目−1.83兆円');
  await expect(costs).toContainText(/4年目の追加額.*0円/);
  await bars.nth(7).click();
  await expect(value).toHaveText('8年目+0.17兆円');
  await expect(overview.getByRole('table', { name: '8年目の変化' })).toContainText('+0.17兆円');
  await previous.click();
  await expect(value).toHaveText('7年目−0.09兆円');
  await next.click();
  await expect(bars.nth(7)).toHaveAttribute('aria-pressed', 'true');

  await bars.nth(7).press('ArrowLeft');
  await expect(bars.nth(6)).toBeFocused();
  await bars.nth(6).press('ArrowRight');
  await expect(bars.nth(7)).toBeFocused();
  await page.keyboard.press('End');
  await expect(bars.last()).toBeFocused();
  await expect(next).toBeDisabled();
  await expect(value).toHaveText('15年目+0.17兆円');
  await page.keyboard.press('Home');
  await expect(bars.first()).toBeFocused();
  await expect(previous).toBeDisabled();

  for (const [width, height] of [[1440, 900], [390, 664], [320, 640]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(chart).toBeInViewport({ ratio: 1 });
    await expect.poll(() => next.evaluate(el => {
      const toggle = document.querySelector('[aria-controls="fiscal-policy-controls"]')!.getBoundingClientRect();
      return el.getBoundingClientRect().bottom <= (toggle.height ? toggle.top : innerHeight);
    })).toBe(true);
  }
});

test('表示された参考上限を入力しても、判定は設定した年額での試算に合わせる', async ({ page }) => {
  await page.goto('/fiscal-space');
  const simple = page.getByTestId('simple-fiscal-space');
  const status = page.getByTestId('annual-assessment');
  for (const [id, value, exceeds] of [
    ['childcare', '5.4', false], ['education', '13.8', false],
    ['defence', '13.1', true], ['rd', '6.7', true], ['generation', '11', true],
  ] as const) {
    await simple.getByRole('combobox', { name: '政策', exact: true }).selectOption(id);
    await simple.getByRole('spinbutton').fill(value);
    const verdict = exceeds ? '条件を超えています' : '条件内です';
    await expect(status).toContainText(verdict);
    await mode(page, '詳しく');
    await expect(status).toContainText(verdict);
    await expect(page.getByTestId('input-overview')).not.toContainText('0.0兆円上回ります');
    await expect(page.locator('[data-constraint][data-status="violated"]')).toHaveCount(exceeds ? 1 : 0);
    await mode(page, 'かんたん');
    await simple.getByRole('spinbutton').fill('0');
    await expect(simple.getByTestId('simple-envelope')).toHaveText('金額を選んでください');
  }
});

test('1億円は詳細の合計、内訳、スマホの調整ボタンでもゼロに丸めない', async ({ page }) => {
  await page.goto('/fiscal-space');
  await page.getByTestId('simple-fiscal-space').getByRole('spinbutton').fill('0.0001');
  await mode(page, '詳しく');
  await expect(page.getByTestId('annual-total')).toHaveText('1億円');
  await expect(page.getByTestId('input-overview')).toContainText('1億円 / 年');
  await expect(page.locator('#fiscal-assumptions')).toContainText('公共投資 1億円');
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(page.getByRole('button', { name: /^政策を調整/ })).toContainText('1億円/年');
  const exampleButton = page.getByRole('button', { name: /配分例に置き換える/ });
  await expect(exampleButton).toContainText('社会保険料の軽減のみ 年15兆円');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  expect(await exampleButton.evaluate(button => button.scrollWidth <= button.clientWidth + 1)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.locator('#fiscal-amount-public-investment').fill('0.0002');
  await expect(page.getByTestId('annual-total')).toHaveText('2億円');
  await expect(page.getByTestId('input-overview')).toContainText('2億円 / 年');
});

test('公共投資と現金給付に消費税の注記を出さず、1年評価では判定とグラフを1年にそろえる', async ({ page }) => {
  await example(page);
  await mode(page, '詳しく');
  await expect(page.getByTestId('recommended-envelope')).toHaveText('9.5兆円 / 年');
  await expect(page.getByTestId('headline-cpi-dip')).toHaveCount(0);
  await mode(page, 'かんたん');
  await page.getByRole('button', { name: '1年', exact: true }).click();
  await mode(page, '詳しく');
  await expect(page.getByTestId('horizon-toggle').getByRole('button', { name: '1年', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('table', { name: '1年目の変化' })).toBeVisible();
  await expect(page.getByRole('group', { name: '推移を見る項目' })).toHaveCount(0);
  await page.getByText('実質・潜在・最大GDPの差を折れ線で比べる', { exact: true }).click();
  await expect(page.getByTestId('difference-chart')).toHaveAccessibleName(/^1年推移/);
  const comparison = page.locator('[data-policy="public-investment"] [data-metric="realGdpEffect"]');
  await expect(comparison.locator('[data-year="1"]')).not.toContainText('参考');
  await expect(comparison.locator('[data-year="5"]')).toContainText('5年（参考）');
  await expect(page.getByTestId('headline-cpi-dip')).toHaveCount(0);
  await mode(page, 'かんたん');
  const simple = page.getByTestId('simple-fiscal-space');
  await simple.getByRole('combobox', { name: '政策', exact: true }).selectOption('consumption-tax');
  await simple.getByRole('button', { name: '3兆円', exact: true }).click();
  await mode(page, '詳しく');
  await expect(page.getByTestId('headline-cpi-dip')).toContainText(/1年目.*消費税減税.*直接効果を除/);
  await expect(page.getByTestId('headline-cpi-dip')).not.toContainText('下がるためです');
});

test('AIに案全体の差と追加1兆円の差を分けて渡し、詳細でも再計算中は古い結果を渡さない', async ({ page }) => {
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    window.addEventListener('pause-fiscal-test', () => {
      Worker.prototype.postMessage = function (message, options) {
        if (!message?.form?.amounts) return send.call(this, message, options as StructuredSerializeOptions);
        window.addEventListener('fail-fiscal-test', () => {
          Worker.prototype.postMessage = send;
          this.dispatchEvent(new MessageEvent('message', { data: { id: message.id, ok: false, error: 'calculation' } }));
        }, { once: true });
      };
    });
  });
  const contexts: { pageState?: string }[] = [];
  await page.route('**/api/ai/sankey-chat*', route => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: { enabled: true } });
    contexts.push(request.postDataJSON().context);
    return route.fulfill({ json: { message: '確認済み' + contexts.length } });
  });
  const ask = async () => {
    const next = contexts.length + 1;
    await page.getByRole('banner').getByRole('button', { name: /AI/ }).first().click();
    const chat = page.getByRole('dialog', { name: 'AIに聞く' });
    await chat.locator('textarea').fill('この案の効果は？');
    await chat.getByRole('button', { name: '送信する' }).click();
    await expect(chat.getByText('確認済み' + next, { exact: true })).toBeVisible();
    await chat.getByRole('button', { name: '閉じる', exact: true }).click();
    return contexts.at(-1)?.pageState;
  };
  await example(page);
  const summary = await ask();
  expect(summary).toMatch(/1年目.*実質GDP \+3\.80兆円.*物価上昇率 \+0\.088ポイント/);
  expect(summary).toContain('建設分野');
  expect(summary).toContain('1年限りで1兆円');
  await page.getByRole('button', { name: '1年', exact: true }).click();
  await mode(page, '詳しく');
  await expect(page.getByTestId('input-overview')).toContainText('1年間');
  const short = await ask();
  expect(short).toMatch(/公共投資.*1年目.*債務\/GDP [−-]0\.28ポイント/);
  expect(short).not.toContain('債務/GDP +0.14ポイント');
  await page.evaluate(() => window.dispatchEvent(new Event('pause-fiscal-test')));
  await page.locator('#fiscal-amount-cash').fill('2');
  await expect(page.getByTestId('recalculating')).toBeVisible();
  expect(await ask()).toBeUndefined();
  await mode(page, 'かんたん');
  expect(await ask()).toBeUndefined();
  await mode(page, '詳しく');
  await page.evaluate(() => window.dispatchEvent(new Event('fail-fiscal-test')));
  await expect(page.getByRole('alert').filter({ hasText: '計算範囲を超えています' })).toBeVisible();
  expect(await ask()).toBeUndefined();
  await page.getByRole('button', { name: '計算を再試行', exact: true }).click();
  await expect(page.getByTestId('input-overview')).toContainText('5.00兆円 / 年');
  expect(await ask()).toContain('合計 5.00兆円');

  // 次の共有条件を復元する間は、直前の成功結果も送らない。
  const form = defaults();
  form.amounts.cash = 6;
  await page.evaluate(hash => {
    const open = window.DecompressionStream;
    window.DecompressionStream = class extends open {
      constructor(format: CompressionFormat) {
        super(format);
        const ready = new Promise<void>(resolve => window.addEventListener('resume-restore', () => resolve(), { once: true }));
        const stream = this.readable.pipeThrough(new TransformStream({ start: () => ready }));
        Object.defineProperty(this, 'readable', { value: stream });
      }
    };
    location.hash = hash;
  }, await encodeSharedScenario(form));
  await expect(page.getByRole('banner').getByRole('button', { name: '詳しく', exact: true })).toBeDisabled();
  expect(await ask()).toBeUndefined();
  await page.evaluate(() => window.dispatchEvent(new Event('resume-restore')));
  await expect(page.getByTestId('input-overview')).toContainText('6.00兆円 / 年');
  expect(await ask()).toContain('合計 6.00兆円');
});

test('ストレスによる上限と通常時の上限、実際の判定を分ける', async ({ page }) => {
  await page.goto('/fiscal-space?mode=detail');
  await page.getByLabel('公共投資・数値で入力', { exact: true }).fill('1.9');
  await page.locator('#fiscal-limits').click();
  await page.getByTestId('stress-selection').getByRole('checkbox', { name: /輸入物価 \+3%/ }).check();
  await expect(page.getByTestId('recommended-envelope')).toHaveText('1.9兆円 / 年');
  await expect(page.getByTestId('annual-assessment')).toContainText(/通常時は条件内.*輸入物価.*超えて/);
  await expect(page.getByTestId('envelope-explanation')).toContainText(/上限を決めるのは物価.*通常時の目安は7\.1兆円.*建設分野/);
  await mode(page, 'かんたん');
  await expect(page.getByTestId('annual-assessment')).toHaveAttribute('data-status', 'violated');
  await expect(page.getByTestId('simple-fiscal-space')).toContainText('上限を決めるのは物価');
});

test('物価の期間平均とピーク年、公表期間3年と延長の境目が両モードで分かる', async ({ page }) => {
  const form = defaults();
  form.amounts.cash = 1;
  form.thresholds.inflation = .021;
  form.calibration.inflationRule = 'average';
  await page.goto('/fiscal-space?mode=simple' + await encodeSharedScenario(form));
  await expect(page.getByTestId('simple-fiscal-space')).toContainText('評価期間の平均の物価上昇率');
  await mode(page, '詳しく');
  await expect(page.getByTestId('envelope-explanation')).toContainText('評価期間の平均の物価上昇率');
  await expect(page.getByTestId('cpi-decomposition')).toHaveCount(0);
  await expect(page.locator('[data-constraint="inflation"] [role="meter"]')).toHaveAttribute('aria-valuetext', /期間平均/);
  await expect(page.locator('[data-point="binding"]')).toContainText('判定用CPIのピーク年');
  form.calibration.referenceModel = 'esri2022';
  form.horizon = 15;
  await page.goto('/fiscal-space?mode=detail' + await encodeSharedScenario(form));
  await expect(page.getByTestId('input-overview')).toContainText('公表期間は3年で、4年目から');
  const toggle = page.getByTestId('horizon-toggle');
  await expect(toggle.getByRole('button', { name: '5年', exact: true })).toHaveCount(0);
  await expect(toggle.getByRole('button', { name: '15年（延長）' })).toHaveAttribute('aria-pressed', 'true');
  await mode(page, 'かんたん');
  await expect(page.getByTestId('simple-fiscal-space')).toContainText('3年を超える期間は仮定を置いて延長します');
  const chart = page.getByRole('group', { name: '実質GDPの年別の差' });
  await expect(chart.getByRole('button')).toHaveCount(15);
  const extension = (await page.getByTestId('extended-years').boundingBox())!;
  const year4 = (await chart.getByRole('button').nth(3).boundingBox())!;
  expect(Math.abs(extension.x - year4.x)).toBeLessThan(1);
  await expect(chart.getByRole('button').nth(3)).toHaveAccessibleDescription('延長試算');
});

test('スマホで復元に失敗したら先頭に一度だけ表示し、作り直した共有URLは現在の条件を再現する', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/fiscal-space?mode=simple#scenario=invalid-link');
  const warning = page.getByText(/初期状態（既定の条件）で計算/);
  await expect(warning).toHaveCount(1);
  await expect(warning).toBeInViewport();
  await page.getByTestId('simple-fiscal-space').getByRole('button', { name: '3兆円', exact: true }).click();
  const copy = page.getByRole('button', { name: 'この条件のURLをコピー', exact: true });
  await copy.click();
  await expect(page.getByLabel('共有URL', { exact: true })).toHaveValue(/mode=simple#scenario=s2\./);
  await expect(warning).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('simple-annual-total')).toHaveText('3兆円');
  await expect(warning).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('配分例を取り消して元の4兆円に戻し、変更後は共有URLとの差を知らせる', async ({ page }) => {
  await example(page);
  const copy = page.getByRole('button', { name: 'この条件のURLをコピー', exact: true });
  await copy.click();
  await expect(page.getByLabel('共有URL', { exact: true })).toHaveValue(/#scenario=/);
  await page.reload();
  await expect(page.getByTestId('simple-annual-total')).toHaveText('4兆円');
  await mode(page, '詳しく');
  const url = page.url();
  const historyCount = await page.evaluate(() => history.length);
  await page.getByTestId('input-overview').locator('a[href="#fiscal-envelope"]').click();
  await expect(page.locator('#fiscal-envelope')).toBeFocused();
  await expect(page).toHaveURL(url);
  await page.getByTestId('long-run-summary').getByRole('link', { name: '長期シナリオ' }).click();
  await expect(page.locator('#long-run')).toBeFocused();
  await expect(page).toHaveURL(url);
  const replace = page.getByRole('button', { name: /配分例に置き換える/ });
  const undo = page.getByRole('button', { name: '元の配分に戻す' });
  const changed = page.getByText(/表示中の条件を共有するには/);
  await expect(changed).toHaveCount(0);
  await replace.click();
  await expect(page.getByTestId('annual-total')).toHaveText('15.0兆円');
  await expect(changed).toBeVisible();
  await undo.click();
  await expect(page.getByTestId('annual-total')).toHaveText('4.0兆円');
  await expect(page.locator('#fiscal-amount-public-investment')).toHaveValue('3');
  await expect(page.locator('#fiscal-amount-cash')).toHaveValue('1');
  await expect(changed).toHaveCount(0);
  await expect(undo).toHaveCount(0);
  await page.locator('#fiscal-amount-cash').fill('2.5');
  await expect(changed).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(historyCount);
  await expect(page).toHaveURL(url);
  await copy.click();
  await expect(page.getByLabel('共有URL', { exact: true })).toHaveValue(/mode=detail#scenario=/);
  await expect(changed).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('annual-total')).toHaveText('5.5兆円');
  await replace.click();
  await page.locator('#fiscal-amount-cash').fill('1');
  await expect(undo).toHaveCount(0);
});

test('継続する政策と終了した政策を区別し、選んだ年の実施額に合わせて内訳を替える', async ({ page }) => {
  const form = defaults();
  form.amounts['public-investment'] = 3;
  form.amounts['income-tax'] = 1;
  form.policySettings['income-tax'].kind = 'permanent';
  await page.goto('/fiscal-space?mode=simple' + await encodeSharedScenario(form));
  const yearCosts = page.getByTestId('year-policy-cost');
  await expect(yearCosts).toContainText(/1年目の追加額.*4兆円/);
  await expect(yearCosts).toContainText('公共投資 3兆円');
  await expect(yearCosts).toContainText('所得税減税 1兆円');
  await page.getByRole('button', { name: /^4年目、実質GDPの差/ }).click();
  await expect(yearCosts).toContainText(/4年目の追加額.*1兆円.*所得税減税/);
  await expect(yearCosts).not.toContainText('公共投資');
});

test('公共投資だけの案や、減税の価格転嫁率が0の案に消費税の値下がりの説明を出さない', async ({ page }) => {
  const form = defaults();
  form.amounts['public-investment'] = 3;
  await page.goto('/fiscal-space?mode=detail' + await encodeSharedScenario(form));
  await expect(page.getByTestId('input-overview')).toContainText('3.00兆円 / 年');
  await expect(page.getByTestId('headline-cpi-dip')).toHaveCount(0);
  form.amounts['consumption-tax'] = 1;
  form.calibration.consumptionTax.passThrough = 0;
  await page.goto('/fiscal-space?mode=detail' + await encodeSharedScenario(form));
  await expect(page.getByTestId('input-overview')).toContainText('4.00兆円 / 年');
  await expect(page.getByTestId('headline-cpi-dip')).toHaveCount(0);
});
