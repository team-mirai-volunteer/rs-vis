/** node --import tsx tools/audit-quality-zero.ts [--details]
 * 実績年度の評価一覧を再現し、金額はゼロ補完前の値で集計する。 */
import { loadQualityScores } from '../app/lib/api/quality-scores-loader';
import { priorBudgetHistory } from '../app/lib/api/prior-budget-history';
import { buildPolicyEvaluations } from '../app/lib/policy-evaluation';
import { reportedAmount } from '../app/lib/quality-amounts';
import { parseOptionalAmount, readShiftJISCSV } from '../scripts/csv-reader';

// 評価JSONを作る前のRS 2-1で、対象年度の行なし・空欄・明示的な0を区別する。
function sourceAmounts(year: string) {
  const amounts = new Map<string, Set<string>>();
  const hasBudget = new Set<string>();
  for (const row of readShiftJISCSV(`data/year_${year}/2-1_RS_${year}_予算・執行_サマリ.csv`)) {
    if (row['予算年度'] !== String(Number(year) - 1)) continue;
    const pid = row['予算事業ID'];
    if (row['計(歳出予算現額合計)'].trim()) hasBudget.add(pid);
    const values = amounts.get(pid) ?? new Set<string>();
    const raw = row['執行額(合計)'].trim();
    if (raw) values.add(raw);
    amounts.set(pid, values);
  }
  return (pid: string) => {
    const values = amounts.get(pid);
    const value = values?.size === 1 ? parseOptionalAmount([...values][0]) : null;
    const status = !values ? '対象年度の行なし' : !values.size ? '合計欄空白'
      : values.size > 1 ? '合計欄に複数値' : value === null ? '数値以外' : state(value);
    return { sourceExecution: status, sourceAmount: value, sourceHasBudget: hasBudget.has(pid) };
  };
}

const axes = ['designClarityScore', 'evidenceScore', 'executionTransparency', 'proportionalityScore', 'necessityScore'] as const;
function state(value: number | null | undefined) {
  if (value == null) return '欠損';
  if (value === 0) return 'ゼロ';
  return Number.isFinite(value) && value > 0 ? '正' : 'その他';
}

function audit(sheetYear: '2025' | '2026') {
  const { items } = loadQualityScores(sheetYear);
  const sourceState = sourceAmounts(sheetYear);
  const history = priorBudgetHistory(sheetYear);
  const prior = new Map(loadQualityScores(sheetYear === '2026' ? '2025' : '2024').items.map(i => [i.pid, i]));
  const evaluations = buildPolicyEvaluations(items.map(i => ({
    ...i, execAmount: i.execAmount ?? 0,
    priorExecutionRate: history.priorExecutionRates[i.pid] ?? null,
    priorUnusedRatio: history.priorUnusedRatios[i.pid] ?? null,
  })));
  const byPid = new Map(items.map(i => [i.pid, i]));
  const rows = evaluations.map(p => {
    const item = byPid.get(p.pid)!;
    const budget = reportedAmount(item, 'budgetAmount');
    const execution = reportedAmount(item, 'execAmount');
    const previous = prior.get(p.pid);
    return {
      pid: p.pid, name: item.name, ministry: item.ministry,
      budget, execution, priorExecution: previous ? reportedAmount(previous, 'execAmount') : null,
      budgetState: state(budget), executionState: state(execution),
      scoringExecution: item.execAmount,
      ...sourceState(p.pid),
      score: p.overallScore, reason: p.recommendationReason,
      scores: Object.fromEntries(axes.map(key => [key, p[key]])),
      excluded: axes.filter(key => p[key] == null),
    };
  });
  const ranked = rows.filter(r => r.score != null).sort((a, b) => a.score! - b.score!);
  const bottom = ranked.slice(0, 100);
  const threshold = bottom.at(-1)?.score ?? null;
  const withTies = ranked.filter(r => threshold !== null && r.score! <= threshold);
  function summarize(group: typeof rows) {
    const distribution: Record<string, number> = {};
    for (const r of group) {
      const key = '予算' + r.budgetState + '・執行' + r.executionState;
      distribution[key] = (distribution[key] ?? 0) + 1;
    }
    const zero = group.filter(r => r.execution === 0);
    const scoringZero = group.filter(r => r.scoringExecution === 0);
    const sourceAmongScoringZero: Record<string, number> = {};
    for (const r of scoringZero) sourceAmongScoringZero[r.sourceExecution] = (sourceAmongScoringZero[r.sourceExecution] ?? 0) + 1;
    return {
      count: group.length, distribution, executionZero: zero.length, scoringZero: scoringZero.length, sourceAmongScoringZero,
      excludedAmongZero: Object.fromEntries(axes.map(key => [key, zero.filter(r => r.excluded.includes(key)).length])),
    };
  }
  return {
    fiscalYear: Number(sheetYear) - 1, sheetYear, threshold,
    all: summarize(rows), unscored: rows.length - ranked.length,
    bottom100: summarize(bottom), includingTies: summarize(withTies),
    positiveSourceButZero: rows.filter(r => r.scoringExecution === 0 && r.sourceExecution === '正')
      .map(({ pid, name, sourceAmount, sourceHasBudget, score }) => ({ pid, name, sourceAmount, sourceHasBudget, score })),
    ...(process.argv.includes('--details') ? { details: rows } : {}),
  };
}

console.log(JSON.stringify([audit('2025'), audit('2026')], null, 2));
