import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFiscalEngine } from '../client/lib/fiscal-space-engine';
import { defaults } from '../client/lib/fiscal-space-form';
import { fiscalChoices, firstChoice } from '../client/lib/fiscal-space-guide';
import { policyInputLimitYen, splitConsumptionTax, transferSteps } from '../client/lib/fiscal-space-amounts';
import { explainEnvelope, fiscalModeFromUrl, fiscalModeUrl } from '../client/lib/fiscal-space-display';

test('初回はかんたん。モード指定のない既存の共有リンクや自動最適化のリンクは詳しくで開く', () => {
  const read = (suffix: string) => fiscalModeFromUrl(new URL('https://example.org/fiscal-space' + suffix));
  assert.equal(read(''), 'simple');
  assert.equal(read('?mode=invalid'), 'simple');
  assert.equal(read('?mode=detail'), 'detail');
  assert.equal(read('#scenario=old'), 'detail');
  assert.equal(read('?mode=simple#scenario=old'), 'simple');
  assert.equal(read('?panel=optimization'), 'detail');
  assert.equal(read('?mode=simple&panel=optimization'), 'detail');
  assert.equal(read('#fiscal-results'), 'detail');
  const old = new URL('https://example.org/fiscal-space?panel=optimization&x=123#scenario=s2.abc');
  const next = fiscalModeUrl(old, 'simple');
  assert.equal(next.searchParams.has('panel'), false);
  assert.equal(old.searchParams.has('panel'), true);
  assert.equal(next.searchParams.get('x'), '123');
  assert.equal(next.hash, old.hash);
  assert.equal(fiscalModeFromUrl(next), 'simple');
  assert.equal(fiscalModeFromUrl(fiscalModeUrl(next, 'detail')), 'detail');
});

test('政策選択の初期値は設定済みの項目を優先し、軽減税率だけ設定した場合も消費税の欄を選ぶ', () => {
  const form = defaults();
  assert.equal(fiscalChoices.length, 14);
  assert.equal(firstChoice(form), 'public-investment');
  form.amounts['consumption-tax-reduced'] = 1;
  assert.equal(firstChoice(form), 'consumption-tax');
  assert.equal(form.amounts['consumption-tax'], 0);
});

test('消費税の入力は両モードで既存の配分を保ち、片側の上限を超えた分はもう片側へ回す', () => {
  const p = defaults().calibration;
  const standard = policyInputLimitYen('consumption-tax', p) / 1e12;
  const reduced = policyInputLimitYen('consumption-tax-reduced', p) / 1e12;
  assert.deepEqual(splitConsumptionTax(8, 3, 1, p), { standard: 6, reduced: 2 });
  assert.deepEqual(splitConsumptionTax(3, 0, 0, p), { standard: 2.4857, reduced: 0.5143 });
  assert.deepEqual(splitConsumptionTax(0, 3, 1, p), { standard: 0, reduced: 0 });
  for (const pair of [[0, 0], [0, reduced], [standard, 0], [1, 3]]) {
    for (const amount of [0.1, 5, 20, 31, 33.8, 100]) {
      const next = splitConsumptionTax(amount, pair[0], pair[1], p);
      assert.ok(next.standard >= 0 && next.standard <= standard);
      assert.ok(next.reduced >= 0 && next.reduced <= reduced);
      assert.ok(Math.abs(next.standard + next.reduced - Math.min(amount, standard + reduced)) < 1e-8);
    }
  }
});

test('合計を変えずに移せる目盛り数は、1億円の端数と政策別の入力上限を守る', () => {
  assert.equal(transferSteps({ amount: 3 }, { amount: 1, max: 100 }), 29);
  assert.equal(transferSteps({ amount: .1 }, { amount: 1, max: 100 }), 0);
  assert.equal(transferSteps({ amount: .1001 }, { amount: .2, max: .3 }), 1);
  assert.equal(transferSteps({ amount: 5 }, { amount: 21.1, max: 21.2 }), 1);
  assert.equal(transferSteps({ amount: 5 }, { amount: 21.1001, max: 21.2 }), 0);
  for (const shift of [-.5, 0, .3, 1.2]) {
    const a = { amount: 1.5001 - shift, max: 5 };
    const b = { amount: 1.2 + shift, max: 2.4 };
    assert.equal(transferSteps(a, b) + transferSteps(b, a), 23);
  }
});

test('配分なし・推計不能・基準超過・単独の制約・厳しい想定を試算と同じ条件で説明する', () => {
  const run = createFiscalEngine();
  const f = defaults();
  assert.match(explainEnvelope(run(f).estimate), /金額を選ぶ/);
  f.amounts['public-investment'] = 1;
  const usual = run(f).estimate;
  assert.match(explainEnvelope(usual), /建設分野の稼働率/);
  const incomplete = run({ ...f, resource: { ...f.resource, mode: 'manual' } }).estimate;
  assert.equal(incomplete.status, 'unevaluated');
  assert.match(explainEnvelope(incomplete), /計算できません/);
  const baseline = run({ ...f, thresholds: { ...f.thresholds, inflation: .01 } }).estimate;
  assert.equal(baseline.status, 'baseline-violated');
  assert.match(explainEnvelope(baseline), /政策を加える前/);
  const stress = run({ ...f, stresses: { ...f.stresses, importPrice: true } }).estimate;
  assert.ok(stress.recommendedEnvelope < usual.recommendedEnvelope);
  assert.match(explainEnvelope(stress), /輸入価格/);
  assert.match(explainEnvelope({ ...usual, status: 'search-cap' }), /調べた範囲/);
  assert.match(explainEnvelope({ ...usual, status: 'revenue-cap' }), /税金や保険料/);
});

test('物価上限に達する年と平均判定を分け、厳しい想定のときは通常時の上限の理由を出さない', () => {
  const run = createFiscalEngine();
  const form = defaults();
  form.amounts['public-investment'] = 1;
  form.thresholds.inflation = .021;
  const { estimate } = run(form);
  assert.match(explainEnvelope(estimate), /2年目の物価上昇率.*2\.1%/);
  assert.match(explainEnvelope(estimate, 'average'), /平均の物価上昇率/);
  assert.doesNotMatch(explainEnvelope(estimate, 'average'), /年目/);

  form.thresholds.inflation = .022;
  form.stresses.importPrice = true;
  const stressed = run(form).estimate;
  assert.equal(stressed.recommendedEnvelope, 0);
  assert.ok(stressed.theoreticalMaximum > 0);
  assert.match(explainEnvelope(stressed), /輸入価格 \+3%.*政策を加える前から/);
  assert.doesNotMatch(explainEnvelope(stressed), /建設分野|産業ごとの生産能力/);
});

test('上限に達する産業と減税の対象は、入力した政策の名前から推測せず判定結果を使う', () => {
  const run = createFiscalEngine();
  const f = defaults();
  f.amounts.childcare = 1;
  const { estimate } = run(f);
  const peak = estimate.constraints.find(c => c.id === 'sector')!;
  assert.equal(peak.sector, 'healthcare');
  assert.match(peak.explanation, /^医療/);
  assert.match(explainEnvelope(estimate), /1年目に医療分野の稼働率.*100%/);
  f.amounts.childcare = 0;
  f.amounts['income-tax'] = 1;
  assert.match(explainEnvelope(run(f).estimate), /所得税減税.*税収/);
});
