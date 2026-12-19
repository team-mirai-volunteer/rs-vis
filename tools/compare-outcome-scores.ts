/**
 * 成果2軸の再採点前後を全事業まとめて再計算する。生の予算・支出・他軸の差分があれば失敗する。
 * node --import tsx tools/compare-outcome-scores.ts <旧スコアのディレクトリ> <候補ディレクトリ> <出力先>
 */
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { loadQualityScores, type QualityScoreItem } from '../app/lib/api/quality-scores-loader';
import { priorBudgetHistory } from '../app/lib/api/prior-budget-history';
import { buildPolicyEvaluations, type PolicyEvaluation, type PolicyQualityInput } from '../app/lib/policy-evaluation';

type ScoredRow = QualityScoreItem & Pick<PolicyQualityInput, 'designClarity' | 'evidenceReadiness'>;

const [original, staged, output] = process.argv.slice(2);
if (!original || !staged || !output) throw new Error('旧データ、候補、出力先のディレクトリを指定してください');
const read = (dir: string): ScoredRow[] => {
  const data = gunzipSync(readFileSync(join(dir, 'project-quality-scores-2026.json.gz')));
  return JSON.parse(data.toString('utf8'));
};
const before = read(original);
const after = read(staged);
assert.equal(before.length, after.length);
assert.equal(new Set(after.map(i => i.pid)).size, after.length);
function fixedFields(row: ScoredRow) {
  const fields = { ...row } as Record<string, unknown>;
  for (const key of ['outcomeSchema', 'designClarity', 'evidenceReadiness', 'axisEffective',
    'effectiveLevel', 'effectiveReason', 'totalScore']) delete fields[key];
  const findings = { ...row.policyFindings };
  delete findings.design;
  delete findings.evidence;
  return { ...fields, policyFindings: findings };
}
for (const [index, row] of after.entries()) {
  assert.deepEqual(fixedFields(row), fixedFields(before[index]), '他の軸や金額の変更、またはID順の不一致 ' + row.pid);
  assert.equal(row.outcomeSchema, 2);
  assert.equal(row.effectiveReason, row.policyFindings?.design);
  assert.equal(row.effectiveLevel, row.designClarity);
  assert.equal(row.axisEffective, row.designClarity! * 10);
  assert.ok(row.policyFindings?.design && row.policyFindings?.evidence);
}
const select = (p: PolicyEvaluation) => ({
  score: p.overallScore, rank: p.overallRank, recommendation: p.recommendation, action: p.improvementAction,
  evidence: p.evidenceReadiness, design: p.designClarity,
});
mkdirSync(output, { recursive: true });
for (const year of ['2026', 'r2026', 'r2027'] as const) {
  const items = loadQualityScores(year).items;
  assert.equal(items.length, after.length);
  const history = priorBudgetHistory(year);
  function evaluate(group: ScoredRow[]) {
    const byId = new Map(group.map(row => [row.pid, row]));
    const input = items.map(item => {
      const current = byId.get(item.pid)!;
      assert.equal(item.pid, current.pid);
      return {
        ...item, outcomeReview: undefined, execAmount: item.execAmount ?? 0,
        designClarity: current.designClarity, evidenceReadiness: current.evidenceReadiness,
        effectiveLevel: current.effectiveLevel, axisEffective: current.axisEffective, totalScore: current.totalScore,
        policyFindings: { ...item.policyFindings, design: current.policyFindings?.design, evidence: current.policyFindings?.evidence },
        priorExecutionRate: history.priorExecutionRates[item.pid] ?? null,
        priorUnusedRatio: history.priorUnusedRatios[item.pid],
        priorAmountRevision: history.priorAmountRevisions[item.pid],
      };
    });
    return new Map(buildPolicyEvaluations(input).map(p => [p.pid, p]));
  }
  const oldPolicy = evaluate(before);
  const newPolicy = evaluate(after);
  const rows = Object.fromEntries(after.map(i => {
    const a = oldPolicy.get(i.pid)!;
    const b = newPolicy.get(i.pid)!;
    for (const k of ['necessity', 'budgetProportionality', 'executionTransparency', 'policyCategory'] as const) {
      assert.equal(a[k], b[k]);
    }
    assert.equal(b.findings.design, i.policyFindings?.design);
    assert.equal(b.findings.evidence, i.policyFindings?.evidence);
    return [i.pid, { before: select(a), after: select(b) }];
  }));
  writeFileSync(join(output, year + '-comparison.json'), JSON.stringify(rows));
  const changes = [...newPolicy.values()].filter(p => p.recommendation !== oldPolicy.get(p.pid)!.recommendation).length;
  console.log(year, after.length, '推奨変更', changes);
}
