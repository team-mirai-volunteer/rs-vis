'use client';

/**
 * 統合ビュー（メニュー名「統合ビュー」）。
 *
 * 国の歳出予算（一般会計＋特別会計）を 会計 → 所管 → 組織/勘定 → 項 → 目 → 事業区分（RS事業／非事業／未突合）
 * → 事業(支出) → 支出先 の1本のグラフで見る。列は畳み込めるので、プリセットで
 * 「RSのみ」（/sankey-svg 相当）「予算書のみ」（/mof-sankey 相当）「統合」「項→目→事業」を切り替える。
 *
 * セレクタは予算年度のみ（RSシート年度は生成時に内部で解決済み。metadata.rsSheetYear）。
 * データは事前生成の `public/data/unified-budget-{予算年度}-graph.json` をブラウザが直接読む（/sankey-svg と同じ）。
 * 変換（絞り込み → 列の畳み込み → TopN）は app/lib/unified-budget/transform.ts の純関数。
 *
 * 追加ビューとして実装しており、既存ページ（/sankey-svg・/mof-sankey 等）のコードには触れていない
 * （設計 5.2）。
 */

import LoadingSpinner from '@/client/components/LoadingSpinner';
import { useDeferredValue, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { LATEST_ACTUAL_FISCAL_YEAR } from '@/app/lib/rs-fiscal-year';
import { awardOffice } from '@/app/lib/unified-budget/request-awards';
import { GENERAL_REQUEST, REQUEST_OFFICES, REQUEST_OVERVIEW_YEAR, requestAmount } from '@/app/lib/unified-budget/request-2027';
import { SPECIAL_ACCOUNTS, SPECIAL_GROSS, specialAmount } from '@/app/lib/unified-budget/special-request-2027';
import type { BrowserAmountStatus } from '@/app/lib/rs-amount-status';
import { UNIFIED_BASES_BY_YEAR, UNIFIED_BASIS_LABELS, UNIFIED_BASIS_MOF_MEASURE, UNIFIED_RS_MINISTRY_MEASURE, isRsMinistryBasis, unifiedFileBasis, unifiedGraphFileName, type UnifiedBasis, type UnifiedColumn, type UnifiedGraph } from '@/types/unified-budget';
import { UNIFIED_COLUMNS } from '@/types/unified-budget';
import {
  UNIFIED_PRESET_COLUMNS,
  UNIFIED_PROGRAM_SORT_SHORT,
  hasScoreRange,
  type UnifiedOffset,
  type UnifiedPolicyScores,
  UNIFIED_SCORE_FIELDS,
  type UnifiedProgramSort,
  type UnifiedTopN,
  type UnifiedViewFilter,
  type UnifiedViewNode,
  type UnifiedSearchHistory,
  type UnifiedSearchSnapshot,
} from '@/types/unified-budget-view';
import { usePolicySummary } from '@/client/components/unified-budget/policy-summary-cache';
import { useProjectSortMetrics } from '@/client/hooks/useProjectSortMetrics';
import { buildProgramRanking, programSortNeedsMetrics, programSortNeedsScore } from '@/app/lib/unified-budget/program-sort';
import type { LabelDensity } from '@/types/mof-hierarchy';
import { applyFilter, applyTopN, collapseColumns, countByColumn, offsetToReveal, sortForDisplay, toRsMinistryGraph, toViewGraph } from '@/app/lib/unified-budget/transform';
import { AppHeader, useRememberView } from '@/components/navigation/AppHeader';
import { YearSelect } from '@/components/navigation/YearSelect';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import { UnifiedSankeyChart } from '@/client/components/unified-budget/UnifiedSankeyChart';
import { autoLabelFontPx, LABEL_FONT_PX_FULL_HD } from '@/app/lib/unified-budget/label-font';
import { UnifiedControls } from '@/client/components/unified-budget/UnifiedControls';
import { UnifiedHelp } from '@/client/components/unified-budget/UnifiedHelp';
import { UnifiedViewSelect } from '@/client/components/unified-budget/UnifiedViewSelect';
import { UnifiedBasisSelect } from '@/client/components/unified-budget/UnifiedBasisSelect';
import { UnifiedSettings } from '@/client/components/unified-budget/UnifiedSettings';
import { Button } from '@/components/ui/button';
import { SlidersHorizontal } from 'lucide-react';
import { useMediaQuery } from '@/client/hooks/useMediaQuery';
import { applySankeyQueryToUnifiedFilter } from '@/client/lib/unified-ai-filter';
import { parseFilter, serializeFilter } from '@/app/lib/unified-budget/filter-url';
import { atomicMinistryOptions } from '@/app/lib/unified-budget/ministry-names';
import { useAiResultHandler } from '@/client/lib/ai/result-handler';
import type { SankeyChatResult } from '@/types/sankey-ai-chat';
import { cn } from '@/lib/utils';
import { FLOW_SCALE_BASE, FLOW_SCALE_DEFAULT, parseFlowScale } from '@/client/lib/unified-flow-scale';
import { matchBudgetLine, resolveSelection } from '@/app/lib/unified-budget/selection';

const AVAILABLE_YEARS = Object.keys(UNIFIED_BASES_BY_YEAR).map(Number).sort((a, b) => b - a);
const DEFAULT_BASIS: UnifiedBasis = 'settlement';
const basesOf = (year: number): readonly UnifiedBasis[] => UNIFIED_BASES_BY_YEAR[year] ?? ['initial'];
/** 実績を追える決算を優先。決算未収録の年度は最初に使える基準に戻す。 */
const coerceBasis = (year: number, basis: UnifiedBasis | null | undefined): UnifiedBasis =>
  basis && basesOf(year).includes(basis) ? basis : basesOf(year).includes(DEFAULT_BASIS) ? DEFAULT_BASIS : basesOf(year)[0];
/** 年度の指定がなければ支出実績がある最新年。決算を指定したリンクでは決算のある年を選ぶ。 */
function yearFromParams(params: Pick<URLSearchParams, 'get'>): number {
  const year = Number(params.get('year') ?? params.get('fiscalYear'));
  if (AVAILABLE_YEARS.includes(year)) return year;
  const settlement = params.get('b') === 'settlement';
  return AVAILABLE_YEARS.find(y => y <= LATEST_ACTUAL_FISCAL_YEAR && (!settlement || basesOf(y).includes('settlement')))
    ?? LATEST_ACTUAL_FISCAL_YEAR;
}
/** 読み込んだグラフのキー。府省庁基準は同年度の当初予算または概算要求のファイルを共有する */
const graphKey = (year: number, basis: UnifiedBasis) => `${year}-${unifiedFileBasis(basis, year)}`;

// undefined は状態データを使わない年度、null は取得失敗。失敗時も正の金額と経路は表示できる。
type GraphEntry = { graph: UnifiedGraph; status?: BrowserAmountStatus | null };
const UNVERIFIED_AMOUNTS: BrowserAmountStatus = { budget: {}, execution: {}, initial: {}, supplementary: {} };

async function fetchAmounts(sheetYear: number, signal: AbortSignal): Promise<BrowserAmountStatus | null> {
  try {
    const response = await fetch(`/data/rs${sheetYear}-amount-status.json`, { signal, cache: 'no-cache' });
    if (!response.ok) return null;
    const status: BrowserAmountStatus = await response.json();
    return status?.initial && status.supplementary && status.budget && status.execution ? status : null;
  } catch (e) {
    if (signal.aborted) throw e;
    return null;
  }
}

async function fetchGraph(year: number, basis: UnifiedBasis, signal: AbortSignal): Promise<GraphEntry> {
  // 前回の閲覧時と同じURLでも、デプロイで参照する年版や収録列が変わるため再検証する。
  const [data, amounts] = await Promise.all([
    fetch(`/data/${unifiedGraphFileName(year, basis)}`, { signal, cache: 'no-cache' }),
    year <= LATEST_ACTUAL_FISCAL_YEAR ? fetchAmounts(year + 1, signal) : undefined,
  ]);
  if (!data.ok) throw new Error(`統合グラフ（${year}年度・${UNIFIED_BASIS_LABELS[basis]}）を取得できませんでした: ${data.status}`);
  const graph: UnifiedGraph = await data.json();
  if (amounts === undefined) return { graph };
  return { graph, status: graph.metadata.rsSheetYear === year + 1 ? amounts : null };
}

/** 列 → URL パラメータ名の短縮（t=TopN, o=表示位置） */
const COL_KEY: Record<UnifiedColumn, string> = {
  revenue: 'rv',
  account: 'ac',
  ministry: 'mi',
  organization: 'or',
  section: 'se',
  koumoku: 'ko',
  program: 'pr',
  'program-spending': 'ps',
  recipient: 're',
  award: 'aw',
};
const KEY_COL = Object.fromEntries(Object.entries(COL_KEY).map(([c, k]) => [k, c])) as Record<string, UnifiedColumn>;

/** 事業列の並べ替え → URL の sort（金額＝既定は省く） */
const SORT_KEY: Record<UnifiedProgramSort, string> = { amount: '', 'score-asc': 'sa', 'score-desc': 'sd', years: 'yr', diff: 'df', ratio: 'dr' };
const parseProgramSort = (v: string | null): UnifiedProgramSort =>
  (Object.keys(SORT_KEY) as UnifiedProgramSort[]).find(k => k !== 'amount' && SORT_KEY[k] === v) ?? 'amount';

/** 事業詳細パネルの上端と左上カード行の下端の間隔(px) */
const SIDE_PANEL_GAP_PX = 8;

function parseColumns(raw: string | null): UnifiedColumn[] | null {
  if (!raw) return null;
  const cols = raw
    .split(',')
    .map(k => KEY_COL[k])
    .filter((c): c is UnifiedColumn => !!c);
  return cols.length > 0 ? UNIFIED_COLUMNS.filter(c => cols.includes(c)) : null;
}
function columnsFromParams(params: Pick<URLSearchParams, 'get'>) {
  const columns = parseColumns(params.get('cols'));
  // 以前のリンクから落札を開く場合も同じプリセットに必要な列だけを追加する。
  if (yearFromParams(params) === REQUEST_OVERVIEW_YEAR &&
      (params.get('sel')?.startsWith('aw-fy-') || params.get('faw') === 'awards')) {
    const current = columns ?? UNIFIED_PRESET_COLUMNS.full;
    return UNIFIED_COLUMNS.filter(c => current.includes(c) || c === 'ministry' || c === 'award');
  }
  if (columns) return columns;
  const scope = params.get('faw');
  if (scope === 'awards' || scope === 'exact') {
    return UNIFIED_COLUMNS.filter(c => UNIFIED_PRESET_COLUMNS.full.includes(c) || c === 'award');
  }
  return UNIFIED_PRESET_COLUMNS.full;
}

const serializeColumns = (cols: UnifiedColumn[]) => UNIFIED_COLUMNS.filter(c => cols.includes(c)).map(c => COL_KEY[c]).join(',');

function parsePerColumn(params: URLSearchParams, prefix: 't' | 'o'): Partial<Record<UnifiedColumn, number>> {
  const out: Partial<Record<UnifiedColumn, number>> = {};
  for (const c of UNIFIED_COLUMNS) {
    const v = params.get(`${prefix}${COL_KEY[c]}`);
    if (v !== null && v !== '' && !Number.isNaN(Number(v))) out[c] = Number(v);
  }
  return out;
}


export default function UnifiedBudgetSankeyPage() {
  return (
    <Suspense fallback={<LoadingSpinner fullscreen />}>
      <UnifiedBudgetSankeyContent />
    </Suspense>
  );
}

function CenterMessage({ text, error }: { text: string; error?: boolean }) {
  return (
    <div className="fixed inset-0 flex items-center justify-center bg-background">
      <p className={error ? 'text-sm text-destructive' : 'text-sm text-mirai-text-muted'}>{text}</p>
    </div>
  );
}

// 初期の概算要求リンクも通常のノード選択と会計フィルターに読み替える。
function selectedFromParams(params: Pick<URLSearchParams, 'get'>) {
  const id = params.get('sel');
  if (!id || yearFromParams(params) !== REQUEST_OVERVIEW_YEAR) return id;
  if (params.get('account') === 'special') {
    const a = SPECIAL_ACCOUNTS.find(account => account.id === id);
    return a ? 'acct-sp-' + a.label : id;
  }
  if (id === 'total' || id === 'request') return 'acct-general';
  if (id === 'investment' || id === 'demand') return 'request-' + id;
  const office = REQUEST_OFFICES.find(o => o.id === id);
  if (office?.id === 'debt') return 'sec-general|財務省|財務本省||080|国債費';
  return office ? 'min-' + office.label : id;
}

function filterFromParams(params: URLSearchParams) {
  const filter = parseFilter(params);
  if (yearFromParams(params) === REQUEST_OVERVIEW_YEAR && filter.awardScope === 'awards') {
    const kind = params.get('fevidence');
    if (kind === 'period' || kind === 'budget' || kind === 'archive') filter.evidence = kind;
    // 旧リンクでは調達ポータルの発注機関名で絞り込んでいた。
    filter.ministries = [...new Set(filter.ministries.map(awardOffice))];
  }
  if (yearFromParams(params) === REQUEST_OVERVIEW_YEAR && params.get('account') === 'special') {
    filter.accountTypes = ['special'];
    filter.includeCollapsedAccounts = true;
  }
  return filter;
}

function UnifiedBudgetSankeyContent() {
  const searchParams = useSearchParams();
  const [year, setYear] = useState(() => yearFromParams(searchParams));
  const [basis, setBasis] = useState(() => coerceBasis(year, searchParams.get('b') as UnifiedBasis | null));
  const [visibleColumns, setVisibleColumns] = useState<UnifiedColumn[]>(() => columnsFromParams(searchParams));
  const [topN, setTopN] = useState<UnifiedTopN>(() => parsePerColumn(searchParams, 't'));
  const [offset, setOffset] = useState<UnifiedOffset>(() => parsePerColumn(searchParams, 'o'));
  const [programSort, setProgramSort] = useState<UnifiedProgramSort>(() => parseProgramSort(searchParams.get('sort')));
  // 要求書と予算書を往復するときだけ、移動先の読み込みまで選択元の項・目を参照する。
  const [previousLines, setPreviousLines] = useState<readonly UnifiedViewNode[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(() => selectedFromParams(searchParams));
  const [searchHistory, setSearchHistory] = useState<UnifiedSearchHistory>(() => {
    // 事業者別からの「戻る」ではこのページが再度マウントされる。
    const state = typeof window !== 'undefined' ? window.history.state : null;
    return { revision: 0, restore: state?.budgetResults, fromResults: state?.fromBudgetResults };
  });
  /** 利用者が明示した文字サイズ（URL の fs）。null は自動（画面の大きさから決める） */
  const [fontPxOverride, setFontPxOverride] = useState<number | null>(() => Number(searchParams.get('fs')) || null);
  const [autoFontPx, setAutoFontPx] = useState(LABEL_FONT_PX_FULL_HD);
  useEffect(() => {
    const update = () => setAutoFontPx(autoLabelFontPx(window.innerWidth, window.innerHeight));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  const fontPx = fontPxOverride ?? autoFontPx;
  // 自動の値に戻したときは明示をやめる（URL にも載せない）
  const setFontPx = useCallback((value: number) => setFontPxOverride(value === autoFontPx ? null : value), [autoFontPx]);
  const [flowScale, setFlowScale] = useState(() => parseFlowScale(searchParams.get('th')));
  const [labelDensity, setLabelDensity] = useState<LabelDensity>(() => (searchParams.get('ld') === 'major' ? 'major' : 'all'));
  const [filterOpen, setFilterOpen] = useState(searchParams.get('ffp') === '1');
  // AI ナビ（ヘッダーの AI ボタン）の結果をこのページで受け取り、絞り込みに写す。
  // 手動の絞り込み条件そのものは保持し、AI が設定した条件も同じ状態として既存の × で消す
  useAiResultHandler(useCallback((result: SankeyChatResult) => {
    // RS に対する条件を、別の年度や当初予算・執行額には適用しない。
    const fiscalYear = Number(result.query.year) - 1;
    if (AVAILABLE_YEARS.includes(fiscalYear)) setYear(fiscalYear);
    const { budget, ministries } = result.query.filter;
    if (budget.min != null || budget.max != null || ministries.length > 0) setBasis('ministry');
    setFilter(f => applySankeyQueryToUnifiedFilter(f, result.query).filter);
    setOffset({});
    setFilterOpen(false);
  }, []));
  // sm 以上: 表示数カードは左上、設定は右上の検索クラスタ内。sm 未満: 右上の 1 ボタンに両方を畳む。
  // CSS で隠すだけだと同じボタンが DOM に二重に存在するので、メディアクエリで出し分ける
  const wideControls = useMediaQuery('(min-width: 640px)');
  // 左上のカード行は列数・データで折り返して高さが変わる。詳細パネルの上端をこの行の実下端（図コンテナ基準）に合わせて被らないようにする。
  // ResizeObserver だけだと行の中身が後から増えたときに取りこぼすため、毎レンダーでも測り直す
  const controlsRowRef = useRef<HTMLDivElement>(null);
  const [controlsBottom, setControlsBottom] = useState(0);
  const measureControls = useCallback(() => {
    const el = controlsRowRef.current;
    setControlsBottom(el ? el.offsetTop + el.offsetHeight : 0);
  }, []);
  // 中身が後から増える分は毎レンダーの測り直しで、ウィンドウ幅などの変化は ResizeObserver で拾う
  useLayoutEffect(measureControls);
  useEffect(() => {
    const el = controlsRowRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measureControls);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measureControls, wideControls]);
  /** sm 未満で表示数・設定を開いているか */
  const [mobileControlsOpen, setMobileControlsOpen] = useState(false);
  const [savedFilter, setFilter] = useState<UnifiedViewFilter>(() => {
    const f = filterFromParams(searchParams);
    // URL に絞り込みの指定が無く「RSのみ」の列構成で開いたときは、非事業ノードを出さない（/sankey-svg と同じ見え方）
    if (searchParams.get('fnrs') === null && searchParams.get('cols') === serializeColumns(UNIFIED_PRESET_COLUMNS.rs)) f.showNonRs = false;
    return f;
  });

  // 以前の年度で指定した支出やRS契約との一致のみの条件を、実績がない概算要求に適用しない。
  // 年度を戻せば条件も戻る。事業名・所管・金額などの共通の条件はそのまま引き継ぐ。
  const filter = useMemo<UnifiedViewFilter>(() => {
    if (year !== REQUEST_OVERVIEW_YEAR) return savedFilter;
    return { ...savedFilter,
      ...(savedFilter.awardScope === 'exact' && { awardScope: 'all' as const, nameQuery: '' }),
      spendingMin: '', spendingMax: '', recipientMin: '', recipientMax: '', recipientQuery: '',
      recipientRegex: false, recipientIncludeSub: false, subcontract: 'any', subcontractMinDepth: 2 };
  }, [savedFilter, year]);

  const [graphs, setGraphs] = useState<Map<string, GraphEntry>>(new Map());
  // 年度を変えたときはその年度で利用できる基準に戻す
  const effectiveBasis = coerceBasis(year, basis);
  useEffect(() => {
    if (effectiveBasis !== basis) setBasis(effectiveBasis);
  }, [effectiveBasis, basis]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const key = graphKey(year, effectiveBasis);
    if (graphs.has(key)) {
      setLoading(false);
      setError(null);
      return;
    }
    // 年度や基準を切り替えたら、不要になった大きなグラフの転送・解析を止める。
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError(null);
    fetchGraph(year, effectiveBasis, signal)
      .then(g => {
        if (!signal.aborted) setGraphs(prev => new Map(prev).set(key, g));
      })
      .catch((e: Error) => !signal.aborted && setError(e.message))
      .finally(() => !signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [year, effectiveBasis, graphs]);

  const entry = graphs.get(graphKey(year, effectiveBasis));
  const graph = entry?.graph ?? null;
  const status = entry?.status === null ? UNVERIFIED_AMOUNTS : entry?.status;
  const rsMinistryMode = isRsMinistryBasis(effectiveBasis);

  // 変換パイプライン。絞り込み・畳み込みまでは browse（サイドパネル用・全件）、TopN 後が図用。
  // 府省庁基準は MOF 側を捨てて RS府省庁 → 事業 に組み替える（旧 /sankey-svg 相当）
  const base = useMemo(() => {
    if (!graph) return null;
    const amountStatus = effectiveBasis === 'settlement' ? status?.execution
      : effectiveBasis === 'ministry' || effectiveBasis === 'request' ? undefined : status?.[effectiveBasis];
    const view = toViewGraph(graph, { keepZeroPrograms: rsMinistryMode, amountStatus });
    return rsMinistryMode ? toRsMinistryGraph(view, status) : view;
  }, [graph, rsMinistryMode, effectiveBasis, status]);

  // metadata.totals.rsProgram は目からの流入を含む描画用の合計。
  const rsProgramTotal = useMemo(() => base?.nodes.reduce((sum, node) =>
    node.details.column === 'program' && node.details.kind === 'rs' ? sum + node.value : sum, 0) ?? 0, [base]);

  /** この基準・年度に存在する列（支出の無い年度は事業(支出)・支出先が無い。府省庁基準は 予算総計(会計列)・府省庁・事業〜支出先） */
  const availableColumns = useMemo<UnifiedColumn[]>(() => {
    if (!base) return [...UNIFIED_COLUMNS];
    const present = new Set(base.nodes.map(n => n.details.column));
    return UNIFIED_COLUMNS.filter(c => present.has(c));
  }, [base]);
  const effectiveColumns = useMemo(() => {
    const cols = visibleColumns.filter(c => availableColumns.includes(c));
    // 税目から事業への架空の直接充当を作らないよう、歳入の接続先の会計は残す。
    if (cols.includes('revenue') && !cols.includes('account')) return UNIFIED_COLUMNS.filter(c => c === 'account' || cols.includes(c));
    return cols.length > 0 ? cols : availableColumns.filter(c => c === 'ministry' || c === 'section' || c === 'program');
  }, [visibleColumns, availableColumns]);
  // 政策評価スコアの絞り込みは /api/policy-summary（RSシート年度）が要る。範囲を指定したときだけ読む。
  // 取得前（undefined）・取得失敗（null）のときは ctx.policy を渡さず、スコアの絞り込みは効かせない
  const scoreFilterActive = UNIFIED_SCORE_FIELDS.some(s => hasScoreRange(filter[s.field])) || hasScoreRange(filter.years) || filter.outcome !== '';
  // 並べ替えの値（総合点・継続年数・差額）も、その並べ替えを選んだときだけ読む。暫定（API）ビューには無い
  const sheetYear = graph ? graph.metadata.rsSheetYear : null;
  const policySummary = usePolicySummary((scoreFilterActive || programSortNeedsScore(programSort)) && sheetYear !== null ? sheetYear : null);
  const sortMetrics = useProjectSortMetrics(programSortNeedsMetrics(programSort) && sheetYear !== null ? sheetYear : null);
  const programRanking = useMemo(
    () => buildProgramRanking(programSort, { policy: policySummary?.items, metrics: sortMetrics }),
    [programSort, policySummary, sortMetrics]
  );
  const programSortStatus = programSort === 'amount' ? 'ready'
    : sheetYear === null ? 'unavailable'
    : (programSortNeedsScore(programSort) ? policySummary : sortMetrics) === undefined ? 'loading'
    : programRanking ? 'ready' : 'unavailable';
  const policyScores = useMemo<UnifiedPolicyScores | undefined>(() => {
    if (!policySummary) return undefined;
    const out: UnifiedPolicyScores = {};
    for (const [pid, e] of Object.entries(policySummary.items)) out[pid] = { o: e.o, d: e.d, e: e.e, t: e.t, x: e.x, n: e.n, y: e.y ?? null, oi: e.oi, oa: e.oa };
    return out;
  }, [policySummary]);
  const filterCtx = useMemo(() => ({ policy: policyScores }), [policyScores]);
  // 絞り込みの反映は入力より遅らせる（1 文字ごとに全ノードの絞り込みと再配置が走り、入力が引っかかるため）。
  // 入力欄は filter に直結したまま即座に反応し、図の計算は途中の値を飛ばして最新だけ行う
  const deferredFilter = useDeferredValue(filter);
  const filtered = useMemo(() => (base ? applyFilter(base, deferredFilter, filterCtx) : null), [base, deferredFilter, filterCtx]);
  const collapsed = useMemo(() => (filtered ? collapseColumns(filtered, effectiveColumns) : null), [filtered, effectiveColumns]);
  const columnCounts = useMemo(() => (collapsed ? countByColumn(collapsed) : {}), [collapsed]);
  const display = useMemo(
    () => (collapsed ? sortForDisplay(applyTopN(collapsed, topN, offset, programRanking), programRanking) : null),
    [collapsed, topN, offset, programRanking]
  );
  // 読み込み中は選択を維持し、読み込み後は移動先の年度・基準にあるノードへ解決する。
  // 子の選択解除から古い年度の URL を push しないよう、描画と URL 同期にも解決済み ID を使う。
  const resolvedSelectedId = base
    ? resolveSelection(selectedId, [...base.nodes, ...(display?.nodes ?? [])])
      ?? (previousLines && matchBudgetLine(selectedId, previousLines, base.nodes))
    : selectedId;
  useEffect(() => {
    if (base && resolvedSelectedId !== selectedId) setSelectedId(resolvedSelectedId);
    if (base && previousLines) setPreviousLines(null);
  }, [base, resolvedSelectedId, selectedId, previousLines]);

  // 選択ノード（一覧のリンク・検索・URL から来る）が TopN の窓から溢れて図に無いときは、
  // その列の表示位置をノードが窓に入るところまで動かす。「図には出ていません」で止まらないようにする
  useEffect(() => {
    if (!resolvedSelectedId || !collapsed || !display) return;
    if (display.nodes.some(n => n.id === resolvedSelectedId)) return;
    const patch = offsetToReveal(collapsed, topN, offset, resolvedSelectedId, programRanking);
    if (patch) setOffset(o => ({ ...o, ...patch }));
  }, [resolvedSelectedId, collapsed, display, topN, offset, programRanking]);
  // 絞り込みの選択肢は共管（「内閣府及び厚生労働省」など）を分解した単独の省庁だけ。判定側（applyFilter）が共管を含めて残す
  const ministries = useMemo(() => (base ? atomicMinistryOptions(base.nodes.filter(n => n.details.column === 'ministry').map(n => n.name)) : []), [base]);

  // URL 同期
  const rememberView = useRememberView();
  useEffect(() => {
    if (!graph) return;
    const params = new URLSearchParams();
    params.set('year', String(year));
    params.set('b', effectiveBasis);
    // 年度による一時的な非表示を、ユーザーが列を隠した設定として保存しない。
    params.set('cols', serializeColumns(visibleColumns));
    for (const c of UNIFIED_COLUMNS) {
      if (topN[c] !== undefined) params.set(`t${COL_KEY[c]}`, String(topN[c]));
      if (offset[c]) params.set(`o${COL_KEY[c]}`, String(offset[c]));
    }
    if (programSort !== 'amount') params.set('sort', SORT_KEY[programSort]);
    if (resolvedSelectedId) params.set('sel', resolvedSelectedId);
    if (fontPxOverride !== null) params.set('fs', String(fontPxOverride));
    if (flowScale !== FLOW_SCALE_DEFAULT) params.set('th', String(Number((flowScale * FLOW_SCALE_BASE).toFixed(8))));
    params.set('ld', labelDensity);
    serializeFilter(params, filter);
    if (year === REQUEST_OVERVIEW_YEAR && filter.awardScope === 'awards' && filter.evidence) params.set('fevidence', filter.evidence);
    if (filterOpen) params.set('ffp', '1');
    rememberView?.('/budget-sankey', year, params.toString());
    const next = `?${params.toString()}`;
    if (next !== window.location.search) {
      const { budgetResults, fromBudgetResults } = window.history.state ?? {};
      window.history.replaceState({ budgetResults, fromBudgetResults }, '', next);
    }
  }, [rememberView, graph, year, effectiveBasis, visibleColumns, topN, offset, programSort, resolvedSelectedId, fontPxOverride, flowScale, labelDensity, filter, filterOpen]);

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      setSearchHistory(prev => ({
        revision: prev.revision + 1, restore: event.state?.budgetResults, fromResults: event.state?.fromBudgetResults,
      }));
      const params = new URLSearchParams(window.location.search);
      const restoredYear = yearFromParams(params);
      setYear(restoredYear);
      setBasis(coerceBasis(restoredYear, params.get('b') as UnifiedBasis | null));
      setVisibleColumns(columnsFromParams(params));
      setTopN(parsePerColumn(params, 't'));
      setOffset(parsePerColumn(params, 'o'));
      setProgramSort(parseProgramSort(params.get('sort')));
      setSelectedId(selectedFromParams(params));
      setFontPxOverride(Number(params.get('fs')) || null);
      setFlowScale(parseFlowScale(params.get('th')));
      setLabelDensity(params.get('ld') === 'major' ? 'major' : 'all');
      setFilter(filterFromParams(params));
      setFilterOpen(params.get('ffp') === '1');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const selectNode = useCallback(
    (id: string | null, revealColumns: UnifiedColumn[] = [], results?: UnifiedSearchSnapshot) => {
      if (id === selectedId) return;
      const params = new URLSearchParams(window.location.search);
      // 検索で非表示の列を開く場合も、列と選択を一緒に履歴に残す。
      if (revealColumns.some(c => !visibleColumns.includes(c))) {
        const columns = UNIFIED_COLUMNS.filter(c => visibleColumns.includes(c) || revealColumns.includes(c));
        setVisibleColumns(columns);
        params.set('cols', serializeColumns(columns));
      }
      if (id) params.set('sel', id);
      else params.delete('sel');
      if (results) {
        window.history.replaceState({ ...window.history.state, budgetResults: results }, '', window.location.href);
      }
      const fromResults = results && id ? id : undefined;
      window.history.pushState({ fromBudgetResults: fromResults }, '', `?${params.toString()}`);
      setSearchHistory(prev => ({ revision: prev.revision, fromResults }));
      setSelectedId(id);
    },
    [selectedId, visibleColumns]
  );

  if (loading && !graph) return <LoadingSpinner fullscreen />;
  if (error && !graph) return <CenterMessage text={error} error />;
  if (!graph || !display || !collapsed || !filtered) return <CenterMessage text="データを取得できませんでした" error />;

  const { metadata } = graph;
  const isRequest = metadata.basis === 'request';
  const summary = rsMinistryMode
    ? `${metadata.budgetYear}年度 府省庁基準（RSシステムの府省庁 → 事業。予算書の会計〜目は使わない）。事業の値は${
        metadata.rsAmountKind === 'request' ? '翌年度要求額' : UNIFIED_RS_MINISTRY_MEASURE
      } / RSシート${metadata.rsSheetYear}`
    : metadata.totals.net === null || metadata.totals.transfer === null
    ? `${metadata.budgetYear}年度 概算要求等 / 一般会計 ${requestAmount(GENERAL_REQUEST.total)}（要望・投資枠を含む） / 特別会計14会計 約${specialAmount(SPECIAL_GROSS.total)}（繰入・借換えを含む） / RSシート${metadata.rsSheetYear}`
    : `${metadata.budgetYear}年度 ${metadata.basisBudgetType} / 純計 ${formatBudgetFromYen(metadata.totals.net)}（総計 ${formatBudgetFromYen(metadata.totals.gross)}・繰入 ${formatBudgetFromYen(metadata.totals.transfer)}） / RS事業 ${formatBudgetFromYen(rsProgramTotal)}${
    metadata.rsAmountKind === 'request' ? '（翌年度要求額）' : ''
  } / 給付・金融取引など ${formatBudgetFromYen(metadata.totals.byKind['non-program'] ?? 0)} / 未突合 ${formatBudgetFromYen(metadata.totals.byKind.unmatched)} / RSシート${metadata.rsSheetYear}`;

  const settingsPanel = (placement: 'top-right' | 'top-auto') => (
    <UnifiedSettings
      placement={placement}
      fontPx={fontPx}
      onFontPxChange={setFontPx}
      defaultFontPx={autoFontPx}
      flowScale={flowScale}
      onFlowScaleChange={setFlowScale}
      labelDensity={labelDensity}
      onLabelDensityChange={setLabelDensity}
      showNonRs={filter.showNonRs}
      onShowNonRsChange={showNonRs => setFilter(f => ({ ...f, showNonRs }))}
      includeCollapsedAccounts={filter.includeCollapsedAccounts}
      onIncludeCollapsedAccountsChange={includeCollapsedAccounts => setFilter(f => ({ ...f, includeCollapsedAccounts }))}
      visibleColumns={effectiveColumns}
      availableColumns={availableColumns}
      onVisibleColumnsChange={columns => setVisibleColumns(previous => UNIFIED_COLUMNS.filter(c =>
        availableColumns.includes(c) ? columns.includes(c) : previous.includes(c)))}
      programSort={programSort}
      onProgramSortChange={next => {
        setProgramSort(next);
        // 並びが変わると表示位置の意味も変わるので先頭へ戻す
        setOffset(o => ({ ...o, program: undefined, 'program-spending': undefined }));
      }}
      programSortStatus={programSortStatus}
      summary={summary}
    />
  );
  return (
    <>
    <AppHeader fiscalYear={year} position="fixed" current="/budget-sankey">
      <UnifiedHelp sheetYear={metadata.rsSheetYear} isRequest={isRequest} />
      <UnifiedBasisSelect value={effectiveBasis} available={basesOf(year)} onChange={setBasis} />
      <UnifiedViewSelect
        isRequest={isRequest}
        visibleColumns={effectiveColumns}
        availableColumns={availableColumns}
        onChange={(preset, columns) => {
          setVisibleColumns(columns);
          setFilter(f => ({ ...f, showNonRs: preset !== 'rs' }));
        }}
      />
      <YearSelect value={String(year)} onChange={y => {
        const nextYear = Number(y);
        setPreviousLines(selectedId && (isRequest || nextYear === REQUEST_OVERVIEW_YEAR) ? base?.nodes ?? null : null);
        setYear(nextYear);
        setOffset({});
      }} years={AVAILABLE_YEARS} labelForYear={y => y === REQUEST_OVERVIEW_YEAR ? `${y}年度要求` : `${y}年度`} />
    </AppHeader>
    <h1 className="sr-only">国の予算と支出の流れ</h1>
    <div className="fixed inset-x-0 bottom-0 top-[var(--app-header-h)] overflow-hidden bg-background">
      <UnifiedSankeyChart
        key={`${year}-${effectiveBasis}`}
        nodes={display.nodes}
        links={display.links}
        browseNodes={collapsed.nodes}
        browseLinks={collapsed.links}
        filteredNodes={filtered.nodes}
        appliedFilter={deferredFilter}
        visibleColumns={effectiveColumns}
        ministries={ministries}
        selectedId={resolvedSelectedId}
        onSelect={selectNode}
        searchHistory={searchHistory}
        filter={filter}
        onFilterChange={next => {
          if (next.awardScope !== 'all' && filter.awardScope !== next.awardScope) {
            // 予算側の帯がない事業も追えるように、支出実績がある年度は事業(支出)も開く。
            const source = isRequest ? 'ministry' : metadata.hasSpending ? 'program-spending' : 'program';
            setVisibleColumns(prev => UNIFIED_COLUMNS.filter(c => prev.includes(c) || c === source || c === 'award'));
          }
          setFilter(next);
        }}
        filterOpen={filterOpen}
        onToggleFilterOpen={() => setFilterOpen(v => !v)}
        searchTrailing={wideControls ? settingsPanel('top-right') : undefined}
        sidePanelTopOffset={wideControls && controlsBottom > 0 ? controlsBottom + SIDE_PANEL_GAP_PX : undefined}
        fontPx={fontPx}
        flowScale={flowScale}
        labelDensity={labelDensity}
        budgetYear={metadata.budgetYear}
        basisMeasureLabel={isRequest && rsMinistryMode ? metadata.rsMeasureLabel : UNIFIED_BASIS_MOF_MEASURE[effectiveBasis]}
        rsMeasureLabel={rsMinistryMode && !isRequest ? UNIFIED_RS_MINISTRY_MEASURE : metadata.rsMeasureLabel}
        basis={effectiveBasis}
        rsSheetYear={metadata.rsSheetYear}
        programSortLabel={programRanking ? UNIFIED_PROGRAM_SORT_SHORT[programSort] : undefined}
        rsAmountKind={metadata.rsAmountKind}
        hasSpending={metadata.hasSpending}
        scoreStatus={!scoreFilterActive ? 'idle' : policySummary === undefined ? 'loading' : policySummary === null ? 'unavailable' : 'ready'}
      />
      {/* 表示数のコントロールパネル。sm 以上は左上（検索・AI・表示設定は右上）。
          sm 未満では右上の 1 ボタンに表示設定と一緒に畳み、押すと下に縦に開く */}
      {!wideControls && <div className="absolute right-3 top-3 z-30">
        <Button
          variant="outline"
          size="icon"
          aria-label="表示数と表示設定"
          aria-expanded={mobileControlsOpen}
          onClick={() => setMobileControlsOpen(v => !v)}
          className={cn('border-mirai-border', mobileControlsOpen ? 'bg-mirai-surface text-mirai-text' : 'text-mirai-text-subtle')}
        >
          <SlidersHorizontal className="size-[18px]" aria-hidden="true" />
        </Button>
      </div>}
      <div ref={controlsRowRef} className={cn('pointer-events-none absolute right-3 top-14 z-30 flex-col items-end gap-2 sm:left-3 sm:right-auto sm:top-[2px] sm:flex sm:max-w-[calc(100%-372px)] xl:max-w-[calc(100%-356px)] 2xl:max-w-[calc(100%-372px)] sm:flex-row sm:items-start xl:w-[calc(100%-356px)] 2xl:w-[calc(100%-372px)]', mobileControlsOpen ? 'flex' : 'hidden')}>
        <UnifiedControls visibleColumns={effectiveColumns} topN={topN} offset={offset} columnCounts={columnCounts} onTopNChange={setTopN} onOffsetChange={setOffset} />
        {!wideControls && settingsPanel('top-right')}
      </div>

      {loading && <div className="absolute left-1/2 top-3 z-40 -translate-x-1/2 rounded bg-card px-3 py-1 text-xs text-mirai-text-muted shadow-xs">読み込み中…</div>}
      {entry?.status === null && (
        <div role="status" className="absolute inset-x-3 bottom-3 z-30 mx-auto max-w-lg rounded border border-mirai-border bg-card px-3 py-2 text-sm shadow">
          0円と未記載を区別できないため、該当する事業の金額は未確認として絞り込みから除いています。
          <button type="button" className="ml-2 font-bold underline" onClick={() => setGraphs(prev => {
            const next = new Map(prev);
            next.delete(graphKey(year, effectiveBasis));
            return next;
          })}>再読み込み</button>
        </div>
      )}
      {!isRequest && metadata.rsAmountKind === 'request' && (
        <div className="absolute bottom-3 left-1/2 z-30 -translate-x-1/2 rounded bg-stance-neutral-badge-bg px-3 py-1 text-[11px] text-stance-neutral shadow-xs">
          {metadata.budgetYear}年度は「要求→査定」ビュー: RS事業の値は前年度シートの翌年度要求額、目の値はMOF{UNIFIED_BASIS_MOF_MEASURE[effectiveBasis]}{effectiveBasis === 'initial' ? '（査定後）' : ''}です
        </div>
      )}
    </div>
    </>
  );
}
