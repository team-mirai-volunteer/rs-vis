'use client';

import { useRef } from 'react';
import { useDialogFocus } from '@/client/hooks/useDialogFocus';
import { useMediaQuery } from '@/client/hooks/useMediaQuery';
import Link from 'next/link';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { UnifiedRecipientProfile } from '@/client/components/unified-budget/UnifiedRecipientProfile';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import { comparisonYen } from '@/client/lib/formatBudgetChange';
import { unifiedProjectUrlForSheet } from '@/app/lib/unified-budget/links';
import { qualityDetailUrl } from '@/app/lib/quality-detail';
import { CORPORATE_KIND_LABELS } from '@/app/lib/recipient-profile';
import {
  avgMultiBidRate, avgSingleBidRate, fromVendorRow, nonCompetitiveShare, singleBidRatio, VENDOR_SIGNAL_LABELS, vendorSignals,
} from '@/app/lib/vendors';
import { contractColumns, countsOnly, grantColumn, type VendorFilter } from '@/app/lib/vendor-filter';
import type { Vendor, VendorYear } from '@/types/vendors';
import type { VendorResults } from '@/types/vendor-payments';
import { VendorPayments, VendorRegistration } from './payments';
import { SignalBadge, contractYen, grantYen, pct, recordedYen, yen } from './vendor-table';

export function VendorDetail({ selected, filter, total, taxListAsOf, onClose, onSelect, onPage }: {
  selected: NonNullable<VendorResults['selected']>;
  filter: VendorFilter;
  total: number;
  taxListAsOf?: string;
  onClose: () => void;
  onSelect: (key: string) => void;
  onPage: (page: number) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const fullScreen = useMediaQuery('(max-width: 1023px)', true);
  useDialogFocus(panel, onClose, fullScreen);
  const { vendor: v, npo, sameName, prev, next } = selected;
  const t = v.total;
  const signals = vendorSignals(v);
  const onPrev = prev ? () => onSelect(prev) : undefined;
  const onNext = next ? () => onSelect(next) : undefined;
  const period = filter.fiscalYear ? `${filter.fiscalYear}年度` : '全年度';
  const identityOnly = Boolean(npo || filter.fiscalYear || filter.route || filter.payment || filter.ministry || filter.project.trim() || filter.keyword);
  const direct = filter.route === 'direct';
  const separateTotal = direct && !['grant', 'contract'].includes(filter.payment);
  return <aside ref={panel} tabIndex={-1} aria-label={`${v.name} の詳細`}
    className="fixed inset-0 z-50 overflow-y-auto bg-card p-4 text-xs lg:static lg:z-auto lg:min-h-0 lg:w-[400px] lg:shrink-0 min-[1700px]:w-[460px] lg:rounded-xl lg:border lg:border-mirai-border lg:shadow-soft">
    <div className="sticky -top-4 z-10 -mx-1 mb-2 flex items-center gap-1 border-b border-border bg-card px-1 py-2">
      <Button variant="outline" size="xs" onClick={onPrev} disabled={!onPrev} aria-label="前の事業者" className="border-mirai-border"><ChevronUp className="size-3.5" />前</Button>
      <Button variant="outline" size="xs" onClick={onNext} disabled={!onNext} aria-label="次の事業者" className="border-mirai-border"><ChevronDown className="size-3.5" />次</Button>
      <span className="ml-1 tabular-nums text-mirai-text-muted">{selected.index + 1} / {total}</span>
      <span className="ml-auto hidden text-[10px] text-mirai-text-muted lg:inline">↑↓キーでも移れます</span>
      <Button variant="ghost" size="icon-sm" aria-label="選択を解除" onClick={onClose} className="ml-1 lg:ml-2"><X /></Button>
    </div>
    <div className="text-[11px] text-mirai-text-muted">{v.corporateNumber ? <span className="tabular-nums">法人番号 {v.corporateNumber}</span> : '法人番号の記載なし（同名の明細を集計。同じ相手とは限りません）'}{npo ? ' · NPO法人' : v.kind && ` · ${CORPORATE_KIND_LABELS[v.kind] ?? v.kind}`}</div>
    <h2 className="mt-1 text-sm font-bold">{v.name}</h2>
    <VendorRegistration selected={selected} taxListAsOf={taxListAsOf} />
    {!countsOnly(filter) && sameName.length > 0 && <p className="mt-1 rounded-md bg-mirai-surface-light px-2 py-1 text-[11px] text-mirai-text-subtle">
      同じ名前で法人番号の{v.corporateNumber ? '記載がない' : '記載がある'}別の集計があります（この画面の金額には含みません）。
      {sameName.map(r => <Button key={r.key} variant="link" size="xs" onClick={() => onSelect(r.key)} className="h-auto p-0 px-1 text-[11px] text-primary-accent">
        {r.corporateNumber ? `法人番号 ${r.corporateNumber}` : '番号なし'}・契約額 {contractYen(fromVendorRow(r).total)}・直接交付額 {grantYen(fromVendorRow(r).total)}</Button>)}
    </p>}
    {signals.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{signals.map(s => <SignalBadge key={s} signal={s}
      className="rounded-md bg-status-warn-bg px-1.5 py-0.5 text-[10px] font-bold text-status-warn-fg">{VENDOR_SIGNAL_LABELS[s]}</SignalBadge>)}</div>}
    {!countsOnly(filter) && <dl className="mt-3 grid grid-cols-2 gap-2">
      {([...(separateTotal ? [['直接支出額', recordedYen(t.amount, t.count)]] : []),
        ...(contractColumns(filter) ? [[`契約額（${period}）`, contractYen(t)]] : []),
        ...(grantColumn(filter) ? [['補助金・交付金（直接）', grantYen(t)]] : []),
        ...(t.contractCount ? [
          ['1者応札', `${yen(t.singleAmount)}${t.competitiveWithApplicants ? ` · ${pct(singleBidRatio(t))}` : ''}`],
          ['競争なしの随意契約', yen(t.soleAmount)],
          ['1者応札の落札率', `${pct(avgSingleBidRate(t), 1)}${t.multiBidRateN ? `（複数 ${pct(avgMultiBidRate(t), 1)}）` : ''}`],
          ['競争を経ない割合', pct(nonCompetitiveShare(t))],
        ] : [])] as [string, string][])
        .map(([label, value]) => <div key={label} className="rounded-xl bg-mirai-surface px-3 py-2">
          <dt className="text-[11px] text-mirai-text-muted">{label}</dt><dd className="text-sm font-bold tabular-nums text-mirai-text">{value}</dd></div>)}
    </dl>}
    {selected.annualHistory && <VendorHistory years={selected.annualHistory} filter={filter} />}
    <VendorPayments selected={selected} filter={filter} onPage={onPage} />
    <MinistryList title={`補助金・交付金の交付元（直接・${period}）`} ministries={v.grantMinistries} />
    <MinistryList title={`支出元の府省（契約額・${period}）`} ministries={v.ministries} />
    {v.repeatSingle.length > 0 && <>
      <h3 className="mb-1 mt-4 font-bold text-mirai-text-secondary">同じ事業で複数年度に1者応札<span className="ml-1 font-normal text-mirai-text-muted">{v.repeatSingleCount}事業</span></h3>
      <ul className="m-0 list-none space-y-1 p-0">{v.repeatSingle.map(p => <li key={p.pid} className="rounded-lg bg-mirai-surface px-2 py-1.5">
        <div className="flex items-start justify-between gap-2">
          <Link href={qualityDetailUrl(String(p.pid), String(Math.max(...p.sheetYears)))} prefetch={false} className="min-w-0 truncate text-primary underline underline-offset-4 hover:text-primary-accent" title={p.name ?? p.pid}>{p.name ?? `事業 ${p.pid}`}</Link>
          <span className="shrink-0 tabular-nums">{yen(p.amount)}</span>
        </div>
        <div className="text-[10px] text-mirai-text-muted">{p.ministry ?? ''} · {p.sheetYears.map(y => `${y - 1}年度`).join('・')}に1者応札 · <Link prefetch={false} href={unifiedProjectUrlForSheet(p.pid, Math.max(...p.sheetYears))} className="underline underline-offset-2 hover:text-primary-accent">{Math.max(...p.sheetYears) - 1}年度のサンキー図で開く</Link></div>
      </li>)}</ul>
      {v.repeatSingleCount > v.repeatSingle.length && <p className="mt-0.5 text-[10px] text-mirai-text-muted">ほか{v.repeatSingleCount - v.repeatSingle.length}事業</p>}
    </>}
    {v.repeatSoleCount > 0 && <p className="mt-2 text-mirai-text-subtle">競争なしの随意契約が複数年度にある事業は{v.repeatSoleCount}件です。</p>}
    <h3 className="mb-1 mt-4 font-bold text-mirai-text-secondary">支出先としての説明</h3>
    <UnifiedRecipientProfile name={v.name} identityOnly={identityOnly} sheetYear={v.years.at(-1)!.sheetYear} corporateNumber={v.corporateNumber || undefined} scaleFont={px => px} />
  </aside>;
}

function rateChange(delta: number) {
  if (delta === 0) return '0pt';
  const amount = Math.abs(delta) < 0.005 ? '0.01pt未満' : Math.abs(delta).toFixed(2) + 'pt';
  return (delta > 0 ? '+' : '-') + amount;
}

function VendorHistory({ years, filter }: { years: VendorYear[]; filter: VendorFilter }) {
  const contracts = !filter.payment || filter.payment === 'contract';
  const grants = grantColumn(filter);
  const direct = filter.route === 'direct';
  const rows: { label: string; value: (y: VendorYear) => number | null; rate?: boolean }[] = [];
  if (direct && !filter.payment) rows.push({ label: '直接支出額', value: y => y.count ? y.amount : null });
  if (contracts) rows.push({ label: '契約額', value: y => y.contractCount ? y.contractAmount : null });
  if (grants) rows.push({ label: '補助金・交付金', value: y => y.directGrantCount ? y.directGrantAmount : null });
  if (contracts) rows.push({ label: '1者応札率', value: singleBidRatio, rate: true });
  if (!rows.length || years.length < 2) return null;
  const details: [string, (y: VendorYear) => string][] = [];
  if (!filter.fiscalYear) {
    if (contracts) details.push(
      ['うち競争入札', y => recordedYen(y.competitiveAmount, y.competitiveCount)],
      ['うち1者応札', y => recordedYen(y.singleAmount, y.singleCount)],
      ['1者応札の落札率', y => pct(avgSingleBidRate(y), 1)],
      ['競争なし随契', y => recordedYen(y.soleAmount, y.soleCount)],
      ['企画競争・公募', y => recordedYen(y.negotiatedCompetitiveAmount, y.negotiatedCompetitiveCount)],
      ['国庫債務負担行為', y => yen(y.multiYearAmount)],
    );
    details.push(['事業・府省', y => y.count ? `${y.projects}・${y.ministries}` : '—']);
  }
  return <section className="mt-4" aria-label="年度比較">
    <h3 className="mb-1 font-bold text-mirai-text-secondary">年度比較</h3>
    <table className="w-full table-fixed text-[11px] leading-snug tabular-nums" aria-label="同じ条件での年度比較">
      <thead><tr>
        <th className="w-[24%] text-left font-normal text-mirai-text-muted">下段は前年差</th>
        {years.map(y => <th key={y.sheetYear} scope="col" aria-current={y.sheetYear - 1 === filter.fiscalYear ? 'true' : undefined}
          className="py-1 text-right font-normal text-mirai-text-muted aria-[current=true]:font-bold aria-[current=true]:text-primary-accent">{y.sheetYear - 1}年度</th>)}
      </tr></thead>
      <tbody className="divide-y divide-border">
        {rows.map(({ label, value, rate }) => <tr key={label}>
          <th scope="row" className="py-1.5 text-left font-normal text-mirai-text-secondary">{label}</th>
          {years.map((y, i) => {
            const current = value(y);
            const prev = i && years[i - 1].sheetYear === y.sheetYear - 1 ? value(years[i - 1]) : null;
            const delta = current !== null && prev !== null ? current - prev : null;
            const title = current === null ? (y.count ? '該当する記載なし' : '該当明細なし') :
              rate ? `${y.singleCount}件／応札者数の記載あり${y.competitiveWithApplicants}件` : current.toLocaleString() + '円';
            return <td key={y.sheetYear} className="break-words py-1.5 pl-0.5 text-right align-top" title={title}>
              <span className="font-medium">{current === null ? '—' : rate ? pct(current, 2) : comparisonYen(current)}</span>
              {delta !== null && <span className="block text-[10px] text-mirai-text-muted"><span className="sr-only">前年差 </span>
                {rate ? rateChange(delta) : comparisonYen(delta, true)}</span>}
            </td>;
          })}
        </tr>)}
        {contracts && <tr><th scope="row" className="py-1 text-left font-normal text-mirai-text-muted">1者／記載あり</th>
          {years.map(y => <td key={y.sheetYear} className="py-1 text-right">{y.competitiveWithApplicants ? `${y.singleCount}／${y.competitiveWithApplicants}件` : '—'}</td>)}</tr>}
        {details.map(([label, fmt]) => <tr key={label}><th scope="row" className="py-1 text-left font-normal text-mirai-text-muted">{label}</th>
          {years.map(y => <td key={y.sheetYear} className="py-1 text-right">{fmt(y)}</td>)}</tr>)}
      </tbody>
    </table>
    <p className="mt-1 text-[11px] leading-relaxed text-mirai-text-muted">
      府省・事業・経路・明細区分をそろえて比較。— は該当明細や記載がない場合です。
      {contracts && !direct && '契約額には経由分も含みます。'}
      {grants && '補助金・交付金は国からの直接分です。'}
      {contracts && '1者応札率は、応札者数の記載がある競争入札のうち1者だけが応札した割合です。'}
    </p>
  </section>;
}

function MinistryList({ title, ministries }: { title: string; ministries?: Vendor['ministries'] }) {
  if (!ministries?.length) return null;
  return <>
    <h3 className="mb-1 mt-4 font-bold text-mirai-text-secondary">{title}</h3>
    <ul className="m-0 list-none space-y-0.5 p-0">{ministries.map(m => <li key={m.ministry} className="flex justify-between gap-2">
      <span className="text-mirai-text-subtle">{m.ministry}<span className="ml-1 text-mirai-text-muted">{m.projects}事業</span></span>
      <span className="tabular-nums">{formatBudgetFromYen(m.amount)}</span>
    </li>)}</ul>
  </>;
}
