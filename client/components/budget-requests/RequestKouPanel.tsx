'use client';

/**
 * 概算要求の項の詳細（右のパネル）。事項→目の内訳と、原資料のページ、この項を使う RS 事業。
 * データの取得はページ層（app/budget-requests/view.tsx）が行い、ここは表示だけ。
 */
import { useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { formatYen } from '@/client/components/mof-jikou/format';
import { requestSourceUrl } from '@/app/lib/budget-requests';
import { IGOMUNI_DATASET, IGOMUNI_URL, requestPublisher } from '@/app/lib/budget-request-sources';
import { requestChangeRate } from '@/app/lib/budget-request-kou-filter';
import { unifiedProjectUrlForSheet } from '@/app/lib/unified-budget/links';
import type { RequestJikouRow, RequestKouDetail, RequestKouRow } from '@/types/budget-request-kou';
import { AccountChip, changeClass, rateText, signedYen } from './RequestKouTable';
import { RequestKouTrendChart, RequestKouTrendTable } from './RequestKouTrend';

function SourceLink({ url, page, children, className }: { url: string; page: number | null; children: React.ReactNode; className?: string }) {
  const href = requestSourceUrl(url, page);
  if (!href) return <span className={className}>{children}</span>;
  return <a href={href} target="_blank" rel="noopener noreferrer" className={cn('inline-flex items-center gap-0.5 text-primary-accent underline-offset-4 hover:underline', className)}>{children}<ExternalLink className="size-3" aria-hidden="true" /></a>;
}

/** 前年度と要求額を同じ物差しで並べる 2 本の横棒 */
function CompareBars({ previous, request, max }: { previous: number | null; request: number | null; max: number }) {
  const scale = (value: number | null) => `${max > 0 && value ? Math.max(0.5, (value / max) * 100) : 0}%`;
  return (
    <span aria-hidden="true" className="flex w-full flex-col gap-0.5">
      <span className="h-1 rounded-full bg-mirai-border" style={{ width: scale(previous) }} />
      <span className="h-1.5 rounded-full bg-primary" style={{ width: scale(request) }} />
    </span>
  );
}

function Jikou({ jikou, max, url }: { jikou: RequestJikouRow; max: number; url: string }) {
  const [open, setOpen] = useState(false);
  const diff = jikou.requestYen === null || jikou.previousYen === null ? null : jikou.requestYen - jikou.previousYen;
  return (
    <li className="border-t border-border first:border-t-0">
      <button type="button" onClick={() => setOpen(value => !value)} aria-expanded={open} className="grid w-full grid-cols-[16px_1fr_auto] items-start gap-x-1.5 px-1 py-2 text-left hover:bg-mirai-surface focus-visible:outline-primary">
        {open ? <ChevronDown className="mt-0.5 size-4 text-mirai-text-muted" aria-hidden="true" /> : <ChevronRight className="mt-0.5 size-4 text-mirai-text-muted" aria-hidden="true" />}
        <span className="min-w-0">
          <span className="block text-[13px] font-medium leading-snug text-mirai-text">{jikou.name}</span>
          <span className="mt-0.5 block text-[11px] text-mirai-text-muted">{jikou.code}{jikou.requestNumber ? `・要求番号 ${jikou.requestNumber}` : ''}・目 {jikou.moku.length}件{jikou.itemRequest ? '・事項要求' : ''}</span>
          <span className="mt-1 block"><CompareBars previous={jikou.previousYen} request={jikou.requestYen} max={max} /></span>
        </span>
        <span className="text-right">
          <span className="block text-[13px] font-semibold tabular-nums text-mirai-text">{formatYen(jikou.requestYen)}</span>
          <span className={cn('block text-[11px] tabular-nums', changeClass(diff))}>{signedYen(diff)}</span>
        </span>
      </button>
      {open && (
        <div className="pb-2 pl-6 pr-1">
          {jikou.moku.length ? (
            <table className="w-full text-[11px]">
              <thead className="text-left text-mirai-text-muted"><tr><th className="py-1 font-medium">目</th><th className="py-1 text-right font-medium">前年度</th><th className="py-1 text-right font-medium">要求額</th><th className="py-1 text-right font-medium">増減率</th></tr></thead>
              <tbody>
                {jikou.moku.map(moku => (
                  <tr key={moku.code + moku.name} className="border-t border-border align-top">
                    <td className="py-1 pr-2"><SourceLink url={url} page={moku.page} className="text-mirai-text-subtle">{moku.name}</SourceLink></td>
                    <td className="py-1 text-right tabular-nums text-mirai-text-muted">{formatYen(moku.previousYen)}</td>
                    <td className="py-1 text-right font-medium tabular-nums">{moku.itemRequest && moku.requestYen === null ? '事項要求' : formatYen(moku.requestYen)}</td>
                    <td className={cn('py-1 text-right tabular-nums', changeClass(requestChangeRate(moku)))}>{rateText(requestChangeRate(moku))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="text-[11px] text-mirai-text-muted">目の行を読み取れていません。<SourceLink url={url} page={jikou.page}>原資料で確認</SourceLink></p>}
        </div>
      )}
    </li>
  );
}

export function RequestKouPanel({ row, requestedFY, detail, loading, error, onClose, onRetry }: {
  row: RequestKouRow;
  requestedFY: number;
  detail: RequestKouDetail | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRetry: () => void;
}) {
  const [tab, setTab] = useState<'trend' | 'jikou' | 'rs'>('trend');
  const publisher = requestPublisher(row.url);
  const hasTrend = row.trend.filter(value => value !== null).length >= 2;
  const shownTab = tab === 'trend' && !hasTrend ? 'jikou' : tab;
  const diff = row.requestYen === null || row.previousYen === null ? null : row.requestYen - row.previousYen;
  const rate = requestChangeRate(row);
  const max = Math.max(1, ...(detail?.jikou ?? []).flatMap(jikou => [jikou.requestYen ?? 0, jikou.previousYen ?? 0]));
  return (
    <section aria-label={`${row.kouName}の詳細`} className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-mirai-border bg-card">
      <header className="shrink-0 border-b border-border px-4 pb-3 pt-3">
        <div className="flex items-start justify-between gap-2">
          <p className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-mirai-text-muted">
            <AccountChip account={row.account} />
            <span className="truncate">{row.ministries.join('・')} ／ {row.account}{row.organization ? ` ／ ${row.organization}` : ''}</span>
          </p>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="詳細を閉じる" className="-mr-2 -mt-1 size-8 shrink-0"><X className="size-4" /></Button>
        </div>
        <h2 className="mt-1 text-lg font-bold leading-snug text-mirai-text">{row.kouName}<span className="ml-2 align-middle text-xs font-normal text-mirai-text-muted">項 {row.kouCode}</span></h2>
        <dl className="mt-3 grid grid-cols-3 gap-2">
          <div className="rounded-lg bg-mirai-surface-teal p-2.5"><dt className="text-[11px] text-mirai-text-muted">{requestedFY}年度 要求額</dt><dd className="mt-0.5 text-base font-bold tabular-nums text-mirai-text">{row.itemRequest && row.requestYen === null ? '事項要求' : formatYen(row.requestYen)}</dd></div>
          <div className="rounded-lg bg-mirai-surface p-2.5"><dt className="text-[11px] text-mirai-text-muted">{requestedFY - 1}年度 予算</dt><dd className="mt-0.5 text-base font-bold tabular-nums text-mirai-text-subtle">{formatYen(row.previousYen)}</dd></div>
          <div className="rounded-lg bg-mirai-surface p-2.5"><dt className="text-[11px] text-mirai-text-muted">増減</dt><dd className={cn('mt-0.5 text-base font-bold tabular-nums', changeClass(diff))}>{row.pattern === 'new' ? '新規' : rateText(rate)}</dd><dd className={cn('text-[11px] tabular-nums', changeClass(diff))}>{signedYen(diff)}</dd></div>
        </dl>
        <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-mirai-text-muted">
          <SourceLink url={row.url} page={row.page}>{row.documentTitle || '原資料'}{row.page ? `（${row.page}ページ）` : ''}</SourceLink>
          {publisher && <SourceLink url={publisher.termsUrl} page={null}>{publisher.name}の利用条件</SourceLink>}
        </p>
        {!!detail?.notes.length && <ul className="mt-2 space-y-1 rounded-lg bg-status-warn-bg p-2 text-[11px] leading-relaxed text-status-warn-fg">{detail.notes.map(note => <li key={note}>{note}</li>)}</ul>}
      </header>
      <div role="tablist" aria-label="詳細の表示" className="flex shrink-0 gap-1 border-b border-border px-3 pt-2">
        {([...(hasTrend ? [['trend', '推移']] : []), ['jikou', `事項・目（${row.jikouCount}）`], ['rs', `RS事業（${row.rsProjectCount}）`]] as ['trend' | 'jikou' | 'rs', string][]).map(([key, label]) => (
          <button key={key} id={`kou-tab-${key}`} type="button" role="tab" aria-selected={shownTab === key} aria-controls="kou-tabpanel" onClick={() => setTab(key)}
            className={cn('-mb-px border-b-2 px-3 py-1.5 text-xs font-bold focus-visible:outline-primary', shownTab === key ? 'border-primary text-primary-accent' : 'border-transparent text-mirai-text-muted hover:text-mirai-text')}>{label}</button>
        ))}
      </div>
      <div id="kou-tabpanel" role="tabpanel" aria-labelledby={`kou-tab-${shownTab}`} className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {loading ? <p role="status" className="p-3 text-xs text-mirai-text-muted">内訳を読み込み中…</p>
          : error ? <div role="alert" className="p-3 text-xs"><p>{error}</p><Button variant="outline" size="xs" className="mt-2" onClick={onRetry}>再読み込み</Button></div>
          : !detail ? null
          : shownTab === 'trend' ? (
            detail.history.length >= 2 ? (
              <div className="space-y-3 px-1">
                <RequestKouTrendChart history={detail.history} requestedFY={detail.history.at(-1)!.fy} />
                <RequestKouTrendTable history={detail.history} kouName={row.kouName} organization={row.organization} />
                <p className="text-[11px] leading-relaxed text-mirai-text-muted">
                  各年度の要求書に載る「要求額」と「前年度予算額」（前年度の当初予算）を並べています。補正予算は含みません。年度をまたぐ対応は会計・組織・項名で取り、名称変更や移管は額の近さから推定しています（名前が違う年度は表に橙色で表示）。
                  {detail.history[0].fy}〜{detail.history.at(-2)!.fy}年度は <SourceLink url={IGOMUNI_URL} page={null}>{IGOMUNI_DATASET}（r2）</SourceLink> の抽出データを利用しています。
                </p>
              </div>
            ) : <p className="p-3 text-xs text-mirai-text-muted">過年度の要求書でこの項をたどれませんでした（新設の項か、名前・組織が大きく変わった項です）。</p>
          )
          : shownTab === 'jikou' ? (
            <>
              <p className="flex items-center gap-3 px-1 pb-1 text-[10px] text-mirai-text-muted"><span className="inline-flex items-center gap-1"><span className="inline-block h-1 w-4 rounded-full bg-mirai-border" />前年度</span><span className="inline-flex items-center gap-1"><span className="inline-block h-1.5 w-4 rounded-full bg-primary" />要求額</span><span>事項を押すと目の内訳</span></p>
              <ul>{detail.jikou.map(jikou => <Jikou key={jikou.code + jikou.name} jikou={jikou} max={max} url={row.url} />)}</ul>
            </>
          ) : detail.projects.length ? (
            <>
              <p className="px-1 pb-2 text-[11px] leading-relaxed text-mirai-text-muted">行政事業レビュー（RS {detail.rsSheetYear}年版）で、この項の目を使っている事業です。金額はこの項に対応した目の記載分です。事業全体の要求額は各事業の詳細で確認できます。</p>
              <ul className="space-y-1.5">
                {detail.projects.map(project => (
                  <li key={project.pid} className="rounded-lg border border-border p-2.5">
                    <a href={unifiedProjectUrlForSheet(project.pid, detail.rsSheetYear)} className="text-[13px] font-medium leading-snug text-primary-accent underline-offset-4 hover:underline">{project.name}</a>
                    <p className="mt-1 flex flex-wrap gap-1">{project.moku.map(moku => <span key={moku} className="rounded bg-mirai-surface px-1.5 py-0.5 text-[10px] text-mirai-text-subtle">{moku}</span>)}</p>
                    <p className="mt-1 text-[11px] tabular-nums text-mirai-text-muted">{detail.rsSheetYear}年度当初 {project.rsBudgetYen === null ? '記載なし' : formatYen(project.rsBudgetYen)} ／ {detail.rsSheetYear + 1}年度要求 {project.rsNextRequestYen === null ? '記載なし' : formatYen(project.rsNextRequestYen)}</p>
                  </li>
                ))}
              </ul>
            </>
          ) : <p className="p-3 text-xs text-mirai-text-muted">この項の目と歳出予算項目が一致する RS 事業はありません（人件費・繰入など事業に紐づかない項や、名前の表記が違う項があります）。</p>}
      </div>
    </section>
  );
}
