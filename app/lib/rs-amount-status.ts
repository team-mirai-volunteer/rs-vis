import type { GraphData } from '@/types/sankey-svg';
import type { ProjectBudgetHistoryData } from '@/types/project-budget-history';
import type { SubcontractGraph } from '@/types/subcontract';
import type { AmountStatus } from './quality-amounts';

/** RS 2-1 の予算・執行で、数値化した結果が 0 の事業だけを収録する。 */
export interface RsAmountStatus {
  budget: Record<string, AmountStatus>;
  execution: Record<string, AmountStatus>;
}

export interface BrowserAmountStatus extends RsAmountStatus {
  initial: Record<string, AmountStatus>;
  supplementary: Record<string, AmountStatus>;
}

/** 統合図の当初・当初＋補正も同じ年版の 2-1 で照合する。金額本体や所見は複製しない。 */
export function browserAmountStatus(
  { budget, execution }: RsAmountStatus, history: ProjectBudgetHistoryData | null,
): BrowserAmountStatus {
  const initial: Record<string, AmountStatus> = {};
  const supplementary: Record<string, AmountStatus> = {};
  if (history) {
    for (const pid of new Set([...Object.keys(history.projectNames), ...Object.keys(budget)])) {
      const point = history.projects[pid]?.find(p => p.fiscalYear === history.sheetYear - 1);
      if (!point) {
        // 履歴は合計欄がすべて空欄の年度を省略する。2-1 で行の有無を照合済みの状態を使う。
        const state = budget[pid];
        initial[pid] = supplementary[pid] = state === 'blank' || state === 'no-row' ? state : 'unverified';
        continue;
      }
      const a = point.initialBudget;
      const b = point.supplementaryBudget;
      if (a == null || a === 0) initial[pid] = a == null ? 'blank' : 'reported';
      if ((a ?? 0) + (b ?? 0) === 0) supplementary[pid] = a == null && b == null ? 'blank' : 'reported';
    }
  }
  return { budget, execution, initial, supplementary };
}

export function sourceAmountStatus(
  value: number | null, pid: number | string, zeroes: Record<string, AmountStatus>,
): AmountStatus {
  if (value == null) return 'unverified';
  return value === 0 ? zeroes[pid] ?? 'unverified' : 'reported';
}

/** 線幅用の数値は維持し、条件判定・集計で原票の未記載を除けるようにする。 */
export function withSankeyAmountStatus(graph: GraphData, status: RsAmountStatus): GraphData {
  return {
    ...graph,
    nodes: graph.nodes.map(n => n.type === 'project-budget' && n.projectId != null
      ? { ...n, budgetAmountStatus: sourceAmountStatus(n.value, n.projectId, status.budget) }
      : n),
  };
}

export function subcontractAmountStatus(
  { budget, execution, projectId }: Pick<SubcontractGraph, 'budget' | 'execution' | 'projectId'>,
  status: RsAmountStatus,
) {
  return {
    budgetAmountStatus: sourceAmountStatus(budget, projectId, status.budget),
    execAmountStatus: sourceAmountStatus(execution, projectId, status.execution),
  };
}

export function subcontractAmount(
  item: Pick<SubcontractGraph, 'budget' | 'execution' | 'budgetAmountStatus' | 'execAmountStatus'>,
  key: 'budget' | 'execution',
): number | null {
  const status = key === 'budget' ? item.budgetAmountStatus : item.execAmountStatus;
  return item[key] === 0 && status !== 'reported' ? null : item[key];
}
