'use client';

/**
 * 概算要求の項一覧の表。並べ替え・行選択を持つ（詳細は右のパネル）。
 * 見た目は /mof-kou の項一覧（KouTable）に揃える。
 */
import { Fragment, type CSSProperties } from 'react';
import { cn } from '@/lib/utils';
import { TrendSparkline } from './RequestKouTrend';
import { getAccountBadgeStyle, classifyAccountCategory } from '@/app/lib/account-badge';
import { Badge } from '@/client/components/mof-kou/Badge';
import { formatYen } from '@/client/components/mof-jikou/format';
import { organizationLabel, requestChangeRate } from '@/app/lib/budget-request-kou-filter';
import type { RequestKouRow } from '@/types/budget-request-kou';

export type RequestKouSortKey = 'ministry' | 'account' | 'organization' | 'kou' | 'previous' | 'request' | 'diff' | 'rate' | 'trend' | 'jikou' | 'moku' | 'rs';
export type SortDir = 'asc' | 'desc';

/** wide: スマホ幅（sm 未満）では隠し、項の下の小さな行に出す */
interface Column { key: RequestKouSortKey; label: string; width: number; numeric?: boolean; title?: string; wide?: boolean }

/** スマホ幅での項の列の幅（左に固定する） */
const KOU_WIDTH_MOBILE = 168;
export const REQUEST_KOU_COLUMNS: Column[] = [
  { key: 'ministry', label: '府省', width: 112, wide: true },
  { key: 'account', label: '会計', width: 52, wide: true },
  { key: 'organization', label: '組織／勘定', width: 150, wide: true },
  { key: 'kou', label: '項', width: 260 },
  { key: 'previous', label: '前年度予算', width: 104, numeric: true, title: '前年度の当初予算額（要求書に記載の前年度予算額）' },
  { key: 'request', label: '要求額', width: 104, numeric: true, title: '概算要求額' },
  { key: 'diff', label: '増減', width: 100, numeric: true },
  { key: 'rate', label: '増減率', width: 132, numeric: true },
  { key: 'trend', label: '推移', width: 76, numeric: true, title: '過年度からの概算要求額の推移（並べ替えは、たどれた最も古い年度からの伸び率）' },
  { key: 'jikou', label: '事項', width: 52, numeric: true, title: '項の下の事項（目的別の内訳）の数' },
  { key: 'moku', label: '目', width: 48, numeric: true, title: '項の下の目（性質別の内訳）の数' },
  { key: 'rs', label: 'RS事業', width: 64, numeric: true, title: 'この項の目と歳出予算項目が一致した行政事業レビューの事業数' },
];

export function sortValue(row: RequestKouRow, key: RequestKouSortKey): string | number | null {
  switch (key) {
    case 'ministry': return row.ministries.join('・');
    case 'account': return row.account ?? '';
    case 'organization': return organizationLabel(row);
    case 'kou': return row.kouName;
    case 'previous': return row.previousYen;
    case 'request': return row.requestYen;
    case 'diff': return row.requestYen === null || row.previousYen === null ? null : row.requestYen - row.previousYen;
    case 'rate': return requestChangeRate(row);
    case 'trend': return trendGrowth(row.trend);
    case 'jikou': return row.jikouCount;
    case 'moku': return row.mokuCount;
    case 'rs': return row.rsProjectCount;
  }
}

/** たどれた最も古い年度の要求額から当年度までの伸び率。2 年度以上無ければ null */
export function trendGrowth(trend: (number | null)[]): number | null {
  const first = trend.find(value => value !== null), last = trend.at(-1);
  const known = trend.filter(value => value !== null).length;
  return known >= 2 && first && last !== null && last !== undefined ? last / first - 1 : null;
}

export function sortRequestKouRows(rows: RequestKouRow[], key: RequestKouSortKey, dir: SortDir): RequestKouRow[] {
  const factor = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = sortValue(a, key), vb = sortValue(b, key);
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * factor;
    return String(va).localeCompare(String(vb), 'ja') * factor;
  });
}

export function signedYen(value: number | null): string {
  if (value === null) return '—';
  if (value === 0) return '±0';
  return `${value > 0 ? '+' : '−'}${formatYen(Math.abs(value))}`;
}

export function rateText(rate: number | null): string {
  if (rate === null) return '—';
  return `${rate > 0 ? '+' : rate < 0 ? '−' : '±'}${Math.abs(rate * 100).toFixed(1)}%`;
}

export function changeClass(value: number | null): string {
  if (value === null || value === 0) return 'text-mirai-text-muted';
  return value > 0 ? 'text-status-good' : 'text-destructive';
}

export function AccountChip({ account }: { account: string | null }) {
  const style = getAccountBadgeStyle(classifyAccountCategory(account));
  return style ? <span title={account ?? undefined}><Badge label={style.label} background={style.background} /></span> : <span className="text-mirai-text-muted">—</span>;
}

/** 増減率の小さな横棒（±100% で振り切る）。数字と並べて大小を一目で比べられるようにする */
function RateBar({ rate }: { rate: number | null }) {
  if (rate === null) return null;
  const width = Math.min(1, Math.abs(rate)) * 100;
  return (
    <span aria-hidden="true" className="relative inline-block h-1.5 w-12 shrink-0 rounded-full bg-mirai-surface">
      <span className="absolute inset-y-0 left-1/2 w-px bg-mirai-border" />
      <span className={cn('absolute inset-y-0 rounded-full', rate >= 0 ? 'left-1/2 bg-status-good' : 'right-1/2 bg-destructive')} style={{ width: `${width / 2}%` }} />
    </span>
  );
}

export function RequestKouTable({ rows, years = [], sortKey, sortDir, onSort, selectedId, onSelect }: {
  rows: RequestKouRow[];
  /** row.trend の年度 */
  years?: number[];
  sortKey: RequestKouSortKey;
  sortDir: SortDir;
  onSort: (key: RequestKouSortKey) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (!rows.length) return <p className="p-6 text-sm text-mirai-text-muted">条件に合う項がありません。絞り込みを緩めてください。</p>;
  const width = REQUEST_KOU_COLUMNS.reduce((sum, column) => sum + column.width, 0);
  const mobileWidth = REQUEST_KOU_COLUMNS.reduce((sum, column) => sum + (column.wide ? 0 : column.key === 'kou' ? KOU_WIDTH_MOBILE : column.width), 0);
  return (
    <table className="w-full table-fixed border-collapse text-xs max-sm:min-w-[var(--table-w-mobile)] sm:min-w-[var(--table-w)]"
      style={{ '--table-w': `${width}px`, '--table-w-mobile': `${mobileWidth}px`, '--kou-w-mobile': `${KOU_WIDTH_MOBILE}px` } as CSSProperties}>
      <colgroup>{REQUEST_KOU_COLUMNS.map(column => (
        <col key={column.key} style={{ width: column.width }}
          className={cn(column.wide && 'max-sm:hidden', column.key === 'kou' && 'max-sm:!w-[var(--kou-w-mobile)]')} />
      ))}</colgroup>
      <thead className="sticky top-0 z-10 bg-mirai-surface text-left text-[11px] font-bold text-mirai-text-subtle">
        <tr>
          {REQUEST_KOU_COLUMNS.map(column => {
            const active = column.key === sortKey;
            return (
              <th key={column.key} scope="col" aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                className={cn('p-0', column.wide && 'max-sm:hidden', column.key === 'kou' && 'max-sm:sticky max-sm:left-0 max-sm:z-[1] max-sm:bg-mirai-surface')}>
                <button type="button" title={column.title} onClick={() => onSort(column.key)}
                  className={cn('flex w-full items-center gap-0.5 px-2 py-2 hover:bg-mirai-surface-light focus-visible:outline-primary', column.numeric ? 'justify-end' : 'justify-start', active && 'text-primary-accent')}>
                  <span className="truncate">{column.label}</span>
                  <span className="w-2 text-[9px]">{active ? (sortDir === 'asc' ? '▲' : '▼') : ''}</span>
                </button>
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {rows.map(row => {
          const diff = row.requestYen === null || row.previousYen === null ? null : row.requestYen - row.previousYen;
          const rate = requestChangeRate(row);
          const selected = row.id === selectedId;
          return (
            <tr key={row.id} onClick={() => onSelect(row.id)}
              className={cn('cursor-pointer border-t border-border text-mirai-text-subtle', selected ? 'bg-mirai-surface-teal' : 'hover:bg-mirai-surface-teal/50')}>
              <td className="truncate px-2 py-1.5 max-sm:hidden" title={row.ministries.join('・')}>
                {row.ministries.length > 1 ? <Fragment>{row.ministries[0]}<span className="ml-1 text-[10px] text-mirai-text-muted">他{row.ministries.length - 1}</span></Fragment> : row.ministries[0]}
              </td>
              <td className="px-2 py-1.5 max-sm:hidden"><AccountChip account={row.account} /></td>
              <td className="truncate px-2 py-1.5 max-sm:hidden" title={[row.account, row.organization].filter(Boolean).join(' / ')}>{organizationLabel(row)}</td>
              <td className={cn('px-2 py-1.5 max-sm:sticky max-sm:left-0 max-sm:z-[1] max-sm:shadow-[1px_0_0_rgba(0,0,0,0.08)]', selected ? 'max-sm:bg-mirai-surface-teal' : 'max-sm:bg-white')}>
                <button type="button" aria-current={selected ? 'true' : undefined} onClick={event => { event.stopPropagation(); onSelect(row.id); }} className="flex w-full min-w-0 items-center gap-1 text-left focus-visible:outline-primary">
                  <span className={cn('truncate font-medium', selected ? 'text-primary-accent' : 'text-mirai-text')} title={row.kouName}>{row.kouName}</span>
                  {row.pattern === 'new' && <span className="shrink-0 rounded bg-primary/15 px-1 text-[10px] font-bold text-primary-accent">新規</span>}
                  {row.pattern === 'ended' && <span className="shrink-0 rounded bg-mirai-surface px-1 text-[10px] font-bold text-mirai-text-muted">前年度限り</span>}
                  {row.transfer && <span className="shrink-0 rounded border border-mirai-border px-1 text-[10px] text-mirai-text-muted" title="他の会計への繰入。会計をまたいで足すと二重計上">繰入</span>}
                  {row.itemRequest && <span className="shrink-0 rounded border border-mirai-border px-1 text-[10px] text-mirai-text-muted" title="額を示さない事項要求を含む">事項要求</span>}
                </button>
                <span className="mt-0.5 flex min-w-0 items-center gap-1 text-[10px] text-mirai-text-muted sm:hidden">
                  <AccountChip account={row.account} />
                  <span className="truncate" title={[...row.ministries, organizationLabel(row)].join(' / ')}>{row.ministries[0]}{row.ministries.length > 1 ? ` 他${row.ministries.length - 1}` : ''}・{organizationLabel(row)}</span>
                </span>
              </td>
              <td className="px-2 py-1.5 text-right tabular-nums text-mirai-text-muted">{formatYen(row.previousYen)}</td>
              <td className="px-2 py-1.5 text-right font-semibold tabular-nums text-mirai-text">{formatYen(row.requestYen)}</td>
              <td className={cn('px-2 py-1.5 text-right tabular-nums', changeClass(diff))}>{signedYen(diff)}</td>
              <td className="px-2 py-1.5">
                <span className="flex items-center justify-end gap-1.5">
                  <span className={cn('tabular-nums', changeClass(rate))}>{row.pattern === 'new' ? '新規' : rateText(rate)}</span>
                  <RateBar rate={rate} />
                </span>
              </td>
              <td className="px-2 py-1 text-right" title={row.trend.length ? row.trend.map((value, i) => `${years[i] ?? ''}年度 ${value === null ? '—' : formatYen(value)}`).join(' ／ ') : undefined}><TrendSparkline values={row.trend} /></td>
              <td className="px-2 py-1.5 text-right tabular-nums">{row.jikouCount}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{row.mokuCount}</td>
              <td className={cn('px-2 py-1.5 text-right tabular-nums', row.rsProjectCount ? 'font-semibold text-primary-accent' : 'text-mirai-text-placeholder')}>{row.rsProjectCount || '—'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
