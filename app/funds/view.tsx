'use client';

/**
 * 基金一覧（/funds）。RSシステムの基金シートを、残高・支出・国庫返納・終了予定・点検の観点で絞り込み・並べ替えする。
 * 行を選ぶと右に基金の詳細（3年度の推移・造成の経緯と造成元の事業・必要性・保有割合の根拠・点検結果）を出す。
 */
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useDialogFocus } from '@/client/hooks/useDialogFocus';
import { useMediaQuery } from '@/client/hooks/useMediaQuery';
import Link from 'next/link';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { AppHeader } from '@/components/navigation/AppHeader';
import { ActualYearSelect } from '@/components/navigation/YearSelect';
import { Button } from '@/components/ui/button';
import { HeaderHelp } from '@/client/components/HeaderHelp';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import { unifiedProjectUrlForSheet } from '@/app/lib/unified-budget/links';
import {
  BUSINESS_FORM_LABELS, FUND_SIGNALS, FUND_SIGNAL_DESCRIPTIONS, FUND_SIGNAL_LABELS, FUND_SIGNAL_SHORT, INSPECTION_LABELS, OPERATION_FORM_LABELS,
  FUND_COLUMN_DESCRIPTIONS, OWNER_FORM_LABELS, budgetLabel, formLabels, fundSearchEntries, fundSignals, fundTotalsForYear, fundsOfProject, latestYear, matchFundSearch,
  ownershipPercent, searchSnippet, spendingYears, type FundSignal,
} from '@/app/lib/funds';
import type { Fund, FundYear, FundsFile } from '@/types/funds';
import { FundPayments } from './fund-payments';
import { FundDisclosure } from './fund-disclosure';

type SortKey = 'balance' | 'expense' | 'years' | 'returned' | 'adminRate' | 'ownership' | 'endDate' | 'name' | 'governmentInvestment';
const SORTS: { key: SortKey; label: string }[] = [
  { key: 'balance', label: '残高' }, { key: 'expense', label: '支出' }, { key: 'years', label: '残高÷支出' },
  { key: 'returned', label: '国庫返納' }, { key: 'adminRate', label: '管理費率' }, { key: 'ownership', label: '保有割合' },
  { key: 'endDate', label: '終了予定' }, { key: 'name', label: '基金名' },
  { key: 'governmentInvestment', label: '政府出資累計' },
];

const yen = (v: number | null) => (v === null ? '—' : formatBudgetFromYen(v));
const totalYen = (value: number | null) => value === null ? '—' : '計' + yen(value);
const pct = (v: number | null) => (v === null ? '—' : `${v.toFixed(1)}%`);
/** シート年度 N の「前年度」＝年度 N−1、残高＝年度 N−1 の末 */
const fyLabel = (sheetYear: number) => `${sheetYear - 1}年度`;

function sortValue(f: Fund, y: FundYear, key: SortKey): number | string | null {
  switch (key) {
    case 'balance': return y.balance;
    case 'expense': return y.expense;
    case 'years': return spendingYears(y);
    case 'returned': return y.returned;
    case 'adminRate': return y.adminRate;
    case 'ownership': return y.ownership;
    case 'endDate': return f.endDate;
    case 'name': return f.name;
    case 'governmentInvestment': return y.investments?.governmentTotal ?? null;
  }
}

/** 推移で比べる値。出資状況表は残高を持たないので政府出資累計 */
const trendValue = (y: FundYear) => (y.sheetType === 'investment' ? y.investments?.governmentTotal ?? null : y.balance);

export interface FundRow { f: Fund; y: FundYear; signals: FundSignal[] }
/** 全体の推移（シート年度ごと、その年度のシートに載っている基金の合計） */
export type FundTotals = ReturnType<typeof fundTotalsForYear>;

export default function FundsView() {
  const [data, setData] = useState<FundsFile | null | undefined>(undefined);
  const [signal, setSignal] = useState<FundSignal | null>(null);
  const [ministry, setMinistry] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'balance', desc: true });
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  /** null は過年度を含む一覧。undefined は URL と収録年度の確認前。 */
  const [sheetYear, setSheetYear] = useState<number | null>();
  /** 事業の詳細パネルから来たとき（?pid=）、その事業が造成元・関連の基金だけに絞る */
  const [pidFilter, setPidFilter] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/funds', { signal: controller.signal }).then(r => (r.ok ? r.json() : null))
      .then(d => { if (!controller.signal.aborted) setData(d); })
      .catch(() => { if (!controller.signal.aborted) setData(null); });
    return () => controller.abort();
  }, []);

  const sheetYears = useMemo(() => [...(data?.metadata.sheetYears ?? [])].sort((a, b) => a - b), [data]);
  const latest = sheetYears.at(-1) ?? null;
  useEffect(() => {
    if (!data) return;
    const restore = () => {
      const p = new URLSearchParams(window.location.search);
      const key = p.get('fund');
      setSelectedKey(key);
      setMinistry(p.get('ministry') ?? '');
      const pid = p.get('pid');
      setPidFilter(pid && /^\d{1,12}$/.test(pid) ? String(Number(pid)) : null);
      const s = p.get('signal');
      setSignal(s && (FUND_SIGNALS as string[]).includes(s) ? s as FundSignal : null);
      setQuery((p.get('q') ?? '').slice(0, 100));
      // 旧 URL の year はシート年度。年度を含まない個別リンクはその基金の最終掲載年で開く。
      const fy = p.get('fiscalYear');
      const year = fy ? Number(fy) + 1 : Number(p.get('year'));
      const fund = key && !fy && !p.has('year') && data.funds.find(f => f.key === key);
      if (fy === 'all' || (!fy && p.get('older') === '1')) setSheetYear(null);
      else if (sheetYears.includes(year)) setSheetYear(year);
      else setSheetYear(fund ? latestYear(fund).sheetYear : latest);
    };
    restore();
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [data, latest, sheetYears]);
  const currentYear = sheetYear === undefined ? latest : sheetYear;
  const fiscalYear = currentYear === null ? null : currentYear - 1;
  const changeYear = (sy: number | null) => {
    setSheetYear(sy);
    if (sy && selectedKey && !data?.funds.find(f => f.key === selectedKey)?.years.some(y => y.sheetYear === sy)) setSelectedKey(null);
  };

  // 選択・絞り込みを URL に残す（共有・戻る用）
  useEffect(() => {
    if (!data || sheetYear === undefined || window.location.pathname !== '/funds') return;
    const p = new URLSearchParams();
    if (selectedKey) p.set('fund', selectedKey);
    if (signal) p.set('signal', signal);
    p.set('fiscalYear', String(fiscalYear ?? 'all'));
    if (ministry) p.set('ministry', ministry);
    if (pidFilter) p.set('pid', pidFilter);
    if (query.trim()) p.set('q', query.trim());
    const url = `/funds?${p}`;
    if (url !== window.location.pathname + window.location.search) window.history.replaceState(null, '', url);
  }, [selectedKey, signal, ministry, pidFilter, data, sheetYear, fiscalYear, query]);

  /** 検索の対象（基金ごとに一度だけ作る） */
  const searchIndex = useMemo(() => new Map((data?.funds ?? []).map(f => [f.key, fundSearchEntries(f)])), [data]);
  const base = useMemo(() => (pidFilter ? fundsOfProject(data?.funds ?? [], pidFilter) : data?.funds ?? []), [data, pidFilter]);
  const rows = useMemo<FundRow[]>(() => base.flatMap(f => {
    const y = currentYear === null ? latestYear(f) : f.years.find(v => v.sheetYear === currentYear);
    return y ? [{ f, y, signals: fundSignals(f, y) }] : [];
  }), [base, currentYear]);
  const ministries = useMemo(() => [...new Set(base.map(f => f.ministry))].filter(Boolean).sort(), [base]);
  const deferredQuery = useDeferredValue(query);
  /** 検索で当たった基金と、当たった欄（名前・保有法人で見えるとき以外は行に添える） */
  const matches = useMemo(() => {
    if (!deferredQuery.trim()) return null;
    const m = new Map<string, NonNullable<ReturnType<typeof matchFundSearch>>>();
    for (const f of base) { const hit = matchFundSearch(searchIndex.get(f.key) ?? [], deferredQuery); if (hit) m.set(f.key, hit); }
    return m;
  }, [base, searchIndex, deferredQuery]);
  const matching = useMemo(() => rows.filter(r => (!ministry || r.f.ministry === ministry) && (!matches || matches.has(r.f.key))), [rows, ministry, matches]);
  const counts = useMemo(() => Object.fromEntries(FUND_SIGNALS.map(s => [s, matching.filter(r => r.signals.includes(s))])) as Record<FundSignal, typeof rows>, [matching]);
  const filtered = useMemo(() => {
    const list = signal ? counts[signal] : matching;
    return [...list].sort((a, b) => {
      const va = sortValue(a.f, a.y, sort.key), vb = sortValue(b.f, b.y, sort.key);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      const c = typeof va === 'string' ? va.localeCompare(String(vb), 'ja') : va - (vb as number);
      return sort.desc ? -c : c;
    });
  }, [matching, counts, signal, sort]);
  const totals = useMemo(() => sheetYears.map(sy => fundTotalsForYear(base, sy)), [sheetYears, base]);
  /** 推移には府省・検索・事業の条件を適用する。年度で変わる論点は除く。 */
  const trend = useMemo(() => {
    if (!ministry && !matches) return totals;
    const funds = base.filter(f => (!ministry || f.ministry === ministry) && (!matches || matches.has(f.key)));
    return sheetYears.map(sy => fundTotalsForYear(funds, sy));
  }, [totals, sheetYears, base, ministry, matches]);
  const selected = filtered.find(r => r.f.key === selectedKey) ?? null;
  /** 表示中（絞り込み・並べ替え後）の並びでの位置。前後移動に使う。絞り込みで外れたら -1 */
  const selectedIndex = filtered.findIndex(r => r.f.key === selectedKey);
  // ↑↓で前後の基金へ、Esc で閉じる（入力欄・セレクトの操作中は奪わない）
  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.key === 'Escape') { setSelectedKey(null); return; }
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (!step) return;
      const next = filtered[selectedIndex + step];
      if (next) { e.preventDefault(); setSelectedKey(next.f.key); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, selectedIndex, filtered]);
  // 前後移動で選んだ行が表の外に出ないようにする
  useEffect(() => {
    if (selectedKey) document.querySelector(`tr[data-fund="${CSS.escape(selectedKey)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [selectedKey, currentYear]);
  const totalBalance = currentYear && fundTotalsForYear(filtered.map(r => r.f), currentYear).balance;
  const summary = totals.find(t => t.sheetYear === currentYear);
  const previous = currentYear ? totals.find(t => t.sheetYear === currentYear - 1) : undefined;
  const balanceDelta = summary?.balance != null && previous?.balance != null
    ? { prev: previous.sheetYear, diff: summary.balance - previous.balance } : null;
  const searching = query.trim() !== '';

  return <div className="flex h-dvh flex-col bg-background text-mirai-text">
    <AppHeader current="/funds" fiscalYear={data ? fiscalYear : undefined}>
      <FundsHelp />
      {sheetYears.length > 0 && <ActualYearSelect sheetYears={sheetYears} allLabel="過年度含む" value={fiscalYear}
        onChange={year => changeYear(year === null ? null : year + 1)} />}
    </AppHeader>
    {/* 見出しと全体の集計は評価一覧と同じ帯（白・下罫線）に置き、操作と表はその下の背景の上に並べる */}
    <div className="shrink-0 border-b border-mirai-border bg-card px-3 py-3 sm:px-4">
      <h1 className="text-base sm:text-lg font-bold text-mirai-text">基金の残高と収支・出資状況</h1>
      {/* 取得前に 0 件・0 円を出すと「基金が無い」と読めるので、届くまで集計は出さない */}
      {!data ? <p className="mt-1 text-sm text-mirai-text-muted">{data === undefined ? '読み込み中…' : '—'}</p> :
      !currentYear || !summary ? <p className="mt-1 text-xs sm:text-sm text-mirai-text-secondary">
        <span className="mr-3 font-bold">{rows.length}基金</span>
        各基金の最終掲載年度の実績です。合計は年度別に表示します。
      </p> : <p className="mt-1 text-xs sm:text-sm text-mirai-text-muted">
        <span className="mr-3 inline-block">{rows.length.toLocaleString()}基金</span>
        <span className="mr-3 inline-block"><span className="font-bold text-mirai-text">{fyLabel(currentYear)}末の残高</span> {totalYen(summary.balance)}
          {balanceDelta && !pidFilter && <span className="ml-1 inline-block text-xs tabular-nums" title={`${fyLabel(balanceDelta.prev)}末と比べた増減（それぞれの年版に載っている基金の合計）`}>（前年度の記載分との差 {balanceDelta.diff >= 0 ? '+' : '−'}{formatBudgetFromYen(Math.abs(balanceDelta.diff))}）</span>}</span>
        <span className="mr-3 inline-block"><span className="font-bold text-mirai-text">支出</span> {totalYen(summary.expense)}</span>
        <span className="mr-3 inline-block"><span className="font-bold text-mirai-text">国庫返納</span> {totalYen(summary.returned)}</span>
        <span className="inline-block text-xs">{currentYear}年版基金シートの記載分（出資状況表を除く）</span>
      </p>}
    </div>
    <main className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto lg:overflow-hidden p-3 sm:p-4 lg:flex-row">
      <section className="flex min-w-0 lg:min-h-0 lg:flex-1 flex-col gap-2">
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 text-xs">
          <div className="relative col-span-2 min-w-0 sm:min-w-[12rem] flex-1">
            <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="基金名・保有法人・事業・必要性の記載などで検索（例：クールジャパン）" aria-label="基金を検索（基金名・保有法人と通称・府省・関連事業・必要性や点検の記載）"
              className="w-full rounded-md border border-mirai-border bg-card py-1.5 pl-3 pr-8 text-sm text-mirai-text placeholder:text-mirai-text-placeholder outline-none transition-colors focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/40 [&::-webkit-search-cancel-button]:hidden" />
            {searching && <button type="button" aria-label="検索語を消す" onClick={() => setQuery('')}
              className="absolute right-1 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded text-mirai-text-muted hover:bg-mirai-surface hover:text-mirai-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"><X className="size-3.5" /></button>}
          </div>
          <select value={ministry} onChange={e => setMinistry(e.target.value)} aria-label="府省庁" className="min-w-0 max-sm:text-xs rounded-md border border-mirai-border bg-card px-2 py-1.5 text-sm">
            <option value="">全府省庁</option>{ministries.map(m => <option key={m}>{m}</option>)}
          </select>
          <select value={sort.key} onChange={e => setSort({ key: e.target.value as SortKey, desc: e.target.value !== 'name' && e.target.value !== 'endDate' })} aria-label="並び順" className="min-w-0 max-sm:text-xs rounded-md border border-mirai-border bg-card px-2 py-1.5 text-sm">
            {SORTS.map(s => <option key={s.key} value={s.key}>{s.label}{s.key === 'name' || s.key === 'endDate' ? '（昇順）' : '（大きい順）'}</option>)}
          </select>
          {pidFilter && <Button variant="outline" size="xs" onClick={() => setPidFilter(null)} className="col-span-2 justify-self-start h-7 rounded-full border-primary bg-mirai-surface-teal px-2 text-xs font-medium text-primary-accent" title="事業の詳細パネルから開いた絞り込みを解除する">
            予算事業ID {pidFilter} に関連する基金だけ <X className="size-3" /></Button>}
          {data && <span role="status" className="col-span-2 tabular-nums text-mirai-text-muted">表示 {filtered.length}基金{totalBalance !== null && `・残高 計${formatBudgetFromYen(totalBalance)}`}</span>}
        </div>
        {/* 論点の絞り込み。切り替えなのでグラデ（主要操作用）は使わず、選択中はティールの面と枠で示す */}
        <select aria-label="論点で絞り込む" value={signal ?? ''} onChange={e => setSignal((e.target.value || null) as FundSignal | null)}
          className="min-w-0 rounded-md border border-mirai-border bg-card px-2 py-1.5 text-sm sm:hidden">
          <option value="">論点（すべて）</option>
          {FUND_SIGNALS.map(s => <option key={s} value={s}>{FUND_SIGNAL_LABELS[s]}（{counts[s].length}）</option>)}
        </select>
        <div role="group" aria-label="論点で絞り込む" className="hidden sm:flex flex-wrap items-center gap-1">
          <span className="text-xs text-mirai-text-muted">論点</span>
          {([null, ...FUND_SIGNALS] as (FundSignal | null)[]).map(s => {
            const active = signal === s;
            return <Button key={s ?? 'all'} variant="outline" size="xs" aria-pressed={active} title={s ? FUND_SIGNAL_DESCRIPTIONS[s] : undefined}
              onClick={() => setSignal(active || s === null ? null : s)}
              className={`h-7 rounded-full px-2 text-xs font-medium ${active ? 'border-primary bg-mirai-surface-teal text-primary-accent hover:bg-mirai-surface-teal' : 'border-mirai-border bg-card text-mirai-text-subtle'}`}>
              {s ? FUND_SIGNAL_LABELS[s] : 'すべて'}<span className="ml-1 tabular-nums text-mirai-text-muted">{s ? counts[s]?.length ?? 0 : matching.length}</span>
            </Button>;
          })}
        </div>
        <div className="h-[55dvh] shrink-0 lg:h-auto lg:min-h-0 lg:flex-1 overflow-auto rounded-xl border border-mirai-border bg-card shadow-soft">
          {data === undefined ? <p role="status" className="p-4 text-sm text-mirai-text-muted">読み込み中…</p>
            : data === null ? <p className="p-4 text-sm text-mirai-text-muted">基金データを読み込めませんでした。</p>
            : filtered.length === 0 ? <div className="p-4 text-sm text-mirai-text-muted">
              <p>条件に合う基金はありません。</p>
              {(searching || currentYear || signal || ministry) && <p className="mt-1 text-xs">検索語や絞り込み条件を確認してください。{currentYear && '年度を「過年度含む」にすると見つかることがあります。'}</p>}
            </div>
            : <table className="w-full min-w-[960px] text-xs">
              <thead className="sticky top-0 z-10 bg-mirai-surface text-mirai-text-muted">
                <tr>{([['基金・保有法人・府省', 'name'], ['残高', 'balance'], ['推移', null], ['政府出資累計', 'governmentInvestment'], ['支出', 'expense'], ['残高÷支出', 'years'], ['国庫返納', 'returned'], ['管理費率', 'adminRate'], ['保有割合', 'ownership'], ['終了予定', 'endDate'], ['論点', null]] as [string, string | null][]).map(([label, key]) =>
                  <th key={label} title={FUND_COLUMN_DESCRIPTIONS[key ?? (label === '推移' ? 'trend' : 'signals')]} className={`whitespace-nowrap px-2 py-2 font-bold ${key && key !== 'name' && key !== 'endDate' ? 'text-right' : 'text-left'} ${key ? 'cursor-pointer hover:text-mirai-text' : 'cursor-help'}`}
                    aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : undefined}
                    onClick={key ? () => setSort(s => ({ key: key as SortKey, desc: s.key === key ? !s.desc : key !== 'name' && key !== 'endDate' })) : undefined}>
                    {label}{sort.key === key ? (sort.desc ? ' ▼' : ' ▲') : ''}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map(({ f, y, signals }) => { const yrs = spendingYears(y); const hit = matches?.get(f.key);
                  const hint = hit && hit.field !== '基金名' && hit.field !== '保有法人' && hit.field !== '府省' && !(hit.field === 'シートの事業名' && f.sheetTitle) ? hit : null;
                  return <tr key={f.key} data-fund={f.key}
                  aria-selected={selectedKey === f.key}
                  onClick={() => setSelectedKey(f.key)} className={`cursor-pointer hover:bg-mirai-surface-teal/60 ${selectedKey === f.key ? 'bg-mirai-surface-teal/60' : ''}`}>
                  <td className="max-w-[min(260px,calc(100vw-136px))] px-2 py-1.5 min-[1700px]:max-w-[300px]"><button type="button" className="block w-full truncate text-left font-medium hover:text-primary-accent hover:underline" title={f.name}>{f.name}</button>{f.sheetTitle && <div className="truncate text-[11px] text-mirai-text-subtle" title={f.sheetTitle}>{f.sheetTitle}</div>}<div className="truncate text-[11px] text-mirai-text-muted" title={`${f.owner} · ${f.ministry}`}>{!currentYear && <span className="mr-1 font-medium text-mirai-text-secondary">{fyLabel(y.sheetYear)}実績</span>}{f.owner} · {f.ministry}</div>
                    {hint && <div className="mt-0.5 truncate text-[11px] text-mirai-text-subtle" title={hint.text}><span className="mr-1 rounded bg-mirai-surface-teal px-1 text-[10px] text-primary-accent">{hint.field}</span>{searchSnippet(hint.text, hit!.term)}</div>}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">{yen(y.balance)}</td>
                  <td className="px-2 py-1.5"><FundSparkline fund={f} sheetYears={sheetYears} current={y.sheetYear} /></td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">{yen(y.investments?.governmentTotal ?? null)}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-mirai-text-subtle">{yen(y.expense)}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">{yrs === null ? '—' : `${yrs >= 100 ? Math.round(yrs).toLocaleString() : yrs.toFixed(1)}年分`}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-mirai-text-subtle">{yen(y.returned)}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-mirai-text-subtle">{pct(y.adminRate)}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-mirai-text-subtle">{ownershipPercent(y.ownership)}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 tabular-nums text-mirai-text-subtle">{f.endDate ?? '—'}</td>
                  <td className="px-2 py-1.5"><div className="flex min-w-[9rem] flex-wrap gap-1">{signals.map(s => <span key={s} title={`${FUND_SIGNAL_LABELS[s]}：${FUND_SIGNAL_DESCRIPTIONS[s]}`}
                    className="whitespace-nowrap rounded-md bg-status-warn-bg px-1 py-0.5 text-[10px] font-bold text-status-warn-fg">{FUND_SIGNAL_SHORT[s]}</span>)}</div></td>
                </tr>; })}
              </tbody>
            </table>}
        </div>
      </section>
      {/* 表が主役の画面なので、詳細は右に並べる（左から名前を読んで選び、右で中身を見る）。狭い画面では全画面のシート。
          PC では右の列を常に置き、未選択のときは全体の推移と論点の概要を出す（開閉で表の幅が変わらないように） */}
      {!selected && <FundsOverview rows={matching} signal={signal} onSignal={setSignal} trend={trend} currentYear={currentYear}
        onYear={changeYear} filteredTrend={!!(ministry || matches || pidFilter)} />}
      {selected && <FundDetail key={`${selected.f.key}:${selected.y.sheetYear}`} fund={selected.f} year={selected.y} signals={selected.signals} onClose={() => setSelectedKey(null)}
        position={{ index: selectedIndex, total: filtered.length }}
        onPrev={selectedIndex > 0 ? () => setSelectedKey(filtered[selectedIndex - 1].f.key) : undefined}
        onNext={selectedIndex >= 0 && selectedIndex < filtered.length - 1 ? () => setSelectedKey(filtered[selectedIndex + 1].f.key) : undefined} />}
    </main>
  </div>;
}

/** 行の「推移」列。年版ごとの年度末残高（出資状況表は政府出資累計）の棒。表示中の年度の棒を濃くする */
function FundSparkline({ fund, sheetYears, current }: { fund: Fund; sheetYears: number[]; current: number }) {
  const values = sheetYears.map(sy => { const y = fund.years.find(v => v.sheetYear === sy); return y ? trendValue(y) : null; });
  const max = Math.max(0, ...values.map(v => v ?? 0));
  const label = sheetYears.map((sy, i) => `${fyLabel(sy)}末 ${values[i] === null ? '記載なし' : yen(values[i])}`).join('、');
  return <div role="img" aria-label={`推移：${label}`} title={label} className="flex h-5 w-12 items-end gap-0.5">
    {sheetYears.map((sy, i) => { const v = values[i];
      return <span key={sy} className={`flex-1 rounded-t-sm ${v === null ? 'h-px bg-mirai-border' : sy === current ? 'bg-primary' : 'bg-primary/35'}`}
        style={v === null ? undefined : { height: `${max > 0 ? Math.max(8, (v / max) * 100) : 8}%` }} />; })}
  </div>;
}

function FundDetail({ fund: f, year: y, signals, onClose, onPrev, onNext, position }: {
  /** year は表示中の年度の値（その年版に載っていなければ、それ以前で最後に載った年版） */
  fund: Fund; year: FundYear; signals: FundSignal[]; onClose: () => void;
  /** 表示中の並びでの前後（端・絞り込みで外れたときは undefined） */
  onPrev?: () => void; onNext?: () => void;
  position: { index: number; total: number };
}) {
  const panel = useRef<HTMLDivElement>(null);
  const fullScreen = useMediaQuery('(max-width: 1023px)', true);
  useDialogFocus(panel, onClose, fullScreen);
  const latestSheet = latestYear(f).sheetYear;
  const investment = y.sheetType === 'investment';
  return <aside ref={panel} tabIndex={-1} aria-label={`${f.name} の詳細`}
    className="fixed inset-0 z-50 overflow-y-auto bg-card p-4 text-xs lg:static lg:z-auto lg:min-h-0 lg:w-[380px] lg:shrink-0 min-[1700px]:w-[440px] lg:rounded-xl lg:border lg:border-mirai-border lg:shadow-soft">
    {/* 前後の基金へ（↑↓キーでも移れる） */}
    <div className="mb-2 flex items-center gap-1 border-b border-border pb-2">
      <Button variant="outline" size="xs" onClick={onPrev} disabled={!onPrev} aria-label="前の基金" className="border-mirai-border"><ChevronUp className="size-3.5" />前</Button>
      <Button variant="outline" size="xs" onClick={onNext} disabled={!onNext} aria-label="次の基金" className="border-mirai-border"><ChevronDown className="size-3.5" />次</Button>
      <span className="ml-1 tabular-nums text-mirai-text-muted">{position.index >= 0 ? `${position.index + 1} / ${position.total}` : '絞り込みの外'}</span>
      <span className="ml-auto hidden text-[10px] text-mirai-text-muted lg:inline">↑↓キーでも移れます</span>
      {/* 閉じるはパネルの一番上の段（前後移動と同じ段）の右端に置く */}
      <Button variant="ghost" size="icon-sm" aria-label="選択を解除" onClick={onClose} className="ml-1 lg:ml-2"><X /></Button>
    </div>
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <div className="text-[11px] text-mirai-text-muted">{fyLabel(y.sheetYear)}実績 · {f.ministry}{f.sheetNumber !== null && ` · 基金シート ${f.sheetNumber}`}</div>
        <h2 className="mt-1 text-sm font-bold">{f.name}</h2>
        {f.sheetTitle && <div className="text-mirai-text-subtle">{f.sheetTitle}</div>}
        <div className="mt-0.5 text-mirai-text-subtle">保有法人: {f.owner || '—'}{f.ownerForm && `（${OWNER_FORM_LABELS[f.ownerForm] ?? f.ownerForm}）`}</div>
      </div>
    </div>
    {signals.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{signals.map(s => <span key={s} title={FUND_SIGNAL_DESCRIPTIONS[s]}
      className="rounded-md bg-status-warn-bg px-1.5 py-0.5 text-[10px] font-bold text-status-warn-fg">{FUND_SIGNAL_LABELS[s]}</span>)}</div>}
    {/* 要点の数字（表示中の年度の基金シート） */}
    <FundDisclosure fund={f} />
    {!investment && (() => { const yrs = spendingYears(y); return <dl className="mt-3 grid grid-cols-2 gap-2">
      {([[`${fyLabel(y.sheetYear)}末の残高`, yen(y.balance)], [`${fyLabel(y.sheetYear)}の支出`, yen(y.expense)], ['残高÷支出', yrs === null ? '—' : `${yrs >= 100 ? Math.round(yrs).toLocaleString() : yrs.toFixed(1)}年分`], ['国庫返納', yen(y.returned)]] as [string, string][])
        .map(([label, value]) => <div key={label} className="rounded-xl bg-mirai-surface px-3 py-2">
          <dt className="text-[11px] text-mirai-text-muted">{label}</dt><dd className="text-base font-bold tabular-nums text-mirai-text">{value}</dd></div>)}
    </dl>; })()}
    <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1">
      <div><dt className="text-mirai-text-muted">造成年度</dt><dd>{f.createdYear ?? '—'}</dd></div>
      <div><dt className="text-mirai-text-muted">終了予定</dt><dd>{f.endDate ?? '—'}</dd></div>
      <div><dt className="text-mirai-text-muted">新規受付の終了</dt><dd>{f.newApplicationEndDate ?? '—'}</dd></div>
      <div><dt className="text-mirai-text-muted">運営の形態</dt><dd>{formLabels(f.operationForms, OPERATION_FORM_LABELS).join('・') || '—'}</dd></div>
      <div><dt className="text-mirai-text-muted">事業の形態</dt><dd>{formLabels(f.businessForms, BUSINESS_FORM_LABELS).join('・') || '—'}</dd></div>
    </dl>
    {!investment && <><h3 className="mb-1 mt-4 font-bold text-mirai-text-secondary">残高と収支の推移</h3>
    <FundYearBars years={f.years.filter(v => v.sheetType !== 'investment')} current={y.sheetYear} />
    <table className="mt-2 w-full table-fixed text-[11px]">
      <thead className="text-mirai-text-muted"><tr><th className="w-[30%] text-left font-normal" />{f.years.map(v => <th key={v.sheetYear} className={`text-right font-normal ${v.sheetYear === y.sheetYear ? 'font-bold text-mirai-text' : ''}`}>{fyLabel(v.sheetYear)}</th>)}</tr></thead>
      <tbody className="divide-y divide-border tabular-nums">
        {([['年度末の残高', v => yen(v.balance)], ['国からの交付', v => yen(v.granted)], ['支出', v => yen(v.expense)], ['うち管理費', v => yen(v.adminExpense)],
          ['管理費率', v => pct(v.adminRate)], ['国庫返納', v => yen(v.returned)], ['乖離率', v => pct(v.divergence)], ['保有割合', v => ownershipPercent(v.ownership)]] as [string, (v: FundYear) => string][])
          .map(([label, fmt]) => <tr key={label}><td className="py-1 text-mirai-text-muted">{label}</td>{f.years.map(v => <td key={v.sheetYear} className={`py-1 text-right ${v.sheetYear === y.sheetYear ? 'bg-mirai-surface-teal/60 font-medium' : ''}`}>{fmt(v)}</td>)}</tr>)}
      </tbody>
    </table>
    <p className="mt-1 text-[10px] text-mirai-text-muted">年度は実績の年度です（{f.years[0].sheetYear}〜{latestSheet}年版基金シートに記載された「前年度」の値）。残高はその年度の末の値です。</p></>}
    {f.compositions.length > 0 && <>
      <h3 className="mb-1 mt-4 font-bold text-mirai-text-secondary">造成の経緯（国費の投入）</h3>
      <ul className="m-0 list-none space-y-0.5 p-0">{f.compositions.map((c, i) => <li key={i} className="flex justify-between gap-2">
        <span className="text-mirai-text-subtle">{c.fiscalYear ?? '—'}年度 {budgetLabel(c.budget)}</span><span className="tabular-nums">{yen(c.amount)}</span></li>)}</ul>
    </>}
    <FundPayments fundKey={f.key} preferSheetYear={y.sheetYear} />
    {f.relatedProjects.length > 0 && <>
      <h3 className="mb-1 mt-4 font-bold text-mirai-text-secondary">造成元・関連の事業</h3>
      <ul className="m-0 list-none space-y-1 p-0">{f.relatedProjects.map(p => <li key={p.pid}>
        <Link href={unifiedProjectUrlForSheet(p.pid, p.sheetYear)} className="text-primary underline underline-offset-4 hover:text-primary-accent">{p.name}</Link>
        <span className="ml-1 text-[11px] text-mirai-text-muted">予算事業ID {p.pid}・{p.sheetYear - 1}年度まで</span></li>)}</ul>
    </>}
    {f.owner && <p className="mt-3"><Link href={`/budget-sankey?year=${y.sheetYear - 1}&frq=${encodeURIComponent(f.owner)}`} className="text-primary underline underline-offset-4 hover:text-primary-accent">保有法人「{f.owner}」への支出をサンキー図で見る</Link></p>}
    {/* 長い文章は折りたたむ（パネルの先頭は数字と推移で見比べられるように） */}
    {f.necessity && <LongText title="基金で行う必要性（府省の記載）" text={f.necessity} />}
    {f.ownershipBasis && <LongText title="保有割合の算定根拠（府省の記載）" text={f.ownershipBasis} />}
    <h3 className="mb-1 mt-4 font-bold text-mirai-text-secondary">低執行の基金の点検（府省の記載）</h3>
    <ul className="m-0 list-none space-y-0.5 p-0">{(Object.keys(INSPECTION_LABELS) as (keyof Fund['inspection'])[]).map(k => <li key={k} className="flex justify-between gap-2">
      <span className="text-mirai-text-subtle">{INSPECTION_LABELS[k]}</span><span className={f.inspection[k] ? 'font-bold text-status-warn-fg' : 'text-mirai-text-muted'}>{f.inspection[k] === true ? '該当' : f.inspection[k] === false ? '非該当' : '未記載・不明'}</span></li>)}</ul>
    {f.inspectionNote && <LongText title="点検の記載" text={f.inspectionNote} />}
    {f.overviewUrl && /^https?:\/\//.test(f.overviewUrl) && <p className="mt-3"><a href={f.overviewUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-4 hover:text-primary-accent">府省の事業概要 ↗</a></p>}
  </aside>;
}

/** 詳細の推移グラフ。年度ごとに年度末残高と支出の横棒を並べる（同じ物差し）。表示中の年度を濃くする */
function FundYearBars({ years, current }: { years: FundYear[]; current: number }) {
  const max = Math.max(0, ...years.flatMap(v => [v.balance ?? 0, v.expense ?? 0]));
  if (years.length < 2 || max <= 0) return null;
  const bar = (v: number | null, cls: string) => <span className="flex h-2 min-w-0 flex-1 items-center">
    {v !== null && v > 0 ? <span className={`h-full rounded-sm ${cls}`} style={{ width: `${Math.max(1, (v / max) * 100)}%` }} /> : <span className="h-px w-2 bg-mirai-border" />}</span>;
  return <figure className="m-0" aria-label="年度末の残高と支出の推移">
    <ul className="m-0 list-none space-y-1.5 p-0">{years.map(v => { const on = v.sheetYear === current;
      return <li key={v.sheetYear} className={`grid grid-cols-[3.75rem_1fr_4.5rem] items-center gap-x-2 gap-y-0.5 text-[11px] ${on ? '' : 'opacity-70'}`}>
        <span className={`row-span-2 tabular-nums ${on ? 'font-bold text-mirai-text' : 'text-mirai-text-muted'}`}>{fyLabel(v.sheetYear)}</span>
        {bar(v.balance, 'bg-primary')}<span className="text-right tabular-nums">{yen(v.balance)}</span>
        {bar(v.expense, 'bg-mirai-text-muted/50')}<span className="text-right tabular-nums text-mirai-text-muted">{yen(v.expense)}</span>
      </li>; })}</ul>
    <figcaption className="mt-1 flex gap-3 text-[10px] text-mirai-text-muted">
      <span className="flex items-center gap-1"><span className="inline-block h-2 w-3 rounded-sm bg-primary" />年度末の残高</span>
      <span className="flex items-center gap-1"><span className="inline-block h-2 w-3 rounded-sm bg-mirai-text-muted/50" />その年度の支出</span>
    </figcaption>
  </figure>;
}

function FundsHelp() {
  return <HeaderHelp id="funds-help" label="基金一覧の説明">
    <h2 className="mb-2 text-[13px] font-bold">基金とは</h2>
    <p className="text-mirai-text-subtle">複数年度にわたる事業の費用を、国があらかじめ法人（基金保有法人）に積み立てておく仕組みです。単年度の予算では対応しにくい事業に使われます。残高が大きいこと自体は問題ではありません。</p>
    <h2 className="mb-2 mt-4 text-[13px] font-bold">論点（絞り込みのボタン）</h2>
    <dl className="space-y-1.5 text-mirai-text-subtle">{FUND_SIGNALS.map(s => <div key={s}><dt className="inline font-bold text-mirai-text">{FUND_SIGNAL_LABELS[s]}：</dt><dd className="inline">{FUND_SIGNAL_DESCRIPTIONS[s]}</dd></div>)}</dl>
    <p className="mt-2 text-mirai-text-muted">いずれも確かめる手がかりで、不適切さの判定ではありません。</p>
    <h2 className="mb-2 mt-4 text-[13px] font-bold">データについて</h2>
    <ul className="m-0 list-disc space-y-1 pl-4 text-mirai-text-subtle">
      <li>RSシステムの基金シート（RS公開API）。金額・率は府省の記載どおりで、このサイトでは検証していません。</li>
      <li>出資状況表は法人への出資累計を詳細に表示します。通常の基金残高・支出の合計には含めません。点検の未記載は非該当と区別します。</li>
      <li>「過年度含む」では各基金を最後に掲載された年度で1件ずつ表示し、異なる年度の残高を合算しません。年度を指定すると、その年度の掲載分だけを集計します。</li>
      <li>0円はゼロの記載がある場合、— は未記載・対象外など金額を確認できない場合です。合計は各項目の記載分で、年度により対象の基金は異なります。</li>
      <li>終了予定日・新規受付終了日や低執行の点検は、過去の年度でも最新の掲載情報を使います。</li>
      <li>シート年度 N の「前年度」の値は年度 N−1 の実績です。残高は年度 N−1 の末（年度 N の初め）の値です。</li>
      <li>造成元の事業は、基金シートに記載された関連レビューシート・造成の経緯から引き当てています（全基金の約3分の1）。</li>
    </ul>
  </HeaderHelp>;
}

function LongText({ title, text }: { title: string; text: string }) {
  return <details className="mt-3 rounded-lg border border-border px-3 py-2">
    <summary className="cursor-pointer font-bold text-mirai-text-secondary">{title}</summary>
    <p className="mt-2 whitespace-pre-wrap leading-relaxed text-mirai-text-subtle">{text}</p>
  </details>;
}

/** 未選択のときの右の列。全体の推移（年度を選べる）と、論点ごとの基金数と残高の合計（クリックで絞り込み） */
function FundsOverview({ rows, signal, onSignal, trend, currentYear, onYear, filteredTrend }: {
  rows: FundRow[]; signal: FundSignal | null; onSignal: (s: FundSignal | null) => void;
  trend: FundTotals[]; currentYear: number | null; onYear: (sheetYear: number) => void;
  /** 府省・検索・事業で絞った合計か */
  filteredTrend: boolean;
}) {
  const max = Math.max(0, ...trend.flatMap(t => [t.balance ?? 0, t.expense ?? 0]));
  const width = (n: number | null) => n !== null && n > 0 && max > 0 ? Math.max(1, (n / max) * 100) + '%' : '0%';
  return <aside aria-label="全体の推移と論点の概要" className="hidden min-h-0 w-[380px] shrink-0 overflow-y-auto min-[1700px]:w-[440px] rounded-xl border border-mirai-border bg-card p-4 text-xs shadow-soft lg:block">
    {trend.length > 1 && max > 0 && <section aria-label="残高と支出の推移" className="mb-4 border-b border-border pb-4">
      <h2 className="text-sm font-bold">残高と支出の推移{filteredTrend && <span className="ml-1 text-xs font-normal text-mirai-text-muted">（絞り込み中）</span>}</h2>
      <p className="mt-1 leading-relaxed text-mirai-text-muted">年度別に金額の記載がある分を合計します（出資状況表は除く）。年度を選ぶと表をその年度に切り替えます。</p>
      <ul className="m-0 mt-2 list-none space-y-1 p-0">{trend.map(t => { const on = t.sheetYear === currentYear;
        return <li key={t.sheetYear}><button type="button" aria-pressed={on} onClick={() => onYear(t.sheetYear)}
          className={`grid w-full grid-cols-[3.75rem_1fr_4.75rem] items-center gap-x-2 gap-y-0.5 rounded-lg px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${on ? 'bg-mirai-surface-teal' : 'hover:bg-mirai-surface'}`}>
          <span className={`row-span-2 tabular-nums ${on ? 'font-bold text-primary-accent' : 'text-mirai-text-subtle'}`}>{fyLabel(t.sheetYear)}<span className="block text-[10px] font-normal text-mirai-text-muted">{t.count}基金</span></span>
          <span className="flex h-2.5 items-center"><span className="h-full rounded-sm bg-primary" style={{ width: width(t.balance) }} /></span>
          <span className="text-right font-bold tabular-nums text-mirai-text">{yen(t.balance)}</span>
          <span className="flex h-2.5 items-center"><span className="h-full rounded-sm bg-mirai-text-muted/50" style={{ width: width(t.expense) }} /></span>
          <span className="text-right tabular-nums text-mirai-text-muted">{yen(t.expense)}</span>
        </button></li>; })}</ul>
      <p className="mt-1 flex flex-wrap gap-x-3 text-[10px] text-mirai-text-muted">
        <span className="flex items-center gap-1"><span className="inline-block h-2 w-3 rounded-sm bg-primary" />年度末の残高</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2 w-3 rounded-sm bg-mirai-text-muted/50" />その年度の支出</span>
        <span>国庫返納 {trend.map(t => `${fyLabel(t.sheetYear)} ${yen(t.returned)}`).join('・')}</span>
      </p>
    </section>}
    <h2 className="text-sm font-bold">論点ごとの基金<span className="ml-1 text-xs font-normal text-mirai-text-muted">{currentYear ? fyLabel(currentYear) : '各基金の最終掲載年度'}</span></h2>
    <p className="mt-1 leading-relaxed text-mirai-text-muted">表の行を選ぶと、ここにその基金の詳細が出ます（↑↓キーで前後の基金に移れます）。論点を選ぶと表を絞り込みます。</p>
    <ul className="m-0 mt-3 list-none space-y-1 p-0">
      {FUND_SIGNALS.map(s => {
        const hit = rows.filter(r => r.signals.includes(s));
        const balance = currentYear && fundTotalsForYear(hit.map(r => r.f), currentYear).balance;
        const active = signal === s;
        return <li key={s}>
          <Button variant="ghost" onClick={() => onSignal(active ? null : s)} aria-pressed={active} title={FUND_SIGNAL_DESCRIPTIONS[s]}
            className={`h-auto w-full justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-xs font-normal ${active ? 'bg-mirai-surface-teal text-primary-accent hover:bg-mirai-surface-teal' : 'hover:bg-mirai-surface'}`}>
            <span className="min-w-0"><span className="block font-bold text-mirai-text">{FUND_SIGNAL_LABELS[s]}</span>
              <span className="block truncate text-[11px] text-mirai-text-muted">{FUND_SIGNAL_DESCRIPTIONS[s]}</span></span>
            <span className="shrink-0 text-right tabular-nums"><span className="block font-bold text-mirai-text">{hit.length}基金</span>
              {balance !== null && <span className="block text-[11px] text-mirai-text-muted">残高 {formatBudgetFromYen(balance)}</span>}</span>
          </Button>
        </li>;
      })}
    </ul>
    <p className="mt-3 text-[11px] leading-relaxed text-mirai-text-muted">いずれも確かめる手がかりで、不適切さの判定ではありません。金額は府省の記載どおりです。</p>
  </aside>;
}
