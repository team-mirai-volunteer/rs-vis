import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaults } from '../client/lib/fiscal-space-form';
import { createFiscalEngine } from '../client/lib/fiscal-space-engine';
import { buildFiscalPageState } from '../client/lib/fiscal-space-ai';
import { assessAnnualInput, envelopeAmount, explainEnvelope, policyAmount } from '../client/lib/fiscal-space-display';
import { peakConstraints } from '../app/lib/fiscal-space/constraints';
import { simulate } from '../app/lib/fiscal-space/simulate';
import { NO_SHOCK } from '../app/lib/fiscal-space/assumptions';
import { AI_PAGE_STATE_MAX } from '../client/lib/ai/result-handler';

test('同じ参考上限の表示でも、実際の年額の判定は超過と条件内に分かれる', () => {
  const run = createFiscalEngine();
  for (const [id, amount, expected] of [
    ['childcare', 5.4, 'safe'], ['education', 13.8, 'safe'], ['defence', 13.1, 'violated'],
    ['rd', 6.7, 'violated'], ['generation', 11, 'violated'],
  ] as const) {
    const form = defaults();
    form.amounts[id] = amount;
    const result = run(form);
    const assessment = assessAnnualInput(result);
    assert.equal(envelopeAmount(result.estimate.recommendedEnvelope), amount.toFixed(1) + '兆円');
    assert.ok(result.totalYen > result.estimate.recommendedEnvelope);
    assert.equal(assessment.status, expected, id);
    assert.match(assessment.note, /参考上限に近い/);
    assert.ok(buildFiscalPageState(result, form.dataset).includes(assessment.text));
  }
});

test('正の設定額をゼロに丸めず、参考上限は概算として表示する', () => {
  assert.equal(policyAmount(1e8), '1億円');
  assert.equal(policyAmount(1), '1億円未満');
  assert.equal(policyAmount(1234e8), '0.1234兆円');
  assert.equal(policyAmount(3e12, 2), '3.00兆円');
  assert.equal(envelopeAmount(1e10), '100億円');
  assert.equal(envelopeAmount(5.3984375e12), '5.4兆円');
});

test('未入力や未評価を条件内と断定せず、既知の超過は併記する', () => {
  const run = createFiscalEngine();
  const form = defaults();
  assert.equal(assessAnnualInput(run(form)).status, 'empty');
  form.amounts['public-investment'] = 1;
  form.resource.mode = 'manual';
  const incomplete = assessAnnualInput(run(form));
  assert.equal(incomplete.status, 'unevaluated');
  assert.doesNotMatch(incomplete.text, /条件内です/);
  assert.equal(incomplete.note, '');
  form.thresholds.inflation = .01;
  const violated = assessAnnualInput(run(form));
  assert.equal(violated.status, 'violated');
  assert.match(violated.text, /超えて.*未評価/);
  assert.equal(violated.note, '');
});

test('通常時と輸入物価上昇時を分け、丸めた上限の年1.9兆円でも実際の超過を示す', () => {
  const run = createFiscalEngine();
  const form = defaults();
  form.stresses.importPrice = true;
  form.amounts['public-investment'] = 1;
  const within = run(form);
  assert.equal(assessAnnualInput(within).status, 'safe');
  assert.equal(envelopeAmount(within.estimate.theoreticalMaximum), '7.1兆円');
  assert.equal(envelopeAmount(within.estimate.recommendedEnvelope), '1.9兆円');
  assert.match(explainEnvelope(within.estimate), /輸入価格.*上限を決めるのは物価/);
  form.amounts['public-investment'] = 1.9;
  const result = run(form);
  const assessment = assessAnnualInput(result);
  assert.equal(assessment.status, 'violated');
  assert.match(assessment.text, /通常時は条件内.*輸入物価.*超えて/);
  assert.doesNotMatch(buildFiscalPageState(result, form.dataset), /上限を決めるのは建設/);
});

test('複数のリスクを有効にしても判定は通常の設定から1件ずつ追加して行う', () => {
  const form = defaults();
  form.amounts['public-investment'] = 1;
  form.horizon = 3;
  form.rateShock = 10;
  form.energyShock = 2;
  form.stresses = { rate: true, energyPrice: true, importPrice: false };
  const result = createFiscalEngine()(form);
  assert.equal(result.inputStresses.length, 2);
  for (const { id, violated } of result.inputStresses) {
    const path = simulate(result.initial, result.allocated, 3, result.p, { ...NO_SHOCK,
      marketRateDelta: .001 + (id === 'rate' ? .01 : 0),
      energyPriceChange: .02 + (id === 'energyPrice' ? .2 : 0) });
    assert.equal(violated, peakConstraints(path, form.thresholds).some(c => c.status === 'violated'), id);
  }
});

test('AIの案全体は同じ年の政策なしとの差、1兆円追加分は指定した年の今の案との差', () => {
  const form = defaults();
  const run = createFiscalEngine();
  form.amounts.cash = 1;
  form.amounts['public-investment'] = 3;
  for (const horizon of [1, 3, 5, 15]) {
    form.horizon = horizon;
    const result = run(form);
    const text = buildFiscalPageState(result, form.dataset);
    const [whole, extra] = text.split('別の試算。');
    assert.match(whole, /1年目（追加額4兆円） 実質GDP \+3\.80兆円、物価上昇率 \+0\.088ポイント/);
    assert.equal(whole.match(/^\d+年目（追加額/gm)?.length, horizon);
    if (horizon >= 5) assert.match(whole, /5年目（追加額0兆円） 実質GDP −1\.76兆円/);
    assert.match(extra, /1年限りで1兆円/);
    assert.ok(extra.includes(`公共投資の追加分（${horizon}年目）`));
    assert.match(extra, /公共投資の追加分（1年目） 実質GDP \+1\.06兆円/);
    assert.equal(extra.split('公共投資の追加分').length - 1, horizon === 1 ? 1 : 2);
    if (horizon === 1) assert.match(extra, /公共投資.*債務\/GDP −0\.28ポイント/);
    if (horizon === 5) assert.match(extra, /公共投資.*債務\/GDP \+0\.14ポイント/);
  }
});

test('AIの要約は未入力・少額・収入上限・公表3年のモデル・全政策でも表示に合わせて収まる', () => {
  const run = createFiscalEngine();
  const form = defaults();
  const summary = () => buildFiscalPageState(run(form), form.dataset);
  assert.doesNotMatch(summary(), /1兆円を|参考上限 0/);
  form.amounts.cash = .0001;
  assert.match(summary(), /現金給付 1億円/);
  form.amounts['social-insurance'] = 78.7;
  assert.doesNotMatch(summary(), /社会保険料の軽減の追加分/);
  form.horizon = 15;
  form.calibration.referenceModel = 'esri2022';
  form.stresses = { importPrice: true, rate: true, energyPrice: true };
  for (const id of Object.keys(form.amounts)) form.amounts[id] = 1;
  const text = summary();
  assert.match(text, /4年目から延長試算/);
  assert.match(text, /15年目（追加額/);
  assert.ok(text.length <= AI_PAGE_STATE_MAX);
});
