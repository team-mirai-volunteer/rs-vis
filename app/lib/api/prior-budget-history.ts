import { loadQualityScores } from './quality-scores-loader';
import { SUPPORTED_YEARS, type SupportedYear } from '@/types/rs-year';
import type { AmountRevision } from '@/app/lib/quality-amounts';

/** Keep execution and unused ratios separate, without rounding before classification. */
export function priorBudgetHistory(year: string) {
  const priorYear = String(Number(year) - 1);
  const priorExecutionRates: Record<string, number> = {};
  const priorUnusedRatios: Record<string, number> = {};
  const priorAmountRevisions: Record<string, AmountRevision> = {};
  if (!(SUPPORTED_YEARS as readonly string[]).includes(priorYear)) return { priorYear: null, priorExecutionRates, priorUnusedRatios, priorAmountRevisions };
  for (const row of loadQualityScores(priorYear as SupportedYear).items) {
    if (row.amountRevision) priorAmountRevisions[row.pid] = row.amountRevision;
    if (!(row.budgetAmount > 0 && row.execAmount != null && row.execAmount > 0)) continue;
    priorExecutionRates[row.pid] = row.execAmount / row.budgetAmount;
    if (row.carryoverToNext != null && Number.isFinite(row.carryoverToNext) && row.carryoverToNext >= 0)
      priorUnusedRatios[row.pid] = Math.max(0, row.budgetAmount - row.execAmount - row.carryoverToNext) / row.budgetAmount;
  }
  return { priorYear, priorExecutionRates, priorUnusedRatios, priorAmountRevisions };
}
