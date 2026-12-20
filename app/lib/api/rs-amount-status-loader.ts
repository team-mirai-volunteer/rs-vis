import type { AmountStatus, SpendingCheck } from '../quality-amounts';
import type { RsAmountStatus } from '../rs-amount-status';
import { readDataJson } from './data-file';

interface AmountStatusIndex extends RsAmountStatus {
  spendTotal: Record<string, AmountStatus>;
  spendNetTotal: Record<string, AmountStatus | 'no-route'>;
  spendingCheck: Record<string, SpendingCheck>;
  indirectExpenses?: Record<string, number>;
}

const cache = new Map<string, AmountStatusIndex>();

export function loadRsAmountStatus(year: string): AmountStatusIndex {
  const cached = cache.get(year);
  if (cached) return cached;
  const data = readDataJson<AmountStatusIndex>(
    `rs${year}-quality-amount-status.json`,
    `python scripts/rs_budget_totals.py --year ${year} を実行してください。`,
  );
  cache.set(year, data);
  return data;
}
