import { comparisonEdition } from './project-budget-comparison';
import type { ProjectBudgetHistoryResponse } from '@/types/project-budget-history';

/** 評価計算で0に補完した金額を、表示・金額条件では原票の状態に戻す。 */
export type AmountStatus = 'reported' | 'blank' | 'no-row' | 'unverified';
/** RS 5-1・5-2 の照合で、直接支出と執行額の比較に確認が必要な場合だけ付ける。 */
export type SpendingCheck = 'no-direct-route' | 'no-direct-amount' | 'matches-next-level';
export const SPENDING_CHECK_NOTES: Record<SpendingCheck, string> = {
  'no-direct-route': '資金の流れに、担当組織からの直接支出を示す行がありません。直接の支出先と金額を確認できないため、執行額との比較を保留しています。',
  'no-direct-amount': '担当組織から直接受け取った支出先の合計額が未記載です。その先の支出を加えると重複する可能性があるため、執行額との比較を保留しています。',
  'matches-next-level': '執行額は、直接の支出先から次の支出先への合計額と一致します。集計の範囲に違いがある可能性があるため、直接支出との比較を保留しています。',
};

export type QualityAmounts = {
  budgetAmount: number;
  execAmount: number | null;
  budgetAmountStatus?: AmountStatus;
  execAmountStatus?: AmountStatus;
  spendTotal?: number;
  spendNetTotal?: number;
  spendTotalStatus?: AmountStatus;
  spendNetTotalStatus?: AmountStatus | 'no-route';
  spendingCheck?: SpendingCheck;
  /** 支出先明細なし・執行ありの場合に RS 5-2 の国の間接経費を別記。 */
  indirectExpenses?: number;
  /** 要求年度で執行透明性の判定にだけ参照する実績年度の執行額。 */
  transparencyExecution?: number | null;
  requestAmountMissing?: boolean;
  /** 要求年度の2-1の記載状態。実績の budgetAmountStatus とは分ける。 */
  requestAmountStatus?: AmountStatus;
};

export type QualityAmountKey = 'budgetAmount' | 'execAmount' | 'spendTotal' | 'spendNetTotal';
export function reportedAmount(item: QualityAmounts, key: QualityAmountKey): number | null {
  if (key === 'budgetAmount' && item.requestAmountMissing) return null;
  const status = item[`${key}Status` as const];
  return status && status !== 'reported' ? null : item[key] ?? null;
}

/** ツール等に渡す金額では、原票にない値を null で表す。 */
export function reportedAmounts(item: QualityAmounts) {
  return { budgetAmount: reportedAmount(item, 'budgetAmount'), execAmount: reportedAmount(item, 'execAmount') };
}

/** 一括取得と単一ID取得で、AIに渡す金額の欠損の扱いを統一する。 */
export function reportedScoreAmounts(item: QualityAmounts) {
  return {
    ...reportedAmounts(item),
    spendTotal: reportedAmount(item, 'spendTotal'),
    spendNetTotal: reportedAmount(item, 'spendNetTotal'),
  };
}

type EditionAmounts = { sheetYear: number; budget: number | null; execution: number | null };
export type AmountRevision = { fiscalYear: number; original: EditionAmounts; comparison: EditionAmounts };

/** 当初予算との比較はしない。率を示すときも、分子と分母は同じ版の合計欄を使う。 */
export function amountRevision(item: QualityAmounts, sheetYear: number, history: ProjectBudgetHistoryResponse): AmountRevision | undefined {
  const fiscalYear = sheetYear - 1;
  const edition = comparisonEdition(history, fiscalYear);
  if (edition.sheetYear <= sheetYear) return;
  const point = edition.points.find(p => p.fiscalYear === fiscalYear);
  if (!point) return;
  const original = { sheetYear, budget: reportedAmount(item, 'budgetAmount'), execution: reportedAmount(item, 'execAmount') };
  const comparison = { sheetYear: edition.sheetYear, budget: point.totalBudget, execution: point.executedAmount };
  if (original.budget === comparison.budget && original.execution === comparison.execution) return;
  return { fiscalYear, original, comparison };
}

export const AMOUNT_FILTERS = {
  all: '記載状況すべて',
  budgetBlank: '予算の合計欄が空欄',
  executionBlank: '執行の合計欄が空欄',
  noRow: '対象年度の行なし',
  requestBlank: '要求額の記載なし',
  requestPositive: '要求額が0円超',
  requestZero: '要求額が0円と明記',
  requestEmpty: '要求欄が空欄',
  requestNoRow: '前年度の行なし',
} as const;
export type AmountFilter = keyof typeof AMOUNT_FILTERS;

export function amountFilterOptions(request: boolean): AmountFilter[] {
  return request
    ? ['all', 'requestPositive', 'requestZero', 'requestBlank', 'requestEmpty', 'requestNoRow']
    : ['all', 'budgetBlank', 'executionBlank', 'noRow'];
}

export function matchesAmountStatus(item: QualityAmounts, filter: AmountFilter): boolean {
  switch (filter) {
    case 'budgetBlank': return item.budgetAmountStatus === 'blank';
    case 'executionBlank': return item.execAmountStatus === 'blank';
    case 'noRow': return item.budgetAmountStatus === 'no-row';
    case 'requestBlank': return item.requestAmountMissing === true;
    case 'requestPositive': return item.requestAmountStatus === 'reported' && item.budgetAmount > 0;
    case 'requestZero': return item.requestAmountStatus === 'reported' && item.budgetAmount === 0;
    case 'requestEmpty': return item.requestAmountStatus === 'blank';
    case 'requestNoRow': return item.requestAmountStatus === 'no-row';
    case 'all': return true;
  }
}
