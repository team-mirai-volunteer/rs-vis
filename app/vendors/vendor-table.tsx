'use client';

import { useId, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import { CORPORATE_KIND_LABELS } from '@/app/lib/recipient-profile';
import {
  avgMultiBidRate, avgSingleBidRate, fromVendorRow, mainVendorMinistry, nonCompetitiveShare, singleBidRatio,
  VENDOR_COLUMN_DESCRIPTIONS, VENDOR_SIGNAL_SHORT, vendorSignals, vendorSignalTitle, type VendorSignal, type VendorSortKey,
} from '@/app/lib/vendors';
import { contractColumns, grantColumn, PAYMENT_KINDS, type VendorFilter } from '@/app/lib/vendor-filter';
import type { Vendor } from '@/types/vendors';
import type { VendorResults } from '@/types/vendor-payments';

export const yen = (v: number) => (v > 0 ? formatBudgetFromYen(v) : '—');
export const recordedYen = (amount: number, count: number) => count ? formatBudgetFromYen(amount) : '—';
export const contractYen = (y: Vendor['total']) => recordedYen(y.contractAmount, y.contractCount);
export const grantYen = (y: Vendor['total']) => recordedYen(y.directGrantAmount, y.directGrantCount);
export const pct = (v: number | null, digits = 0) => (v === null ? '—' : `${v.toFixed(digits)}%`);

export function VendorTable({ filter, rows, onSelect, onSort }: {
  filter: VendorFilter; rows: VendorResults['rows']; onSelect: (key: string) => void; onSort: (key: VendorSortKey) => void;
}) {
  const contracts = contractColumns(filter);
  const grants = grantColumn(filter);
  const direct = filter.route === 'direct' && !['grant', 'contract'].includes(filter.payment);
  const repeat = contracts && !filter.fiscalYear;
  const columns: [string, VendorSortKey | null, string][] = [['事業者・法人番号・主な府省', 'name', 'name']];
  if (contracts) columns.push(['契約額', 'contractAmount', 'contractAmount']);
  if (grants) columns.push(['補助金・交付金（直接）', 'directGrantAmount', 'directGrantAmount']);
  if (direct) columns.push(['直接支出額', 'amount', 'amount']);
  columns.push(['明細', 'count', 'count']);
  if (contracts) columns.push(['1者応札（金額・率）', 'singleAmount', 'single'], ['落札率 1者（複数）', 'bidRate', 'bidRate'],
    ['競争なし随契', 'soleAmount', 'sole'], ['競争を経ない割合', 'nonCompetitive', 'nonCompetitive']);
  columns.push(['事業・府省', 'projects', 'projects']);
  if (repeat) columns.push(['1者複数年', 'repeatSingle', 'repeat']);
  if (contracts) columns.push(['論点', null, 'signals']);
  return <table aria-label="事業者一覧" className={`w-full text-xs ${contracts ? 'min-w-[1050px]' : 'min-w-[500px]'}`}>
    <thead className="sticky top-0 z-10 bg-mirai-surface text-mirai-text-muted">
      <tr>{columns.map(([label, key, desc]) =>
        <th key={label} aria-describedby={`vendors-col-${desc}`}
          aria-sort={filter.sort === key ? (filter.desc ? 'descending' : 'ascending') : undefined}
          className={`group relative whitespace-nowrap px-2 py-2 font-bold ${key && key !== 'name' ? 'text-right' : 'text-left'} ${key === 'contractAmount' || key === 'directGrantAmount' || key === 'amount' || key === 'count' ? 'max-sm:hidden' : ''}`}>
          {key ? <button type="button" className="w-full text-inherit [text-align:inherit] hover:text-mirai-text"
            onClick={() => onSort(key)}>
            {label}{filter.sort === key && <span aria-hidden>{filter.desc ? ' ▼' : ' ▲'}</span>}
          </button> : label}
          {/* ネイティブの title は幅を絞れず横に長くなるため、幅を固定した吹き出しにする */}
          <span id={`vendors-col-${desc}`} role="tooltip"
            className={`pointer-events-none invisible absolute top-full z-20 mt-1 w-60 whitespace-normal rounded-lg border border-mirai-border bg-card p-2 text-left font-normal leading-relaxed text-mirai-text-secondary opacity-0 shadow-soft transition-opacity group-hover:visible group-hover:opacity-100 ${desc === 'name' ? 'left-0' : 'right-0'}`}>
            {VENDOR_COLUMN_DESCRIPTIONS[desc]}</span></th>)}</tr>
    </thead>
    <tbody className="divide-y divide-border">
      {rows.map(r => {
        const v = fromVendorRow(r);
        const t = v.total, main = mainVendorMinistry(v, filter.funding);
        const signals = vendorSignals(v);
        const selected = filter.vendor === v.key;
        return <tr key={v.key} data-vendor={v.key} aria-selected={selected} onClick={() => onSelect(v.key)}
          className={`scroll-mt-9 cursor-pointer hover:bg-mirai-surface-teal/60 ${selected ? 'bg-mirai-surface-teal/60' : ''}`}>
          <td className="max-w-[min(265px,calc(100vw-48px))] px-2 py-1.5 min-[1700px]:max-w-[340px]">
            <button type="button" title={v.name} className="block w-full truncate text-left font-medium hover:text-primary-accent hover:underline">{v.name}</button>
            <div className="truncate text-[11px] text-mirai-text-muted">{v.corporateNumber ? <span className="tabular-nums">{v.corporateNumber}</span> : '法人番号なし'}{r.npo ? ` · NPO法人 ${r.prefecture ?? ''}` : v.kind && ` · ${CORPORATE_KIND_LABELS[v.kind]?.split('（')[0] ?? ''}`}{main && ` · ${main}`}</div>
            <div className="mt-0.5 flex flex-wrap gap-x-2 tabular-nums sm:hidden">
              <span>明細 {t.count.toLocaleString()}件</span>
              {t.contractCount > 0 && <span>契約 {contractYen(t)}</span>}
              {t.directGrantCount > 0 && <span>補助金・交付金 {grantYen(t)}</span>}
              {direct && <span>直接支出 {recordedYen(t.amount, t.count)}</span>}
            </div>
            {(!contracts || (!t.contractCount && !t.directGrantCount)) &&
              <div className="mt-0.5 text-[11px] text-mirai-text-secondary">{r.kinds.map(k => PAYMENT_KINDS[k]).join('・')}</div>}
          </td>
          {contracts && <td className="max-sm:hidden whitespace-nowrap px-2 py-1.5 text-right tabular-nums">{contractYen(t)}</td>}
          {grants && <td className="max-sm:hidden whitespace-nowrap px-2 py-1.5 text-right tabular-nums">{grantYen(t)}</td>}
          {direct && <td className="max-sm:hidden whitespace-nowrap px-2 py-1.5 text-right tabular-nums">{recordedYen(t.amount, t.count)}</td>}
          <td className="max-sm:hidden whitespace-nowrap px-2 py-1.5 text-right tabular-nums">{t.count.toLocaleString()}件</td>
          {contracts && <>
            <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">{recordedYen(t.singleAmount, t.singleCount)}<span className="ml-1 text-mirai-text-muted">{t.competitiveWithApplicants > 0 ? `${pct(singleBidRatio(t))}（${t.singleCount}/${t.competitiveWithApplicants}）` : ''}</span></td>
            <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-mirai-text-subtle">{pct(avgSingleBidRate(t), 1)}{t.multiBidRateN > 0 && <span className="text-mirai-text-muted">（{pct(avgMultiBidRate(t), 1)}）</span>}</td>
            <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-mirai-text-subtle">{yen(t.soleAmount)}</td>
            <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">{pct(nonCompetitiveShare(t))}</td>
          </>}
          <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-mirai-text-subtle">{t.projects}事業・{t.ministries}府省</td>
          {repeat && <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">{v.repeatSingleCount > 0 ? `${v.repeatSingleCount}事業` : '—'}</td>}
          {contracts && <td className="px-2 py-1.5"><div className="flex min-w-[8rem] flex-wrap gap-1">{signals.map(s => <SignalBadge key={s} signal={s}
            className="whitespace-nowrap rounded-md bg-status-warn-bg px-1 py-0.5 text-[10px] font-bold text-status-warn-fg">{VENDOR_SIGNAL_SHORT[s]}</SignalBadge>)}</div></td>}
        </tr>;
      })}
    </tbody>
  </table>;
}

/**
 * 論点のラベル。説明が長く、ネイティブの title だと横一行に伸びるため、幅を固定した吹き出しをポインタの右下に出す
 * （表はスクロール領域の中にあるので、absolute だと端で切れる）。
 */
export function SignalBadge({ signal, className, children }: { signal: VendorSignal; className: string; children: ReactNode }) {
  const id = useId();
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const move = (e: MouseEvent<HTMLElement>) => setPointer({ x: e.clientX, y: e.clientY });
  const hide = () => setPointer(null);
  return <>
    <span aria-describedby={pointer ? id : undefined} onMouseEnter={move} onMouseMove={move} onMouseLeave={hide}
      className={`cursor-help ${className}`}>{children}</span>
    {pointer && createPortal(<div id={id} role="tooltip"
      className="pointer-events-none fixed z-[100] w-[32rem] max-w-[calc(100vw-16px)] rounded-lg border border-mirai-border bg-card p-2 text-[11px] font-normal leading-relaxed text-mirai-text-secondary shadow-soft"
      style={{ left: `clamp(8px, ${pointer.x + 12}px, calc(100vw - 32rem - 8px))`, top: `min(${pointer.y + 16}px, calc(100vh - 6rem))` }}>
      {vendorSignalTitle(signal)}</div>, document.body)}
  </>;
}
