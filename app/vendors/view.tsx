'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { AppHeader, useRememberView } from '@/components/navigation/AppHeader';
import { ActualYearSelect } from '@/components/navigation/YearSelect';
import { Button } from '@/components/ui/button';
import { isImeKey } from '@/client/lib/ime';
import { HeaderHelp } from '@/client/components/HeaderHelp';
import { useMediaQuery } from '@/client/hooks/useMediaQuery';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import { RS_SHEET_YEARS } from '@/app/lib/rs-fiscal-year';
import {
  VENDOR_FUNDING_LABELS, VENDOR_SIGNAL_DESCRIPTIONS, VENDOR_SIGNAL_LABELS, VENDOR_SIGNALS,
  VENDOR_SORTS, vendorSignalTitle, type VendorFunding, type VendorSignal, type VendorSortKey,
} from '@/app/lib/vendors';
import {
  countsOnly, defaultVendorSort, displaySignals, displaySorts, initialVendorFilter,
  listMinimumApplies, normalizeVendorFilter, PAYMENT_KINDS, PAYMENT_ROUTES, readVendorFilter,
  VENDOR_PAGE_SIZE, VENDOR_TYPES, vendorParams, type VendorFilter,
} from '@/app/lib/vendor-filter';
import type { VendorResults } from '@/types/vendor-payments';
import { VendorTable, recordedYen, yen } from './vendor-table';
import { VendorDetail } from './vendor-detail';
import { Sources } from './npo/sources';

const shortSortLabel: Partial<Record<VendorSortKey, string>> = {
  directGrantAmount: '直接交付額', repeatSingle: '複数年1者応札事業数',
};
const cumulativeLabel = `${RS_SHEET_YEARS.length}年累計`;
const cumulativePeriod = `${Math.min(...RS_SHEET_YEARS) - 1}〜${Math.max(...RS_SHEET_YEARS) - 1}年度実績（${cumulativeLabel}）`;
const control = 'min-w-0 rounded-md border border-mirai-border bg-card px-2 py-1.5 text-sm max-sm:h-[34px] max-sm:py-0 max-sm:text-xs';
const input = control + ' flex-1 text-mirai-text placeholder:text-mirai-text-placeholder outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/40';
const pill = (active: boolean) => `h-7 rounded-full px-2 text-xs font-medium ${active
  ? 'border-primary bg-mirai-surface-teal text-primary-accent hover:bg-mirai-surface-teal'
  : 'border-mirai-border bg-card text-mirai-text-subtle'}`;

export default function VendorsView() {
  const rememberView = useRememberView();
  const compactSort = useMediaQuery('(max-width: 639px)', false);
  const [filter, setFilter] = useState(initialVendorFilter);
  const [ready, setReady] = useState(false);
  const [response, setResponse] = useState<{ params: string; list: string; data: VendorResults | null }>();
  const [attempt, setAttempt] = useState(0);
  const table = useRef<HTMLDivElement>(null);
  const params = vendorParams(filter);
  const list = vendorParams({ ...filter, vendor: '', page: 1, paymentPage: 1 });
  // 行の選択だけなら同じ一覧を残す。年度や絞り込みが変わったときは前の集計を表示しない。
  const data = response?.list === list ? response.data : undefined;
  // 詳細の応答には選択行と同じページの一覧も入っている。閉じるだけなら再取得しない。
  const hasPage = !filter.vendor && data?.page === filter.page;
  const loading = !hasPage && response?.params !== params;
  const focusAfterClose = useRef('');
  const { fiscalYear, kind, route, payment, funding, signal, ministry, q, project, searchAll, sort, desc } = filter;
  const page = data?.page ?? filter.page;
  const selected = filter.vendor && !loading ? data?.selected : undefined;
  const total = data?.summary.vendors ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / VENDOR_PAGE_SIZE));
  const signals = displaySignals(filter);
  const hasMinimum = listMinimumApplies(filter);

  useEffect(() => {
    const restore = () => {
      setFilter(readVendorFilter(new URLSearchParams(window.location.search)));
      setReady(true);
    };
    restore();
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);

  useEffect(() => {
    if (!ready || window.location.pathname !== '/vendors') return;
    const url = '/vendors?' + params;
    if (url !== window.location.pathname + window.location.search) window.history.replaceState(null, '', url);
  }, [params, ready]);

  useEffect(() => {
    if (!ready || fiscalYear == null) return;
    // ナビから一覧に戻る場合は選択行を閉じる。ブラウザの「戻る」は明細も復元する。
    const listPage = filter.vendor && !loading ? page : filter.page;
    rememberView?.('/vendors', fiscalYear, vendorParams({ ...filter, vendor: '', page: listPage, paymentPage: 1 }));
  }, [ready, rememberView, fiscalYear, filter, page, loading]);

  // 同じ条件で表と選択中の明細を取得する。遅れて届いた前の年度の結果は表示しない。
  const lastSearch = useRef('');
  const search = [q.trim(), project.trim()].join('\n');
  useEffect(() => {
    if (!ready || hasPage) return;
    const controller = new AbortController();
    const delay = lastSearch.current === search ? 0 : 180;
    lastSearch.current = search;
    const timer = window.setTimeout(() => {
      fetch('/api/vendors?list=1&' + params, { signal: controller.signal })
        .then(r => r.ok ? r.json() : null)
        .catch(() => null)
        .then(result => {
          if (!controller.signal.aborted) setResponse({ params, list, data: result });
        });
    }, delay);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [params, list, ready, hasPage, attempt, search]);

  const select = (vendor: string) => {
    if (!vendor) focusAfterClose.current = filter.vendor;
    setFilter(f => ({ ...f, vendor, page, paymentPage: 1 }));
  };
  const change = (patch: Partial<VendorFilter>) => {
    setFilter(prev => {
      const next = normalizeVendorFilter({ ...prev, vendor: '', page: 1, paymentPage: 1, ...patch });
      if (patch.funding || patch.route !== undefined || patch.payment !== undefined) {
        next.sort = defaultVendorSort(next);
        next.desc = true;
      }
      return next;
    });
  };
  const changeSort = (key: VendorSortKey) => {
    const defaultDesc = VENDOR_SORTS.find(s => s.key === key)?.desc ?? true;
    change({ sort: key, desc: sort === key ? !desc : defaultDesc });
  };
  const setSignal = (next: VendorSignal | null) => change({ signal: next });
  const searchEverywhere = () => { if (q.trim() && hasMinimum) change({ searchAll: true }); };
  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.defaultPrevented || isImeKey(e) || t?.closest('input,select,textarea,[contenteditable=true],[role=dialog]')) return;
      const key = e.key === 'Escape' ? '' : e.key === 'ArrowDown' ? selected.next : e.key === 'ArrowUp' ? selected.prev : undefined;
      if (key !== undefined) {
        e.preventDefault();
        if (!key) focusAfterClose.current = selected.vendor.key;
        setFilter(f => ({ ...f, vendor: key, page, paymentPage: 1 }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, page]);

  // 閉じた瞬間だけ行に戻す。通信完了後に検索欄などのフォーカスを奪わない。
  useLayoutEffect(() => {
    if (filter.vendor || !focusAfterClose.current) return;
    const key = CSS.escape(focusAfterClose.current);
    focusAfterClose.current = '';
    table.current?.querySelector<HTMLButtonElement>(`tr[data-vendor="${key}"] button`)?.focus({ preventScroll: true });
  }, [filter.vendor]);

  const lastPage = useRef('');
  useEffect(() => {
    if (!data || loading || !table.current) return;
    const row = table.current.querySelector('tr[aria-selected=true]');
    if (row) row.scrollIntoView({ block: 'nearest' });
    else if (lastPage.current !== list + ':' + data.page) table.current.scrollTop = 0;
    lastPage.current = list + ':' + data.page;
  }, [data, loading, list]);

  const retry = () => { setResponse(undefined); setAttempt(n => n + 1); };
  return <div className="flex h-dvh flex-col bg-background text-mirai-text">
    <AppHeader current="/vendors" fiscalYear={fiscalYear}>
      <VendorsHelp />
      {ready && <ActualYearSelect sheetYears={RS_SHEET_YEARS} value={fiscalYear} allLabel={cumulativeLabel}
        onChange={fy => change({ fiscalYear: fy, vendor: filter.vendor })} />}
    </AppHeader>
    <main className="min-h-0 flex-1 overflow-y-auto lg:flex lg:flex-col">
      <VendorSummary filter={filter} data={data} />
      <div className="flex flex-col gap-3 px-3 pt-2 pb-3 sm:p-4 lg:min-h-[32rem] lg:flex-1 lg:flex-row lg:overflow-hidden">
        <section className="flex min-w-0 flex-col gap-1.5 sm:gap-2 lg:min-h-0 lg:flex-1">
          <fieldset className="contents" disabled={!ready}>
          <div className="grid grid-cols-2 items-center gap-1.5 text-xs sm:flex sm:flex-wrap">
            <input value={q} maxLength={200} onChange={e => change({ q: e.target.value, searchAll: searchAll && !!e.target.value.trim() })}
              onKeyDown={e => { if (e.key === 'Enter' && !isImeKey(e.nativeEvent)) searchEverywhere(); }}
              placeholder="事業者名・法人番号" aria-label="事業者名・法人番号で検索" className={input + ' sm:min-w-[10rem]'} />
            <input value={project} maxLength={200} onChange={e => change({ project: e.target.value })}
              placeholder="事業名・事業ID" aria-label="事業名・事業IDで検索" className={input + ' sm:min-w-[9rem]'} />
            <select value={ministry} onChange={e => change({ ministry: e.target.value })} aria-label="府省庁" className={control}>
              <option value="">全府省庁</option>
              {ministry && !response?.data?.ministries.includes(ministry) && <option value={ministry}>{ministry}</option>}
              {response?.data?.ministries.map(m => <option key={m}>{m}</option>)}
            </select>
            <select value={sort} onChange={e => changeSort(e.target.value as VendorSortKey)} aria-label="並び順" className={control + ' max-sm:px-1 max-[360px]:text-[11px]'}>
              {displaySorts(filter).map(s => {
                const descending = sort === s.key ? desc : s.desc;
                const order = s.key === 'name' ? (descending ? '降順' : '昇順') : (descending ? '大きい順' : '小さい順');
                const label = `${s.label}（${order}）`;
                return <option key={s.key} value={s.key} aria-label={label}>
                  {compactSort ? `${shortSortLabel[s.key] ?? s.label} ${descending ? '↓' : '↑'}` : label}
                </option>;
              })}
            </select>
          </div>
          <div className="grid grid-cols-2 items-center gap-1.5 text-xs sm:flex sm:flex-wrap">
            <select value={kind} onChange={e => change({ kind: e.target.value as VendorFilter['kind'] })} aria-label="法人種別" className={control}>
              <option value="">法人種別（すべて）</option>
              {Object.entries(VENDOR_TYPES).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
            <select value={route} onChange={e => change({ route: e.target.value as VendorFilter['route'] })} aria-label="支出経路" className={control}>
              <option value="">支出経路（すべて）</option>
              {Object.entries(PAYMENT_ROUTES).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
            <select value={funding === 'all' ? payment : 'funding:' + funding} aria-label="明細区分" className={control + ' max-sm:px-1'}
              onChange={e => {
                const value = e.target.value;
                change(value.startsWith('funding:')
                  ? { payment: '', funding: value.slice('funding:'.length) as VendorFunding }
                  : { payment: value as VendorFilter['payment'], funding: 'all' });
              }}>
              <option value="">明細区分（すべて）</option>
              <optgroup label="該当する明細だけ">
                {Object.entries(PAYMENT_KINDS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </optgroup>
              {!countsOnly(filter) && <optgroup label="該当する事業者の全明細">
                {Object.entries(VENDOR_FUNDING_LABELS).map(([k, label]) => k !== 'all' &&
                  <option key={k} value={'funding:' + k}>{label}</option>)}
              </optgroup>}
            </select>
            {signals.length > 0 && <select className={control + ' sm:hidden'} aria-label="論点で絞り込む" value={signal ?? ''}
              onChange={e => setSignal((e.target.value || null) as VendorSignal | null)}>
              <option value="">論点（すべて）</option>
              {signals.map(s => <option key={s} value={s}>{VENDOR_SIGNAL_LABELS[s]}{data && `（${data.signals[s].count}）`}</option>)}
            </select>}
            {q.trim() && hasMinimum && <Button variant="outline" size="xs" onClick={searchEverywhere} className="h-7 border-mirai-border">
              <Search className="size-3.5" />全事業者から検索
            </Button>}
            {(!q.trim() || searchAll) && listMinimumApplies({ ...filter, searchAll: false }) &&
              <label className="flex cursor-pointer items-center gap-1 text-mirai-text-secondary">
                <input type="checkbox" checked={searchAll} onChange={e => change({ searchAll: e.target.checked })} />金額の下限なし
              </label>}
            {(q || project || filter.keyword || ministry || kind || route || payment || signal || funding !== 'all' || searchAll) &&
              <Button variant="ghost" size="xs" className="justify-self-start text-primary-accent"
                onClick={() => setFilter({ ...initialVendorFilter, fiscalYear })}><X className="size-3" />条件をクリア</Button>}
            {filter.keyword && <Button type="button" variant="outline" size="xs"
              className="col-span-2 h-7 min-w-0 max-w-full justify-self-start rounded-full border-primary bg-mirai-surface-teal text-primary-accent"
              aria-label={`事業者名・事業名の条件「${filter.keyword}」を解除`} title={filter.keyword}
              onClick={() => change({ keyword: '' })}>
              <span className="truncate">事業者名または事業名に「{filter.keyword}」</span><X className="size-3" />
            </Button>}
          </div>
          {signals.length > 0 && <div role="group" aria-label="論点で絞り込む" className="hidden sm:flex flex-wrap items-center gap-1">
            <span className="text-xs text-mirai-text-muted">論点</span>
            {[null, ...signals].map(s => {
              const active = signal === s;
              return <Button key={s ?? 'all'} variant="outline" size="xs" aria-pressed={active}
                title={s ? vendorSignalTitle(s) : undefined} onClick={() => setSignal(active ? null : s)} className={pill(active)}>
                {s ? VENDOR_SIGNAL_LABELS[s] : 'すべて'}<span className="ml-1 tabular-nums text-mirai-text-muted">
                  {data ? (s ? data.signals[s].count : data.beforeSignal).toLocaleString() : '…'}
                </span>
              </Button>;
            })}
          </div>}
          </fieldset>
          {data && !loading && !selected && filter.vendor && <p className="text-xs text-mirai-text-secondary">
            選択した事業者はこの条件の一覧に含まれていません。
            <button type="button" className="ml-1 text-primary-accent underline" onClick={() => select('')}>選択を解除</button>
          </p>}
          {data && <div role="status" aria-label="事業者の絞り込み結果" className="text-xs tabular-nums text-mirai-text-secondary">
            表示 {total.toLocaleString()}事業者{total > 0 && <>・明細{data.summary.count.toLocaleString()}件
              {data.summary.direct !== null && <>・直接支出 計{data.summary.direct.toLocaleString('ja-JP')}円</>}</>}
          </div>}
          <div ref={table} aria-busy={loading} className="h-[55dvh] overflow-auto rounded-xl border border-mirai-border bg-card shadow-soft lg:h-auto lg:min-h-0 lg:flex-1">
            {data === undefined ? <p role="status" className="p-4 text-sm text-mirai-text-muted">読み込み中…</p>
              : data === null ? <div role="alert" className="p-4 text-sm">
                {searchAll ? '全事業者の検索結果' : '事業者データ'}を読み込めませんでした。
                <Button variant="outline" size="xs" className="ml-2" onClick={retry}>再試行する</Button>
              </div>
              : !total ? <p className="p-4 text-sm text-mirai-text-secondary">
                この条件に合う事業者はありません。
                {hasMinimum && q.trim() && <button type="button" onClick={searchEverywhere} className="text-primary-accent underline">金額の下限を外して検索する</button>}
              </p>
              : <VendorTable filter={filter} rows={data.rows} onSelect={select} onSort={changeSort} />}
          </div>
          {totalPages > 1 && <Pagination page={page} total={total} onPage={n => change({ page: n })} />}
        </section>
        {loading && filter.vendor && data
          ? <div role="status" className="hidden w-[400px] shrink-0 rounded-xl bg-card p-4 text-sm text-mirai-text-muted lg:block">支出明細を読み込み中…</div>
          : data && !selected && <VendorOverview data={data} filter={filter} onSignal={setSignal} />}
        {selected && <VendorDetail key={selected.vendor.key} selected={selected} total={total} filter={filter}
          taxListAsOf={data?.verification?.taxListAsOf} onClose={() => select('')} onSelect={select}
          onPage={paymentPage => setFilter(f => ({ ...f, paymentPage }))} />}
      </div>
    </main>
  </div>;
}

function Pagination({ page, total, onPage }: { page: number; total: number; onPage: (page: number) => void }) {
  const size = VENDOR_PAGE_SIZE;
  const pages = Math.ceil(total / size);
  return <nav aria-label="ページ" className="flex flex-wrap items-center justify-between gap-2 text-xs">
    <span className="tabular-nums text-mirai-text-muted">{((page - 1) * size + 1).toLocaleString()}〜{Math.min(page * size, total).toLocaleString()} / {total.toLocaleString()}事業者</span>
    <span className="flex flex-wrap items-center gap-1 max-[360px]:[&>button]:px-1.5">
      <Button variant="outline" size="xs" disabled={page <= 1} onClick={() => onPage(1)}>最初</Button>
      <Button variant="outline" size="xs" disabled={page <= 1} onClick={() => onPage(page - 1)}>前の{size}件</Button>
      <span className="px-1 tabular-nums text-mirai-text-muted">{page} / {pages}</span>
      <Button variant="outline" size="xs" disabled={page >= pages} onClick={() => onPage(page + 1)}>次の{size}件</Button>
      <Button variant="outline" size="xs" disabled={page >= pages} onClick={() => onPage(pages)}>最後</Button>
    </span>
  </nav>;
}

function VendorSummary({ filter, data }: { filter: VendorFilter; data?: VendorResults | null }) {
  const [show, setShow] = useState(false);
  const t = data?.summary;
  return <div className="shrink-0 border-b border-mirai-border bg-card px-3 py-2 sm:px-4 sm:py-3">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <h1 className="text-base font-bold text-mirai-text sm:text-lg">事業者別の契約と補助金</h1>
      <span className="text-xs text-mirai-text-secondary">
        {filter.fiscalYear ? `${filter.fiscalYear}年度実績` : cumulativePeriod} · {listMinimumApplies(filter) ? '契約額か直接交付額が1,000万円以上' : '金額の下限なし'}
      </span>
      <Button variant="link" size="xs" className="h-auto p-0 text-xs text-primary-accent sm:hidden"
        aria-expanded={show} aria-controls="vendor-totals" onClick={() => setShow(!show)}>
        {show ? <ChevronUp /> : <ChevronDown />}金額・集計範囲
      </Button>
    </div>
    <div id="vendor-totals">
      {t && (t.contracts > 0 || t.grants > 0) && <p className={`mt-1 flex flex-wrap gap-x-4 text-sm text-mirai-text-muted ${show ? '' : 'max-sm:hidden'}`}>
        {t.contracts > 0 && <span><strong className="text-mirai-text">契約額</strong> 計{formatBudgetFromYen(t.contract)}</span>}
        {t.grants > 0 && <span><strong className="text-mirai-text">補助金・交付金（直接）</strong> 計{formatBudgetFromYen(t.grant)}</span>}
        {t.contracts > 0 && <><span><strong className="text-mirai-text">1者応札</strong> 計{formatBudgetFromYen(t.single)}</span>
          <span><strong className="text-mirai-text">競争なしの随意契約</strong> 計{formatBudgetFromYen(t.sole)}</span></>}
      </p>}
      <div className="flex flex-wrap items-baseline gap-x-3 text-xs leading-relaxed text-mirai-text-secondary">
        <p className={show ? 'mt-1' : 'mt-1 max-sm:hidden'}>
          {countsOnly(filter) ? '複数段階で重複するため合算しません。'
            : filter.route === 'direct' ? '国からの直接支出で、明細と支出先計が一致した分です。'
              : '補助金は直接交付分のみ。契約は経由分も含むため合算できません。'}
          {filter.kind === 'npo' && 'NPO法人は内閣府・国税庁の名簿と照合済みです。'}
        </p>
        {data?.verification && <Sources data={data.verification} filter={filter} />}
      </div>
    </div>
  </div>;
}

function VendorOverview({ data, filter, onSignal }: {
  data: VendorResults; filter: VendorFilter; onSignal: (s: VendorSignal | null) => void;
}) {
  const { funding, signal } = filter;
  if (funding === 'grantOnly' || funding === 'grant') {
    return <aside aria-label="補助金・交付金の内訳" className="hidden lg:block lg:w-[400px] lg:shrink-0 min-[1700px]:w-[460px] lg:rounded-xl lg:border lg:border-mirai-border lg:bg-card lg:p-4 lg:shadow-soft lg:overflow-y-auto text-xs">
      <h2 className="text-sm font-bold">補助金・交付金の内訳（直接）</h2>
      <p className="mt-1 text-mirai-text-muted">表示中の事業者を、契約の記載があるかどうかで分けています。</p>
      <dl className="mt-3 space-y-2">{data.grantGroups.map(({ contract, count, amount }) =>
        <div key={String(contract)} className="flex justify-between gap-2 rounded-lg bg-mirai-surface p-2">
          <dt>{contract ? '契約あり' : '契約なし'}　{count.toLocaleString()}事業者</dt>
          <dd className="font-bold tabular-nums">{recordedYen(amount, count)}</dd>
        </div>)}</dl>
      <p className="mt-3 leading-relaxed text-mirai-text-subtle">行を選ぶと年度別の交付額と、主な交付元の府省を確認できます。別の団体に配るための資金を含む場合があります。</p>
    </aside>;
  }
  const available = displaySignals(filter);
  if (!available.length) return null;
  return <aside aria-label="論点の概要" className="hidden lg:block lg:w-[400px] lg:shrink-0 min-[1700px]:w-[460px] lg:rounded-xl lg:border lg:border-mirai-border lg:bg-card lg:p-4 lg:shadow-soft lg:overflow-y-auto text-xs">
    <h2 className="text-sm font-bold">論点ごとの事業者数と1者応札の金額</h2>
    <p className="mt-1 text-mirai-text-muted">行を選ぶと事業者の詳細（事業名・支出明細・原票）を出します。</p>
    <ul className="mt-3 space-y-1">{available.map(s => { const { count, single } = data.signals[s];
      return <li key={s}><button type="button" onClick={() => onSignal(signal === s ? null : s)} aria-pressed={signal === s}
        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-mirai-surface-teal/60 ${signal === s ? 'bg-mirai-surface-teal/60' : ''}`}>
        <span><span className="font-bold">{VENDOR_SIGNAL_LABELS[s]}</span><span className="ml-1 text-mirai-text-muted">{count.toLocaleString()}事業者</span></span>
        <span className="shrink-0 tabular-nums text-mirai-text-subtle">1者応札 {yen(single)}</span></button></li>; })}</ul>
    <p className="mt-3 text-[11px] leading-relaxed text-mirai-text-muted">いずれも確かめる手がかりで、不適切さの判定ではありません。1者応札には特殊装備・備蓄基地・システム保守の継続など参入障壁が合理的なものを含みます。</p>
  </aside>;
}

function VendorsHelp() {
  return <HeaderHelp id="vendors-help" label="事業者一覧の説明">
    <h2 className="mb-2 text-[13px] font-bold">この一覧で分かること</h2>
    <p className="text-mirai-text-subtle">行政事業レビューの契約と補助金・交付金を事業者ごとに並べます。両方を受けた事業者は1行で表示します。</p>
    <h2 className="mb-2 mt-4 text-[13px] font-bold">論点（絞り込みのボタン）</h2>
    <dl className="space-y-1.5 text-mirai-text-subtle">{VENDOR_SIGNALS.map(s => <div key={s}><dt className="inline font-bold text-mirai-text">{VENDOR_SIGNAL_LABELS[s]}：</dt><dd className="inline">{VENDOR_SIGNAL_DESCRIPTIONS[s]}</dd></div>)}</dl>
    <p className="mt-2 text-mirai-text-muted">いずれも確かめる手がかりで、不適切さの判定ではありません。</p>
    <h2 className="mb-2 mt-4 text-[13px] font-bold">データについて</h2>
    <ul className="m-0 list-disc space-y-1 pl-4 text-mirai-text-subtle">
      <li>2024〜2026年版シートに記載された2023〜2025年度の実績です。2025年度の実績は暫定値です。</li>
      <li>「{cumulativeLabel}」を選ぶと、複数年度にわたる1者応札や競争なしの随意契約も絞り込めます。</li>
      <li>契約は法人番号、番号のない記載は名称で集計します。同じ会社が別に数えられることがあります。受注や競争性の判定に補助金は含めません。</li>
      <li>国からの直接支出に絞ると、明細と支出先ごとの合計が一致した分を表示します。支出経路をまたぐと同じ資金が複数段階に現れる場合があります。</li>
      <li>補助金・交付金は「補助金等交付」「運営費交付金交付」のうち、国から直接交付され、有効な法人番号と明細の合計を確認できた分です。一括記載、経由、経路不明、その他は含めません。「—」は該当明細がない場合で、記載額0円と区別します。</li>
      <li>「明細区分」で「該当する明細だけ」を選ぶと、その区分だけを集計します。「該当する事業者の全明細」は、他の絞り込み条件の範囲内で契約と直接交付の有無を判定し、該当する事業者の他の区分も表示します。</li>
      <li>通常は契約額か直接交付額が1,000万円以上の事業者を表示します。法人種別・府省庁・事業・経路を指定するか、特定の明細だけに絞ると金額の下限が外れます。</li>
      <li>「NPO法人」は内閣府と国税庁の名簿で法人番号・名称・活動年度を確認した明細だけを集計します。経路別の集計でも名義や金額の確認を保留した明細を除きます。</li>
      <li>1者応札率は、応札者数の記載がある競争入札に対する件数の割合です。落札率は記載のある契約の単純平均です。</li>
    </ul>
  </HeaderHelp>;
}
