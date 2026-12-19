/**
 * 2026年版の「見直し候補」で、再採点した1軸だけを仮に1点上げて判定の境界を確かめる。
 * 1事業ずつ全体を再計算する。採点ファイルには触れず、結果は標準出力へ出す。
 * node --import tsx tools/audit-outcome-boundaries.ts
 */
import assert from 'node:assert/strict';
import { loadPolicyEvaluations } from '../app/lib/api/policy-evaluations-loader';
import { priorBudgetHistory } from '../app/lib/api/prior-budget-history';
import { loadQualityScores } from '../app/lib/api/quality-scores-loader';
import { buildPolicyEvaluations, type PolicyQualityInput } from '../app/lib/policy-evaluation';

const year = '2026';
const current = loadPolicyEvaluations(year);
const history = priorBudgetHistory(year);
const rows: PolicyQualityInput[] = loadQualityScores(year).items.map(item => ({
  ...item,
  execAmount: item.execAmount ?? 0,
  priorExecutionRate: history.priorExecutionRates[item.pid] ?? null,
  priorUnusedRatio: history.priorUnusedRatios[item.pid] ?? null,
  priorAmountRevision: history.priorAmountRevisions[item.pid],
}));
assert.equal(rows.length, current.size);
for (const row of buildPolicyEvaluations(rows)) {
  const base = current.get(row.pid)!;
  assert.equal(row.overallScore, base.overallScore);
  assert.equal(row.recommendation, base.recommendation);
}

function trial(row: PolicyQualityInput, field: 'designClarity' | 'evidenceReadiness') {
  const raw = row[field];
  if (raw == null || raw + 1 > 10) return null;
  const change = { ...row, [field]: raw + 1 };
  const evaluated = buildPolicyEvaluations(rows.map(input => input === row ? change : input));
  const result = evaluated.find(p => p.pid === row.pid)!;
  return {
    score: result.overallScore,
    recommendation: result.recommendation,
    otherChanges: evaluated.filter(p =>
      p.pid !== row.pid && current.get(p.pid)!.recommendation !== p.recommendation).length,
  };
}

const candidates = rows.filter(row => current.get(row.pid)!.recommendation === '見直し候補');
const results = candidates.map(row => ({
  pid: row.pid,
  score: current.get(row.pid)!.overallScore,
  design: row.designClarity,
  evidence: row.evidenceReadiness,
  designPlusOne: trial(row, 'designClarity'),
  evidencePlusOne: trial(row, 'evidenceReadiness'),
}));
process.stdout.write(JSON.stringify({ year, total: current.size, results }, null, 2) + '\n');
