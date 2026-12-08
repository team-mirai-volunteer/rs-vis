/** 概算要求の項一覧の絞り込み・合計（画面から使う純粋関数） */
import type { RequestKouRow } from '@/types/budget-request-kou';

export type RequestKouChange = 'any' | 'up10' | 'up50' | 'down10' | 'down50' | 'new' | 'ended';
export const REQUEST_KOU_CHANGE_LABELS: Record<RequestKouChange, string> = {
  any: '指定なし', up10: '+10%以上', up50: '+50%以上', down10: '−10%以下', down50: '−50%以下', new: '新規（前年度予算なし）', ended: '前年度限り（要求0円）',
};

export interface RequestKouFilterState {
  ministry: string[];
  account: string[];
  organization: string[];
  query: string;
  regex: boolean;
  change: RequestKouChange;
  rsOnly: boolean;
  excludeTransfer: boolean;
}

export const EMPTY_REQUEST_KOU_FILTERS: RequestKouFilterState = {
  ministry: [], account: [], organization: [], query: '', regex: false, change: 'any', rsOnly: false, excludeTransfer: false,
};

export function activeRequestKouFilterCount(state: RequestKouFilterState): number {
  return [state.ministry.length, state.account.length, state.organization.length, state.query, state.change !== 'any', state.rsOnly, state.excludeTransfer].filter(Boolean).length;
}

/** 増減率。前年度が 0・空欄なら null */
export function requestChangeRate(row: Pick<RequestKouRow, 'requestYen' | 'previousYen'>): number | null {
  if (row.requestYen === null || !row.previousYen) return null;
  return (row.requestYen - row.previousYen) / row.previousYen;
}

function matchesChange(row: RequestKouRow, change: RequestKouChange): boolean {
  if (change === 'any') return true;
  if (change === 'new') return row.pattern === 'new';
  if (change === 'ended') return row.pattern === 'ended';
  const rate = requestChangeRate(row);
  if (rate === null) return false;
  return { up10: rate >= 0.1, up50: rate >= 0.5, down10: rate <= -0.1, down50: rate <= -0.5 }[change];
}

export const accountLabel = (row: Pick<RequestKouRow, 'account'>) => row.account ?? '会計未特定';
export const organizationLabel = (row: Pick<RequestKouRow, 'organization' | 'account'>) => row.organization ?? (row.account && row.account !== '一般会計' ? '（勘定なし）' : '—');

export function filterRequestKouRows(rows: RequestKouRow[], state: RequestKouFilterState, matchText: (haystack: string, needle: string, regex: boolean) => boolean): RequestKouRow[] {
  return rows.filter(row =>
    (!state.ministry.length || row.ministries.some(ministry => state.ministry.includes(ministry))) &&
    (!state.account.length || state.account.includes(accountLabel(row))) &&
    (!state.organization.length || state.organization.includes(organizationLabel(row))) &&
    (!state.query || matchText(`${row.kouName} ${row.organization ?? ''} ${row.ministries.join(' ')}`, state.query, state.regex)) &&
    matchesChange(row, state.change) &&
    (!state.rsOnly || row.rsProjectCount > 0) &&
    (!state.excludeTransfer || !row.transfer));
}

/**
 * 絞り込んだ項の合計。会計をまたぐと会計間の繰入が二重に入るので、会計が 1 つに絞れているときだけ返す
 */
export function requestKouTotal(rows: RequestKouRow[]): { requestYen: number; previousYen: number } | null {
  // 会計が分からない行は、別々の特会かもしれないので合計しない
  if (!rows.length || !rows[0].account || new Set(rows.map(accountLabel)).size !== 1) return null;
  return { requestYen: rows.reduce((sum, row) => sum + (row.requestYen ?? 0), 0), previousYen: rows.reduce((sum, row) => sum + (row.previousYen ?? 0), 0) };
}
