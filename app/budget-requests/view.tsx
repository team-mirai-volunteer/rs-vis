'use client';

/**
 * 概算要求（2027年度）。
 *
 * - 項で見る（既定）: 左に絞り込み、中央に項の一覧、右に選んだ項の詳細（事項→目、原資料のページ、RS 事業）。/mof-kou と同じ 3 列構成
 * - 明細行を検索: 原資料から抽出した行を名前で探す（/api/budget-requests）
 * - 資料と取得状況: 取得した原資料の一覧と、取得・抽出の状況
 *
 * URL: ?view=kou|records|documents、?kou=<項の id>（項で見る）、q・ministry・status・kind・page（行・資料）
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronDown, ExternalLink, SlidersHorizontal, X } from 'lucide-react';
import { AppHeader } from '@/components/navigation/AppHeader';
import { HeaderHelp } from '@/client/components/HeaderHelp';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  ACQUISITION_STATUS_LABELS, BUDGET_REQUEST_NOTES, DOCUMENT_KIND_LABELS, DOCUMENT_TYPE_LABELS, REQUEST_DOWNLOAD_PATH, documentKind,
  formatRequestAmount, recordLocation, requestSourceUrl, type BudgetRequestResponse,
} from '@/app/lib/budget-requests';
import { IGOMUNI_DATASET, IGOMUNI_URL, isExternalExtraction, requestPublisher, REQUEST_TERMS_PATH } from '@/app/lib/budget-request-sources';
import {
  EMPTY_REQUEST_KOU_FILTERS, accountLabel, activeRequestKouFilterCount, filterRequestKouRows, organizationLabel, requestChangeRate, requestKouTotal,
  type RequestKouChange, type RequestKouFilterState,
} from '@/app/lib/budget-request-kou-filter';
import { textMatches } from '@/client/components/mof-kou/RegexTextFilter';
import { formatYen } from '@/client/components/mof-jikou/format';
import { RequestKouTable, sortRequestKouRows, changeClass, rateText, signedYen, AccountChip, type RequestKouSortKey, type SortDir } from '@/client/components/budget-requests/RequestKouTable';
import { RequestKouFilters, type RequestKouFilterOptions } from '@/client/components/budget-requests/RequestKouFilters';
import { RequestKouPanel } from '@/client/components/budget-requests/RequestKouPanel';
import type { BudgetRequestDocument, BudgetRequestRecord } from '@/types/budget-requests';
import type { RequestKouDetail, RequestKouListResponse } from '@/types/budget-request-kou';

type View = 'kou' | 'records' | 'documents';
const date = (value: string | null) => value && !Number.isNaN(Date.parse(value))
  ? new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tokyo' }).format(new Date(value)) + ' JST' : '未取得';
const fieldClass = 'w-full rounded-lg border border-mirai-border bg-card px-3 py-1.5 text-xs focus-visible:outline-primary';

function SourceLink({ url, page, children, className }: { url: string; page?: number | null; children: ReactNode; className?: string }) {
  const href = requestSourceUrl(url, page);
  return href ? <a href={href} target="_blank" rel="noopener noreferrer" className={cn('inline-flex items-center gap-0.5 break-all text-primary-accent underline-offset-4 hover:underline', className)}>{children}<ExternalLink className="size-3 shrink-0" aria-hidden="true" /></a> : <span>{children}（URL不正）</span>;
}

function useUrlSearch(): [URLSearchParams, (mutate: (next: URLSearchParams) => void, replace?: boolean) => void, boolean] {
  const [search, setSearch] = useState<string | null>(null);
  useEffect(() => {
    const sync = () => setSearch(window.location.search);
    sync();
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  const params = useMemo(() => new URLSearchParams(search ?? ''), [search]);
  const update = useCallback((mutate: (next: URLSearchParams) => void, replace = false) => {
    const next = new URLSearchParams(window.location.search);
    mutate(next);
    const value = next.size ? `?${next}` : '';
    if (value === window.location.search) return;
    window.history[replace ? 'replaceState' : 'pushState'](null, '', `/budget-requests${value}`);
    setSearch(value);
  }, []);
  return [params, update, search !== null];
}

export default function BudgetRequestsView() {
  const [params, updateUrl, ready] = useUrlSearch();
  const view: View = params.get('view') === 'records' ? 'records' : params.get('view') === 'documents' ? 'documents' : 'kou';
  const [list, setList] = useState<RequestKouListResponse | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [listRetry, setListRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setListError(null);
    fetch('/api/budget-requests/kou', { signal: controller.signal }).then(async response => {
      if (!response.ok) { const body = await response.json().catch(() => ({})); if (!controller.signal.aborted) setListError(body.error || '概算要求データを読み込めませんでした。'); return; }
      const body: RequestKouListResponse = await response.json();
      // 推移を足す前の形の応答（ブラウザ・CDN のキャッシュ）でも表示できるようにする
      body.rows = body.rows.map(row => ({ ...row, trend: row.trend ?? [] }));
      body.historyYears ??= [];
      if (!controller.signal.aborted) setList(body);
    }).catch(() => { if (!controller.signal.aborted) setListError('概算要求データを読み込めませんでした。接続を確認して再試行してください。'); });
    return () => controller.abort();
  }, [listRetry]);

  const setView = (next: View) => updateUrl(p => {
    if (next === 'kou') p.delete('view'); else p.set('view', next);
    for (const key of ['page', 'status', 'kind']) p.delete(key);
  });
  const generalRate = list ? requestChangeRate(list.generalAccount) : null;

  return (
    <div className={cn('flex flex-col bg-background text-mirai-text', view === 'kou' ? 'h-dvh' : 'min-h-dvh')}>
      <AppHeader current="/budget-requests" fiscalYear={2027}><BudgetRequestsHelp /></AppHeader>
      <header className="shrink-0 px-3 pt-3 sm:px-4">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <div className="min-w-0">
            <h1 className="text-lg font-bold leading-tight">2027年度（令和9年度）概算要求</h1>
            <p className="mt-1 text-xs leading-relaxed text-mirai-text-secondary">
              収録した要求明細を集計しています。成立予算・執行額とは異なります。{' '}
              <Link href="/budget-sankey?year=2027&b=request&fbig=1" className="inline-block text-primary-accent underline underline-offset-2">
                要望・投資枠を含む全体をサンキー図で見る
              </Link>
            </p>
          </div>
          {list && (
            <dl className="flex flex-wrap gap-2 text-xs">
              <div className="rounded-lg border border-mirai-border bg-card px-3 py-1.5">
                <dt className="text-[10px] text-mirai-text-muted" title="一般会計の項の要求額の合計（特別会計は会計間の繰入が重なるため含めない）">一般会計の要求額（収録分）</dt>
                <dd className="flex items-baseline gap-2"><span className="text-base font-bold tabular-nums">{formatYen(list.generalAccount.requestYen)}</span><span className={cn('tabular-nums', changeClass(generalRate))}>{rateText(generalRate)}</span></dd>
                <dd className="text-[10px] tabular-nums text-mirai-text-muted">前年度予算 {formatYen(list.generalAccount.previousYen)}</dd>
              </div>
              <div className="rounded-lg border border-mirai-border bg-card px-3 py-1.5">
                <dt className="text-[10px] text-mirai-text-muted">項</dt>
                <dd className="text-base font-bold tabular-nums">{list.rows.length.toLocaleString()}</dd>
                <dd className="text-[10px] text-mirai-text-muted">{list.ministries.length}府省・機関</dd>
              </div>
              <div className="rounded-lg border border-mirai-border bg-card px-3 py-1.5">
                <dt className="text-[10px] text-mirai-text-muted" title={`行政事業レビュー（${list.rsSheetYear}年度シート）の事業のうち、歳出予算項目（項・目）が要求書と一致した事業`}>RS事業と対応</dt>
                <dd className="text-base font-bold tabular-nums">{list.rsLinkedProjects.toLocaleString()}</dd>
                <dd className="text-[10px] text-mirai-text-muted">{list.rsSheetYear}年度シート</dd>
              </div>
            </dl>
          )}
        </div>
        <nav aria-label="表示" className="mt-3 flex gap-1 border-b border-mirai-border">
          {([['kou', '項で見る'], ['records', '明細行を検索'], ['documents', '資料と取得状況']] as const).map(([key, label]) => (
            <button key={key} type="button" aria-current={view === key ? 'page' : undefined} onClick={() => setView(key)}
              className={cn('-mb-px border-b-2 px-3 py-2 text-xs font-bold focus-visible:outline-primary', view === key ? 'border-primary text-primary-accent' : 'border-transparent text-mirai-text-muted hover:text-mirai-text')}>{label}</button>
          ))}
        </nav>
      </header>
      {!ready ? null : view === 'kou'
        ? <KouView list={list} error={listError} onRetry={() => setListRetry(value => value + 1)} params={params} updateUrl={updateUrl} />
        : <SearchView view={view} params={params} updateUrl={updateUrl} />}
    </div>
  );
}

function BudgetRequestsHelp() {
  return <HeaderHelp id="budget-requests-help" label="概算要求の説明">
    <h2 className="mb-2 text-[13px] font-bold">データの読み方</h2>
    <ul className="list-disc space-y-1 pl-4 text-mirai-text-secondary">
      {BUDGET_REQUEST_NOTES.map(note => <li key={note}>{note}</li>)}
      <li>「明細行を検索」では、金額が空欄でも直下に金額のある見出しを別に表示します。開くと同じ資料の小計や明細を確認できます。</li>
    </ul>
    <h2 className="mb-2 mt-4 text-[13px] font-bold">項の金額と推移</h2>
    <ul className="list-disc space-y-1 pl-4 text-mirai-text-secondary">
      <li>各府省の「歳出概算要求書」の明細表から、項（予算の基本単位）ごとに前年度予算額と要求額を並べています。単位は原資料の千円を円に換算。</li>
      <li>同じ項が複数府省の資料に同じ額で載るとき（共管の特別会計など）は1行にまとめています。額が違えば府省ごとの持ち分として別の行です。</li>
      <li>特別会計には他の会計からの繰入が含まれ、会計をまたいで足すと二重計上になります。合計は会計を1つに絞ったときだけ出します。</li>
      <li>推移は会計・組織・項名で年度をつなぎ、名称変更・移管は額の近さから推定しています。当初予算は各年度の要求書に載る前年度予算額で、補正予算を含みません。</li>
    </ul>
    <h2 className="mb-2 mt-4 text-[13px] font-bold">出典と取得状況</h2>
    <p>チームみらいが各府省・機関の明細表を加工しています。経済産業省・公正取引委員会の2027年度分と、2023〜2026年度の推移には <SourceLink url={IGOMUNI_URL}>{IGOMUNI_DATASET}（r2）</SourceLink> の抽出データを使用しています。再利用の際は<a href={REQUEST_TERMS_PATH} className="text-primary-accent underline">掲載元別の利用条件</a>をご確認ください。</p>
    <p className="mt-2">取得成功歴には過去の成功を、抽出行のある資料には一部抽出を含みます。直接取得した資料には原本の取得日時、外部抽出分にはデータセットの公開日時を表示します。内容・状態が変わらない再確認では更新日時を変更しません。</p>
  </HeaderHelp>;
}

/* ───────────── 項で見る ───────────── */

function KouView({ list, error, onRetry, params, updateUrl }: {
  list: RequestKouListResponse | null; error: string | null; onRetry: () => void;
  params: URLSearchParams; updateUrl: (mutate: (next: URLSearchParams) => void, replace?: boolean) => void;
}) {
  const [filters, setFilters] = useState<RequestKouFilterState>(EMPTY_REQUEST_KOU_FILTERS);
  const [sortKey, setSortKey] = useState<RequestKouSortKey>('request');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [showFilters, setShowFilters] = useState(true);
  const [mobileFilters, setMobileFilters] = useState(false);
  const selectedId = params.get('kou');
  const [detail, setDetail] = useState<RequestKouDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailRetry, setDetailRetry] = useState(0);

  useEffect(() => {
    if (!selectedId) { setDetail(null); return; }
    const controller = new AbortController();
    setDetailLoading(true); setDetailError(null);
    fetch(`/api/budget-requests/kou/${encodeURIComponent(selectedId)}`, { signal: controller.signal }).then(async response => {
      if (!response.ok) { const body = await response.json().catch(() => ({})); if (!controller.signal.aborted) { setDetail(null); setDetailError(body.error || '内訳を読み込めませんでした。'); } return; }
      const body: RequestKouDetail = await response.json();
      body.history ??= [];
      if (!controller.signal.aborted) setDetail(body);
    }).catch(() => { if (!controller.signal.aborted) setDetailError('内訳を読み込めませんでした。'); })
      .finally(() => { if (!controller.signal.aborted) setDetailLoading(false); });
    return () => controller.abort();
  }, [selectedId, detailRetry]);

  const rows = useMemo(() => list?.rows ?? [], [list]);
  const filtered = useMemo(() => sortRequestKouRows(filterRequestKouRows(rows, filters, textMatches), sortKey, sortDir), [rows, filters, sortKey, sortDir]);
  // 選択肢は、上位の条件（府省→会計→組織）で絞った後の値だけを出す
  const options: RequestKouFilterOptions = useMemo(() => {
    const inMinistry = rows.filter(row => !filters.ministry.length || row.ministries.some(m => filters.ministry.includes(m)));
    const inAccount = inMinistry.filter(row => !filters.account.length || filters.account.includes(accountLabel(row)));
    const base = filterRequestKouRows(rows, { ...filters, change: 'any', rsOnly: false, excludeTransfer: false }, textMatches);
    const counts = Object.fromEntries((['any', 'up10', 'up50', 'down10', 'down50', 'new', 'ended'] as RequestKouChange[])
      .map(key => [key, filterRequestKouRows(base, { ...EMPTY_REQUEST_KOU_FILTERS, change: key }, textMatches).length])) as Record<RequestKouChange, number>;
    const byCount = (values: string[]) => [...new Set(values)].sort((a, b) => a.localeCompare(b, 'ja'));
    return {
      ministries: list?.ministries ?? [],
      accounts: ['一般会計', ...byCount(inMinistry.map(accountLabel)).filter(value => value !== '一般会計')],
      organizations: byCount(inAccount.map(organizationLabel)),
      changeCounts: counts,
      rsCount: base.filter(row => row.rsProjectCount > 0).length,
      transferCount: base.filter(row => row.transfer).length,
    };
  }, [rows, filters, list]);
  const activeCount = activeRequestKouFilterCount(filters);
  const total = requestKouTotal(filtered);
  const selectedRow = selectedId ? rows.find(row => row.id === selectedId) ?? null : null;
  const select = (id: string) => updateUrl(p => { if (p.get('kou') === id) p.delete('kou'); else p.set('kou', id); }, true);
  const close = () => updateUrl(p => p.delete('kou'), true);
  const onSort = (key: RequestKouSortKey) => {
    if (key === sortKey) setSortDir(dir => dir === 'asc' ? 'desc' : 'asc');
    else { setSortKey(key); setSortDir(['ministry', 'account', 'organization', 'kou'].includes(key) ? 'asc' : 'desc'); }
  };
  // 上位（府省→会計→組織）を変えたら、選択肢から消えた下位の選択を外す（見えない条件で 0 件にならないように）
  const setFilter = <K extends keyof RequestKouFilterState>(key: K, value: RequestKouFilterState[K]) => setFilters(prev => {
    const next = { ...prev, [key]: value };
    if (key !== 'ministry' && key !== 'account') return next;
    const inMinistry = rows.filter(row => !next.ministry.length || row.ministries.some(m => next.ministry.includes(m)));
    if (key === 'ministry') { const accounts = new Set(inMinistry.map(accountLabel)); next.account = next.account.filter(value => accounts.has(value)); }
    const organizations = new Set(inMinistry.filter(row => !next.account.length || next.account.includes(accountLabel(row))).map(organizationLabel));
    next.organization = next.organization.filter(value => organizations.has(value));
    return next;
  });

  if (error) return <div role="alert" className="m-4 rounded-xl border border-mirai-border bg-card p-5 text-sm"><p>{error}</p><p className="mt-2 text-mirai-text-muted">取得できていないことは、要求がないことを意味しません。</p><Button className="mt-3" variant="outline" onClick={onRetry}>再読み込み</Button></div>;
  if (!list) return <p role="status" className="p-6 text-sm text-mirai-text-muted">概算要求データを読み込み中…</p>;

  const filterPanel = <RequestKouFilters state={filters} options={options} activeCount={activeCount} onChange={setFilter} onReset={() => setFilters(EMPTY_REQUEST_KOU_FILTERS)} />;
  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 py-2 text-xs sm:px-4">
        <Button variant="outline" size="xs" aria-expanded={showFilters} onClick={() => { if (window.matchMedia('(min-width: 1024px)').matches) setShowFilters(value => !value); else setMobileFilters(true); }}
          className={cn('font-medium', activeCount ? 'border-primary bg-primary/10 text-primary-accent hover:bg-primary/10' : 'border-mirai-border text-mirai-text-subtle')}>
          <SlidersHorizontal className="size-3" aria-hidden="true" />絞り込み{activeCount > 0 && <span className="rounded-full bg-primary/20 px-1.5 text-[10px]">{activeCount}</span>}
        </Button>
        <span className="text-mirai-text-muted">
          該当 <b className="font-semibold text-mirai-text">{filtered.length.toLocaleString()}</b> 項
          {total ? <> ／ 要求額 <b className="font-semibold text-mirai-text">{formatYen(total.requestYen)}</b>（前年度 {formatYen(total.previousYen)}、<span className={changeClass(requestChangeRate(total))}>{rateText(requestChangeRate(total))}</span>）</>
            : filtered.length > 0 && <span title="一般会計と特別会計をまたぐと会計間の繰入が重なるため、会計を1つに絞ると合計を表示します。">（合計は会計を1つに絞ると表示）</span>}
        </span>
      </div>
      <div className="flex min-h-56 flex-1 gap-3 px-3 pb-3 sm:px-4">
        {showFilters && <aside aria-label="絞り込み" className="hidden w-60 shrink-0 overflow-y-auto rounded-xl border border-mirai-border bg-card p-3 lg:block">{filterPanel}</aside>}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-mirai-border bg-card">
          <div className="min-h-0 flex-1 overflow-auto">
            <RequestKouTable rows={filtered} years={list.historyYears} sortKey={sortKey} sortDir={sortDir} onSort={onSort} selectedId={selectedId} onSelect={select} />
          </div>
        </div>
        {selectedRow && (
          <div className="fixed inset-0 z-40 bg-background p-2 lg:static lg:z-auto lg:w-[440px] lg:shrink-0 lg:bg-transparent lg:p-0">
            <RequestKouPanel row={selectedRow} requestedFY={list.requestedFY} detail={detail?.row.id === selectedRow.id ? detail : null} loading={detailLoading} error={detailError} onClose={close} onRetry={() => setDetailRetry(value => value + 1)} />
          </div>
        )}
      </div>
      {mobileFilters && (
        <div className="fixed inset-0 z-40 flex lg:hidden" role="dialog" aria-modal="true" aria-label="絞り込み">
          <button type="button" aria-label="絞り込みを閉じる" className="flex-1 bg-black/30" onClick={() => setMobileFilters(false)} />
          <div className="w-80 max-w-[85vw] overflow-y-auto bg-card p-4 shadow-xl">
            <div className="mb-2 flex justify-end"><Button variant="ghost" size="icon" onClick={() => setMobileFilters(false)} aria-label="閉じる" className="size-8"><X className="size-4" /></Button></div>
            {filterPanel}
          </div>
        </div>
      )}
    </>
  );
}

/* ───────────── 明細行を検索・資料と取得状況 ───────────── */

function SearchView({ view, params, updateUrl }: { view: 'records' | 'documents'; params: URLSearchParams; updateUrl: (mutate: (next: URLSearchParams) => void) => void }) {
  const [query, setQuery] = useState(params.get('q') ?? '');
  const composing = useRef(false);
  const [data, setData] = useState<BudgetRequestResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const apiSearch = useMemo(() => {
    const next = new URLSearchParams();
    for (const key of ['q', 'ministry', 'status', 'kind', 'page', 'limit']) { const value = params.get(key); if (value) next.set(key, value); }
    if (view === 'documents') next.set('view', 'documents');
    return next.size ? `?${next}` : '';
  }, [params, view]);
  useEffect(() => { setQuery(params.get('q') ?? ''); }, [params]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(null);
    fetch(`/api/budget-requests${apiSearch}`, { signal: controller.signal }).then(async response => {
      if (!response.ok) { const body = await response.json().catch(() => ({})); if (!controller.signal.aborted) { setData(null); setError(response.status === 404 ? '2027年度の概算要求データはまだ取得されていません。' : body.error || '概算要求データを読み込めませんでした。'); } return; }
      const body: BudgetRequestResponse = await response.json();
      if (!controller.signal.aborted) setData(body);
    }).catch(() => { if (!controller.signal.aborted) { setData(null); setError('概算要求データを読み込めませんでした。接続を確認して再試行してください。'); } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [apiSearch, retry]);
  const change = (key: string, value: string) => updateUrl(p => { if (value) p.set(key, value); else p.delete(key); if (key !== 'page') p.delete('page'); });
  const documentMap = new Map(data?.recordDocuments.map(document => [document.id, document]) ?? []);
  const count = data ? (view === 'records' ? data.pagination.matchingRecords : data.pagination.matchingDocuments) : 0;
  const page = data?.pagination.page ?? 1;
  const headingCount = view === 'records' ? data?.matchingHeadings ?? 0 : 0;
  const pages = data ? Math.max(1, Math.ceil(Math.max(count, headingCount) / data.pagination.pageSize)) : 1;

  return (
    <main className="mx-auto w-full max-w-6xl space-y-3 px-3 py-3 sm:px-4">
      {view === 'documents' && data && (
        <section aria-label="取得状況" className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {[['府省・機関等', data.coverage.ministries], ['発見した資料', data.coverage.discoveredDocuments], ['取得成功歴のある資料', data.coverage.fetchedDocuments], ['抽出行のある資料', data.coverage.extractedDocuments], ['抽出した行', data.coverage.records]].map(([label, value]) => (
            <div key={label} className="rounded-lg border border-mirai-border bg-card px-3 py-2"><p className="text-[10px] text-mirai-text-muted">{label}</p><p className="text-base font-bold tabular-nums">{Number(value).toLocaleString()}</p></div>
          ))}
          <p className="col-span-full text-[11px] leading-relaxed text-mirai-text-muted">
            取得失敗 {data.statusCounts.fetch_failed + data.statusCounts.extraction_failed}件・対象外/未対応 {data.statusCounts.unsupported}件・一部抽出 {data.statusCounts.partial}件。未収録の資料や抽出漏れがあります。内容・状態の更新 {date(data.generatedAt)}。
            <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
              <SourceLink url={data.indexUrl}>財務省の掲載一覧</SourceLink>
              <a href={REQUEST_DOWNLOAD_PATH} download className="text-primary-accent underline">抽出した全明細（JSON.gz）</a>
              <a href={REQUEST_TERMS_PATH} className="text-primary-accent underline">掲載元別の利用条件</a>
            </span>
          </p>
        </section>
      )}
      <section aria-label="検索条件" className="flex flex-wrap items-end gap-2 rounded-xl border border-mirai-border bg-card p-3">
        <form className="flex min-w-[240px] flex-1 gap-2" onSubmit={event => {
          event.preventDefault();
          if (!composing.current) change('q', query.trim());
        }}>
          <label className="min-w-0 flex-1">
            <span className="sr-only">名前で検索</span>
            <input className={fieldClass} type="search" value={query} maxLength={200}
              onCompositionStart={() => { composing.current = true; }}
              onCompositionEnd={() => { composing.current = false; }}
              onBlur={() => { composing.current = false; }}
              onChange={event => setQuery(event.target.value)}
              placeholder={view === 'records' ? '事項・目の名前、要求番号で検索' : '資料名で検索'} />
          </label>
          <Button type="submit" size="sm">検索</Button>
        </form>
        <Select label="府省・機関等" value={params.get('ministry') ?? ''} onChange={value => change('ministry', value)} options={Object.fromEntries((data?.ministries ?? []).map(m => [m, m]))} all="全府省・機関等" />
        {view === 'documents' && <Select label="取得状況" value={params.get('status') ?? ''} onChange={value => change('status', value)} options={ACQUISITION_STATUS_LABELS} all="すべての状況" />}
        {view === 'documents' && <Select label="資料の種類" value={params.get('kind') ?? ''} onChange={value => change('kind', value)} options={DOCUMENT_KIND_LABELS} all="すべての種類" />}
      </section>
      {loading ? <p role="status" className="p-4 text-sm text-mirai-text-muted">読み込み中…</p>
        : error ? <div role="alert" className="rounded-xl border border-mirai-border bg-card p-5 text-sm"><p>{error}</p><Button className="mt-3" variant="outline" onClick={() => setRetry(value => value + 1)}>再読み込み</Button></div>
        : data && (
          <>
            {headingCount > 0 && data.headings.length > 0 && (
              <section aria-label="内訳に金額がある見出し" className="rounded-xl border border-mirai-border bg-card">
                <h2 className="px-3 pt-3 text-sm font-bold">内訳に金額がある見出し（{headingCount.toLocaleString()}件）</h2>
                <p className="px-3 py-1 text-xs text-mirai-text-subtle">見出しの要求額欄は空欄です。開くと直下の小計や明細と原資料を確認できます。</p>
                {data.headings.map(({ heading, children }) => (
                  <details key={heading.id} className="border-t border-mirai-border text-sm">
                    <summary className="cursor-pointer break-words px-3 py-2 font-medium">
                      {heading.projectName} <span className="text-xs text-mirai-text-muted">{heading.ministry} ／ {heading.account}</span>
                      {['fetch_failed', 'extraction_failed'].includes(documentMap.get(heading.documentId)?.status ?? '') && '（過去の取得）'}
                    </summary>
                    <div className="px-3 pb-2 text-xs">
                      <SourceLink url={heading.provenance.url} page={heading.provenance.page}>原資料の見出し{heading.provenance.page != null && `（PDF ${heading.provenance.page}ページ）`}</SourceLink>
                    </div>
                    <ul className="divide-y divide-border">{children.map(child =>
                      <RecordRow key={child.id} record={child} document={documentMap.get(child.documentId)} />
                    )}</ul>
                  </details>
                ))}
              </section>
            )}
            <p className="text-[11px] text-mirai-text-muted">{headingCount > 0 && '明細名などに直接一致する行 '}{count.toLocaleString()}件 ／ {page} / {pages}ページ</p>
            {count === 0 && headingCount === 0 && <p className="rounded-xl border border-mirai-border bg-card p-5 text-sm">条件に一致する{view === 'records' ? '行' : '資料'}はありません。</p>}
            {(view === 'records' ? data.records : data.documents).length > 0 && (
              <ul className="divide-y divide-border overflow-hidden rounded-xl border border-mirai-border bg-card">
                {view === 'records' ? data.records.map(record => <RecordRow key={record.id} record={record} document={documentMap.get(record.documentId)} />) : data.documents.map(document => <DocumentRow key={document.id} document={document} />)}
              </ul>
            )}
            <div className="grid grid-cols-2 items-center gap-2 sm:flex sm:justify-between">
              <Button variant="outline" size="sm" className="max-sm:px-1" disabled={page <= 1} onClick={() => change('page', String(page - 1))}>前のページ</Button>
              <span className="text-center text-xs tabular-nums max-sm:order-first max-sm:col-span-2">{page} / {pages}</span>
              <Button variant="outline" size="sm" className="max-sm:px-1" disabled={page >= pages} onClick={() => change('page', String(page + 1))}>次のページ</Button>
            </div>
          </>
        )}
    </main>
  );
}

function Select({ label, value, onChange, options, all }: { label: string; value: string; onChange: (value: string) => void; options: Record<string, string>; all: string }) {
  return <label className="block w-44 text-[11px] text-mirai-text-muted"><span className="mb-0.5 block">{label}</span><select aria-label={label} className={fieldClass} value={value} onChange={event => onChange(event.target.value)}><option value="">{all}</option>{value && !Object.hasOwn(options, value) && <option value={value}>{value}</option>}{Object.entries(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>;
}

const LEVEL_LABEL: Record<BudgetRequestRecord['aggregationFlag'], string> = { total: '組織計', subtotal: '小計', detail: '内訳', unknown: '—' };

function RecordRow({ record, document }: { record: BudgetRequestRecord; document?: BudgetRequestDocument }) {
  const publisher = requestPublisher(record.provenance.url);
  const request = record.amounts.request.status === 'numeric' ? record.amounts.request.valueYen : null;
  const previous = record.previousYear.status === 'numeric' ? record.previousYear.valueYen : null;
  const diff = request === null || previous === null ? null : request - previous;
  const stale = document && ['fetch_failed', 'extraction_failed'].includes(document.status);
  return (
    <li data-testid="request-record">
      <details className="group">
        <summary className="grid cursor-pointer list-none grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 px-3 py-2 hover:bg-mirai-surface sm:grid-cols-[minmax(0,1fr)_100px_100px_90px_16px]">
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-1.5 text-[10px] text-mirai-text-muted"><AccountChip account={record.account} /><span>{record.ministry}{record.department ? ` ／ ${record.department}` : ''}{record.subaccount ? ` ／ ${record.subaccount}` : ''}</span><span className="rounded bg-mirai-surface px-1">{LEVEL_LABEL[record.aggregationFlag]}</span>{!!record.provenance.validation.length && <span className="rounded bg-status-warn-bg px-1 text-status-warn-fg">要確認</span>}{stale && <span className="rounded bg-status-warn-bg px-1 text-status-warn-fg">過去の取得</span>}</span>
            <span className="mt-0.5 block break-words text-[13px] font-medium">{record.projectName}</span>
          </span>
          <span className="hidden text-right text-[11px] tabular-nums text-mirai-text-muted sm:block"><span className="block text-[10px]">前年度</span>{previous === null ? formatRequestAmount(record.previousYear) : formatYen(previous)}</span>
          <span className="text-right text-[13px] font-semibold tabular-nums"><span className="block text-[10px] font-normal text-mirai-text-muted">要求額</span>{record.amounts.request.status === 'numeric' ? formatYen(request) : formatRequestAmount(record.amounts.request)}</span>
          <span className={cn('hidden text-right text-[11px] tabular-nums sm:block', changeClass(diff))}><span className="block text-[10px] text-mirai-text-muted">増減</span>{signedYen(diff)}</span>
          <ChevronDown className="hidden size-4 self-center text-mirai-text-muted transition-transform group-open:rotate-180 sm:block" aria-hidden="true" />
        </summary>
        <div className="space-y-2 border-t border-border bg-mirai-surface/50 px-3 py-2 text-[11px] leading-relaxed">
          <p className="flex flex-wrap gap-x-2 gap-y-1">
            <SourceLink url={record.provenance.url} page={record.provenance.page}>原資料を開く</SourceLink>
            <span className="text-mirai-text-muted">{recordLocation(record)}</span>
            {publisher && <SourceLink url={publisher.termsUrl}>{publisher.name}の利用条件</SourceLink>}
            {isExternalExtraction(document) && <SourceLink url={IGOMUNI_URL}>抽出データの配布元</SourceLink>}
          </p>
          <pre className="whitespace-pre-wrap break-words rounded-lg border border-border bg-card p-2 font-sans">{record.provenance.rawQuote || '原文引用は保存されていません。'}</pre>
          <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
            <Detail label="資料名">{document?.title ?? '資料名未特定'}</Detail>
            <Detail label="要求番号・科目コード">{[record.requestNumber, ...record.itemCodes].filter(Boolean).join('・') || '未特定'}</Detail>
            <Detail label="要求額（原文）">{record.amounts.request.raw || '記載なし'}（{record.originalUnit ?? '単位未特定'}）</Detail>
            <Detail label="前年度の記載">{formatRequestAmount(record.previousYear)}（{record.previousYearComparisonBasis ?? '比較基準未特定'}）</Detail>
            <Detail label={isExternalExtraction(document) ? '抽出データ公開日時' : '取得日時'}>{date(record.provenance.retrievedAt)}</Detail>
            <Detail label="抽出方法">{record.provenance.extractionMethod}</Detail>
          </dl>
          {!!record.provenance.validation.length && <p className="text-status-warn-fg">検証上の注意: {record.provenance.validation.join(' ／ ')}</p>}
        </div>
      </details>
    </li>
  );
}

function DocumentRow({ document }: { document: BudgetRequestDocument }) {
  const failed = ['fetch_failed', 'extraction_failed'].includes(document.status);
  const publisher = requestPublisher(document.url);
  return (
    <li data-testid="request-document">
      <details className="group">
        <summary className="grid cursor-pointer list-none grid-cols-[1fr_auto] gap-x-3 px-3 py-2 hover:bg-mirai-surface sm:grid-cols-[minmax(0,1fr)_130px_70px_16px]">
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-1.5 text-[10px] text-mirai-text-muted"><span className="rounded bg-mirai-surface-teal px-1.5 font-bold text-primary-accent">{DOCUMENT_KIND_LABELS[documentKind(document)]}</span><span>{document.ministry}{document.account ? ` ／ ${document.account}` : ''}</span></span>
            <span className="mt-0.5 block break-words text-[13px] font-medium">{document.title}</span>
          </span>
          <span className={cn('hidden text-[11px] sm:block', failed ? 'text-status-warn-fg' : 'text-mirai-text-subtle')}>{ACQUISITION_STATUS_LABELS[document.status]}</span>
          <span className="text-right text-[11px] tabular-nums text-mirai-text-muted">{document.recordCount.toLocaleString()}行</span>
          <ChevronDown className="hidden size-4 self-center text-mirai-text-muted transition-transform group-open:rotate-180 sm:block" aria-hidden="true" />
        </summary>
        <div className="space-y-1.5 border-t border-border bg-mirai-surface/50 px-3 py-2 text-[11px] leading-relaxed">
          <p className="flex flex-wrap gap-x-3 gap-y-1">
            <SourceLink url={document.url}>原資料を開く</SourceLink>
            {document.parentUrl && <SourceLink url={document.parentUrl}>掲載ページ</SourceLink>}
            {publisher && <SourceLink url={publisher.termsUrl}>{publisher.name}の利用条件</SourceLink>}
            {isExternalExtraction(document) && <SourceLink url={IGOMUNI_URL}>抽出データの配布元</SourceLink>}
          </p>
          {document.error && <p className="text-status-warn-fg">取得・抽出上の問題: {document.error}</p>}
          <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
            <Detail label="状況">{ACQUISITION_STATUS_LABELS[document.status]}（リンクの分類: {DOCUMENT_TYPE_LABELS[document.documentType]}）</Detail>
            <Detail label={isExternalExtraction(document) ? '抽出データ公開日時' : '取得日時'}>{date(document.retrievedAt)}</Detail>
            <Detail label="記録時の最終試行">{document.status === 'discovered' && !document.retrievedAt ? '未試行' : date(document.lastAttemptAt)}</Detail>
            <Detail label="改訂番号">{document.revision}</Detail>
            <Detail label="資料ハッシュ（SHA-256）"><span className="break-all font-mono text-[10px]">{document.hash ?? '未取得'}</span></Detail>
          </dl>
          {!!document.validation.length && <ul className="list-disc space-y-0.5 pl-4 text-mirai-text-subtle">{document.validation.slice(0, 8).map((note, index) => <li key={index} className="break-words">{note}</li>)}</ul>}
        </div>
      </details>
    </li>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0"><dt className="text-mirai-text-muted">{label}</dt><dd className="break-words [overflow-wrap:anywhere]">{children}</dd></div>;
}
