import type { ProjectBudgetAmounts } from '@/types/project-budget-history';

/** 個別事業の推移と年度別の集計で共用する。繰越しの方向と対象年度を明記する。 */
export const BUDGET_AMOUNT_FIELDS = {
  initialBudget: 'その年度の当初予算。',
  supplementaryBudget: 'その年度の補正予算による増減額。減額補正はマイナス。',
  carryoverFromPrevious: '前年度からこの年度に繰り越された額。元の予算の成立年度や当初・補正の別は特定できません。',
  reserveFund: 'その年度の予備費等による増減額。',
  totalBudget: '歳出予算現額。当初予算＋補正予算＋前年度からの繰越し＋予備費等。原票の合計欄を使用します。',
  executedAmount: 'その年度の執行額。未確定の年度は null。',
  carryoverToNext: 'この年度から翌年度への繰越額。歳出予算現額には加算しません。列がない年版や未確定の年度は null。',
} satisfies Record<keyof ProjectBudgetAmounts, string>;

export const BUDGET_AMOUNT_KEYS = Object.keys(BUDGET_AMOUNT_FIELDS) as (keyof ProjectBudgetAmounts)[];
