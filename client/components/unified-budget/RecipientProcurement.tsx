'use client';

/**
 * 支出先の、調達ポータルの落札実績（法人番号で引く）。支出先の説明（UnifiedRecipientProfile）の一部。
 * RS にまだ載っていない当年度の落札も出す。RS の契約と同じ契約とみなせるものには、その事業を添える
 * （法人番号・親府省・税込額の一致。基準は app/lib/procurement.ts）。
 */
import { useState } from 'react';
import type { ProcurementAwardView, ProcurementVendorResponse } from '@/app/lib/procurement';
import { unifiedProjectUrlForSheet } from '@/app/lib/unified-budget/links';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import { useCached } from './policy-summary-cache';

const cache = new Map<string, ProcurementVendorResponse | null>();
const extract = (d: unknown) => d as ProcurementVendorResponse;
const INITIAL_AWARDS = 8;

/** 単価契約の単価（1 円未満を含む・1 万円未満）は円のまま出す */
const price = (yen: number) => (yen < 10_000 ? `${yen.toLocaleString('ja-JP', { maximumFractionDigits: 2 })}円` : formatBudgetFromYen(yen));
const shortDate = (date: string) => date.replace(/^(\d{4})-(\d{2})-(\d{2})$/, (_, y: string, m: string, d: string) => `${y}/${Number(m)}/${Number(d)}`);

function Award({ a, label, meta }: { a: ProcurementAwardView; label: React.CSSProperties; meta: React.CSSProperties }) {
  return <li className="rounded-lg bg-mirai-surface px-2.5 py-2">
    <div className="flex items-start justify-between gap-2" style={label}>
      <span className="min-w-0 text-mirai-text">{a.name}</span>
      <span className="shrink-0 tabular-nums text-mirai-text-subtle" title="落札価格（税抜とみられる）">{price(a.yen)}</span>
    </div>
    <div className="text-mirai-text-muted" style={meta}>{shortDate(a.date)} · {a.ministry} · {a.method}</div>
    {a.rs?.map(m => <div key={`${m.sheetYear}-${m.pid}`} className="mt-1" style={meta}>
      <span className="mr-1 rounded-full bg-status-good-bg px-1.5 py-0.5 font-bold text-status-good-fg"
        title="法人番号・府省が同じで、落札価格×1.1（税込）がRSの契約金額と1円単位で一致した契約">RSの契約と一致</span>
      <a href={unifiedProjectUrlForSheet(m.pid, m.sheetYear)} className="text-primary underline underline-offset-4 hover:text-primary-accent">
        {m.projectName ?? `事業ID ${m.pid}`}</a>
      <span className="ml-1 text-mirai-text-muted">{m.sheetYear - 1}年度の支出 {formatBudgetFromYen(m.amount)}</span>
    </div>)}
  </li>;
}

export function RecipientProcurement({ corporateNumber, label, meta }: {
  corporateNumber: string; label: React.CSSProperties; meta: React.CSSProperties;
}) {
  const [expanded, setExpanded] = useState(false);
  const [view, setView] = useState<'all' | 'matched'>('all');
  const data = useCached(cache, corporateNumber, `/api/procurement/vendor?cn=${corporateNumber}`, extract);
  if (data === undefined) return <p role="status" className="text-mirai-text-muted" style={meta}>調達ポータルの落札実績を読み込み中…</p>;
  if (data === null) return null;
  const first = data.years.at(-1)?.year, last = data.years[0]?.year;
  const range = first && last ? `${first}〜${last}年度` : '';
  if (data.totalCount === 0) return <p className="text-mirai-text-muted" style={meta}>調達ポータルの落札実績（{range}）に、この法人番号はありません。</p>;
  const list = view === 'matched' ? data.matchedAwards : data.awards;
  const listTotal = view === 'matched' ? data.matchedCount : data.totalCount;
  const shown = expanded ? list : list.slice(0, INITIAL_AWARDS);
  const current = data.years[0];
  return <section aria-label="調達ポータルの落札実績">
    <div className="mb-1 font-bold text-mirai-text-secondary" style={label}>調達ポータルの落札実績
      <span className="ml-1 font-normal text-mirai-text-muted">{range} 計{data.totalCount.toLocaleString()}件</span></div>
    <p className="mb-1.5 leading-relaxed text-mirai-text-muted" style={meta}>
      国の機関が調達ポータルで公表した落札です。RSにまだ載っていない今年度の契約も入っています。
      {data.matchedCount > 0 && `うち${data.matchedCount}件は、RSの契約と同じ契約とみなせました（法人番号・府省が同じで、税込の金額が一致）。`}
    </p>
    <table className="mb-2 w-full table-fixed border-collapse" style={meta}>
      <thead><tr className="text-left text-mirai-text-muted">
        <th className="w-[34%] pb-1 font-normal">落札年度</th>
        <th className="pb-1 font-normal">件数</th>
        <th className="pb-1 font-normal" title={data.notes[0]}>落札価格の合計</th>
      </tr></thead>
      <tbody>
        {data.years.map(y => <tr key={y.year} className="border-t border-mirai-border">
          <td className="py-1 text-mirai-text-subtle">{y.year}年度{y === current && y.dateMax && <span className="ml-1 text-mirai-text-muted">（{shortDate(y.dateMax)}まで）</span>}</td>
          <td className="py-1 tabular-nums text-mirai-text-subtle">{y.count}件</td>
          <td className="py-1 tabular-nums text-mirai-text-muted">{y.count > 0 ? formatBudgetFromYen(y.yen) : '—'}</td>
        </tr>)}
      </tbody>
    </table>
    {data.matchedCount > 0 && <div role="group" aria-label="表示する落札" className="mb-1.5 flex gap-1" style={meta}>
      {([['all', `新しい順（${data.totalCount.toLocaleString()}件）`], ['matched', `RSの契約と一致（${data.matchedCount.toLocaleString()}件）`]] as const).map(([key, text]) =>
        <button key={key} type="button" aria-pressed={view === key} onClick={() => { setView(key); setExpanded(false); }}
          className={`rounded-full border px-2 py-0.5 ${view === key ? 'border-primary-accent bg-mirai-surface-teal font-bold text-primary-accent' : 'border-mirai-border bg-card text-mirai-text-subtle hover:border-primary-accent'}`}>{text}</button>)}
    </div>}
    <ul className="m-0 list-none space-y-1.5 p-0">
      {shown.map(a => <Award key={`${a.caseNo}-${a.yen}`} a={a} label={label} meta={meta} />)}
    </ul>
    {list.length > INITIAL_AWARDS && <button type="button" onClick={() => setExpanded(v => !v)}
      className="mt-1 text-primary underline underline-offset-4 hover:text-primary-accent" style={meta}>
      {expanded ? '閉じる' : `新しい順に${list.length}件まで表示`}</button>}
    {listTotal > list.length && expanded && <p className="mt-1 text-mirai-text-muted" style={meta}>落札決定日の新しい{list.length}件を表示しています。</p>}
    <p className="mt-1.5 leading-relaxed text-mirai-text-muted" style={meta}>
      落札価格は税抜とみられ、単価契約では単価です。そのため合計は支出の総額ではありません。落札者名は、過去の分も現在の商号で載っています。
      {data.names.length > 1 && ` 落札実績上の名称: ${data.names.join('、')}。`}
    </p>
    <p className="mt-1 text-mirai-text-muted" style={meta}>{data.credit}（{shortDate(data.retrievedAt.slice(0, 10))}取得）</p>
  </section>;
}
