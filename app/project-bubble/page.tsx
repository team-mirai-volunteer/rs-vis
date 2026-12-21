'use client';

import LoadingSpinner from '@/client/components/LoadingSpinner';
import { DURATION_HELP } from '@/app/lib/project-period';
import { fiscalYear, fiscalYearLabel, RS_SHEET_YEARS, sheetYearFromParams } from '@/app/lib/rs-fiscal-year';
import { useAiListFilter } from '@/client/lib/ai/use-ai-list-filter';
import { matchesAiListFilter } from '@/client/lib/ai/list-filter';
import { AiFilterChip } from '@/client/components/ai/AiFilterChip';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, SlidersHorizontal, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { isImeKey } from '@/client/lib/ime';
import { cn } from '@/lib/utils';
import { BubbleCanvas } from '@/client/components/ProjectMap/BubbleCanvas';
import { ProjectDetailPanel } from '@/client/components/ProjectMap/ProjectDetailPanel';
import { RecipientDetailPanel } from '@/client/components/ProjectMap/RecipientDetailPanel';
import { HeaderHelp } from '@/client/components/HeaderHelp';
import { RecipientHoverLayer, type RecipientHoverHandle } from '@/client/components/RecipientHoverCard';
import { MultiSelectDropdown } from '@/components/filters/MultiSelectDropdown';
import { AppHeader } from '@/components/navigation/AppHeader';
import { YearSelect } from '@/components/navigation/YearSelect';
import {
  BLOCK_DIFF_METRICS, BLOCK_DIFF_NOTE, COLOR_MODE_LABELS, SIZE_METRIC_LABELS, SPENDING_COLORS,
  bubbleSizeCaption, buildColorLookup, buildLegend, buildSizeScale, categoryLabel, spendingColor, spendingStepLabel,
  formatYenShort, legendKeyOf as resolveLegendKey,
  type ColorMode, type LegendEntry, type SizeMetric,
} from '@/app/lib/project-map-view';
import { PLACEHOLDER_KIND_LABELS } from '@/app/lib/project-map-spending';
import type {
  PlaceholderKind, ProjectMapCluster, ProjectMapPoint, ProjectMapResponse,
  ProjectMapSpendingRecipient, ProjectMapSpendingResponse,
} from '@/types/project-map';
import { RecipientContractSummary } from '@/client/components/RecipientContractSummary';
import { useFloatPosition } from '@/client/hooks/useFloatPosition';
import { useProjectSortMetrics } from '@/client/hooks/useProjectSortMetrics';
import type { ProjectSortMetric } from '@/app/lib/project-sort-metrics';

type Year = `${typeof RS_SHEET_YEARS[number]}`;
const YEARS = RS_SHEET_YEARS.map(String) as Year[];

/** ビュー。spending = 支出先を重畳し、支出先経由で事業同士を結ぶ（既定） / map = 事業バブルのみ */
type View = 'map' | 'spending';
/** 選択肢の並び順でもある。既定の支出つながりを先に置く */
const VIEW_LABELS: Record<View, string> = { spending: '支出つながり', map: '事業のみ' };

/** 支出つながりで描く支出先の件数（金額の大きい順）。0 = すべて */
const SPEND_LIMITS = [100, 300, 1000, 3000, 0] as const;
type SpendLimit = typeof SPEND_LIMITS[number];
const DEFAULT_SPEND_LIMIT: SpendLimit = 1000;
/** 支出元の事業数の下限。1 = 1事業だけの大口も出す / 2以上 = 事業同士を結ぶ支出先だけ */
const SPEND_MIN_DEGREES = [1, 2, 3, 5, 10] as const;
type SpendMinDegree = typeof SPEND_MIN_DEGREES[number];
const DEFAULT_SPEND_MIN_DEGREE: SpendMinDegree = 1;
/**
 * 描く支出先の種類。named = 実名の支出先（既定） / placeholder = 匿名・集約表記すべて /
 * PlaceholderKind = その種類だけ。匿名・集約表記は「支出先を具体的に書いていない事業」の洗い出し用
 */
type SpendKind = 'named' | 'placeholder' | PlaceholderKind;
const SPEND_KINDS: SpendKind[] = ['named', 'placeholder', 'aggregate', 'person', 'masked', 'undisclosed'];
const SPEND_KIND_LABELS: Record<SpendKind, string> = {
  named: '実名の支出先',
  placeholder: '匿名・集約表記（すべて）',
  aggregate: `匿名・集約：${PLACEHOLDER_KIND_LABELS.aggregate}`,
  person: `匿名・集約：${PLACEHOLDER_KIND_LABELS.person}`,
  masked: `匿名・集約：${PLACEHOLDER_KIND_LABELS.masked}`,
  undisclosed: `匿名・集約：${PLACEHOLDER_KIND_LABELS.undisclosed}`,
};
/** URL の sk の値。named は既定なので載せない */
const SPEND_KIND_URL: Record<SpendKind, string> = {
  named: '', placeholder: 'ph', aggregate: 'ag', person: 'pe', masked: 'ms', undisclosed: 'un',
};

/** 大きさの上限（画面px）。衝突回避で重なりを解くぶん、以前より大きくできる */
const MAX_RADIUS = 12;

/**
 * 配色は常にライト。デザインシステム適用で html { color-scheme: light } に固定したため、
 * 以前あった prefers-color-scheme 連動のダーク地色は使わない（BubbleCanvas / buildLegend の
 * 引数は互換のため残している）。
 */
const DARK = false;

export default function ProjectMapPage() {
  const [year, setYear] = useState<Year>(YEARS[0]);
  const [data, setData] = useState<ProjectMapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [notGenerated, setNotGenerated] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 事業と支出先の通信は年度を変えるときにまとめて中止する。
  const yearRequests = useRef<{ controller: AbortController; spendingStarted: boolean } | null>(null);
  const [view, setView] = useState<View>('spending');
  const [spendData, setSpendData] = useState<ProjectMapSpendingResponse | null>(null);
  const [spendError, setSpendError] = useState<string | null>(null);
  const [spendAttempt, setSpendAttempt] = useState(0);
  const [spendLimit, setSpendLimit] = useState<SpendLimit>(DEFAULT_SPEND_LIMIT);
  const [spendMinDegree, setSpendMinDegree] = useState<SpendMinDegree>(DEFAULT_SPEND_MIN_DEGREE);
  const [spendQuery, setSpendQuery] = useState('');
  const [spendKind, setSpendKind] = useState<SpendKind>('named');
  const [hoverRecipient, setHoverRecipient] = useState<
    { r: ProjectMapSpendingRecipient; x: number; y: number } | null
  >(null);
  const [lockedRecipientId, setLockedRecipientId] = useState<string | null>(null);

  // 表示の切り替え
  const [colorMode, setColorMode] = useState<ColorMode>('ministry');
  const [sizeMetric, setSizeMetric] = useState<SizeMetric>('budget');
  const [showClusterLabels, setShowClusterLabels] = useState(true);
  const [showRegions, setShowRegions] = useState(true);
  const [showTable, setShowTable] = useState(false);
  /** sm 未満で左の絞り込み列（ボトムシート）を開いているか。既定は閉（図を広く見せる） */
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);

  // 絞り込み
  const [ministries, setMinistries] = useState<string[]>([]);
  const [recommendations, setRecommendations] = useState<string[]>([]);
  const [scoreFilter, setScoreFilter] = useState({ min: '', max: '' });
  const [yearsFilter, setYearsFilter] = useState({ min: '', max: '' });
  const [budgetFilter, setBudgetFilter] = useState({ min: '', max: '' });
  const [query, setQuery] = useState('');
  // AI ナビ（ヘッダー）の結果をこの図に当てる。事業名・府省庁・予算額・AI が選んだ事業 ID だけを判定し、他の条件はチップで案内
  const { aiFilter, clearAiFilter } = useAiListFilter('図');

  // 対話状態
  const [hover, setHover] = useState<{ p: ProjectMapPoint; x: number; y: number } | null>(null);
  const [selected, setSelected] = useState<ProjectMapPoint | null>(null);
  /**
   * 右の詳細パネルに出すもの。支出先を固定したまま、その支出先の事業一覧から事業を選ぶと事業の詳細に切り替える
   * （一覧は固定した支出先のまま残す）
   */
  const [detailFocus, setDetailFocus] = useState<'project' | 'recipient'>('project');
  const [legendHover, setLegendHover] = useState<string | null>(null);
  const [legendLock, setLegendLock] = useState<string | null>(null);

  const wrapRef = useRef<HTMLDivElement>(null);

  // ── URL同期（/sankey-svg と同じ流儀: 短いキー・既定値は省略・replaceState） ──
  // 面白い画面を見つけたとき、URLを渡せば同じ状態が再現できるようにする。
  // 初期表示は URL → state の一方向、以後は state → URL の一方向。
  const [urlHydrated, setUrlHydrated] = useState(false);
  /** URLで指定された選択事業・強調区分。データ到着後に解決する */
  const pendingPidRef = useRef<string | null>(null);
  const pendingHlRef = useRef<string | null>(null);
  const pendingRcRef = useRef<string | null>(null);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    setYear(sheetYearFromParams(p, 'yr') as Year);
    // 既定は支出つながり。事業のみは v=map。旧 URL の v=sp（支出つながり）もそのまま開ける
    if (p.get('v') === 'map') setView('map');
    const sn = Number(p.get('sn'));
    if (p.has('sn') && (SPEND_LIMITS as readonly number[]).includes(sn)) setSpendLimit(sn as SpendLimit);
    const sd = Number(p.get('sd'));
    if ((SPEND_MIN_DEGREES as readonly number[]).includes(sd)) setSpendMinDegree(sd as SpendMinDegree);
    const sq = p.get('sq'); if (sq !== null) setSpendQuery(sq);
    const sk = SPEND_KINDS.find(k => k !== 'named' && SPEND_KIND_URL[k] === p.get('sk'));
    if (sk) setSpendKind(sk);
    const c = p.get('c'); if (c === 'ministry' || c === 'policyGroup' || c === 'recommendation') setColorMode(c);
    const s = p.get('s');
    if (s !== null && Object.hasOwn(SIZE_METRIC_LABELS, s)) setSizeMetric(s as SizeMetric);
    if (p.get('rg') === '0') setShowRegions(false);
    if (p.get('cl') === '0') setShowClusterLabels(false);
    if (p.get('tb') === '1') setShowTable(true);
    const m = p.getAll('m'); if (m.length > 0) setMinistries(m);
    const r = p.getAll('r'); if (r.length > 0) setRecommendations(r);
    // 範囲は "下限-上限"（片側は空欄可）。値は非負数なので '-' 区切りで曖昧にならない
    const range = (key: string): { min: string; max: string } | null => {
      const v = p.get(key);
      if (v === null) return null;
      const [min = '', max = ''] = v.split('-');
      return { min, max };
    };
    const sc = range('sc'); if (sc) setScoreFilter(sc);
    const yn = range('yn'); if (yn) setYearsFilter(yn);
    const bd = range('bd'); if (bd) setBudgetFilter(bd);
    const q = p.get('q'); if (q !== null) setQuery(q);
    // 強調と選択は、年度フェッチ側のリセットに消されないようデータ到着後に適用する
    pendingHlRef.current = p.get('hl');
    pendingPidRef.current = p.get('pid');
    pendingRcRef.current = p.get('rc');
    setUrlHydrated(true);
  }, []);

  useEffect(() => {
    if (!urlHydrated) return;
    const p = new URLSearchParams();
    p.set('fiscalYear', String(fiscalYear(year)));
    if (view === 'map') p.set('v', 'map');
    if (view === 'spending') {
      if (spendLimit !== DEFAULT_SPEND_LIMIT) p.set('sn', String(spendLimit));
      if (spendMinDegree !== DEFAULT_SPEND_MIN_DEGREE) p.set('sd', String(spendMinDegree));
      if (spendQuery) p.set('sq', spendQuery);
      if (spendKind !== 'named') p.set('sk', SPEND_KIND_URL[spendKind]);
      if (lockedRecipientId) p.set('rc', lockedRecipientId);
    }
    if (colorMode !== 'ministry') p.set('c', colorMode);
    if (sizeMetric !== 'budget') p.set('s', sizeMetric);
    if (!showRegions) p.set('rg', '0');
    if (!showClusterLabels) p.set('cl', '0');
    if (showTable) p.set('tb', '1');
    for (const m of ministries) p.append('m', m);
    for (const r of recommendations) p.append('r', r);
    const range = (key: string, f: { min: string; max: string }) => {
      if (f.min || f.max) p.set(key, `${f.min}-${f.max}`);
    };
    range('sc', scoreFilter);
    range('yn', yearsFilter);
    range('bd', budgetFilter);
    if (query) p.set('q', query);
    if (legendLock) p.set('hl', legendLock);
    if (selected) p.set('pid', selected.pid);
    const qs = p.toString();
    window.history.replaceState(null, '', qs ? `?${qs}` : window.location.pathname);
  }, [urlHydrated, year, view, spendLimit, spendMinDegree, spendQuery, spendKind, lockedRecipientId, colorMode, sizeMetric, showRegions, showClusterLabels, showTable,
      ministries, recommendations, scoreFilter, yearsFilter, budgetFilter, query, legendLock, selected]);

  // URLの pid / hl は指定年度の事業データが来てから解決する。
  useEffect(() => {
    if (!data) return;
    const pid = pendingPidRef.current;
    const hl = pendingHlRef.current;
    pendingPidRef.current = null;
    pendingHlRef.current = null;
    if (pid) {
      const p = data.points.find(pt => pt.pid === pid);
      if (p) setSelected(p);
    }
    if (hl) setLegendLock(hl);
  }, [data]);

  // 年度を移る操作で、前の選択・読込中のURL指定を次の年度へ持ち込まない。
  const changeYear = (nextYear: string) => {
    if (nextYear === year) return;
    yearRequests.current?.controller.abort();
    pendingPidRef.current = null;
    pendingHlRef.current = null;
    pendingRcRef.current = null;
    setYear(nextYear as Year);
    setData(null);
    setLoading(true);
    setError(null);
    setNotGenerated(false);
    setSelected(null);
    setHover(null);
    setLegendLock(null);
    setLegendHover(null);
    setSpendData(null);
    setSpendError(null);
    setHoverRecipient(null);
    setLockedRecipientId(null);
  };

  useEffect(() => {
    // URLの年度が確定するまでは既定年度のデータを取りに行かない。
    if (!urlHydrated) return;
    const controller = new AbortController();
    const { signal } = controller;
    yearRequests.current = { controller, spendingStarted: false };
    fetch(`/api/project-map?year=${year}`, { signal })
      .then(async res => {
        if (signal.aborted) return;
        if (res.status === 404) { setNotGenerated(true); return; }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json: ProjectMapResponse = await res.json();
        if (json.year !== Number(year)) throw new Error('選択した年度と事業のデータが一致しません');
        if (!signal.aborted) setData(json);
      })
      .catch(e => { if (!signal.aborted) setError(String(e)); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
    return () => {
      controller.abort();
      yearRequests.current = null;
    };
  }, [urlHydrated, year]);

  // 事業のみで開いたときは支出先を取得しない。同じ年度の表示切替では通信を共有する。
  useEffect(() => {
    const requests = yearRequests.current;
    if (view !== 'spending' || !data || !requests || requests.spendingStarted) return;
    requests.spendingStarted = true;
    setSpendError(null);
    const { signal } = requests.controller;
    fetch(`/api/project-map/spending?year=${year}`, { signal })
      .then(async res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json: ProjectMapSpendingResponse = await res.json();
        if (signal.aborted) return;
        if (json.year !== Number(year)) throw new Error('選択した年度と支出先のデータが一致しません');
        setSpendData(json);
        // URL の rc は、支出先データが来てから（存在するものだけ）適用する
        const rc = pendingRcRef.current;
        pendingRcRef.current = null;
        if (rc && [...json.recipients, ...json.placeholders].some(r => r.id === rc)) setLockedRecipientId(rc);
      })
      .catch(e => {
        if (signal.aborted) return;
        // 失敗した通信だけを解除する。明示的な再試行か、このビューに戻った時に再取得。
        requests.spendingStarted = false;
        setSpendError(String(e));
      });
  }, [view, year, data, spendAttempt]);

  // 空配列を毎レンダー作り直すと、下流の useMemo が全部無効化されて5,794点を毎回引き直す
  const EMPTY: ProjectMapPoint[] = useMemo(() => [], []);
  const allPoints = data?.points ?? EMPTY;

  // 凡例は常に全件から作る。絞り込んでも色が入れ替わらないようにするため
  const legend = useMemo(
    () => buildLegend(allPoints, colorMode, DARK),
    [allPoints, colorMode],
  );
  const colorLookup = useMemo(() => buildColorLookup(legend), [legend]);
  const colorOf = useCallback(
    (p: ProjectMapPoint) => colorLookup(resolveLegendKey(p, colorMode, legend)),
    [colorLookup, colorMode, legend],
  );
  const legendKeyOf = useCallback(
    (p: ProjectMapPoint) => resolveLegendKey(p, colorMode, legend),
    [colorMode, legend],
  );

  // 勢力圏は点の塗り分けとは独立に、常に府省庁で塗る。
  // 「色=推奨判断」のときに背景の色面が省庁を教える、というのがこのレイヤの役目
  const ministryLegend = useMemo(
    () => buildLegend(allPoints, 'ministry', DARK),
    [allPoints],
  );
  const regionEntries = useMemo(
    () => ministryLegend.filter(e => !e.isOther).map(e => ({ key: e.key, label: e.label, color: e.color })),
    [ministryLegend],
  );
  const regionKeyOf = useCallback(
    (p: ProjectMapPoint) => {
      // Set を毎回作らないよう、entries が小さい(≤12)ので線形で引く
      for (const e of regionEntries) if (e.key === p.ministry) return p.ministry;
      return null;
    },
    [regionEntries],
  );

  const ministryOptions = useMemo(
    () => (data?.summary.ministries ?? []).map(m => m.name),
    [data],
  );
  const recommendationOptions = useMemo(() => {
    const seen = new Set<string>();
    for (const p of allPoints) if (p.rec) seen.add(p.rec);
    const order = ['継続', '要改善', '条件付き継続', '縮小', '他事業と統合', '再設計', '見直し候補'];
    return order.filter(r => seen.has(r));
  }, [allPoints]);

  const filtered = useMemo(() => {
    let items = allPoints;
    if (aiFilter) {
      items = items.filter(p => matchesAiListFilter(aiFilter, { pid: p.pid, name: p.name, ministry: p.ministry, budget: p.budget }));
    }
    if (ministries.length > 0) {
      const set = new Set(ministries);
      items = items.filter(p => set.has(p.ministry));
    }
    if (recommendations.length > 0) {
      const set = new Set(recommendations);
      items = items.filter(p => p.rec !== null && set.has(p.rec));
    }
    const range = (
      list: ProjectMapPoint[],
      f: { min: string; max: string },
      get: (p: ProjectMapPoint) => number | null,
      scale = 1,
    ) => {
      const lo = f.min.trim() === '' ? null : Number(f.min) * scale;
      const hi = f.max.trim() === '' ? null : Number(f.max) * scale;
      if (lo === null && hi === null) return list;
      return list.filter(p => {
        const v = get(p);
        if (v === null) return false;   // 未評価は範囲指定時に落とす（0扱いにはしない）
        if (lo !== null && !Number.isNaN(lo) && v < lo) return false;
        if (hi !== null && !Number.isNaN(hi) && v > hi) return false;
        return true;
      });
    };
    items = range(items, scoreFilter, p => p.score);
    items = range(items, yearsFilter, p => p.years);
    items = range(items, budgetFilter, p => p.budget, 1e8);   // 入力は億円単位

    if (query.trim()) {
      const normalize = (s: string) => s.replace(/（/g, '(').replace(/）/g, ')').toLowerCase();
      const q = normalize(query.trim());
      items = items.filter(p => normalize(p.name).includes(q) || p.pid.includes(q));
    }
    return items;
  }, [allPoints, aiFilter, ministries, recommendations, scoreFilter, yearsFilter, budgetFilter, query]);

  // ブロック差額は事業マップの生成物に無いので、その指標を選んだときだけ別に取る
  const blockDiffMetric = BLOCK_DIFF_METRICS.has(sizeMetric);
  const sortMetrics = useProjectSortMetrics(blockDiffMetric ? year : null);

  // 大きさのスケールは全件で決める。絞り込むたびに同じ事業の大きさが変わると比較できない
  const sizeScale = useMemo(
    () => buildSizeScale(allPoints, sizeMetric, MAX_RADIUS, sortMetrics),
    [allPoints, sizeMetric, sortMetrics],
  );
  const sizeCaption = blockDiffMetric && !sortMetrics
    ? `${SIZE_METRIC_LABELS[sizeMetric]}を${sortMetrics === null ? '取得できませんでした' : '読み込み中…'}`
    : bubbleSizeCaption(sizeMetric, sizeScale.ticks.length > 0);

  const clusterById = useMemo(
    () => new Map((data?.clusters ?? []).map(c => [c.id, c])),
    [data],
  );

  const clusterLabel = useCallback(
    (c: ProjectMapCluster) => c.terms[0] ?? categoryLabel(c.dominantCategory),
    [],
  );

  const isSpending = view === 'spending';
  const filteredPids = useMemo(() => new Set(filtered.map(p => p.pid)), [filtered]);
  // 支出つながりでは事業の塗り分けは「注目中の事業」に使うので、凡例の強調は効かせない
  const highlightKey = isSpending ? null : (legendLock ?? legendHover);

  const pointByPid = useMemo(() => new Map(allPoints.map(p => [p.pid, p])), [allPoints]);

  /** 種類で選んだ支出先の母集団（金額の大きい順） */
  const spendSource = useMemo(() => {
    if (!spendData) return [];
    if (spendKind === 'named') return spendData.recipients;
    if (spendKind === 'placeholder') return spendData.placeholders;
    return spendData.placeholders.filter(r => r.kind === spendKind);
  }, [spendData, spendKind]);
  const isPlaceholderKind = spendKind !== 'named';

  /**
   * 描く支出先。絞り込み後の事業に下限件数以上繋がり、名前が検索語を含むものから、
   * 金額の大きい順に上限件数まで。上限を全体の順位で先に切ると、
   * 府省庁で絞ったときに線がほとんど残らないため後で切る
   */
  const { visibleRecipients, matchedRecipients } = useMemo(() => {
    if (!spendData) return { visibleRecipients: [], matchedRecipients: 0 };
    const visible = filteredPids;
    const normalize = (t: string) => t.replace(/（/g, '(').replace(/）/g, ')').toLowerCase();
    const q = normalize(spendQuery.trim());
    const out: ProjectMapSpendingRecipient[] = [];
    let matched = 0;
    for (const r of spendSource) {
      let n = 0;
      for (const pid of r.pids) if (visible.has(pid) && ++n >= spendMinDegree) break;
      if (n < spendMinDegree) continue;
      if (q && !normalize(r.name).includes(q)) continue;
      matched++;
      if (spendLimit !== 0 && out.length >= spendLimit) continue;
      out.push(r);
    }
    // 固定中の支出先は上限の外でも描く（URL から来た場合・上限を下げた場合）
    if (lockedRecipientId && !out.some(r => r.id === lockedRecipientId)) {
      const locked = spendSource.find(r => r.id === lockedRecipientId);
      if (locked) out.push(locked);
    }
    return { visibleRecipients: out, matchedRecipients: matched };
  }, [spendData, spendSource, filteredPids, spendLimit, spendMinDegree, spendQuery, lockedRecipientId]);

  const recipientById = useMemo(
    () => new Map([...(spendData?.recipients ?? []), ...(spendData?.placeholders ?? [])].map(r => [r.id, r])),
    [spendData],
  );
  const lockedRecipient = lockedRecipientId ? recipientById.get(lockedRecipientId) ?? null : null;

  /** pid → その事業が支払っている支出先（選んだ種類のみ・金額の大きい順）。選択事業のパネル用 */
  const recipientsByPid = useMemo(() => {
    const m = new Map<string, Array<{ r: ProjectMapSpendingRecipient; amount: number }>>();
    for (const r of spendSource) {
      r.pids.forEach((pid, k) => {
        const list = m.get(pid);
        const item = { r, amount: r.amounts[k] };
        if (list) list.push(item); else m.set(pid, [item]);
      });
    }
    for (const list of m.values()) list.sort((a, b) => b.amount - a.amount);
    return m;
  }, [spendSource]);

  /**
   * 匿名・集約表記への支出が多い事業（絞り込み後の事業のみ）。
   * 割合の分母はその事業の支出先への支出の合計（実名＋匿名・集約）
   */
  const placeholderRanking = useMemo(() => {
    if (!spendData || !isPlaceholderKind) return [];
    const byPid = new Map<string, number>();
    for (const r of spendSource) {
      r.pids.forEach((pid, k) => {
        if (filteredPids.has(pid)) byPid.set(pid, (byPid.get(pid) ?? 0) + r.amounts[k]);
      });
    }
    const out: PlaceholderRankRow[] = [];
    for (const [pid, amount] of byPid) {
      const p = pointByPid.get(pid);
      if (!p) continue;
      const total = spendData.projectSpending[pid] ?? amount;
      out.push({ point: p, amount, share: total > 0 ? amount / total : 0 });
    }
    return out;
  }, [spendData, isPlaceholderKind, spendSource, filteredPids, pointByPid]);

  const spendingOverlay = useMemo(() => (isSpending && spendData ? {
    recipients: visibleRecipients,
    focusRecipientId: hoverRecipient?.r.id ?? lockedRecipientId,
    emphasizeAll: spendQuery.trim() !== '',
    selectedOnly: isPlaceholderKind,
    onHoverRecipient: (r: ProjectMapSpendingRecipient | null, sc: { x: number; y: number } | null) =>
      setHoverRecipient(r && sc ? { r, x: sc.x, y: sc.y } : null),
    // 事業のクリックと同じ: クリックした支出先を選び（もう一度押しても外さない）、事業の選択とは入れ替える。
    // 空白のクリックで外れるのも事業と同じ（selectPoint(null) が固定も外す）
    onSelectRecipient: (r: ProjectMapSpendingRecipient) => {
      setSelected(null);
      setLockedRecipientId(r.id);
      setDetailFocus('recipient');
    },
  } : null), [isSpending, spendData, visibleRecipients, hoverRecipient, lockedRecipientId, spendQuery, isPlaceholderKind]);

  /** 事業の選択。支出つながりでは事業を選び直したら支出先の固定を外す（注目の主語を事業に戻す） */
  const selectPoint = useCallback((p: ProjectMapPoint | null) => {
    pendingRcRef.current = null;
    setSelected(p);
    setLockedRecipientId(null);
  }, []);

  const changeSpendKind = (k: SpendKind) => {
    pendingRcRef.current = null;
    setSpendKind(k);
    setHoverRecipient(null);
    setLockedRecipientId(null);
  };

  const changeView = (v: View) => {
    pendingRcRef.current = null;
    setView(v);
    setHover(null);
    setHoverRecipient(null);
    setLockedRecipientId(null);
  };

  const hasFilter = aiFilter !== null || ministries.length > 0 || recommendations.length > 0 || query.trim() !== ''
    || scoreFilter.min || scoreFilter.max || yearsFilter.min || yearsFilter.max
    || budgetFilter.min || budgetFilter.max;

  const spendingControls = isSpending && (
    <SpendingControls
      data={spendData}
      shown={visibleRecipients.length}
      matched={matchedRecipients}
      query={spendQuery}
      onQuery={setSpendQuery}
      minDegree={spendMinDegree}
      onMinDegree={setSpendMinDegree}
      limit={spendLimit}
      onLimit={setSpendLimit}
      kind={spendKind}
      onKind={changeSpendKind}
    />
  );

  const clearFilters = () => {
    clearAiFilter();
    setMinistries([]);
    setRecommendations([]);
    setScoreFilter({ min: '', max: '' });
    setYearsFilter({ min: '', max: '' });
    setBudgetFilter({ min: '', max: '' });
    setQuery('');
  };

  return (
    // サンキー図と同じく画面全体を図に使う。UIはすべてフロートで重ねる（ヘッダー分だけ上を空ける）
    <div data-search-panel className="flex h-[var(--visible-bottom,100dvh)] flex-col bg-background text-mirai-text">
    <AppHeader fiscalYear={fiscalYear(year)} position="static" current="/project-bubble">
      <HeaderHelp id="bubble-help" label="このチャートの説明">
        <h2 className="mb-2 text-[13px] font-bold">このチャートの読み方</h2>
        <dl className="space-y-2 text-mirai-text-subtle">
          <div>
            <dt className="font-bold text-mirai-text">配置</dt>
            <dd>丸1つが国の事業1つ。事業の説明文（目的・概要・課題）が似ているものほど近くに置かれます。上下左右の向きに意味はありません。</dd>
          </div>
          <div>
            <dt className="font-bold text-mirai-text">大きさ</dt>
            <dd>はじめは予算額の大きい事業ほど大きく表示しています。左のメニューで執行額・継続年数や、AI評価の総合点が低い事業ほど大きくする表示などに切り替えられます。「ブロック差額」は再委託のあるブロックで、ブロックの記載額から直下の再委託先の記載額を引いた額の事業合計です（記載額の差であり、実際の受取額や利益ではありません）。</dd>
          </div>
          <div>
            <dt className="font-bold text-mirai-text">色と背景</dt>
            <dd>色は所管の府省庁（切替可）。背景の淡い色面は、その府省庁の事業が集まっている領域です。色を「推奨判断」に切り替えると、どの領域に見直し候補が固まっているかが見えます。</dd>
          </div>
          <div>
            <dt className="font-bold text-mirai-text">支出つながり</dt>
            <dd>ヘッダーの「ビュー」で切り替えます。菱形は支出先で、色が濃い（形が大きい）ほどマップ上の事業から受け取った額が大きい支出先です。菱形は支出元の事業の重心に置かれ、線で結ばれます（1事業だけの支出先はその事業の丸のすぐ外に置きます）。右上で支出先名の検索・支出元の事業数・件数を絞り込めます。「種類」を匿名・集約表記にすると、「その他」「個人A」「A社」「支出先なし」のように支出先を具体的に書いていない支出だけを表示し、それが多い事業を金額順・割合順で並べます。同じ支出先に払っている事業同士が、その菱形を経由してつながって見えます。「その他」「個人A」のように事業をまたいで同じ相手と言えない表記は除いています。</dd>
          </div>
          <div>
            <dt className="font-bold text-mirai-text">操作</dt>
            <dd>丸にカーソルで概要、クリックで詳細。右の凡例をクリックするとその区分だけ強調。ドラッグで移動、ホイール/ピンチで拡大縮小。</dd>
          </div>
        </dl>
        <p className="mt-2.5 border-t border-border pt-2 text-[10px] text-mirai-text-muted">
          評価はAIによるスクリーニングであり、結論ではありません。位置と評価の詳しい算出方法は開発ドキュメントを参照してください。
        </p>
      </HeaderHelp>
      <ViewSelect value={view} onChange={changeView} />
      <YearSelect labelForYear={fiscalYearLabel} value={year} onChange={changeYear} years={YEARS} />
    </AppHeader>
    <div className="relative min-h-0 w-full flex-1 overflow-hidden">
      {/* 視覚上のタイトルは廃止した（フロートUIの面積を図に譲る）。ページ名はメニューと文書タイトルが担う */}
      <h1 className="sr-only">事業バブルチャート</h1>

      {/* ── 全面キャンバス ── */}
      <div ref={wrapRef} className="absolute inset-0">
        {data && !loading && (
          <>
            <BubbleCanvas
              points={filtered}
              bounds={data.bounds}
              clusters={data.clusters}
              clusterLabel={clusterLabel}
              showClusterLabels={showClusterLabels}
              colorOf={colorOf}
              radiusOf={sizeScale.radius}
              legendKeyOf={legendKeyOf}
              highlightKey={highlightKey}
              selectedPid={selected?.pid ?? null}
              onHover={(p, s) => setHover(p && s ? { p, x: s.x, y: s.y } : null)}
              onSelect={selectPoint}
              dark={DARK}
              showRegions={showRegions}
              regionEntries={regionEntries}
              regionKeyOf={regionKeyOf}
              regionPoints={allPoints}
              spending={spendingOverlay}
            />
            {isSpending && hoverRecipient && (
              <RecipientTooltip
                recipient={hoverRecipient.r}
                x={hoverRecipient.x}
                y={hoverRecipient.y}
                visibleCount={hoverRecipient.r.pids.filter(pid => filteredPids.has(pid)).length}
                year={year}
              />
            )}
            {isSpending && !spendData && !spendError && (
              <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-border bg-card px-3 py-1 text-[11px] text-mirai-text-muted shadow-xs">
                支出先を読み込み中…
              </div>
            )}
            {isSpending && spendError && (
              <div role="alert" className="absolute bottom-3 left-1/2 z-10 flex w-max max-w-[95%] -translate-x-1/2 flex-wrap items-center justify-center gap-x-3 rounded-xl border border-border bg-card px-3 py-2 text-xs text-destructive shadow-xs">
                <span className="break-words">支出先の読み込みに失敗しました（{spendError}）</span>
                <Button variant="outline" size="sm" onClick={() => setSpendAttempt(n => n + 1)}>支出先を再試行</Button>
              </div>
            )}
            {hover && (
              <Tooltip
                point={hover.p}
                x={hover.x}
                y={hover.y}
                cluster={clusterById.get(hover.p.c)}
                color={colorOf(hover.p)}
                blockDiff={blockDiffMetric ? (sortMetrics?.[hover.p.pid] ?? null) : undefined}
              />
            )}
          </>
        )}

        {loading && <LoadingSpinner className="h-full" />}

        {notGenerated && (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm text-mirai-text-subtle">
            <p className="font-medium">{fiscalYear(year)}年度の事業バブルチャートはまだ生成されていません</p>
            <p className="max-w-md text-xs leading-relaxed text-mirai-text-muted">
              このビューは事業説明文の埋め込みを使うため、年度ごとに座標を生成する必要があります。
            </p>
            <code className="mt-1 rounded-md bg-mirai-surface px-2.5 py-1.5 text-[11px]">
              python3 scripts/generate-project-map.py --year {year}
            </code>
          </div>
        )}

        {error && (
          <div className="flex h-full items-center justify-center text-sm text-destructive">
            読み込みに失敗しました: {error}
          </div>
        )}
      </div>

      {/* ── 左フロート列: 絞り込み（最上段）＋ 表示切替。幅を絞って中央を図に明け渡す。
             lg 未満（1024px）ではボトムシート（全幅）にして、左上のボタンで開閉する。
             sm〜lg で左右に出すと左の列（360px）と右の凡例（288px）で図の大半を占めて重なるため、タブレットも畳む ── */}
      <div
        className={cn(
          'pointer-events-none absolute z-30 flex-col gap-2 overflow-y-auto [&>*]:pointer-events-auto',
          'inset-x-3 bottom-3',
          mobilePanelOpen ? 'max-h-[calc(100%-76px)] overscroll-contain max-lg:pointer-events-auto' : 'max-h-[calc(100%-24px)]',
          'lg:bottom-auto lg:left-3 lg:right-auto lg:top-3 lg:flex lg:max-h-[calc(100%-24px)] lg:w-[360px]',
          selected || lockedRecipient ? 'xl:grid xl:w-[660px] xl:grid-cols-[268px_384px] xl:items-start xl:overflow-visible' : 'xl:w-[268px]',
          mobilePanelOpen || selected || lockedRecipient ? 'flex' : 'hidden'
        )}
      >

      {/* 左の操作群は独立して積み、右の詳細の高さでカード間隔が広がらないようにする。 */}
      <div className="contents xl:col-start-1 xl:flex xl:min-w-0 xl:flex-col xl:gap-2">
      {/* 絞り込み。見出しは置かず、検索を先頭にする */}
      {data && !loading && (
          <div className={cn("shrink-0 rounded-xl border border-mirai-border bg-card p-3 text-xs shadow-soft", (selected || lockedRecipient) && !mobilePanelOpen && "max-lg:hidden")}>
            <div className="flex flex-col gap-1.5">
              <input
                type="search"
                value={query}
                onChange={e => setQuery(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !isImeKey(e.nativeEvent) && mobilePanelOpen) {
                    e.currentTarget.blur();
                    setMobilePanelOpen(false);
                  }
                }}
                enterKeyHint="search"
                placeholder="事業名・事業IDで検索"
                className="h-10 w-full rounded-md border border-mirai-border bg-card px-2 text-base lg:h-7 lg:text-xs text-mirai-text placeholder:text-mirai-text-placeholder outline-none transition-colors focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/40"
              />
              <MultiSelectDropdown
                options={ministryOptions}
                selected={ministries}
                onChange={setMinistries}
                allLabel="府省庁"
                placeholder="府省庁：すべて"
                placeholderTone="strong"
                minWidth={240}
              />
              <MultiSelectDropdown
                options={recommendationOptions}
                selected={recommendations}
                onChange={setRecommendations}
                allLabel="推奨判断"
                placeholder="推奨判断：すべて"
                placeholderTone="strong"
                minWidth={240}
              />
              <RangeInput label="総合点" value={scoreFilter} onChange={setScoreFilter} width={58} />
              <RangeInput label="継続年数" value={yearsFilter} onChange={setYearsFilter} width={58} />
              <RangeInput label="予算(億円)" value={budgetFilter} onChange={setBudgetFilter} width={58} />
              {aiFilter && <AiFilterChip filter={aiFilter} sheetYear={year} onClear={() => clearAiFilter()} className="max-w-full" />}
              <div className="flex items-center justify-between">
                {hasFilter ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={clearFilters}
                    className="h-auto rounded-md px-1.5 py-1 font-normal text-mirai-text-muted hover:bg-mirai-surface hover:text-mirai-text"
                  >
                    ✕ 条件をクリア
                  </Button>
                ) : <span />}
                <span className="tabular-nums text-[11px] text-mirai-text-muted">
                  <strong className="font-bold text-mirai-text-secondary">{filtered.length.toLocaleString('ja-JP')}</strong>
                  {` / ${allPoints.length.toLocaleString('ja-JP')} 事業`}
                </span>
              </div>
            </div>
          </div>
      )}

      {mobilePanelOpen && isSpending && <div className="shrink-0 lg:hidden">{spendingControls}</div>}
      {/* 表示切替（色・大きさ） */}
      <div className={cn("shrink-0 rounded-xl border border-mirai-border bg-card shadow-soft", (selected || lockedRecipient) && !mobilePanelOpen && "max-lg:hidden")}>
        <div className="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1.5 px-3 py-2 text-xs">
          <span className="text-mirai-text-subtle">丸の色</span>
          <select
            value={colorMode}
            onChange={e => { setColorMode(e.target.value as ColorMode); setLegendLock(null); }}
            className="h-7 w-full cursor-pointer rounded-md border border-mirai-border bg-card px-1.5 text-mirai-text outline-none focus-visible:ring-[3px] focus-visible:ring-primary/40"
            aria-label="色の塗り分け"
          >
            {(Object.keys(COLOR_MODE_LABELS) as ColorMode[]).map(m => (
              <option key={m} value={m}>{COLOR_MODE_LABELS[m]}</option>
            ))}
          </select>
          <span className="text-mirai-text-subtle">大きさ</span>
          <select
            value={sizeMetric}
            onChange={e => setSizeMetric(e.target.value as SizeMetric)}
            className="h-7 w-full cursor-pointer rounded-md border border-mirai-border bg-card px-1.5 text-mirai-text outline-none focus-visible:ring-[3px] focus-visible:ring-primary/40"
            aria-label="バブルの大きさ"
          >
            {(Object.keys(SIZE_METRIC_LABELS) as SizeMetric[]).map(m => (
              <option key={m} value={m}>{SIZE_METRIC_LABELS[m]}</option>
            ))}
          </select>
          {blockDiffMetric && (
            <p className="col-span-2 text-[10px] leading-relaxed text-mirai-text-subtle" title={BLOCK_DIFF_NOTE}>
              {sortMetrics === undefined ? '差額を読み込み中…' : sortMetrics === null ? '差額を取得できませんでした。' : '再委託先を持たない・差額を算出できない事業は最小の点です。'}
              記載額の差であり、実際の受取額や利益ではありません。
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-border px-3 py-2 text-xs">
          <label className="flex cursor-pointer items-center gap-1" title="事業説明文から見た、府省庁が優勢な領域を背景に淡く塗ります">
            <input
              type="checkbox"
              checked={showRegions}
              onChange={e => setShowRegions(e.target.checked)}
              className="accent-primary"
            />
            <span className="text-mirai-text-muted">府省庁ごとの分布</span>
          </label>
          <label className="flex cursor-pointer items-center gap-1">
            <input
              type="checkbox"
              checked={showClusterLabels}
              onChange={e => setShowClusterLabels(e.target.checked)}
              className="accent-primary"
            />
            <span className="text-mirai-text-muted">事業グループ名</span>
          </label>
          <label className="flex cursor-pointer items-center gap-1">
            <input
              type="checkbox"
              checked={showTable}
              onChange={e => setShowTable(e.target.checked)}
              className="accent-primary"
            />
            <span className="text-mirai-text-muted">表で見る</span>
          </label>
        </div>

        {data && !loading && (!blockDiffMetric || sortMetrics) && sizeMetric !== 'uniform' && (
          <p className="border-t border-border px-3 pt-2 text-xs leading-relaxed text-mirai-text-secondary">{sizeCaption}</p>
        )}
        {/* 大きさの目盛り。選択と同じカードに置き、必ず1行に収める
            （SVGは円の実寸ぶんだけ確保し、余白を作らない） */}
        {sizeScale.ticks.length > 0 && (
          <div className="flex flex-nowrap items-center justify-between overflow-hidden px-3 py-1.5 text-mirai-text-muted">
            {sizeScale.ticks.map(t => (
              <span key={t.label} className="flex items-center gap-0.5 whitespace-nowrap">
                <svg
                  width={Math.ceil(t.radius * 2) + 2}
                  height={Math.ceil(t.radius * 2) + 2}
                  aria-hidden="true"
                  className="shrink-0"
                >
                  <circle
                    cx={t.radius + 1} cy={t.radius + 1} r={t.radius}
                    fill="none" stroke="currentColor" strokeWidth="1"
                  />
                </svg>
                <span className="tabular-nums text-[9px]">{t.label}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      </div>
      {/* 支出先（菱形）を固定している間は、その支出先の詳細を出す。固定を外すと選択中の事業の詳細に戻る */}
      {lockedRecipient && (detailFocus === 'recipient' || !selected) ? (
        <RecipientDetailPanel
          key={`${year}-${lockedRecipient.id}`}
          recipient={lockedRecipient}
          year={year}
          onClose={() => setLockedRecipientId(null)}
        />
      ) : selected && (
        <ProjectDetailPanel
          key={`${year}-${selected.pid}`}
          point={selected}
          year={year}
          onClose={() => setSelected(null)}
        />
      )}
      </div>

      {/* 開いている間はシートの上に開閉ボタンの領域を確保する。 */}
      <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex items-start gap-2 sm:right-[308px] lg:hidden">
        <Button
          variant="outline"
          size="sm"
          aria-label={mobilePanelOpen ? '絞り込みと表示切替を閉じる' : '絞り込みと表示切替'}
          aria-expanded={mobilePanelOpen}
          onClick={() => {
            setSelected(null);
            setLockedRecipientId(null);
            setMobilePanelOpen(v => !v);
          }}
          className={cn('pointer-events-auto h-11 shrink-0 gap-1.5 rounded-full border-mirai-border px-3', mobilePanelOpen || hasFilter ? 'bg-mirai-surface-teal text-primary-accent' : 'text-mirai-text-subtle')}
        >
          <SlidersHorizontal className="size-[18px]" aria-hidden="true" />
          <span className={hasFilter && !mobilePanelOpen && data && !loading ? 'max-sm:sr-only' : undefined}>
            {mobilePanelOpen ? '閉じる' : '絞り込み'}
          </span>
          {data && !loading && (mobilePanelOpen || hasFilter) && <span className="tabular-nums">{filtered.length.toLocaleString('ja-JP')}事業</span>}
        </Button>
        {data && !loading && !mobilePanelOpen && !selected && !lockedRecipient && !showTable && (
          <div role="note" aria-label="図の読み方" className="min-w-0 rounded-lg bg-background/90 px-1 text-xs leading-[1.45] text-mirai-text-secondary">
            <p><span className="font-bold">丸は事業</span>、色は{COLOR_MODE_LABELS[colorMode]}</p>
            <p>{sizeCaption}</p>
            {isSpending && spendData && <p className="sm:hidden">
              <span className="font-bold">{isPlaceholderKind ? '菱形は匿名・集約表記' : '菱形は支出先'}</span>
              {isPlaceholderKind ? '。濃さは合計額（円）' : '、線は支出。濃さは受取額（円）'}
            </p>}
          </div>
        )}
      </div>

      {/* ── 右フロート: 凡例（右下はズーム操作に空ける。134px = 上端12 + ズーム操作98 + 下端12 + 間隔12）。sm 未満では図を塞ぐので出さない。lg 未満でシートを開いている間も隠す（シートと重なるため） ── */}
      {/* 低い画面では操作カードを縮めず、下の詳細カードの一覧だけを縮めてスクロールさせる（列全体に縦スクロールを出さない） */}
      {data && !loading && isSpending && (
        <aside className={cn("pointer-events-none absolute right-3 top-3 z-30 hidden max-h-[calc(100%-134px)] w-72 flex-col gap-2 overflow-y-auto [&>*]:pointer-events-auto sm:flex", (mobilePanelOpen || selected || lockedRecipient) && "max-lg:!hidden")}>
          {spendingControls}
          {lockedRecipient ? (
            <RecipientPanel
              recipient={lockedRecipient}
              pointByPid={pointByPid}
              colorOf={colorOf}
              onSelectPoint={p => { setSelected(p); setDetailFocus('project'); }}
              onClose={() => setLockedRecipientId(null)}
              year={year}
            />
          ) : selected && spendData ? (
            <ProjectRecipientsPanel
              point={selected}
              items={recipientsByPid.get(selected.pid) ?? []}
              placeholderMode={isPlaceholderKind}
              projectSpending={spendData.projectSpending[selected.pid] ?? 0}
              onHover={r => setHoverRecipient(r ? { r, x: -1, y: -1 } : null)}
              onLock={r => { setLockedRecipientId(r.id); setDetailFocus('recipient'); }}
            />
          ) : isPlaceholderKind && spendData ? (
            <PlaceholderRankingPanel rows={placeholderRanking} onSelect={selectPoint} />
          ) : null}
        </aside>
      )}

      {data && !loading && !isSpending && (
        <aside className={cn("pointer-events-none absolute right-3 top-3 z-30 hidden max-h-[calc(100%-134px)] w-72 flex-col gap-2 overflow-y-auto [&>*]:pointer-events-auto sm:flex", (mobilePanelOpen || selected || lockedRecipient) && "max-lg:!hidden")}>
          <Legend
            entries={legend}
            mode={colorMode}
            activeKey={highlightKey}
            lockedKey={legendLock}
            onHover={setLegendHover}
            onToggle={key => setLegendLock(k => (k === key ? null : key))}
          />
        </aside>
      )}

      {/* ── 表ビュー（図と同じ内容の、色に依存しない読み方）。下から重ねる ── */}
      {data && !loading && showTable && (
        <div className={cn("absolute inset-x-3 bottom-3 z-30 lg:right-[308px]", mobilePanelOpen && "max-lg:hidden")}>
          <TableView
            points={filtered}
            clusterById={clusterById}
            onSelect={point => { selectPoint(point); setShowTable(false); }}
            onClose={() => setShowTable(false)}
          />
        </div>
      )}
    </div>
    </div>
  );
}

type Range = { min: string; max: string };

/**
 * 数値の範囲入力。
 * components/filters/MinMaxInput は金額表記のパース前提かつ配色がライト固定なので、
 * 素の数値を扱うこのページでは使わず、ここで小さく持つ。
 */
function RangeInput({
  label, value, onChange, width,
}: {
  label: string;
  value: Range;
  onChange: (next: Range) => void;
  width: number;
}) {
  // type=number のスピナーはこの幅では場所を食うだけなので消す
  const cls = 'h-7 rounded-md border border-mirai-border bg-card px-1.5 text-xs tabular-nums text-mirai-text placeholder:text-mirai-text-placeholder outline-none transition-colors focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/40 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';
  return (
    <span className="flex items-center gap-1">
      <span className="w-14 shrink-0 text-mirai-text-subtle">{label}</span>
      <input
        type="number" inputMode="numeric" value={value.min} placeholder="下限"
        aria-label={`${label} 下限`} style={{ width }} className={cls}
        onChange={e => onChange({ ...value, min: e.target.value })}
      />
      <span className="text-mirai-text-placeholder">–</span>
      <input
        type="number" inputMode="numeric" value={value.max} placeholder="上限"
        aria-label={`${label} 上限`} style={{ width }} className={cls}
        onChange={e => onChange({ ...value, max: e.target.value })}
      />
      {(value.min || value.max) && (
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => onChange({ min: '', max: '' })}
          aria-label={`${label}の条件をクリア`}
          className="size-5 text-mirai-text-muted hover:bg-transparent hover:text-mirai-text-secondary"
        >✕</Button>
      )}
    </span>
  );
}

/** ホバー時の読み取り。値を主、ラベルを従にする */
function Tooltip({
  point, x, y, cluster, color, blockDiff,
}: {
  point: ProjectMapPoint;
  x: number;
  y: number;
  cluster?: ProjectMapCluster;
  color: string;
  /** 大きさがブロック差額のときだけ渡す。null = 算出不可・未取得 */
  blockDiff?: ProjectSortMetric | null;
}) {
  // カーソルの右に出し、右端に収まらなければ左に出す。狭い画面で左右とも収まらないときは、
  // 端に寄せたうえでカーソルの下（か上）に出し、見ている丸をカードで隠さない。
  // 重なり順は左右のフロート列（z-30）より上なので、パネルに重なってももぐらない
  const ref = useRef<HTMLDivElement>(null);
  const { left, top } = useFloatPosition(ref, x, y, -60);
  return (
    <div
      ref={ref}
      className="pointer-events-none absolute z-50 w-72 rounded-xl border border-mirai-border bg-card p-2.5 text-xs shadow-soft"
      style={{ left, top }}
    >
      <div className="flex items-start gap-1.5">
        <span
          className="mt-1 h-2 w-2 shrink-0 rounded-full"
          style={{ background: color }}
          aria-hidden="true"
        />
        <span className="font-bold leading-snug">{point.name}</span>
      </div>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-mirai-text-muted">
        <dt>府省庁</dt><dd className="text-mirai-text">{point.ministry}</dd>
        <dt>総合点</dt>
        <dd className="tabular-nums text-mirai-text">
          {point.score === null ? '未評価' : point.score}
          {point.rec && <span className="ml-1 text-mirai-text-muted">{point.rec}</span>}
        </dd>
        <dt>費用対/必要</dt>
        <dd className="tabular-nums text-mirai-text">
          {point.prop ?? '—'} / {point.nec ?? '—'}
        </dd>
        <dt>予算額</dt>
        <dd className="tabular-nums text-mirai-text">{formatYenShort(point.budget)}</dd>
        <dt title={DURATION_HELP}>継続年数</dt>
        <dd className="tabular-nums text-mirai-text">
          {point.years === null ? '開始前・不明' : `${point.years}年`}
        </dd>
        {blockDiff !== undefined && (
          <>
            <dt>ブロック差額</dt>
            <dd className="tabular-nums text-mirai-text">
              {blockDiff?.d === undefined ? '算出不可' : `${formatYenShort(blockDiff.d)}（${Math.round((blockDiff.r ?? 0) * 1000) / 10}%）`}
            </dd>
          </>
        )}
        <dt>分野</dt><dd className="text-mirai-text">{categoryLabel(point.cat)}</dd>
        {cluster && (
          <>
            <dt>近傍</dt>
            <dd className="text-mirai-text">{cluster.terms.slice(0, 3).join('・')}</dd>
          </>
        )}
      </dl>
      <p className="mt-1 text-[10px] text-mirai-text-muted">クリックで詳細</p>
    </div>
  );
}

/** 凡例。色だけで同定できない区分数なので、ここが実質の絞り込み UI を兼ねる */
function Legend({
  entries, mode, activeKey, lockedKey, onHover, onToggle,
}: {
  entries: LegendEntry[];
  mode: ColorMode;
  activeKey: string | null;
  lockedKey: string | null;
  onHover: (key: string | null) => void;
  onToggle: (key: string) => void;
}) {
  return (
    <div className="rounded-xl border border-mirai-border bg-card p-3 shadow-soft">
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="text-[11px] font-bold tracking-wide text-mirai-text-muted">
          {COLOR_MODE_LABELS[mode]}
        </h2>
        {lockedKey && (
          <Button
            variant="ghost"
            size="xs"
            onClick={() => onToggle(lockedKey)}
            className="h-auto rounded-md px-1 py-0.5 text-[10px] font-normal text-mirai-text-muted hover:bg-mirai-surface hover:text-mirai-text"
          >
            ✕ 強調を解除
          </Button>
        )}
      </div>
      <ul className="max-h-[45dvh] space-y-px overflow-y-auto text-xs" onMouseLeave={() => onHover(null)}>
        {entries.map(e => {
          const active = activeKey === e.key;
          return (
            <li key={e.key}>
              <Button
                variant="ghost"
                onMouseEnter={() => onHover(e.key)}
                onFocus={() => onHover(e.key)}
                onBlur={() => onHover(null)}
                onClick={() => onToggle(e.key)}
                aria-pressed={lockedKey === e.key}
                className={cn(
                  'h-auto w-full justify-start gap-2 rounded-md px-1.5 py-1 text-left text-xs font-normal transition-opacity hover:bg-mirai-surface',
                  active
                    ? 'bg-primary/10 text-primary-accent hover:bg-primary/10'
                    : activeKey !== null && 'opacity-40',
                )}
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ background: e.color }}
                  aria-hidden="true"
                />
                <span className={`flex-1 truncate ${e.isOther ? 'text-mirai-text-muted' : 'text-mirai-text-secondary'}`}>
                  {e.label}
                </span>
                <span className="tabular-nums text-[11px] text-mirai-text-muted">
                  {e.count.toLocaleString('ja-JP')}
                </span>
              </Button>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 border-t border-border pt-2 text-[10px] leading-relaxed text-mirai-text-muted">
        クリックでその区分だけを前面に。もう一度押すと戻ります。
      </p>
    </div>
  );
}

/** 図と同じ内容を色に依存せず読むための表。上位200件だけ出し、続きは絞り込みで辿る */
function TableView({
  points, clusterById, onSelect, onClose,
}: {
  points: ProjectMapPoint[];
  clusterById: Map<number, ProjectMapCluster>;
  onSelect: (point: ProjectMapPoint) => void;
  onClose: () => void;
}) {
  const LIMIT = 200;
  // 総合点の低い順。このビューが探そうとしているものを先頭に出す
  const rows = useMemo(
    () => [...points].sort((a, b) => (a.score ?? 999) - (b.score ?? 999)).slice(0, LIMIT),
    [points],
  );

  return (
    <div className="overflow-hidden rounded-xl border border-mirai-border bg-card shadow-soft">
      <div className="flex items-center justify-between border-b border-border px-3 py-1.5">
        <h2 className="text-[11px] font-bold tracking-wide text-mirai-text-muted">表で見る</h2>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-mirai-text-muted">
            総合点の低い順・上位{Math.min(LIMIT, rows.length)}件
            {points.length > LIMIT && `（該当 ${points.length.toLocaleString('ja-JP')}件）`}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            className="size-6 text-mirai-text-muted hover:bg-mirai-surface hover:text-mirai-text"
            aria-label="表を閉じる"
          ><X className="size-3.5" /></Button>
        </div>
      </div>
      <div className="max-h-[38dvh] overflow-auto">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-mirai-surface text-left text-mirai-text-subtle">
            <tr className="border-b border-border">
              <th className="px-2 py-1.5 font-bold">事業名</th>
              <th className="px-2 py-1.5 font-bold">府省庁</th>
              <th className="px-2 py-1.5 text-right font-bold">総合点</th>
              <th className="px-2 py-1.5 font-bold">推奨</th>
              <th className="px-2 py-1.5 text-right font-bold">予算額</th>
              <th className="px-2 py-1.5 text-right font-bold">継続</th>
              <th className="px-2 py-1.5 font-bold">近傍の特徴語</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(p => (
              <tr key={p.pid} className="border-b border-border last:border-0 hover:bg-mirai-surface-teal/60">
                <td className="max-w-[22rem] truncate px-2 py-1">
                  <button
                    type="button"
                    onClick={() => onSelect(p)}
                    className="underline-offset-4 hover:text-primary-accent hover:underline"
                    title={p.name}
                  >
                    {p.name}
                  </button>
                </td>
                <td className="whitespace-nowrap px-2 py-1 text-mirai-text-subtle">{p.ministry}</td>
                <td className="px-2 py-1 text-right tabular-nums">{p.score ?? '—'}</td>
                <td className="whitespace-nowrap px-2 py-1 text-mirai-text-subtle">{p.rec ?? '—'}</td>
                <td className="whitespace-nowrap px-2 py-1 text-right tabular-nums">{formatYenShort(p.budget)}</td>
                <td className="px-2 py-1 text-right tabular-nums">{p.years ?? '—'}</td>
                <td className="max-w-[16rem] truncate px-2 py-1 text-mirai-text-muted">
                  {clusterById.get(p.c)?.terms.slice(0, 3).join('・') ?? ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** ビュー切替。ヘッダーで年度セレクトの左隣に置くので、見た目は YearSelect に揃える */
function ViewSelect({ value, onChange }: { value: View; onChange: (v: View) => void }) {
  return (
    <div className="relative shrink-0">
      <select
        value={value}
        onChange={e => onChange(e.target.value as View)}
        aria-label="ビュー"
        className="h-9 cursor-pointer appearance-none rounded-full border border-mirai-border bg-card pl-3 pr-8 text-xs font-bold text-mirai-text shadow-xs transition-colors hover:bg-mirai-surface focus-visible:ring-[3px] focus-visible:ring-primary/40 focus-visible:ring-offset-2"
      >
        {(Object.keys(VIEW_LABELS) as View[]).map(v => (
          <option key={v} value={v}>{VIEW_LABELS[v]}</option>
        ))}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-mirai-text-muted"
      />
    </div>
  );
}

/** 支出先の菱形（凡例・パネル用の小さな見本） */
function DiamondSwatch({ color, size = 10 }: { color: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" aria-hidden="true" className="shrink-0">
      <path d="M5 0 L10 5 L5 10 L0 5 Z" fill={color} />
    </svg>
  );
}

/** 支出先ホバーの読み取り */
function RecipientTooltip({
  recipient, x, y, visibleCount, year,
}: {
  recipient: ProjectMapSpendingRecipient;
  x: number;
  y: number;
  visibleCount: number;
  /** RS シート年度。契約の概要（何に支払ったか）を引く */
  year: string;
}) {
  // 事業のツールチップと同じ置き方（右 → 左 → 下 → 上の順でカーソルを隠さない）
  const ref = useRef<HTMLDivElement>(null);
  const { left, top } = useFloatPosition(ref, x, y, -40);
  // パネルの行ホバー（座標なし）ではツールチップを出さない。図上の強調だけで足りる
  if (x < 0) return null;
  return (
    <div
      ref={ref}
      className="pointer-events-none absolute z-50 w-64 rounded-xl border border-mirai-border bg-card p-2.5 text-xs shadow-soft"
      style={{ left, top }}
    >
      <div className="flex items-start gap-1.5">
        <span className="mt-0.5"><DiamondSwatch color={spendingColor(recipient.amount)} /></span>
        <span className="font-bold leading-snug">{recipient.name}</span>
      </div>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-mirai-text-muted">
        {recipient.kind && (
          <>
            <dt>表記</dt>
            <dd className="text-mirai-text">{PLACEHOLDER_KIND_LABELS[recipient.kind]}</dd>
          </>
        )}
        <dt>受取額</dt>
        <dd className="tabular-nums text-mirai-text">{formatYenShort(recipient.amount)}</dd>
        <dt>支出元</dt>
        <dd className="tabular-nums text-mirai-text">
          {recipient.pids.length.toLocaleString('ja-JP')}事業
          {visibleCount < recipient.pids.length && (
            <span className="ml-1 text-mirai-text-muted">（うち表示中 {visibleCount}）</span>
          )}
        </dd>
      </dl>
      <RecipientContractSummary className="mt-2 border-t border-border pt-1.5" year={year} name={recipient.name} pids={recipient.pids} />
      <p className="mt-1 text-[10px] text-mirai-text-muted">クリックで固定・支出元の一覧</p>
    </div>
  );
}

/** 支出つながりの絞り込みと凡例（右上）。濃さ＝受取額の段 */
function SpendingControls({
  data, shown, matched, query, onQuery, minDegree, onMinDegree, limit, onLimit, kind, onKind,
}: {
  data: ProjectMapSpendingResponse | null;
  shown: number;
  /** 検索・事業数の条件に合う件数（上限で切る前） */
  matched: number;
  query: string;
  onQuery: (q: string) => void;
  minDegree: SpendMinDegree;
  onMinDegree: (d: SpendMinDegree) => void;
  limit: SpendLimit;
  onLimit: (n: SpendLimit) => void;
  kind: SpendKind;
  onKind: (k: SpendKind) => void;
}) {
  const selectCls = 'h-7 w-full cursor-pointer rounded-md border border-mirai-border bg-card px-1.5 text-mirai-text outline-none focus-visible:ring-[3px] focus-visible:ring-primary/40';
  return (
    <div className="shrink-0 rounded-xl border border-mirai-border bg-card p-3 text-xs shadow-soft">
      <div className="flex flex-col gap-1.5">
        <input
          type="search"
          value={query}
          onChange={e => onQuery(e.target.value)}
          placeholder="支出先名で検索"
          aria-label="支出先名で検索"
          className="h-10 w-full rounded-md border border-mirai-border bg-card px-2 text-base lg:h-7 lg:text-xs text-mirai-text placeholder:text-mirai-text-placeholder outline-none transition-colors focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/40"
        />
        <div className="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1.5">
          <span className="text-mirai-text-subtle">種類</span>
          <select
            value={kind}
            onChange={e => onKind(e.target.value as SpendKind)}
            className={selectCls}
            aria-label="支出先の種類"
          >
            {SPEND_KINDS.map(k => (
              <option key={k} value={k}>{SPEND_KIND_LABELS[k]}</option>
            ))}
          </select>
          <span className="text-mirai-text-subtle">支出元</span>
          <select
            value={minDegree}
            onChange={e => onMinDegree(Number(e.target.value) as SpendMinDegree)}
            className={selectCls}
            aria-label="支出元の事業数の下限"
          >
            {SPEND_MIN_DEGREES.map(d => (
              <option key={d} value={d}>{d === 1 ? '1事業以上（すべて）' : `${d}事業以上（共有のみ）`}</option>
            ))}
          </select>
          <span className="text-mirai-text-subtle">件数</span>
          <select
            value={limit}
            onChange={e => onLimit(Number(e.target.value) as SpendLimit)}
            className={selectCls}
            aria-label="描く支出先の件数"
          >
            {SPEND_LIMITS.map(n => (
              <option key={n} value={n}>{n === 0 ? 'すべて（金額順）' : `金額の上位${n.toLocaleString('ja-JP')}件`}</option>
            ))}
          </select>
        </div>
      </div>

      <h2 className="mb-2 mt-3 border-t border-border pt-2 text-xs font-bold text-mirai-text-subtle">
        {kind === 'named' ? '菱形は支出先、線は事業からの支出' : '菱形は匿名・集約表記、線は記載した事業とのつながり'}
      </h2>
      <p className="mb-1 text-xs text-mirai-text-subtle">{kind === 'named' ? '支出先の受取額（円）' : '表記ごとの合計額（円）'}が多いほど濃い青</p>
      <div className="flex gap-px">
        {SPENDING_COLORS.map((c, i) => (
          <div key={c} className="flex min-w-0 flex-1 flex-col items-start gap-1">
            <span className="h-2.5 w-full" style={{ background: c }} aria-hidden="true" />
            <span className="whitespace-nowrap text-[9px] tabular-nums text-mirai-text-muted">
              {spendingStepLabel(i)}
            </span>
          </div>
        ))}
      </div>
      <p className="mt-2 border-t border-border pt-2 text-[10px] leading-relaxed text-mirai-text-muted">
        {data ? (
          <>
            <strong className="font-bold text-mirai-text-secondary">{shown.toLocaleString('ja-JP')}</strong>
            {` / 該当 ${matched.toLocaleString('ja-JP')}件を表示。`}
            {kind === 'named'
              ? '「その他」「個人A」のような匿名表記は除く（見たい場合は「種類」から）。'
              : '支出先を具体的に書いていない表記です。名前が同じでも事業ごとに別の相手なので、線は「同じ書き方をしている事業」を結びます。'}
            菱形をクリックすると、つながる事業だけを前面に出します。
          </>
        ) : '読み込み中…'}
      </p>
    </div>
  );
}

/** 固定中の支出先と、その支出元の事業 */
function RecipientPanel({
  recipient, pointByPid, colorOf, onSelectPoint, onClose, year,
}: {
  recipient: ProjectMapSpendingRecipient;
  /** RS シート年度。事業の行のホバーで、その事業がこの支出先に払った契約（方式つき）を引く */
  year: string;
  pointByPid: Map<string, ProjectMapPoint>;
  colorOf: (p: ProjectMapPoint) => string;
  onSelectPoint: (p: ProjectMapPoint) => void;
  onClose: () => void;
}) {
  // カードの座標はカード側が持つ（ここで state にすると、マウスが動くたびにパネルを描き直す）
  const hoverCard = useRef<RecipientHoverHandle>(null);
  return (
    <div className="flex min-h-36 flex-col rounded-xl border border-mirai-border bg-card p-3 text-xs shadow-soft">
      <RecipientHoverLayer ref={hoverCard} side="left" />
      <div className="flex items-start gap-1.5">
        <span className="mt-0.5"><DiamondSwatch color={spendingColor(recipient.amount)} /></span>
        <h2 className="flex-1 font-bold leading-snug">{recipient.name}</h2>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onClose}
          className="size-6 shrink-0 text-mirai-text-muted hover:bg-mirai-surface hover:text-mirai-text"
          aria-label="支出先の固定を解除"
        ><X className="size-3.5" /></Button>
      </div>
      <p className="mt-1 tabular-nums text-mirai-text-muted">
        受取額 <strong className="font-bold text-mirai-text">{formatYenShort(recipient.amount)}</strong>
        {' ・ '}{recipient.pids.length.toLocaleString('ja-JP')}事業から
      </p>
      <ul className="mt-2 min-h-0 flex-1 space-y-px overflow-y-auto border-t border-border pt-1.5">
        {recipient.pids.map((pid, k) => {
          const p = pointByPid.get(pid);
          if (!p) return null;
          return (
            <li key={pid}
              // 事業の行にカーソル：この事業がこの支出先に払った契約の概要と契約方式
              onMouseEnter={e => hoverCard.current?.show({ x: e.clientX, y: e.clientY, name: recipient.name, title: p.name, subtitle: `→ ${recipient.name}`, amount: recipient.amounts[k], year, pids: [pid] })}
              onMouseMove={e => hoverCard.current?.move(e.clientX, e.clientY)}
              onMouseLeave={() => hoverCard.current?.hide()}>
              <button
                type="button"
                onClick={() => { hoverCard.current?.hide(); onSelectPoint(p); }}
                className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-mirai-surface"
              >
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: colorOf(p) }} aria-hidden="true" />
                <span className="flex-1 truncate text-mirai-text-secondary">{p.name}</span>
                <span className="shrink-0 tabular-nums text-[11px] text-mirai-text-muted">
                  {formatYenShort(recipient.amounts[k])}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** 選択中の事業が払っている共有支出先。行から支出先を固定できる */
function ProjectRecipientsPanel({
  point, items, placeholderMode, projectSpending, onHover, onLock,
}: {
  point: ProjectMapPoint;
  items: Array<{ r: ProjectMapSpendingRecipient; amount: number }>;
  /** 匿名・集約表記を見ているとき。見出しと割合の表示が変わる */
  placeholderMode: boolean;
  /** この事業の支出先への支出の合計（割合の分母） */
  projectSpending: number;
  onHover: (r: ProjectMapSpendingRecipient | null) => void;
  onLock: (r: ProjectMapSpendingRecipient) => void;
}) {
  return (
    <div className="flex min-h-36 flex-col rounded-xl border border-mirai-border bg-card p-3 text-xs shadow-soft">
      <h2 className="text-[11px] font-bold tracking-wide text-mirai-text-muted">
        {placeholderMode ? 'この事業の匿名・集約表記の支出先' : 'この事業の支出先'}
      </h2>
      <p className="mt-1 truncate font-bold" title={point.name}>{point.name}</p>
      {placeholderMode && items.length > 0 && projectSpending > 0 && (() => {
        const sum = items.reduce((t, it) => t + it.amount, 0);
        return (
          <p className="mt-1 tabular-nums text-mirai-text-muted">
            計 <strong className="font-bold text-mirai-text">{formatYenShort(sum)}</strong>
            {`（支出の ${formatShare(sum / projectSpending)}）`}
          </p>
        );
      })()}
      {items.length === 0 ? (
        <p className="mt-2 text-mirai-text-muted">
          {placeholderMode ? 'この種類の匿名・集約表記への支出はありません。' : '支出先の記載がありません。'}
        </p>
      ) : (
        <ul className="mt-2 min-h-0 flex-1 space-y-px overflow-y-auto border-t border-border pt-1.5" onMouseLeave={() => onHover(null)}>
          {items.map(({ r, amount }) => (
            <li key={r.id}>
              <button
                type="button"
                onMouseEnter={() => onHover(r)}
                onFocus={() => onHover(r)}
                onBlur={() => onHover(null)}
                onClick={() => onLock(r)}
                className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-mirai-surface"
                title={`${r.name}（${r.pids.length}事業に共通）`}
              >
                <DiamondSwatch color={spendingColor(r.amount)} />
                <span className="flex-1 truncate text-mirai-text-secondary">{r.name}</span>
                <span className="shrink-0 tabular-nums text-[11px] text-mirai-text-muted">
                  {formatYenShort(amount)}・{r.pids.length}事業
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 割合の表示。1%未満は小数1桁まで出す（0%と区別するため） */
function formatShare(v: number): string {
  const pct = v * 100;
  if (pct >= 99.95) return '100%';
  return pct >= 1 ? `${Math.round(pct)}%` : `${pct.toFixed(1)}%`;
}

interface PlaceholderRankRow {
  point: ProjectMapPoint;
  /** 匿名・集約表記（選んだ種類）への支出額 */
  amount: number;
  /** その事業の支出先への支出に占める割合 0-1 */
  share: number;
}

/**
 * 匿名・集約表記への支出が多い事業のランキング。
 * 金額順は大口の「その他」を、割合順は支出先のほとんどを具体的に書いていない事業を拾う。
 * 割合順は少額の事業が100%で並びやすいので、下限額で足切りできるようにする
 */
function PlaceholderRankingPanel({
  rows, onSelect,
}: {
  rows: PlaceholderRankRow[];
  onSelect: (p: ProjectMapPoint) => void;
}) {
  const LIMIT = 100;
  const [sort, setSort] = useState<'amount' | 'share'>('amount');
  const [minAmount, setMinAmount] = useState(0);
  const sorted = useMemo(() => {
    const list = rows.filter(r => r.amount >= minAmount);
    list.sort(sort === 'amount'
      ? (a, b) => b.amount - a.amount || b.share - a.share
      : (a, b) => b.share - a.share || b.amount - a.amount);
    return { total: list.length, top: list.slice(0, LIMIT) };
  }, [rows, sort, minAmount]);

  const tabCls = (active: boolean) => cn(
    'rounded-md px-1.5 py-0.5 text-[11px] transition-colors',
    active ? 'bg-primary/10 font-bold text-primary-accent' : 'text-mirai-text-muted hover:bg-mirai-surface hover:text-mirai-text',
  );
  return (
    <div className="flex min-h-36 flex-col rounded-xl border border-mirai-border bg-card p-3 text-xs shadow-soft">
      <h2 className="text-[11px] font-bold tracking-wide text-mirai-text-muted">匿名・集約表記への支出が多い事業</h2>
      <div className="mt-1.5 flex items-center gap-1">
        <button type="button" className={tabCls(sort === 'amount')} aria-pressed={sort === 'amount'} onClick={() => setSort('amount')}>金額順</button>
        <button type="button" className={tabCls(sort === 'share')} aria-pressed={sort === 'share'} onClick={() => setSort('share')}>割合順</button>
        <select
          value={minAmount}
          onChange={e => setMinAmount(Number(e.target.value))}
          className="ml-auto h-6 cursor-pointer rounded-md border border-mirai-border bg-card px-1 text-[11px] text-mirai-text outline-none focus-visible:ring-[3px] focus-visible:ring-primary/40"
          aria-label="匿名・集約表記への支出額の下限"
        >
          <option value={0}>下限なし</option>
          <option value={1e7}>1千万円以上</option>
          <option value={1e8}>1億円以上</option>
          <option value={1e9}>10億円以上</option>
        </select>
      </div>
      {sorted.top.length === 0 ? (
        <p className="mt-2 text-mirai-text-muted">該当する事業はありません。</p>
      ) : (
        <ol className="mt-2 min-h-0 flex-1 space-y-px overflow-y-auto border-t border-border pt-1.5">
          {sorted.top.map(({ point, amount, share }, i) => (
            <li key={point.pid}>
              <button
                type="button"
                onClick={() => onSelect(point)}
                className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-mirai-surface"
                title={`${point.name}（${point.ministry}）`}
              >
                <span className="w-5 shrink-0 text-right tabular-nums text-[10px] text-mirai-text-muted">{i + 1}</span>
                <span className="flex-1 truncate text-mirai-text-secondary">{point.name}</span>
                <span className="shrink-0 text-right tabular-nums text-[11px] text-mirai-text-muted">
                  {formatYenShort(amount)}
                  <span className="ml-1 inline-block w-9 text-mirai-text">{formatShare(share)}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      <p className="mt-2 border-t border-border pt-2 text-[10px] leading-relaxed text-mirai-text-muted">
        {`${sorted.total.toLocaleString('ja-JP')}事業中 上位${Math.min(LIMIT, sorted.total)}件。`}
        割合は、その事業の支出先への支出に占める匿名・集約表記の比率です。クリックで事業を選択します。
      </p>
    </div>
  );
}
