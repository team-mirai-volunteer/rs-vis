import test from 'node:test';
import assert from 'node:assert/strict';
import { getProjectIndicators, loadProjectIndicators } from '../app/lib/api/project-indicators-loader';
import { countOutcomes, loadOutcomeCounts } from '../app/lib/api/outcome-counts';
import { loadQualityScores, reviewOutcomeFindings, toQualityScoreProjection } from '../app/lib/api/quality-scores-loader';
import { loadPolicyEvaluations } from '../app/lib/api/policy-evaluations-loader';
import { displayYears, formatIndicatorValue, rateClass } from '../client/components/unified-budget/ProjectOutcomeIndicators';

const data = loadProjectIndicators('2025');

test('成果目標・実績: 指標のある事業だけを載せ、各指標が段階と年度系列を持つ', { skip: !data }, () => {
  const pids = Object.keys(data!);
  assert.ok(pids.length > 5000);
  for (const pid of pids.slice(0, 200)) {
    const entry = data![pid];
    assert.ok(entry.indicators.length > 0, `${pid} に指標が無い`);
    for (const i of entry.indicators) {
      assert.ok(['アクティビティ', 'アウトプット', 'アウトカム'].includes(i.kind), `${pid}/${i.no} の種別 ${i.kind}`);
      for (const series of [i.target, i.actual, i.rate]) {
        for (const y of Object.keys(series)) assert.match(y, /^\d{4}$/);
      }
    }
  }
});

test('成果目標・実績: 国有ワクチン等の備蓄（2126）はアウトカム 2 件で達成率が入っている', { skip: !data }, () => {
  const entry = getProjectIndicators('2025', '2126');
  assert.ok(entry);
  const outcomes = entry.indicators.filter(i => i.kind === 'アウトカム');
  assert.equal(outcomes.length, 2);
  const stock = outcomes.find(i => i.indicator === '備蓄本数');
  assert.ok(stock);
  assert.equal(stock.period, '1.短期');
  assert.equal(stock.target['2024'], '1606');
  assert.equal(stock.actual['2024'], '1590');
  assert.equal(Math.round(Number(stock.rate['2024'])), 99);
  assert.equal(getProjectIndicators('2025', '0'), undefined);
  // 長期アウトカムは 2034 年度まで目標が並ぶが、表はシート年度までと最終目標年度の 1 列に絞る
  const longTerm = outcomes.find(i => i.period === '3.長期');
  assert.ok(longTerm);
  assert.deepEqual(displayYears(longTerm, 2025), ['2021', '2022', '2023', '2024', '2025', '2034']);
});

test('成果目標・実績: 値の整形と達成率の色分け', () => {
  assert.equal(formatIndicatorValue('1590'), '1,590');
  assert.equal(formatIndicatorValue('247.15447'), '247.15');
  assert.equal(formatIndicatorValue(''), '—');
  assert.equal(formatIndicatorValue(undefined), '—');
  assert.equal(formatIndicatorValue('約100'), '約100');
  assert.equal(rateClass('100'), 'text-status-good-fg');
  assert.equal(rateClass('99.00374'), 'text-mirai-text');
  assert.equal(rateClass('60'), 'text-status-warn');
  assert.equal(rateClass('10'), 'text-destructive');
  assert.equal(rateClass(undefined), 'text-mirai-text-muted');
});

test('2025年版のアウトカム欄が空の事業は38件。定性実績だけの事業も数える', () => {
  const counts = loadOutcomeCounts('2025');
  assert.equal(counts.get('2126')?.outcome, 2);
  assert.equal(counts.get('2126')?.outcomeActual, 2);
  const withOutcome = [...counts.values()].filter(c => c.outcome > 0).length;
  const scored = loadQualityScores('2025').items.length;
  assert.equal(scored - withOutcome, 38);
  assert.equal(counts.get('6525')?.outcomeActual, 1);
  assert.deepEqual(countOutcomes([]), { outcome: 0, outcomeActual: 0 });
});

for (const [year, count, projects, outcomeProjects, allYears] of [
  ['2024', 15090, 4397, 3489, 4622],
  ['2025', 18024, 4758, 3955, 4935],
  ['2026', 18979, 4870, 3954, 5035],
] as const) {
  test(`${year}年版の配布データは原票の対象年度実績を収録し、全年度との混同・重複がない`, () => {
    const data = loadProjectIndicators(year);
    assert.ok(data);
    const entries = Object.values(data);
    const fiscal = String(Number(year) - 1);
    const actual = entries.map(e => e.indicators.filter(i => fiscal in i.actual));
    assert.equal(actual.flat().length, count);
    assert.equal(actual.filter(a => a.length > 0).length, projects);
    assert.equal(actual.filter(a => a.some(i => i.kind === 'アウトカム')).length, outcomeProjects);
    assert.equal(entries.filter(e => e.indicators.some(i => Object.keys(i.actual).length)).length, allYears);
  });
}

test('番号が同じでも段階、期間、名称、年度別の値を混ぜない', () => {
  const earlier = getProjectIndicators('2024', '1503')!.indicators.filter(i => i.no === '1');
  assert.equal(earlier.find(i => i.period === '2.中期')?.actual['2023'], '21.6');
  assert.equal(earlier.find(i => i.period === '3.長期')?.actual['2023'], '70.1');
  const one = getProjectIndicators('2026', '113')!.indicators.filter(i => i.no === '1');
  assert.deepEqual(one.filter(i => i.actual['2025']).map(i => [i.kind, i.unit, Number(i.actual['2025'])]), [
    ['アウトカム', '人', 12], ['アウトカム', '%', 100], ['アウトプット', '校', 7],
  ]);
  const variants = getProjectIndicators('2026', '3385')!.indicators.filter(i => i.no === '302');
  assert.deepEqual(variants.map(i => [i.variant, i.target['2025'], i.rate['2025']]),
    [[1, '12.000', '91.7'], [2, '7.000', '157.1']]);
});

test('2026年版の活動・目標・単位・出典・年度系列はそれぞれの欄に入る', () => {
  const one = getProjectIndicators('2026', '1')!.indicators;
  assert.match(one.find(i => i.no === '101')!.goal, /新任幹部セミナー/);
  const training = one.find(i => i.no === '201')!;
  assert.equal(training.indicator, '受講対象者数');
  assert.equal(training.unit, '人');
  assert.equal(training.actual['2025'], '251.000');
  const giga = getProjectIndicators('2026', '1503')!.indicators.find(i => i.no === '401')!;
  assert.equal(giga.goal, '必要十分な回線契約の維持');
  assert.equal(giga.indicator, '当面の推奨帯域を満たす学校の割合');
  assert.equal(giga.unit, '％');
  assert.equal(giga.source, '文部科学省調べ');
  assert.deepEqual([giga.target['2025'], giga.actual['2025'], giga.rate['2025']], ['100.000', '62.800', '62.8']);
});

test('2026年版の成果2軸を全件更新し、要求年度と軽量APIも同じ根拠を使う', () => {
  for (const year of ['2026', 'r2026', 'r2027'] as const) {
    const { items } = loadQualityScores(year);
    assert.equal(items.length, 5826);
    assert.ok(items.every(i => i.outcomeSchema === 2 && !i.outcomeReview));
    const policy = loadPolicyEvaluations(year).get('1503')!;
    assert.equal(policy.outcomeReview, undefined);
    assert.equal(policy.evidenceReadiness, 9);
    assert.equal(policy.designClarity, 9);
    assert.match(policy.findings.evidence, /実績.*出典/);
    assert.match(policy.findings.design, /接続/);
    assert.doesNotMatch(policy.recommendationReason!, /再確認/);
    const item = items.find(i => i.pid === '1503')!;
    const projection = toQualityScoreProjection(item);
    assert.equal(projection.outcomeReview, undefined);
    assert.equal(projection.effectiveReason, policy.findings.design);
    assert.doesNotMatch(JSON.stringify(item), /実績ゼロ|LM未登録|所見を保留/);
  }
});

test('未再採点の軸だけ旧所見を保留する。費用の既知の誤りは2軸の更新後も保留する', () => {
  const base = loadQualityScores('2026').items.find(i => i.pid === '1503')!;
  const initial = { ...base, outcomeSchema: undefined, policyFindings: { design: '未登録', evidence: '実績ゼロ' } };
  reviewOutcomeFindings(initial, '2026', 'both');
  assert.equal(initial.outcomeReview, 'both');
  assert.match(initial.policyFindings.evidence, /保留/);
  assert.match(initial.policyFindings.design, /保留/);
  assert.equal(initial.effectiveReason, initial.policyFindings.design);
  assert.equal(toQualityScoreProjection(initial).outcomeReview, 'both');
  assert.equal(loadQualityScores('2024').items.filter(i => i.outcomeReview).length, 4874);
  assert.equal(loadQualityScores('2025').items.filter(i => i.outcomeReview).length, 2596);
  const old = loadQualityScores('2025').items.find(i => i.pid === '1644')!;
  assert.equal(old.outcomeReview, 'evidence');
  assert.doesNotMatch(old.policyFindings!.design!, /保留/);
  const rescored = { ...old, outcomeReview: undefined, outcomeSchema: 2, policyFindings: { evidence: '更新済' } };
  reviewOutcomeFindings(rescored, '2025', 'both');
  assert.equal(rescored.outcomeReview, undefined);
  assert.equal(rescored.policyFindings.evidence, '更新済');
});

test('活動実績と費用対内容の説明が矛盾する旧所見を保留し、原票の0回は維持する', () => {
  for (const [year, pid] of [['2024', '3992'], ['2024', '6849'], ['2025', '2817'], ['2026', '836']] as const) {
    const policy = loadPolicyEvaluations(year).get(pid)!;
    assert.match(policy.findings.proportionality, /活動実績.*保留/);
    assert.equal(policy.scoredFindingWithheld, true);
    assert.match(policy.recommendationReason!, /活動実績.*保留/);
  }
  assert.match(loadPolicyEvaluations('2025').get('1014')!.findings.proportionality, /派遣実績が0回/);
});

test('実績の空欄をゼロ扱いせず、原票に記載した0は数値実績として示す', () => {
  const policies = loadPolicyEvaluations('2026');
  for (const pid of ['23008', '23009', '23010', '23012']) {
    const indicators = getProjectIndicators('2026', pid)!.indicators;
    assert.ok(indicators.length > 0);
    assert.ok(indicators.every(i => !Object.keys(i.actual).some(y => y <= '2025')));
    assert.match(policies.get(pid)!.findings.evidence, /^原票照合.*空欄/);
  }
  const forum = getProjectIndicators('2026', '1223')!.indicators;
  assert.ok(forum.some(i => i.kind === 'アウトカム' && i.actual['2025'] === '0.000'));
  assert.match(policies.get('1223')!.findings.evidence, /実績0/);
  assert.match(policies.get('831')!.findings.evidence, /定性実績欄に記載/);
  assert.match(policies.get('20270')!.findings.evidence, /達成率は一部/);
});
