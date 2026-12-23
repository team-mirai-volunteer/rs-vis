'use client';

/**
 * 統合ビューの描画（自前 SVG）。
 *
 * `/mof-sankey` の SankeyChart（パン・ズーム・ミニマップ・検索・フィルタ・左ドックのサイドパネル）を
 * 列が可変な統合グラフ向けに作り直したもの。配置計算は `app/lib/mof-sankey-layout.ts` を共有する。
 * 図に出すノード（nodes/links）は TopN で絞ったもの、サイドパネルの一覧（browseNodes/browseLinks）は
 * 絞る前のものを受け取る。
 */

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { computeMOFSankeyLayout, mofRibbonPath, type MOFLayoutLink, type MOFLayoutNode } from '@/app/lib/mof-sankey-layout';
import { MAJOR_EXPENSE_NAMES, PURPOSE_NAMES, UNIFIED_LAYOUT, unifiedNodeColor } from '@/app/lib/unified-budget/constants';
import { ancestorsByColumn, descendantsByColumn, relatedThroughAggregates } from '@/app/lib/unified-budget/focus';
import { awardColumnsToReveal } from '@/app/lib/unified-budget/node-search';
import { formatMinistryShare, ministryShares } from '@/app/lib/unified-budget/ministry-shares';
import { BudgetHistoryButton } from './BudgetHistoryButton';
import { RequestFacts } from './RequestFacts';
import { selectionPan, type SelectionAnchor } from '@/app/lib/unified-budget/selection-viewport';
import { columnIndex } from '@/app/lib/unified-budget/transform';
import { twinConnectorPath, twinConnectors, type TwinConnector } from '@/app/lib/unified-budget/twin-connectors';
import { UNIFIED_COLUMNS, unifiedColumnLabels, UNIFIED_PROGRAM_KIND_LABELS, type UnifiedBasis, type UnifiedColumn } from '@/types/unified-budget';
import type { UnifiedSearchHistory, UnifiedSearchSnapshot } from '@/types/unified-budget-view';
import { awardFiscalYear, awardVendorLink } from '@/app/lib/unified-budget/node-search';
import { hasActiveUnifiedFilter, UNIFIED_FILTER_DEFAULT, type UnifiedViewDetails, type UnifiedViewFilter, type UnifiedViewNode } from '@/types/unified-budget-view';
import type { LabelDensity } from '@/types/mof-hierarchy';
import type { SankeyLink } from '@/types/sankey';
import type { MofRsAmountKind } from '@/types/mof-rs-kou-moku-linkage';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import { FLOW_SCALE_BASE, FLOW_SCALE_DEFAULT } from '@/client/lib/unified-flow-scale';
import { UnifiedSearch } from './UnifiedSearch';
import { UnifiedAwardList } from './UnifiedAwardList';
import { RequestAwardEvidence } from './RequestAwards';
import { EVIDENCE_LABELS, requiresAwardAllocation } from '@/app/lib/unified-budget/request-awards';
import { useAiPageState } from '@/client/lib/ai/result-handler';
import { sankeyPageState } from '@/client/lib/ai/sankey-page-state';
import Link from 'next/link';
import { qualityDetailUrl } from '@/app/lib/quality-detail';
import { projectVendorsUrl, requestYearKey } from '@/app/lib/rs-fiscal-year';
import { insuranceForNode, type InsuranceSummary } from '@/app/lib/tax-burden/insurance';
import { insuranceQuery } from '@/types/insurance-accounts';
import type { ReactNode } from 'react';
import { UnifiedFilterFields, type UnifiedScoreStatus } from './UnifiedFilterFields';
import { SidePanelChrome, SIDE_PANEL_INSET } from '@/client/components/SidePanelChrome';
import { MinimapOverlay } from '@/client/components/SankeySvg/MinimapOverlay';
import { useSidePanel } from '@/client/hooks/useSidePanel';
import { testId } from '@/client/lib/testId';
import { Building2, ChevronLeft, ChevronRight, Maximize, Minus, Plus, X, type LucideIcon } from 'lucide-react';
import { externalCorporateLinks } from '@/app/lib/api/links';
import { UnifiedProjectSections, useProjectDetail } from './UnifiedProjectSections';
import { UnifiedRecipientProfile } from './UnifiedRecipientProfile';
import { DURATION_HELP, yearsRunning } from '@/app/lib/project-period';
import { NoRecipientsNote, UnifiedProjectBlocks, UnifiedBlockRecipients, useProjectBlocks } from './UnifiedProjectBlocks';
import { RecipientContractSummary } from '@/client/components/RecipientContractSummary';
import { RecipientHoverLayer, type RecipientHover, type RecipientHoverHandle } from '@/client/components/RecipientHoverCard';
import { recipientContractsInProject } from '@/app/lib/recipient-contracts';
import { isOthersRowName, othersLabel, othersTitle, sumOthersCounts } from '@/app/lib/others-count';
import type { BlockNode } from '@/types/subcontract';
import { BudgetExecutionSection } from '@/client/components/BudgetExecutionSection';
import { UnifiedAggregateEvaluation } from './UnifiedAggregateEvaluation';
import { FactRow } from './FactRow';
import type { WeightedProgram } from '@/app/lib/unified-budget/policy-aggregate';
import { Button } from '@/components/ui/button';
import { isImeKey } from '@/client/lib/ime';
import { cn } from '@/lib/utils';
import { truncateName, Ellipsis } from './sankey-label';

export const LABEL_FONT_PX_DEFAULT = 13;

const labelSlot = (fontPx: number) => fontPx + 2;
const AGGREGATE_GAP = 14;
const ZOOM_MIN = 0.3;
/** 左上の検索クラスタが占める高さ（top 12px + 検索ボックス 34px + 余白 8px）。サイドパネルはこの下から始める */
const SEARCH_ROW_PX = 54; // sm 未満: 左上の検索ピルの行
const CONTROL_ROW_PX = 60; // sm 以上: 左上の表示数カード（1行）の行。詳細パネルはこの下から
const ZOOM_MAX = 4;
const ZOOM_STEP = 1.2;

/**
 * ポータルで body に出したもの（政策評価の詳細ダイアログ・ホバーカードなど）のイベントも、React では
 * コンポーネントの親であるこの図まで伝わる。図の DOM の外から来たホイール・ドラッグでズーム・パンしない
 */
const fromPortal = (e: React.SyntheticEvent) => !e.currentTarget.contains(e.target as Node);

const PANEL_ROW_LIMIT = 300;

export function UnifiedSankeyChart({
  nodes,
  links,
  browseNodes,
  browseLinks,
  filteredNodes,
  appliedFilter,
  visibleColumns,
  ministries,
  selectedId,
  onSelect,
  searchHistory,
  filter,
  onFilterChange,
  filterOpen,
  onToggleFilterOpen,
  fontPx = LABEL_FONT_PX_DEFAULT,
  flowScale = FLOW_SCALE_DEFAULT,
  labelDensity = 'all',
  budgetYear,
  basisMeasureLabel,
  rsMeasureLabel,
  basis,
  rsSheetYear,
  programSortLabel,
  rsAmountKind,
  hasSpending = true,
  scoreStatus = 'idle',
  searchAddon,
  searchPopover,
  searchTrailing,
  sidePanelTopOffset,
}: {
  nodes: UnifiedViewNode[];
  links: SankeyLink[];
  browseNodes: UnifiedViewNode[];
  browseLinks: SankeyLink[];
  /** 図に反映済みの条件と、列を畳む前の内訳。入力欄の filter は反映待ちの場合がある。 */
  filteredNodes: UnifiedViewNode[];
  appliedFilter: UnifiedViewFilter;
  visibleColumns: UnifiedColumn[];
  ministries: string[];
  onSelect: (id: string | null, revealColumns?: UnifiedColumn[], results?: UnifiedSearchSnapshot) => void;
  searchHistory: UnifiedSearchHistory;
  selectedId: string | null;
  filter: UnifiedViewFilter;
  onFilterChange: (next: UnifiedViewFilter) => void;
  filterOpen: boolean;
  onToggleFilterOpen: () => void;
  /** 検索ピル内「絞込」の右に並べる同体裁のボタン（AI絞り込みなど） */
  searchAddon?: ReactNode;
  /** 検索クラスタの直下に開くポップオーバー（AI絞り込み） */
  searchPopover?: ReactNode;
  /** 検索ピルの右に並べる道具（表示設定の歯車）。sm 以上で使う */
  searchTrailing?: ReactNode;
  /** 詳細パネルの上端（px）。左上に置いたコントロール行の実高さをページ側で測って渡す。未指定なら固定値 */
  sidePanelTopOffset?: number;
  fontPx?: number;
  flowScale?: number;
  labelDensity?: LabelDensity;
  budgetYear: number;
  /** 列見出しに添える基準名（当初予算 / 補正後（改予算額） / 支出済額）。無ければ当初予算 */
  basisMeasureLabel?: string;
  /** 列見出しに添える RS事業側の測定量（当初予算 / 当初＋補正 / 執行額）。無ければ年度種別から推定 */
  rsMeasureLabel?: string;
  basis: UnifiedBasis;
  rsSheetYear: number;
  /** 事業列を金額以外で並べているときの表記（「総合点の低い順」など）。列見出しの測定量に添える */
  programSortLabel?: string;
  rsAmountKind: MofRsAmountKind;
  /** 事業(支出)・支出先の列がある年度か（無ければ支出額・支出先名・再委託の絞り込みを出さない） */
  hasSpending?: boolean;
  /** 政策評価スコアの取得状況（絞り込み欄の補足表示用） */
  scoreStatus?: UnifiedScoreStatus;
}) {
  const isRequest = basis === 'request' || (basis === 'ministry' && rsAmountKind === 'request');
  const columnLabels = unifiedColumnLabels(basis);
  const containerRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ width: 1900, height: 900 });
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => setViewport({ width: el.clientWidth, height: el.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const MINIMAP_W = 200;
  const [showMinimap, setShowMinimap] = useState(false);
  const minimapRef = useRef<HTMLCanvasElement>(null);
  const minimapDragging = useRef(false);
  const panelTop = sidePanelTopOffset ?? (viewport.width >= 640 ? CONTROL_ROW_PX : SEARCH_ROW_PX);
  // 横向きでは件数の操作欄の下に見出しさえ入らない場合がある。図はシートを畳んで操作する。
  const fullHeightSheet = viewport.width > viewport.height && viewport.height - panelTop - SIDE_PANEL_INSET < 300;
  const sheetMode = fullHeightSheet ? 'full' : viewport.width < 640 ? 'adjustable' : undefined;
  const [isEditingZoom, setIsEditingZoom] = useState(false);
  const [zoomInputValue, setZoomInputValue] = useState('');
  const panStart = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinchStart = useRef<{ distance: number; zoom: number; worldX: number; worldY: number } | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const width = Math.max(viewport.width, 1300) * Math.max(1, fontPx / LABEL_FONT_PX_DEFAULT);
  const [hovered, setHovered] = useState<MOFLayoutNode<UnifiedViewDetails> | null>(null);
  const [hoveredLink, setHoveredLink] = useState<MOFLayoutLink<UnifiedViewDetails> | null>(null);
  const [hoveredTwin, setHoveredTwin] = useState<TwinConnector<MOFLayoutNode<UnifiedViewDetails>> | null>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);
  /**
   * 最後にタッチした時刻。スマホのブラウザはタップのあとに疑似の mouseenter/mousemove を送り、
   * 別の場所をタップするまで mouseleave が来ないので、タップ直後のホバーは無視する（ツールチップが残らないように）
   */
  const touchAt = useRef(-Infinity);
  const isTouchEmulated = () => performance.now() - touchAt.current < 1500;
  /** マウスのときだけ呼ぶホバーの処理 */
  const mouseOnly = <E,>(handler: (e: E) => void) => (e: E) => { if (!isTouchEmulated()) handler(e); };

  /** 表示列 → 図の列番号（畳んだ列を詰める） */
  const displayColumnIndex = useMemo(() => {
    const ordered = UNIFIED_COLUMNS.filter(c => visibleColumns.includes(c));
    return new Map<UnifiedColumn, number>(ordered.map((c, i) => [c, i]));
  }, [visibleColumns]);
  const orderedVisible = useMemo(() => UNIFIED_COLUMNS.filter(c => visibleColumns.includes(c)), [visibleColumns]);

  const browse = useMemo(() => (browseNodes && browseLinks ? { nodes: browseNodes, links: browseLinks } : undefined), [browseNodes, browseLinks]);
  const related = useMemo(() => {
    if (!selectedId) return null;
    if (!nodes.some(n => n.id === selectedId)) return null;
    return relatedThroughAggregates({ nodes, links }, browse, selectedId);
  }, [selectedId, links, nodes, browse]);

  const hoveredRelated = useMemo(() => (hovered && !selectedId ? relatedThroughAggregates({ nodes, links }, browse, hovered.id) : null), [hovered, selectedId, links, nodes, browse]);

  const visible = useMemo(() => ({ nodes, links }), [nodes, links]);

  const layout = useMemo(
    () =>
      computeMOFSankeyLayout<UnifiedViewDetails>(
        { nodes: visible.nodes, links: visible.links },
        {
          width,
          height: viewport.height,
          ...UNIFIED_LAYOUT,
        margin: { ...UNIFIED_LAYOUT.margin, top: UNIFIED_LAYOUT.margin.top + (viewport.width < 640 ? 50 : viewport.width < 1200 ? 40 : 0) },
          // 金額用の高さを確保し、ラベルの行間は別に足す。図の高さはパンで移動できる。
          flowScale: flowScale * FLOW_SCALE_BASE,
          minNodeSlot: labelDensity === 'all' ? labelSlot(fontPx) : 0,
          gapBefore: node => (node.id.startsWith('__others__') || node.id.startsWith('np-') ? AGGREGATE_GAP : 0),
          columnOf: node => displayColumnIndex.get(node.type as UnifiedColumn) ?? 0,
        }
      ),
    [visible, width, viewport.height, viewport.width, fontPx, flowScale, labelDensity, displayColumnIndex]
  );


  const minimapH = Math.round(MINIMAP_W * (layout.contentHeight / (width || 1)));

  useEffect(() => {
    if (!showMinimap) return;
    const canvas = minimapRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const scaleX = MINIMAP_W / width;
    const scaleY = minimapH / layout.contentHeight;
    ctx.clearRect(0, 0, MINIMAP_W, minimapH);
    ctx.fillStyle = 'rgba(245,245,245,0.95)';
    ctx.fillRect(0, 0, MINIMAP_W, minimapH);
    for (const node of layout.nodes) {
      const color = unifiedNodeColor(node.details);
      ctx.fillStyle = color.startsWith('var(') ? getComputedStyle(container).getPropertyValue('--primary').trim() : color;
      ctx.fillRect(node.x * scaleX, node.y * scaleY, Math.max(1, node.width * scaleX), Math.max(0.5, node.height * scaleY));
    }
    const mX = -pan.x / zoom * scaleX;
    const mY = -pan.y / zoom * scaleY;
    ctx.strokeStyle = 'rgba(59, 130, 246, 0.8)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(mX, mY, container.clientWidth / zoom * scaleX, container.clientHeight / zoom * scaleY);
    ctx.fillStyle = 'rgba(59, 130, 246, 0.08)';
    ctx.fillRect(mX, mY, container.clientWidth / zoom * scaleX, container.clientHeight / zoom * scaleY);
  }, [showMinimap, layout, width, minimapH, pan, zoom]);

  const minimapNavigate = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const canvas = minimapRef.current;
      const container = containerRef.current;
      if (!canvas || !container) return;
      const rect = canvas.getBoundingClientRect();
      const scaleX = MINIMAP_W / width;
      const scaleY = minimapH / layout.contentHeight;
      setPan({ x: container.clientWidth / 2 - (e.clientX - rect.left) / scaleX * zoom, y: container.clientHeight / 2 - (e.clientY - rect.top) / scaleY * zoom });
    },
    [width, minimapH, layout.contentHeight, zoom]
  );

  const columnX = useMemo(() => {
    const map = new Map<number, number>();
    for (const node of layout.nodes) map.set(node.column, node.x);
    return map;
  }, [layout]);
  /**
   * 列ごとのラベル最大文字数。隣の列の箱に届かない長さに収める。
   * 使える幅 = 次の列までの距離 − 箱の幅 − 余白。金額の括弧書き（"(30.04兆円)" ≒ 7em）を差し引き、
   * 残りを 1 文字 1em（和文）として数える。最右列は右余白いっぱいまで使える
   */
  const labelMaxChars = useMemo(() => {
    const xs = [...new Set(columnX.values())].sort((a, b) => a - b);
    const map = new Map<number, number>();
    for (const [index, x] of columnX) {
      const nextX = xs.find(v => v > x);
      const spanPx = (nextX ?? width) - x;
      const availableEm = (spanPx - UNIFIED_LAYOUT.nodeWidth - 16) / fontPx;
      map.set(index, Math.max(6, Math.min(18, Math.floor(availableEm - 7))));
    }
    return map;
  }, [columnX, width, fontPx]);
  /** 金額の帯が引けない 事業 → 事業(支出) の組。同じ事業だと分かるよう金額なしの点線でつなぐ */
  const twins = useMemo(() => twinConnectors(layout.nodes, layout.links), [layout]);
  const headerY = useMemo(() => Math.min(...layout.nodes.map(n => n.y), Number.POSITIVE_INFINITY) - 10, [layout.nodes]);
  const columnTotal = useMemo(() => {
    const map = new Map<number, number>();
    for (const node of layout.nodes) {
      if (node.details?.standalone) continue; // 擬似ノード（予算書外）は列の合計に混ぜない（会計〜項の合計が揃わなくなる）
      map.set(node.column, (map.get(node.column) ?? 0) + node.value);
    }
    return map;
  }, [layout]);
  /** 事業列のうちRS事業（個別＋集約）の合計 */
  const rsTotal = useMemo(() => layout.nodes.filter(n => n.details?.column === 'program' && (!n.details.kind || n.details.kind === 'rs')).reduce((s, n) => s + n.value, 0), [layout]);

  const showsLabel = useCallback((node: MOFLayoutNode<UnifiedViewDetails>) => node.id === selectedId || labelDensity === 'all' || node.height >= labelSlot(fontPx), [selectedId, labelDensity, fontPx]);

  useEffect(() => {
    if (!selectedId) return;
    const exists = nodes.some(n => n.id === selectedId) || browseNodes.some(n => n.id === selectedId);
    if (!exists) onSelect(null);
  }, [selectedId, nodes, browseNodes, onSelect]);

  const ministryOptions = useMemo(() => [...ministries].sort((a, b) => a.localeCompare(b, 'ja')), [ministries]);

  const selectedNode = useMemo(() => layout.nodes.find(n => n.id === selectedId) ?? null, [layout.nodes, selectedId]);
  const selectedPanelNode = useMemo(() => {
    if (selectedNode) return { id: selectedNode.id, name: selectedNode.name, value: selectedNode.value, details: selectedNode.details as UnifiedViewDetails };
    return browseNodes.find(n => n.id === selectedId) ?? null;
  }, [selectedNode, browseNodes, selectedId]);
  const selectedDetails = selectedPanelNode?.details;
  const isRequestAward = !!selectedDetails?.award?.fiscalEvidence;
  // 落札列の件名と価格がパネルの横に収まるよう、最右列のラベル幅を残す。
  const sidePanel = useSidePanel({
    side: 'left', viewportWidth: viewport.width, defaultWidth: 520, maxWidth: 960,
    reserveWidth: isRequestAward && !sheetMode ? UNIFIED_LAYOUT.margin.right + SIDE_PANEL_INSET * 2 : undefined,
  });
  const panelOpenWidth =
    selectedId !== null && !sidePanel.collapsed && !sheetMode ? sidePanel.effectiveWidth + SIDE_PANEL_INSET * 2 : 0;
  const selectedInsurance = basis !== 'request' && selectedPanelNode ? insuranceForNode(selectedPanelNode, budgetYear) : null;
  const isBudgetAccount = selectedDetails?.column === 'account' && selectedDetails.revenueAmount !== undefined;

  const descendantColumns = useMemo(() => (selectedId ? descendantsByColumn(browseNodes, browseLinks, selectedId) : new Map<UnifiedColumn, UnifiedViewNode[]>()), [browseNodes, browseLinks, selectedId]);
  const ancestorColumns = useMemo(() => (selectedId ? ancestorsByColumn(browseNodes, browseLinks, selectedId) : new Map<UnifiedColumn, UnifiedViewNode[]>()), [browseNodes, browseLinks, selectedId]);
  /** 配下の RS事業（選択ノードからの寄与額つき）。項・目・所管などの加重平均評価に使う */
  const downstreamPrograms = useMemo<WeightedProgram[]>(
    () =>
      (descendantColumns.get('program') ?? [])
        .filter(n => (!n.details.kind || n.details.kind === 'rs') && !n.details.aggregated && n.details.projectId !== undefined)
        .map(n => ({ pid: n.details.projectId as number, weight: n.value })),
    [descendantColumns]
  );
  const relatedColumnList = useMemo(() => {
    const merged = new Map<UnifiedColumn, UnifiedViewNode[]>();
    for (const [column, items] of ancestorColumns) merged.set(column, items);
    for (const [column, items] of descendantColumns) merged.set(column, items);
    // 通常の検索と同様、落札列を隠していても所管から案件を選んで列を開ける。
    if (isRequest && selectedDetails?.column === 'ministry' && !merged.has('award')) {
      const awards = filteredNodes.filter(n => n.details.award?.fiscalEvidence && n.details.ministry === selectedDetails.ministry);
      if (awards.length) merged.set('award', awards.sort((a, b) => b.value - a.value));
    }
    return UNIFIED_COLUMNS.filter(c => merged.has(c)).map(column => ({ column, items: merged.get(column) ?? [] }));
  }, [ancestorColumns, descendantColumns, filteredNodes, selectedDetails, isRequest]);
  const shares = useMemo(() => ministryShares(
    selectedPanelNode, filteredNodes, browseLinks, orderedVisible, relatedColumnList,
  ), [selectedPanelNode, filteredNodes, browseLinks, orderedVisible, relatedColumnList]);
  const compactMinistry = viewport.width < 640 && shares.length > 0;
  const [expandedMinistry, setExpandedMinistry] = useState<string | null>(null);
  const isIndividualProject = !!selectedDetails &&
    (selectedDetails.column === 'program' || selectedDetails.column === 'program-spending') &&
    (!selectedDetails.kind || selectedDetails.kind === 'rs') &&
    !selectedDetails.aggregated && selectedDetails.projectId !== undefined;
  const projectBlocks = useProjectBlocks(isIndividualProject && hasSpending ? selectedDetails?.projectId : undefined, rsSheetYear);
  const budgetSummary = selectedDetails?.budgetSummary ?? projectBlocks?.budgetSummary;
  const budgetBreakdown = selectedDetails?.budgetBreakdown ?? projectBlocks?.budgetBreakdown ?? [];
  const hasBudgetTab = isIndividualProject;
  /** 支出先ツールチップの「何に支払ったか」を引く RS シート年度 */
  const contractSheetYear: number | null = rsSheetYear;
  /**
   * 支出先ノードへ流れ込む個別 RS 事業の事業ID（金額の大きい順・重複なし）。図の帯は TopN 外の事業を「その他」に
   * まとめるため、絞り込み前のつながり（browseLinks）から集める
   */
  const browseNodeById = useMemo(() => new Map(browseNodes.map(n => [n.id, n])), [browseNodes]);
  const contractPidsOf = useCallback((recipientId: string): number[] => {
    const pids: number[] = [];
    for (const link of browseLinks.filter(l => l.target === recipientId).sort((a, b) => b.value - a.value)) {
      const d = browseNodeById.get(link.source)?.details;
      if (!d || d.aggregated || d.projectId === undefined || (d.kind && d.kind !== 'rs')) continue;
      if (!pids.includes(d.projectId)) pids.push(d.projectId);
    }
    return pids;
  }, [browseLinks, browseNodeById]);
  const selectionProjectIds = useMemo(() => new Set(relatedColumnList
    .filter(t => t.column === 'program' || t.column === 'program-spending')
    .flatMap(t => t.items.map(n => n.details.projectId).filter((pid): pid is number => pid !== undefined))), [relatedColumnList]);
  /** 詳細パネルの「支出先」タブの行ホバー。クリックは選択の移動なので、契約の概要はホバーで出す */
  // カードの座標はカード側が持つ。ここで state にすると、行の上でマウスが動くたびに図とパネル全体を描き直す
  const panelHoverCard = useRef<RecipientHoverHandle>(null);
  useEffect(() => {
    const onTouch = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      touchAt.current = performance.now();
      if (e.type !== 'pointerdown') return;
      // タッチし始めたら出ているツールチップを閉じる
      setHovered(null);
      setHoveredLink(null);
      setHoveredTwin(null);
      setPointer(null);
      panelHoverCard.current?.hide();
    };
    window.addEventListener('pointerdown', onTouch, true);
    window.addEventListener('pointerup', onTouch, true);
    return () => {
      window.removeEventListener('pointerdown', onTouch, true);
      window.removeEventListener('pointerup', onTouch, true);
    };
  }, []);
  const recipientHoverFor = useCallback((item: UnifiedViewNode, x: number, y: number): RecipientHover => {
    // 個別事業を選んでいるときは、その事業の中の契約だけ（API から引く。再委託構造に加えて契約方式も返る）
    if (isIndividualProject && selectedDetails?.projectId !== undefined && projectBlocks) {
      if (contractSheetYear !== null) return { x, y, name: item.name, amount: item.value, year: contractSheetYear, pids: [selectedDetails.projectId] };
      const own = recipientContractsInProject(projectBlocks, item.name);
      return { x, y, name: item.name, amount: item.value, contracts: own?.contracts ?? [], year: contractSheetYear, pids: [selectedDetails.projectId] };
    }
    // 所管・項などを選んでいるときは、その選択に連なる事業（パネルの事業タブに出るもの）からの契約だけにする
    const inSelection = selectionProjectIds.size > 0 ? contractPidsOf(item.id).filter(pid => selectionProjectIds.has(pid)) : contractPidsOf(item.id);
    return { x, y, name: item.name, amount: item.value, year: contractSheetYear, pids: inSelection };
  }, [isIndividualProject, selectedDetails?.projectId, projectBlocks, contractSheetYear, contractPidsOf, selectionProjectIds]);
  /**
   * 支出先を選んでいるときの「事業」「事業(支出)」タブの行ホバー。その事業がこの支出先に払った額と契約を出す。
   * 金額は事業全体ではなく、この支出先へのつながり（絞り込み前の browseLinks）の合計
   */
  const selectedRecipient = selectedDetails?.column === 'recipient' && !selectedDetails.aggregated && selectedPanelNode ? selectedPanelNode : null;
  const projectHoverFor = useCallback((item: UnifiedViewNode, x: number, y: number): RecipientHover | null => {
    const pid = item.details.projectId;
    if (!selectedRecipient || pid === undefined || item.details.aggregated) return null;
    const paid = browseLinks
      .filter(l => l.target === selectedRecipient.id && browseNodeById.get(l.source)?.details.projectId === pid)
      .reduce((sum, l) => sum + l.value, 0);
    return { x, y, name: selectedRecipient.name, title: item.name, subtitle: `→ ${selectedRecipient.name}`, amount: paid > 0 ? paid : Number.NaN, year: contractSheetYear, pids: [pid] };
  }, [selectedRecipient, browseLinks, browseNodeById, contractSheetYear]);
  /** 見出しの継続年数。下の事業概要と同じシート年度・同じデータで数える */
  const headerDetail = useProjectDetail(isIndividualProject ? selectedDetails?.projectId : undefined, rsSheetYear);
  const headerYears = headerDetail ? yearsRunning(headerDetail, rsSheetYear ?? undefined) : null;
  /**
   * パネル上段（事実表・評価・事業の詳細群・集約の内訳）に出すものがあるか。支出先などは何も無いので、
   * 空の枠（余白と罫線だけの帯）を描かない
   */
  const hasOverview = !!selectedDetails && (
    !nodeFactsEmpty(selectedDetails)
    || (basis === 'request' && (selectedDetails.column === 'account' || selectedId?.startsWith('request-')))
    || (['account', 'ministry', 'organization', 'section', 'koumoku'].includes(selectedDetails.column) && downstreamPrograms.length > 0)
    || (isIndividualProject && selectedDetails.projectId !== undefined)
    || !!selectedDetails.aggregated
    || !!selectedDetails.aggregatedTop?.length
    || (selectedDetails.column === 'recipient' && !selectedDetails.aggregated && contractSheetYear !== null)
  );
  const hasBlocksTab = isIndividualProject && hasSpending;
  const [blockSelection, setBlockSelection] = useState<{
    nodeId: string; projectId: number; year: number; blockId?: string; subcontractor?: string;
  } | null>(null);
  // 解除後に同じ事業を開き直しても、以前のブロック・再委託先の絞り込みを復元しない。
  const selection = blockSelection && blockSelection.nodeId === selectedId
    && blockSelection.projectId === selectedDetails?.projectId && blockSelection.year === rsSheetYear
    ? blockSelection : null;
  useEffect(() => {
    if (blockSelection && (blockSelection.nodeId !== selectedId || blockSelection.year !== rsSheetYear)) {
      setBlockSelection(null);
    }
  }, [blockSelection, selectedId, rsSheetYear]);
  const selectedBlocks = useMemo(() => selection ? projectBlocks?.blocks.filter(block =>
    selection.subcontractor
      ? block.originKind === 'subcontract' && block.recipients.some(r => r.name === selection.subcontractor)
      : block.blockId === selection.blockId
  ) : undefined, [selection, projectBlocks]);
  const recipientCount = selectedBlocks?.reduce((sum, block) => sum + block.recipients.length, 0);
  const tabs = useMemo(() => {
    const items: { id: string; label: string; count?: number }[] = relatedColumnList.map(t => ({ id: t.column, label: columnLabels[t.column], count: t.items.length }));
    if (hasBudgetTab) {
      const index = relatedColumnList.findIndex(t => UNIFIED_COLUMNS.indexOf(t.column) >= UNIFIED_COLUMNS.indexOf('program-spending'));
      items.splice(index < 0 ? items.length : index, 0, { id: 'budget-execution', label: '予算', count: budgetBreakdown.length });
    }
    if (hasBlocksTab) {
      const index = items.findIndex(tab => tab.id === 'recipient');
      items.splice(index < 0 ? items.length : index, 0, { id: 'blocks', label: 'ブロック', count: projectBlocks?.blocks.length });
      if (index < 0) items.push({ id: 'recipient', label: '支出先', count: recipientCount ?? 0 });
      else if (recipientCount !== undefined) items.find(tab => tab.id === 'recipient')!.count = recipientCount;
    }
    return items;
  }, [hasBudgetTab, budgetBreakdown.length, hasBlocksTab, projectBlocks?.blocks.length, recipientCount, relatedColumnList, columnLabels]);
  const [searchSheetKey, setSearchSheetKey] = useState(0);
  const [panelTab, setPanelTab] = useState<string | null>(null);
  const restoredList = searchHistory.restore?.source === 'related' ? searchHistory.restore : undefined;
  useLayoutEffect(() => {
    if (restoredList) setPanelTab('award');
  }, [restoredList]);
  const activeTab = tabs.some(t => t.id === panelTab) ? panelTab : shares[0]?.column
    ?? (selectedDetails?.award ? tabs.find(t => t.id === 'program' || t.id === 'program-spending')?.id : undefined)
    ?? (viewport.width < 640 && tabs.some(t => t.id === 'recipient') ? 'recipient' : tabs[0]?.id ?? null);
  const activeRows = relatedColumnList.find(t => t.column === activeTab);
  const share = shares.find(s => s.column === activeTab);
  const filtered = hasActiveUnifiedFilter(appliedFilter);
  const warnAboutProjectFilter = share && !selectedDetails?.rsMinistry && (!appliedFilter.showNonRs
    || hasActiveUnifiedFilter({ ...appliedFilter, ministries: [], accountTypes: [] }));
  const stackShare = share && !compactMinistry && sidePanel.effectiveWidth < 320;
  const detailsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (detailsRef.current) detailsRef.current.scrollTop = 0;
  }, [selectedId]);
  const tabPanelRef = useRef<HTMLDivElement>(null);
  // 以前のスクロール位置に新しい分母の割合だけが残らないよう、範囲の変更時は説明を見せる。
  useLayoutEffect(() => {
    if ((share?.column || activeTab === 'award') && tabPanelRef.current) {
      tabPanelRef.current.scrollTop = activeTab === 'award' ? restoredList?.scrollTop ?? 0 : 0;
    }
  }, [selectedId, activeTab, share?.column, share?.total, appliedFilter, restoredList]);
  useLayoutEffect(() => {
    if (activeTab === 'recipient' && selection?.subcontractor && selectedBlocks?.length) {
      tabPanelRef.current?.querySelector('mark')?.scrollIntoView({ block: 'nearest' });
    }
  }, [activeTab, selection, selectedBlocks]);
  /**
   * 「その他」行（上位以外をまとめた行）の表示名と注記。ブロック内の行はそのブロックの件数、
   * 事業の支出先一覧は直接支出ブロックの件数の合計、複数事業にまたがる行は事業を選ぶよう案内する
   */
  const othersNote = (name: string, block?: BlockNode): { label: string; note: string } | undefined => {
    if (!isOthersRowName(name)) return undefined;
    if (block) return { label: othersLabel(name, block.othersCount), note: othersTitle(block.othersCount) };
    if (isIndividualProject && projectBlocks) {
      const sum = sumOthersCounts(projectBlocks.blocks
        .filter(b => b.originKind === 'direct' && b.recipients.some(r => isOthersRowName(r.name)))
        .map(b => ({ blockId: b.blockId, count: b.othersCount })));
      return { label: sum.total === null ? name : `${name}（計${sum.total.toLocaleString('ja-JP')}件）`, note: sum.title };
    }
    return { label: name, note: '行政側が上位以外をまとめて記載した行（複数事業の合計）です。件数は事業を選ぶと「ブロック」タブでブロックごとに確認できます。' };
  };
  const selectAward = (node: UnifiedViewNode, results: UnifiedSearchSnapshot) => {
    const reveal = awardColumnsToReveal(node, visibleColumns, filteredNodes, hasSpending);
    setBlockSelection(null);
    setPanelTab(null);
    onSelect(node.id, reveal, results);
  };
  /** パネルのタブの1行。クリックで図のノードを選び、支出先はホバーで契約を出す */
  const renderPanelRow = (item: UnifiedViewNode, others = activeTab === 'recipient' && !item.details.aggregated ? othersNote(item.name) : undefined) => (
    <div key={item.id} className="relative flex w-full items-baseline gap-1 border-b border-border py-1.5"
      {...(activeTab === 'recipient' ? {
        onMouseEnter: mouseOnly((e: React.MouseEvent) => panelHoverCard.current?.show({ ...recipientHoverFor(item, e.clientX, e.clientY), ...(others ? { title: others.label, note: others.note } : {}) })),
        onMouseMove: mouseOnly((e: React.MouseEvent) => panelHoverCard.current?.move(e.clientX, e.clientY)),
        onMouseLeave: () => panelHoverCard.current?.hide(),
      } : selectedRecipient && (activeTab === 'program' || activeTab === 'program-spending') ? {
        onMouseEnter: mouseOnly((e: React.MouseEvent) => panelHoverCard.current?.show(projectHoverFor(item, e.clientX, e.clientY))),
        onMouseMove: mouseOnly((e: React.MouseEvent) => panelHoverCard.current?.move(e.clientX, e.clientY)),
        onMouseLeave: () => panelHoverCard.current?.hide(),
      } : {})}>
      <Button variant="ghost" onClick={() => { panelHoverCard.current?.hide(); onSelect(item.id); }}
        className={cn('flex h-auto min-w-0 flex-1 items-baseline justify-between gap-3 rounded-md px-1 py-0 text-left font-normal hover:bg-mirai-surface',
          stackShare && 'flex-col items-stretch gap-0.5')}>
        <span title={share ? item.name : undefined} className={cn('text-xs text-mirai-text-secondary',
          share ? 'line-clamp-2 min-w-0 whitespace-normal break-all' : 'truncate')}>{others?.label ?? item.name}</span>
        <span className="flex shrink-0 items-baseline justify-end gap-2 text-[11px] tabular-nums text-mirai-text-muted">
          <span>{selectedDetails?.award?.fiscalEvidence ? '発注所管' : formatBudgetFromYen(item.value)}</span>
          {share && <span className="w-[5.5em] text-right text-xs font-semibold text-primary-accent">{formatMinistryShare(item.value, share.total)}</span>}
        </span>
      </Button>
      {share && <span aria-hidden className="pointer-events-none absolute inset-x-1 bottom-0 h-0.5 rounded-full bg-mirai-surface">
        <span className="block h-full rounded-full bg-primary" style={{ width: `${100 * Math.round(item.value) / share.total}%` }} />
      </span>}
    </div>
  );
  /**
   * ブロックで絞り込んだ支出先。普段の支出先一覧と同じ行（クリックで選択・ホバーで契約）にする。
   * 再委託先や TopN の外など図にノードが無い支出先は、選択はできないがホバーで契約を出す
   */
  const recipientItems = relatedColumnList.find(t => t.column === 'recipient')?.items ?? [];
  const renderBlockRecipient = (block: BlockNode, recipient: { name: string; amount: number }, index: number) => {
    const others = othersNote(recipient.name, block);
    // 同名の直接支出先があっても、再委託ブロックの記載額を使う。
    const item = selection?.subcontractor ? undefined : recipientItems.find(n => n.name.trim() === recipient.name.trim());
    if (item) return <Fragment key={`${item.id}-${index}`}>{renderPanelRow(item, others)}</Fragment>;
    const hover = (x: number, y: number): RecipientHover => ({ x, y, name: recipient.name, amount: recipient.amount, year: contractSheetYear,
      ...(others ? { title: others.label, note: others.note } : {}),
      pids: selectedDetails?.projectId !== undefined ? [selectedDetails.projectId] : [],
      ...(contractSheetYear === null && projectBlocks ? { contracts: recipientContractsInProject(projectBlocks, recipient.name)?.contracts ?? [] } : {}) });
    return <div key={`${recipient.name}-${index}`} className="flex w-full items-baseline justify-between gap-3 border-b border-border px-1 py-1.5"
      onMouseEnter={mouseOnly((e: React.MouseEvent) => panelHoverCard.current?.show(hover(e.clientX, e.clientY)))}
      onMouseMove={mouseOnly((e: React.MouseEvent) => panelHoverCard.current?.move(e.clientX, e.clientY))}
      onMouseLeave={() => panelHoverCard.current?.hide()}>
      {selection?.subcontractor === recipient.name
        ? <mark className="break-all rounded bg-amber-100 px-1 text-xs font-bold text-amber-950">{recipient.name}</mark>
        : <span className="truncate text-xs text-mirai-text-secondary" title={others ? undefined : '図に単独のノードが無い支出先（再委託先・表示件数の外など）'}>{others?.label ?? recipient.name}</span>}
      <span className="shrink-0 text-[11px] tabular-nums text-mirai-text-muted">{formatBudgetFromYen(recipient.amount)}</span>
    </div>;
  };

  const zoomRef = useRef(1);
  useLayoutEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);
  const zoomAt = useCallback((factor: number, anchorX: number, anchorY: number) => {
    const prev = zoomRef.current;
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, prev * factor));
    if (next === prev) return;
    zoomRef.current = next;
    setZoom(next);
    setPan(p => ({ x: anchorX - (anchorX - p.x) * (next / prev), y: anchorY - (anchorY - p.y) * (next / prev) }));
  }, []);
  const handleWheel = useCallback(
    (e: React.WheelEvent) => {
      if (fromPortal(e) || (e.target as HTMLElement).closest('[data-pan-disabled="true"]')) return;
      const rect = containerRef.current?.getBoundingClientRect();
      zoomAt(e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, rect ? e.clientX - rect.left : 0, rect ? e.clientY - rect.top : 0);
    },
    [zoomAt]
  );
  const zoomFromButton = useCallback((factor: number) => zoomAt(factor, (containerRef.current?.clientWidth ?? 0) / 2, (containerRef.current?.clientHeight ?? 0) / 2), [zoomAt]);

  const selectionAnchor = useMemo<SelectionAnchor | null>(() => selectedNode ? ({
    id: selectedNode.id, x: selectedNode.x + selectedNode.width / 2,
    y: selectedNode.y + selectedNode.height / 2,
  }) : null, [selectedNode]);
  useLayoutEffect(() => {
    if (!selectionAnchor || viewport.height <= 0) return;
    setPan(p => {
      const next = selectionPan({ pan: p, zoom: zoomRef.current, current: selectionAnchor,
        width: viewport.width, height: viewport.height, panelWidth: panelOpenWidth });
      if (!isRequestAward) return next;
      // 小画面は列送りと同じ左端に揃える。横に詳細がある場合は価格が切れる分だけ移動する。
      const left = panelOpenWidth + UNIFIED_LAYOUT.margin.left - (selectionAnchor.x - UNIFIED_LAYOUT.nodeWidth / 2) * zoomRef.current;
      const right = viewport.width - (selectionAnchor.x + UNIFIED_LAYOUT.margin.right) * zoomRef.current;
      const x = viewport.width < 640 ? left : Math.max(left, Math.min(next.x, right));
      return x === next.x ? next : { ...next, x };
    });
  }, [selectionAnchor, viewport.width, viewport.height, panelOpenWidth, isRequestAward]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !isImeKey(e)) onSelect(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSelect]);

  const amountLabel = rsAmountKind === 'request' ? '要求額' : '予算額';
  /** 執行年度（支出先まで繋がる年度）か。事業(支出)ノードがあれば執行年度 */
  const isExecutionYear = useMemo(() => nodes.some(n => n.details.column === 'program-spending'), [nodes]);
  /** 歳入列の測定量。歳入は選んだ基準のデータが無い年度は当初予算に戻るので、ノードが持つ実際の基準で表示する */
  const revenueMeasure = useMemo(() => {
    const basis = nodes.find(n => n.details.column === 'revenue')?.details.revenueBasis;
    return basis === 'settlement' ? '決算（収納済額）' : basis === 'supplementary' ? '補正後予算' : '当初予算';
  }, [nodes]);
  /**
   * 列見出し。事業〜支出先は「何年度の・何の額か」で混乱しやすいので年度と測定量を添える
   * （事業_2024 予算現額 / 事業(支出)_2024 支出額 / 支出先_2024）。会計〜目は選んだ基準（当初・補正後・決算など）の MOF の額
   */
  const columnHeader = (column: UnifiedColumn): { label: string; measure?: string } => {
    const base = columnLabels[column];
    if (column === 'award' && isRequest) return { label: `${base}_${budgetYear}`, measure: '対象年度は推定・落札価格' };
    if (column === 'revenue') return { label: `${base}_${budgetYear}`, measure: `${revenueMeasure}・会計間受入含む` };
    if (column === 'program') {
      const measure = rsAmountKind === 'request' ? '翌年度要求額' : rsMeasureLabel ?? (isExecutionYear ? '歳出予算現額' : '当初予算');
      return { label: `${base}_${budgetYear}`, measure: programSortLabel ? `${measure}・${programSortLabel}` : measure };
    }
    if (column === 'program-spending') return { label: `${base}_${budgetYear}`, measure: '支出額' };
    if (column === 'recipient') return { label: `${base}_${budgetYear}`, measure: '支出額' };
    if (column === 'award') return isExecutionYear
      ? { label: `${base}`, measure: '支出額のうち落札と照合できた分' }
      : { label: `${base}_${budgetYear}`, measure: '前年度の契約から推定・税込の落札価格（事業の予算まで）' };
    if (basis === 'request' && column === 'account') return { label: `${base}_${budgetYear}`, measure: '概算要求等・繰入含む' };
    return { label: `${base}_${budgetYear}`, measure: basisMeasureLabel ?? '当初予算' };
  };

  const selectedMeasure = selectedDetails ? columnHeader(selectedDetails.column).measure : undefined;
  const compactHeaders = width / Math.max(1, columnX.size) < 230;
  const summary = useMemo(() => sankeyPageState(
    selectedPanelNode, budgetYear, selectedMeasure, filtered, activeRows, share, basis,
  ), [selectedPanelNode, budgetYear, selectedMeasure, filtered, activeRows, share, basis]);
  useAiPageState(summary);

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 overflow-hidden"
      onWheel={handleWheel}
      style={{ cursor: isPanning ? 'grabbing' : 'grab', touchAction: 'none' }}
      onPointerDown={e => {
        if (e.pointerType !== 'touch' || fromPortal(e) || (e.target as Element).closest('[data-pan-disabled="true"]')) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const points = [...touches.current.values()];
        if (points.length === 1) {
          panStart.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
          dragged.current = false;
          setIsPanning(true);
        } else if (points.length === 2) {
          const [a, b] = points;
          const rect = e.currentTarget.getBoundingClientRect();
          pinchStart.current = { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), zoom: zoomRef.current,
            worldX: ((a.x + b.x) / 2 - rect.left - pan.x) / zoomRef.current,
            worldY: ((a.y + b.y) / 2 - rect.top - pan.y) / zoomRef.current };
          dragged.current = true;
        }
      }}
      onPointerMove={e => {
        if (e.pointerType !== 'touch' || !touches.current.has(e.pointerId)) return;
        touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const points = [...touches.current.values()];
        if (points.length >= 2 && pinchStart.current) {
          const [a, b] = points;
          const start = pinchStart.current;
          const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, start.zoom * Math.hypot(a.x - b.x, a.y - b.y) / start.distance));
          const rect = e.currentTarget.getBoundingClientRect();
          zoomRef.current = next;
          setZoom(next);
          setPan({ x: (a.x + b.x) / 2 - rect.left - start.worldX * next, y: (a.y + b.y) / 2 - rect.top - start.worldY * next });
        } else if (panStart.current) {
          const start = panStart.current;
          if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 3) dragged.current = true;
          setPan({ x: start.panX + e.clientX - start.x, y: start.panY + e.clientY - start.y });
        }
      }}
      onPointerUp={e => {
        if (e.pointerType !== 'touch') return;
        touches.current.delete(e.pointerId);
        pinchStart.current = null;
        const remaining = [...touches.current.values()][0];
        panStart.current = remaining ? { ...remaining, panX: pan.x, panY: pan.y } : null;
        if (!remaining) setIsPanning(false);
      }}
      onPointerCancel={() => {
        touches.current.clear();
        pinchStart.current = null;
        panStart.current = null;
        setIsPanning(false);
      }}
      onMouseDown={e => {
        if (fromPortal(e) || (e.target as HTMLElement).closest('[data-pan-disabled="true"]')) return;
        panStart.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
        dragged.current = false;
        setIsPanning(true);
      }}
      onMouseMove={e => {
        if (!panStart.current) return;
        if (Math.abs(e.clientX - panStart.current.x) > 3 || Math.abs(e.clientY - panStart.current.y) > 3) dragged.current = true;
        setPan({ x: panStart.current.panX + (e.clientX - panStart.current.x), y: panStart.current.panY + (e.clientY - panStart.current.y) });
      }}
      onMouseUp={() => {
        panStart.current = null;
        setIsPanning(false);
      }}
      onClick={e => {
        if (dragged.current) return;
        if ((e.target as HTMLElement).closest('[data-pan-disabled="true"]')) return;
        onSelect(null);
      }}
      onMouseLeave={() => {
        panStart.current = null;
        setIsPanning(false);
        setHovered(null);
      }}
    >
      <svg data-testid={testId('unified-canvas')} width={width} height={layout.contentHeight} style={{ position: 'absolute', left: pan.x, top: pan.y, display: 'block', transform: `scale(${zoom})`, transformOrigin: '0 0' }} role="img"
        aria-label={isRequest ? `${budgetYear}年度の概算要求と事業${visibleColumns.includes('award') ? '、この年度向けと推定した落札' : ''}` : '歳入から会計・所管・項・目を経てRS事業・支出先に至る予算の流れ'}>
        <g>
          {orderedVisible.map(column => {
            const index = displayColumnIndex.get(column) ?? 0;
            const x = columnX.get(index);
            if (x === undefined) return null;
            const { label, measure } = columnHeader(column);
            return (
              <g key={column}>
                <text x={x} y={headerY - (compactHeaders ? 28 : 16)} fontSize={12} fontWeight={700} style={{ fill: 'var(--mirai-text-secondary)' }}>
                  {label}
                  {measure && (
                    <tspan x={compactHeaders ? x : undefined} dy={compactHeaders ? 14 : undefined}
                      fontSize={10} fontWeight={500} style={{ fill: 'var(--mirai-text-muted)' }}>
                      {` ${measure}`}
                    </tspan>
                  )}
                </text>
                <text x={x} y={headerY} fontSize={compactHeaders && column === 'program' ? 10 : 11} style={{ fill: 'var(--mirai-text-muted)' }}>
                  {basis === 'request' && column === 'account' && '表示計 '}
                  {column === 'award' && isRequest
                    ? `${browseNodes.filter(n => n.details.column === 'award').length}件（単価契約を含む）`
                    : formatBudgetFromYen(columnTotal.get(index) ?? 0)}
                  {basis === 'request' && column === 'account' && !filter.includeCollapsedAccounts
                    && (!filter.accountTypes.length || filter.accountTypes.includes('special')) && '（2特会除く）'}
                  {column === 'program' && <tspan style={{ fill: 'var(--primary-accent)' }}> (RS事業 {formatBudgetFromYen(rsTotal)})</tspan>}
                </text>
              </g>
            );
          })}
        </g>

        <g>
          {layout.links.map((link, i) => {
            const offSelection = related !== null && !(related.has(link.source.id) && related.has(link.target.id));
            const offHover = hoveredRelated !== null && !(hoveredRelated.has(link.source.id) && hoveredRelated.has(link.target.id));
            const dim = offSelection || offHover;
            const isHovered = hoveredLink === link;
            // 落札との照合が推定（件名が似ているだけ）の帯は、薄く塗って点線で縁取る
            const officeAward = link.inferred === 'award-office';
            const estimated = link.inferred === 'procurement' || officeAward;
            const color = unifiedNodeColor(link.target.details);
            return (
              <path
                key={`${link.source.id}-${link.target.id}-${i}`}
                data-testid={testId('unified-link')}
                data-estimated={estimated || undefined}
                data-award-office={officeAward || undefined}
                data-request-scaled={link.inferred === 'request-scale' || undefined}
                d={mofRibbonPath(link)}
                fill={color}
                opacity={dim ? 0.06 : isHovered || (officeAward && (related || hoveredRelated)) ? 0.7 : estimated ? 0.16 : 0.28}
                {...(estimated ? { stroke: color, strokeWidth: 1, strokeDasharray: '4 3', strokeOpacity: dim ? 0.2 : 0.9 } : {})}
                style={{ cursor: 'default' }}
                onMouseEnter={mouseOnly((e: React.MouseEvent) => {
                  setHoveredLink(link);
                  setPointer({ x: e.clientX, y: e.clientY });
                })}
                onMouseMove={mouseOnly((e: React.MouseEvent) => setPointer({ x: e.clientX, y: e.clientY }))}
                onMouseLeave={() => {
                  setHoveredLink(null);
                  setPointer(null);
                }}
              />
            );
          })}
        </g>

        <g data-testid={testId('unified-twin-connectors')}>
          {twins.map(twin => {
            const { program, spending } = twin;
            const offSelection = related !== null && !(related.has(program.id) && related.has(spending.id));
            const offHover = hoveredRelated !== null && !(hoveredRelated.has(program.id) && hoveredRelated.has(spending.id));
            const dim = offSelection || offHover;
            const d = twinConnectorPath(program, spending);
            return (
              <g key={`twin-${spending.id}`} data-testid={testId('unified-twin-connector')}
                onMouseEnter={mouseOnly((e: React.MouseEvent) => {
                  setHoveredTwin(twin);
                  setPointer({ x: e.clientX, y: e.clientY });
                })}
                onMouseMove={mouseOnly((e: React.MouseEvent) => setPointer({ x: e.clientX, y: e.clientY }))}
                onMouseLeave={() => {
                  setHoveredTwin(null);
                  setPointer(null);
                }}
              >
                <path d={d} fill="none" stroke="transparent" strokeWidth={8} vectorEffect="non-scaling-stroke" />
                <path d={d} fill="none" stroke="var(--mirai-text-muted)" strokeWidth={hoveredTwin === twin ? 1.5 : 1}
                  strokeDasharray="4 3" vectorEffect="non-scaling-stroke" opacity={dim ? 0.15 : 0.8} pointerEvents="none" />
              </g>
            );
          })}
        </g>

        <g>
          {layout.nodes.map(node => {
            const details = node.details;
            const color = unifiedNodeColor(details);
            // 全列ともラベルは箱の右に出す（/sankey-svg と同じ）。先頭列だけ左に出すと 1 列だけ見え方が変わる
            const labelLeft = false;
            const labelX = node.x + node.width + 6;
            const centerY = node.y + node.height / 2;
            const offSelection = related !== null && !related.has(node.id);
            const offHover = hoveredRelated !== null && !hoveredRelated.has(node.id);
            const dim = offSelection || offHover;
            const isSelected = selectedId === node.id;
            const isCategory = !!details?.kind && details.kind !== 'rs';
            // 金額に比例した高さが1pxの行も、見た目と並びを保ったままクリックできるようにする。
            const hitStroke = node.height < 6 ? (labelDensity === 'all' ? 8 : 3) : 0;
            return (
              <g
                key={node.id}
                data-testid={testId('unified-node')}
                data-selected={isSelected ? 'true' : undefined}
                data-column={testId(details?.column ?? '')}
                data-node-id={testId(node.id)}
                onMouseEnter={mouseOnly((e: React.MouseEvent) => {
                  setHovered(node);
                  setPointer({ x: e.clientX, y: e.clientY });
                })}
                onMouseMove={mouseOnly((e: React.MouseEvent) => setPointer({ x: e.clientX, y: e.clientY }))}
                onMouseLeave={() => {
                  setHovered(null);
                  setPointer(null);
                }}
                onClick={e => {
                  if (dragged.current) return;
                  e.stopPropagation();
                  onSelect(selectedId === node.id ? null : node.id);
                }}
                style={{ cursor: 'pointer' }}
              >
                {isSelected && <rect
                  x={node.x - 4} y={centerY - Math.max(node.height + 8, fontPx * 1.6) / 2}
                  width={node.width + 8} height={Math.max(node.height + 8, fontPx * 1.6)}
                  rx={4} fill="none" stroke="var(--primary)" strokeWidth={2}
                  vectorEffect="non-scaling-stroke" pointerEvents="none"
                />}
                <rect
                  data-testid={testId('unified-node-body')}
                  x={node.x}
                  y={node.y}
                  width={node.width}
                  height={node.height}
                  rx={2}
                  fill={color}
                  opacity={dim ? 0.25 : 1}
                  stroke={isSelected ? 'var(--mirai-text)' : details?.kind === 'transfer' ? 'var(--mirai-text-muted)' : hitStroke ? 'transparent' : undefined}
                  strokeWidth={isSelected ? 1.5 : details?.kind === 'transfer' ? 1 : hitStroke || undefined}
                  strokeDasharray={!isSelected && details?.kind === 'transfer' ? '3 2' : undefined}
                />
                {showsLabel(node) && (
                  <text
                    data-testid={testId('unified-label')}
                    x={labelX}
                    y={centerY}
                    textAnchor={labelLeft ? 'end' : 'start'}
                    dominantBaseline="middle"
                    fontSize={fontPx}
                    fontWeight={isSelected ? 700 : details?.aggregated || isCategory ? 400 : 500}
                    fill={details?.aggregated ? 'var(--mirai-text-muted)' : isCategory ? 'var(--mirai-text-secondary)' : 'var(--mirai-text)'}
                    stroke="var(--card)"
                    strokeWidth={3 * fontPx / LABEL_FONT_PX_DEFAULT}
                    paintOrder="stroke"
                    opacity={dim ? 0.35 : 1}
                  >
                    {(() => {
                      const name = details?.award?.fiscalEvidence ? shortAwardTitle(node.name) : node.name;
                      const { text, truncated } = truncateName(name, labelMaxChars.get(node.column) ?? 12);
                      return (
                        <>
                          {text}
                          {truncated && <Ellipsis fontPx={fontPx} />}
                          {` (${nodeAmountText(node.value, details)})`}
                        </>
                      );
                    })()}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>
      {filteredNodes.length === 0 && filtered && (
        <div data-pan-disabled="true"
          className="absolute left-1/2 top-1/2 z-10 w-max max-w-[85%] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-mirai-border bg-card p-4 text-center text-sm text-mirai-text-secondary">
          <p role="status">{appliedFilter.awardScope === 'all' ? '条件に合う項目がありません。'
            : isRequest && requiresAwardAllocation(appliedFilter) ? '落札の会計・事業は未確認です。会計区分や事業の条件を外して検索できます。'
            : appliedFilter.awardScope === 'exact' && !hasSpending ? 'この年度の落札と事業の対応はすべて推定です。'
              : '条件に合う落札がありません。'}</p>
          {appliedFilter.awardScope === 'exact' ? (
            <Button variant="outline" size="sm" className="mt-2" onClick={() => onFilterChange({ ...filter, awardScope: 'awards' })}>
              推定を含めて探す
            </Button>
          ) : <p className="mt-1 text-xs">「絞込」で条件を変更してください。</p>}
        </div>
      )}

      {/* 図のツールチップは詳細パネル（z-25）より下に置く。パネルの上にかぶさってパネルの中身を隠さないように */}
      {hovered && pointer && <UnifiedTooltip node={hovered} x={pointer.x} y={pointer.y} amountLabel={amountLabel} basis={basis}
        contract={hovered.details?.column === 'recipient' && !hovered.details.aggregated && contractSheetYear !== null
          ? { year: contractSheetYear, pids: contractPidsOf(hovered.id) } : undefined} />}
      {!hovered && hoveredTwin && pointer && <TwinConnectorTooltip twin={hoveredTwin} x={pointer.x} y={pointer.y} />}
      {!hovered && hoveredLink && pointer && <UnifiedLinkTooltip link={hoveredLink} x={pointer.x} y={pointer.y} contractSheetYear={contractSheetYear} />}
      {/* 要求額の年度は、予算書（成立した当初予算）とRS（翌年度要求額）という基準の違う額をつないでいる。図の近くに常に出す */}
      {!isRequest && rsAmountKind === 'request' && (
        <div data-testid={testId('unified-basis-notice')} className="pointer-events-none absolute bottom-2 left-2 z-10 max-w-md rounded border border-mirai-border bg-card/90 px-2 py-1 text-[11px] leading-relaxed text-mirai-text-subtle">
          {budgetYear}年度は、予算書の当初予算と、{rsSheetYear}年版レビューシートの翌年度要求額をつないでいます。成立した予算どうしの一致ではありません。
        </div>
      )}

      {/* 検索クラスタ（検索・絞込・AI・解除）。sm 未満は左上、sm 以上は右上（左上は表示数カードと設定） */}
      <div data-pan-disabled="true" className="absolute left-3 top-3 z-30 flex items-start gap-1.5 sm:top-[2px] sm:left-auto sm:right-3">
        <UnifiedSearch
          key={searchHistory.revision}
          restore={searchHistory.restore?.source === 'header' ? searchHistory.restore : undefined}
          isRequest={isRequest}
          scope={filter.awardScope}
          filterQuery={filter.nameQuery}
          budgetYear={budgetYear}
          nodes={browseNodes}
          filteredNodes={filteredNodes}
          onSelect={(node, results, subcontractor) => {
            // スマホで詳細を畳んだまま同じ案件を検索し直した場合も、シートを開いて見せる。
            if (sheetMode) setSearchSheetKey(key => key + 1);
            if (node.details.award) return selectAward(node, results);
            const projectId = node.details.projectId;
            if (subcontractor && projectId !== undefined) {
              setBlockSelection({ nodeId: node.id, projectId, year: rsSheetYear, subcontractor });
              setPanelTab('recipient');
            } else {
              setBlockSelection(null);
            }
            onSelect(node.id, [], results);
          }}
          filterOpen={filterOpen}
          onToggleFilter={onToggleFilterOpen}
          onApplyQuery={(nameQuery, awardScope) => onFilterChange({ ...filter, nameQuery, awardScope })}
          filterFields={<UnifiedFilterFields filter={filter} onFilterChange={onFilterChange} ministryOptions={ministryOptions} hasSpending={hasSpending} isRequest={isRequest} scoreStatus={scoreStatus} />}
          trailing={searchAddon}
          filterActive={hasActiveUnifiedFilter(filter)}
          // 解除 × は条件だけを戻す。表示オプション（ギア側）は保つ
          onClearFilter={() => onFilterChange({ ...UNIFIED_FILTER_DEFAULT, showNonRs: filter.showNonRs, includeCollapsedAccounts: filter.includeCollapsedAccounts })}
          // 内容検索の pid は契約の照合と同じシート年度で引く（2026 年版は 2025 年版の事業IDで照合）
          contentYear={contractSheetYear}
        />
        {searchTrailing}
      </div>
      {/* 検索クラスタの直下に開くポップオーバー（AI絞り込み）。左の詳細パネルとは重ならない */}
      {searchPopover && <div data-pan-disabled="true" className="absolute left-3 top-14 z-[220] sm:top-11 sm:left-auto sm:right-3">{searchPopover}</div>}

      {viewport.width < 640 && width * zoom > viewport.width && !filterOpen && !searchPopover &&
        (selectedId === null || sidePanel.collapsed) && (
          <MobileColumnPicker columns={orderedVisible} labels={columnLabels} positions={columnX} zoom={zoom} panX={pan.x}
            move={x => setPan(previous => ({ x, y: previous.y }))} />
      )}

      {selectedId !== null && (
        <SidePanelChrome
          key={searchSheetKey}
          side="left"
          topOffset={panelTop}
          sheetMode={sheetMode}
          open={!sidePanel.collapsed}
          onToggle={sidePanel.toggleCollapsed}
          width={sidePanel.effectiveWidth}
          minWidth={200}
          maxWidth={960}
          onResizeStart={sidePanel.onResizeStart}
          isResizing={sidePanel.isResizing}
          onResetWidth={sidePanel.resetWidth}
          testId={testId('unified-side-panel')}
        >
          {selectedPanelNode && selectedDetails && (
            <div ref={detailsRef} role="region" aria-label={`${selectedPanelNode.name}の詳細`}
              className={cn('flex h-full flex-col', sheetMode ? 'overflow-y-auto' : 'overflow-hidden')}>
              <div className={cn('flex-shrink-0 border-b border-border p-3 sm:px-4', sheetMode ? 'py-1.5' : 'sm:pt-4', (isBudgetAccount || compactMinistry) && 'max-sm:py-1.5')}>
                <div className={cn('flex items-start justify-between gap-3', compactMinistry && 'items-center gap-1')}>
                  <div className={cn('min-w-0', (isBudgetAccount || compactMinistry) && 'max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:gap-x-2')}>
                    <div className={cn('line-clamp-2 break-all text-sm font-semibold text-mirai-text sm:line-clamp-none', sheetMode && 'leading-tight')}>{selectedPanelNode.name}</div>
                    {selectedDetails.column === 'recipient' && selectedDetails.representativeCorporateNumber && (
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-mirai-text-subtle">
                        <span className="inline-flex items-center gap-1 tabular-nums" title="法人番号（代表：内包する有効法人番号のうち最大金額のもの）">
                          法人番号 {selectedDetails.representativeCorporateNumber}
                          {(() => {
                            const links = externalCorporateLinks(selectedDetails.representativeCorporateNumber);
                            if (!links) return null;
                            return (
                              <a
                                href={links.gbizinfo}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={`gBizINFO で法人番号を確認: ${selectedDetails.representativeCorporateNumber}`}
                                className="inline-flex text-primary-accent"
                                onClick={e => e.stopPropagation()}
                              >
                                <Building2 className="size-3.5" aria-hidden="true" />
                              </a>
                            );
                          })()}
                        </span>
                        {(selectedDetails.corporateNumberCount ?? 0) >= 2 && (
                          <span
                            className="whitespace-nowrap rounded-md bg-stance-neutral-badge-bg px-1.5 font-bold text-stance-neutral"
                            title={`この支出先名には${selectedDetails.corporateNumberCount}件の法人番号が紐づいています（表記揺れ・誤記載・複数実体の可能性）`}
                          >
                            他{(selectedDetails.corporateNumberCount ?? 1) - 1}件
                          </span>
                        )}
                      </div>
                    )}
                    {/* 円単位の正確な額は改行せず同じ行の右に並べる（パネルが狭いときだけ折り返す） */}
                    <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
                      {isBudgetAccount && <span className="text-xs text-mirai-text-subtle">{selectedDetails.revenueBasis === 'settlement' ? '支出済歳出額' : '歳出予算額'}</span>}
                      {selectedDetails.column === 'program' && selectedDetails.kind === 'rs' && rsMeasureLabel && (
                        <span className="text-xs text-mirai-text-subtle">{rsMeasureLabel}</span>
                      )}
                      <span className="text-lg font-bold text-mirai-text">{nodeAmountText(selectedPanelNode.value, selectedDetails)}</span>
                      {selectedDetails.award?.fiscalEvidence && <span className="text-xs text-mirai-text-subtle">落札価格{selectedDetails.award.fiscalEvidence.unitContract && '（単価契約）'}</span>}
                      {!selectedDetails.individualPrices && !selectedDetails.award?.fiscalEvidence && selectedPanelNode.value !== 0 && <span className="hidden text-[11px] tabular-nums text-mirai-text-muted sm:inline">{Math.round(selectedPanelNode.value).toLocaleString()}円</span>}
                      {isIndividualProject && selectedDetails.projectId !== undefined && (
                        <BudgetHistoryButton key={selectedDetails.projectId} pid={selectedDetails.projectId} name={selectedPanelNode.name} year={budgetYear} />
                      )}
                    </div>
                    {selectedDetails.linkedInflow != null && <InflowNote amount={selectedDetails.linkedInflow} />}
                    {basis === 'request' && isIndividualProject && browseLinks.some(l => l.target === selectedId && l.inferred === 'request-scale') && (
                      <p className="mt-1 text-xs leading-relaxed text-mirai-text-subtle">要求書の「目」の額に収めるため、事業への帯を比例縮小しています。事業額はレビューシートの記載額です。</p>
                    )}
                    {!selectedNode && <div className="mt-1 text-[11px] text-stance-neutral">表示数の上限から溢れている、または非表示の列にあるため図には出ていません</div>}
                  </div>
                  {compactMinistry && hasOverview && (
                    <Button variant="outline" size="xs" className="ml-auto" aria-expanded={expandedMinistry === selectedId}
                      aria-controls="ministry-overview" onClick={() => setExpandedMinistry(expandedMinistry === selectedId ? null : selectedId)}>
                      {columnLabels.ministry}{downstreamPrograms.length > 0 ? '・評価' : '情報'}
                    </Button>
                  )}
                  <Button variant="ghost" size="icon-sm" title="選択を解除" aria-label="選択を解除" onClick={() => onSelect(null)} className="shrink-0 text-mirai-text-muted hover:text-mirai-text">
                    <X />
                  </Button>
                </div>

                <div className={cn('mt-2 flex flex-wrap items-center gap-1.5', isBudgetAccount && 'max-sm:mt-1', compactMinistry && 'hidden')}>
                  <span className="whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium text-white" style={{ backgroundColor: unifiedNodeColor({ ...selectedDetails, aggregated: false }) }}>
                    {columnLabels[selectedDetails.column]}
                  </span>
                  {selectedDetails.award && (
                    <>
                      {searchHistory.fromResults === selectedId && (
                        <Button size="xs" variant="ghost" className="text-xs text-primary-accent" onClick={() => window.history.back()}>
                          検索結果に戻る
                        </Button>
                      )}
                      {selectedDetails.award.fiscalEvidence
                        ? <span className="text-xs font-semibold text-primary-accent">{budgetYear}年度向け · {EVIDENCE_LABELS[selectedDetails.award.fiscalEvidence.kind]}</span>
                        : <AwardVendorLink award={selectedDetails.award} year={budgetYear} />}
                    </>
                  )}
                  {selectedDetails.kind && selectedDetails.kind !== 'rs' && (
                    <span className="whitespace-nowrap rounded-full bg-mirai-surface-muted px-2 py-0.5 text-[11px] font-medium text-mirai-text">{basis === 'request' && selectedDetails.kind === 'outside' ? '翌年度要求額の未突合分' : UNIFIED_PROGRAM_KIND_LABELS[selectedDetails.kind]}</span>
                  )}
                  {selectedDetails.aggregated && <span className="whitespace-nowrap rounded-full border border-mirai-border bg-card px-2 py-0.5 text-[11px] font-medium text-mirai-text-subtle">集約</span>}
                  {selectedDetails.accountType && (
                    <span className="whitespace-nowrap rounded-full bg-mirai-surface-muted px-2 py-0.5 text-[11px] font-medium text-mirai-text-secondary">{selectedDetails.accountType === 'general' ? '一般会計' : '特別会計'}</span>
                  )}
                  {/* RS府省庁・予算事業ID は事実表の 2 行を取らず、バッジ行に 1 行で添える。各項目の途中では折り返さない（「予算事業」「ID 7」に割れないように） */}
                  {(selectedDetails.rsMinistry || selectedDetails.projectId !== undefined) && (
                    <span className="flex min-w-0 flex-nowrap gap-x-2 whitespace-nowrap text-[11px] text-mirai-text-muted">
                      {selectedDetails.rsMinistry && <span className="min-w-0 truncate" title={selectedDetails.rsMinistry}>{selectedDetails.rsMinistry}</span>}
                      {selectedDetails.projectId !== undefined && <span>予算事業ID {selectedDetails.projectId}</span>}
                      {isIndividualProject && headerYears !== null && <span title={DURATION_HELP}>継続年数 {headerYears}年</span>}
                    </span>
                  )}
                  {isIndividualProject && selectedDetails.projectId !== undefined && (
                    <span className="flex flex-wrap gap-x-3 text-xs text-primary-accent">
                      <Link prefetch={false} className="underline underline-offset-2"
                        href={qualityDetailUrl(String(selectedDetails.projectId), isRequest ? requestYearKey(budgetYear) : String(rsSheetYear))}>
                        評価一覧{isRequest ? `（${budgetYear}年度要求）` : !hasSpending && `（${rsSheetYear - 1}年度実績）`}
                      </Link>
                      <Link prefetch={false} className="underline underline-offset-2"
                        href={projectVendorsUrl(selectedDetails.projectId, rsSheetYear)}>
                        事業者別{!hasSpending && `（${rsSheetYear - 1}年度実績）`}
                      </Link>
                    </span>
                  )}
                  {selectedRecipient && hasSpending && selectedDetails.corporateNumberCount === 1 &&
                    selectedDetails.representativeCorporateNumber && /^\d{13}$/.test(selectedDetails.representativeCorporateNumber) && (
                    <Link prefetch={false} className="text-xs text-primary-accent underline underline-offset-2"
                      href={`/vendors?fiscalYear=${rsSheetYear - 1}&q=${selectedDetails.representativeCorporateNumber}&search=all`}>
                      事業者別で法人番号を検索
                    </Link>
                  )}
                  {selectedDetails.sourceUrl && (
                    <a href={selectedDetails.sourceUrl} target="_blank" rel="noopener noreferrer" className="whitespace-nowrap text-[11px] text-primary underline underline-offset-4 hover:text-primary-accent">
                      {basis === 'request' ? '概算要求の出典' : selectedDetails.revenueBasis === 'settlement' ? '決算書の出典' : '予算書の出典'}
                    </a>
                  )}
                  {selectedInsurance && (
                    <Link href={'/tax-burden?' + insuranceQuery(selectedInsurance)} prefetch={false}
                      className="whitespace-nowrap text-xs font-medium text-primary-accent underline underline-offset-4"
                      aria-label={selectedInsurance.periodLabel + 'の保険料・給付の内訳を見る'}>
                      <span className={isBudgetAccount ? undefined : 'max-sm:hidden'}>保険料・給付の</span>内訳を見る
                    </Link>
                  )}
                  {selectedDetails.requestKouId && (
                    <Link prefetch={false} href={`/budget-requests?kou=${selectedDetails.requestKouId}`}
                      className="whitespace-nowrap text-xs text-primary-accent underline underline-offset-2">
                      概算要求の項を開く
                    </Link>
                  )}
                  {basis !== 'request' && selectedDetails.column === 'koumoku' && (
                    <a href={`/mof-kou-moku?year=${budgetYear}`} target="_blank" rel="noopener noreferrer" className="whitespace-nowrap text-[11px] text-primary underline underline-offset-4 hover:text-primary-accent">
                      科目別内訳で開く
                    </a>
                  )}
                </div>
              </div>

              {hasOverview && <>
              {/* 上段（事業概要・評価・推移・概算要求・外部の検査・基金）の高さの配分は画面の高さで決める。フル HD では 60% で、
                  意見を閉じた状態なら基金・外部の検査・概算要求の1行があってもスクロールしない。viewport.height はキャンバス領域の高さ
                  （窓の高さ − ヘッダー）。1366×768（約 700px）では 62% で上段を収め、720px 窓（約 650px）では下段のタブが数行しか見えなくなるので 50% に抑える。文字の大きさはラベル文字サイズ（fontPx）に連動して各セクションが決める */}
              <div id={compactMinistry ? 'ministry-overview' : undefined} hidden={compactMinistry && expandedMinistry !== selectedId}
                className={cn('flex-shrink-0 overflow-y-auto p-4 pb-0', (isBudgetAccount || compactMinistry) && 'max-sm:pt-2')} style={{ maxHeight: sheetMode ? '35%' : viewport.height >= 900 ? '60%' : viewport.height >= 760 ? '55%' : viewport.height >= 680 ? '62%' : '50%' }}>
                <NodeFacts details={selectedDetails} insurance={selectedInsurance} request={basis === 'request'} />
                {basis === 'request' && selectedId && !(selectedDetails.column === 'ministry' && filter.accountTypes.length === 1 && filter.accountTypes[0] === 'special') &&
                  <RequestFacts id={selectedId} />}
                {/* 支出先そのものの説明（法人番号・受注額・府省・契約方式）。支出先ノードは名前と金額しか持たないので API で引く */}
                {selectedDetails.column === 'recipient' && !selectedDetails.aggregated && contractSheetYear !== null && selectedPanelNode &&
                  <UnifiedRecipientProfile name={selectedPanelNode.name} sheetYear={contractSheetYear} corporateNumber={selectedDetails.representativeCorporateNumber} scaleFont={px => Math.round((px * fontPx) / 11)} />}
                {/* 会計〜目（自身は評価を持たない）: 配下 RS事業の政策評価を金額加重平均で要約 */}
                {['account', 'ministry', 'organization', 'section', 'koumoku'].includes(selectedDetails.column) && downstreamPrograms.length > 0 && (
                  <div className="-mx-4 mt-3 border-t border-border">
                    <UnifiedAggregateEvaluation programs={downstreamPrograms} rsSheetYear={rsSheetYear} fontPx={fontPx} />
                  </div>
                )}
                {/* RS事業（個別）: /sankey-svg のサイドパネルと同じ詳細群（政策評価・事業概要・意見・再委託） */}
                {isIndividualProject && selectedDetails.projectId !== undefined && (
                  <UnifiedProjectSections
                    pid={selectedDetails.projectId}
                    projectName={selectedPanelNode.name}
                    rsSheetYear={rsSheetYear}
                    fontPx={fontPx}
                    flush={nodeFactsEmpty(selectedDetails)}
                  />
                )}
                {selectedDetails.aggregated && (
                  <div className="text-xs text-mirai-text-subtle">表示数から溢れた {selectedDetails.aggregatedCount?.toLocaleString()} 件</div>
                )}
                {selectedDetails.aggregatedTop && selectedDetails.aggregatedTop.length > 0 && (
                  <div className="mt-2 border-t border-border pt-2">
                    <div className="mb-1 text-[11px] text-mirai-text-muted">{selectedDetails.individualPrices ? '落札価格（単価契約を含む）' : '内訳（金額の大きい順）'}</div>
                    {selectedDetails.aggregatedTop.map(member => (
                      <Button key={member.id} variant="ghost" onClick={() => onSelect(member.id)} className="flex h-auto w-full justify-between gap-3 rounded-md px-1 py-0.5 text-left text-xs font-normal text-mirai-text-secondary hover:bg-mirai-surface">
                        <span className="truncate">{member.name}</span>
                        <span className="shrink-0 tabular-nums text-mirai-text-muted">{formatBudgetFromYen(member.amount)}</span>
                      </Button>
                    ))}
                    {(selectedDetails.aggregatedCount ?? 0) > selectedDetails.aggregatedTop.length && (
                      <div className="text-[11px] text-mirai-text-muted">ほか {((selectedDetails.aggregatedCount ?? 0) - selectedDetails.aggregatedTop.length).toLocaleString()} 件</div>
                    )}
                  </div>
                )}
                {/* 下端の余白（pb-0 の代わり）。事業のセクション群で終わるときは、最後の推移セクションが自前で余白を持つので付けない */}
                {!(isIndividualProject && selectedDetails.projectId !== undefined
                  && !selectedDetails.aggregated && !selectedDetails.aggregatedTop?.length) && <div className="h-3" />}
              </div>
              </>}

              {tabs.length > 0 && (
                <div className={cn('flex min-h-0 flex-1 flex-col overflow-hidden', hasOverview && 'border-t border-border',
                  sheetMode && 'min-h-[min(100%,12rem)]')}>
                  <div role="tablist" className={cn('grid flex-shrink-0 grid-cols-4 border-b border-border px-1 sm:flex sm:overflow-x-auto',
                    compactMinistry && 'flex overflow-x-auto')}>
                    {tabs.map(({ id, label, count }) => (
                      <Button
                        key={id}
                        variant="ghost"
                        role="tab"
                        aria-selected={activeTab === id}
                        onClick={() => setPanelTab(id)}
                        className={cn(
                          'h-auto min-h-10 flex-1 whitespace-nowrap rounded-none border-b-2 px-1 py-1.5 text-[11px] font-bold hover:bg-transparent',
                          compactMinistry ? 'min-w-11 flex-[1_0_auto] flex-col gap-0 py-0.5'
                            : 'max-sm:min-w-0 max-sm:flex-col max-sm:gap-0 max-sm:whitespace-normal max-sm:py-0.5',
                          activeTab === id ? 'border-primary text-primary-accent' : 'border-transparent text-mirai-text-muted hover:text-mirai-text-subtle'
                        )}
                      >
                        {label}
                        {count !== undefined && <span className={cn('font-normal', !compactMinistry && 'sm:ml-0.5')}>({count.toLocaleString()})</span>}
                      </Button>
                    ))}
                  </div>
                  <div ref={tabPanelRef} role="tabpanel" className={cn('min-h-0 flex-1 overflow-y-auto p-4 pt-1', compactMinistry && 'px-2')}>
                    {share && activeRows && (
                      <div className="mb-1 rounded-lg bg-mirai-surface-teal px-2 py-1.5 text-xs leading-relaxed text-mirai-text max-sm:py-1 max-sm:leading-normal">
                        <p className="font-medium">構成比 · <span className="max-sm:hidden">{selectedPanelNode.name}の</span>表示対象額 {formatBudgetFromYen(share.total)} に占める割合</p>
                        <p className="text-[11px] text-mirai-text-secondary">
                          {filtered && '絞り込み中 · '}{budgetYear}年度 {selectedMeasure} · {share.scope}
                        </p>
                        {warnAboutProjectFilter && <p className="text-[11px]">絞り込んだ事業だけの合計とは異なる場合があります。</p>}
                        {activeRows.items.length > PANEL_ROW_LIMIT && <p className="text-[11px]">全{activeRows.items.length.toLocaleString('ja-JP')}件で計算し、上位{PANEL_ROW_LIMIT}件を表示しています。</p>}
                      </div>
                    )}
                    {activeTab === 'budget-execution' ? (
                      <>
                        <BudgetExecutionSection
                          budgetSummary={budgetSummary}
                          budgetBreakdown={budgetBreakdown}
                          scaleFont={px => Math.round((px * fontPx) / 11)}
                          presentation="tab"
                        />
                      </>
                    ) : activeTab === 'blocks' ? (
                      <UnifiedProjectBlocks graph={projectBlocks} year={rsSheetYear} onSelect={block => {
                        setBlockSelection({ nodeId: selectedId, projectId: selectedDetails.projectId!, year: rsSheetYear, blockId: block.blockId });
                        setPanelTab('recipient');
                      }} />
                    ) : activeTab === 'recipient' && selection ? (
                      projectBlocks === undefined ? <p className="text-xs">支出先を読み込み中…</p>
                      : projectBlocks && selectedBlocks?.length ? selectedBlocks.map(block => (
                        <div key={block.blockId}>
                          <UnifiedBlockRecipients graph={projectBlocks} block={block} onClear={() => setBlockSelection(null)} />
                          {block.recipients.map((recipient, index) => renderBlockRecipient(block, recipient, index))}
                        </div>
                      )) : <Button variant="ghost" onClick={() => setBlockSelection(null)}>該当ブロックを取得できませんでした。支出先一覧に戻る</Button>
                    ) : activeTab === 'recipient' && !relatedColumnList.some(t => t.column === 'recipient') ? (
                      isIndividualProject ? <NoRecipientsNote /> : <p className="py-2 text-xs text-mirai-text-muted">支出先の記載はありません。</p>
                    ) : activeTab === 'award' && activeRows ? (
                      <>
                        {isRequest && <p className="py-1.5 text-xs text-mirai-text-subtle">
                          この所管で{budgetYear}年度向けと推定した落札です。会計・事業との対応は未確認です。
                        </p>}
                        <UnifiedAwardList key={`${budgetYear}-${selectedPanelNode.id}-${searchHistory.revision}`} items={activeRows.items}
                          budgetYear={budgetYear} restore={restoredList} onSelect={selectAward} />
                      </>
                    ) : activeRows?.items.slice(0, PANEL_ROW_LIMIT)
                      .map(item => renderPanelRow(item))}
                  </div>
                </div>
              )}
            </div>
          )}
        </SidePanelChrome>
      )}


      <RecipientHoverLayer ref={panelHoverCard} enabled={activeTab === 'recipient' || (!!selectedRecipient && (activeTab === 'program' || activeTab === 'program-spending'))} />

      {/* 左下: ミニマップ */}
      <MinimapOverlay show={showMinimap} onShow={() => setShowMinimap(true)} onHide={() => setShowMinimap(false)} left={panelOpenWidth + 12} minimapW={MINIMAP_W} minimapH={minimapH} canvasRef={minimapRef} navigate={minimapNavigate} dragging={minimapDragging} />

      <div data-pan-disabled="true" className="absolute bottom-3 right-3 z-20 flex flex-col gap-1">
        <ZoomButton icon={Plus} title="拡大" onClick={() => zoomFromButton(ZOOM_STEP)} />
        <ZoomButton icon={Minus} title="縮小" onClick={() => zoomFromButton(1 / ZOOM_STEP)} />
        <ZoomButton
          icon={Maximize}
          title="全体を表示"
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
        />
        {isEditingZoom ? (
          <input
            type="number"
            autoFocus
            min={Math.round(ZOOM_MIN * 100)}
            max={Math.round(ZOOM_MAX * 100)}
            step={1}
            aria-label="ズーム率(数値)"
            value={zoomInputValue}
            onChange={e => setZoomInputValue(e.target.value)}
            onBlur={() => {
              const v = Number(zoomInputValue);
              if (Number.isFinite(v) && v > 0) zoomFromButton(v / 100 / zoomRef.current);
              setIsEditingZoom(false);
            }}
            onKeyDown={e => {
              if (isImeKey(e.nativeEvent)) return;
              if (e.key === 'Enter') {
                (e.target as HTMLInputElement).blur();
                return;
              }
              if (e.key === 'Escape') {
                e.stopPropagation();
                setIsEditingZoom(false);
              }
            }}
            className="w-full rounded border border-mirai-border bg-card px-1 py-0.5 text-center text-[10px] text-mirai-text-secondary shadow-xs"
          />
        ) : (
          <Button
            variant="outline"
            title="クリックしてズーム率を入力"
            onClick={() => {
              setZoomInputValue(String(Math.round(zoom * 100)));
              setIsEditingZoom(true);
            }}
            className="h-auto w-full cursor-text rounded-md border-mirai-border px-1 py-0.5 text-center text-[10px] font-normal text-mirai-text-muted"
          >
            {Math.round(zoom * 100)}%
          </Button>
        )}
      </div>
    </div>
  );
}

function InflowNote({ amount }: { amount: number }) {
  return <div className="mt-1 text-xs leading-relaxed text-mirai-text-muted">
    予算書の目から対応づけた額（絞り込み前）は{formatBudgetFromYen(amount)}です。帯の太さにはこの額を使い、事業の金額はレビューシートに従っています。
  </div>;
}

/** 年度は列見出しに表示。似た件名でブロック・規格が切れないようにする。正式件名は詳細に残す。 */
function shortAwardTitle(title: string) {
  return title.replace(/^(?:令和[９9]|2027)年度\s*/, '')
    .replace('労働保険の年度更新申告書の封入・封緘・発送等業務', '労働保険申告書の発送')
    .replace('リサイクルＰＰＣ用紙供給契約（単価契約）', '再生PPC用紙 ');
}

function nodeAmountText(value: number, details?: UnifiedViewDetails) {
  if (details?.individualPrices) return '単価契約を含むため合算なし';
  if (details?.budgetAmountStatus === 'blank') return '記載なし';
  if (details?.budgetAmountStatus === 'no-row') return '年度行なし';
  if (details?.budgetAmountStatus === 'unverified') return '未確認';
  return formatBudgetFromYen(value);
}

function revenueAmountLabel(details: UnifiedViewDetails) {
  return details.revenueBasis === 'settlement' ? '収納済歳入額' : details.revenueBasis === 'supplementary' ? '歳入予算額（補正後）' : '歳入予算額';
}
/** ノードの事実表の行と、補足文を出すかどうか。事業ノードでは空になりうる（ID 等はバッジ行へ移した） */
function nodeFactContent(details: UnifiedViewDetails) {
  const rows: Array<[string, string]> = [];
  if (details.revenueCategory) rows.push(['歳入区分', details.revenueCategory]);
  if (details.column === 'revenue' && details.revenueAmount !== undefined) rows.push([`${revenueAmountLabel(details)}（全額）`, formatBudgetFromYen(details.revenueAmount)]);
  if (details.column === 'account' && details.revenueAmount !== undefined) rows.push([revenueAmountLabel(details), formatBudgetFromYen(details.revenueAmount)]);
  if (details.ministry && details.ministry !== details.award?.ministry) {
    rows.push([details.column === 'ministry' && details.rsMinistry ? '府省庁' : '所管', details.ministry]);
  }
  if (details.organization) rows.push([details.accountType === 'special' ? '特別会計' : '組織', details.organization]);
  if (details.subAccount) rows.push(['勘定', details.subAccount]);
  if (details.sectionName) rows.push(['項', `${details.sectionName}${details.sectionCode ? `（${details.sectionCode}）` : ''}`]);
  if (details.subItemName) rows.push(['目', `${details.subItemName}${details.subItemCode ? `（${details.subItemCode}）` : ''}`]);
  if (details.majorExpenseCode) rows.push(['主要経費', MAJOR_EXPENSE_NAMES[details.majorExpenseCode] ?? `コード ${details.majorExpenseCode}`]);
  if (details.purposeCode) rows.push(['使途別分類', PURPOSE_NAMES[details.purposeCode] ?? `コード ${details.purposeCode}`]);
  const aw = details.award;
  if (aw) {
    if (aw.fiscalEvidence) rows.push(['履行期間等', aw.fiscalEvidence.period]);
    if (aw.fiscalEvidence) rows.push(['落札価格', `${aw.yen.toLocaleString()}円（調達ポータル記載額）`]);
    else rows.push(['落札価格', `${formatBudgetFromYen(aw.yen)}（税抜 ${Math.round(aw.yen).toLocaleString()}円）`]);
    rows.push(['落札決定日', aw.date]);
    const fiscalYear = awardFiscalYear(aw.date);
    if (fiscalYear) rows.push(['落札年度', `${fiscalYear}年度`]);
    rows.push(['入札方式', aw.method]);
    rows.push([aw.fiscalEvidence ? '発注機関' : '府省', aw.ministry]);
    rows.push(['落札者', `${aw.vendor}（${aw.corporateNumber}）`]);
    rows.push(['調達案件番号', aw.caseNo]);
    if (!aw.fiscalEvidence) rows.push(['照合', AWARD_TIER_LABELS[aw.tier]]);
  }
  const hasNote = !!aw || details.kind === 'outside' || details.kind === 'unmatched' || details.column === 'revenue' || details.revenueKind === 'internal-transfer'
    || (details.column === 'account' && details.revenueAmount !== undefined);
  return { rows, hasNote };
}
function nodeFactsEmpty(details: UnifiedViewDetails) {
  const { rows, hasNote } = nodeFactContent(details);
  return rows.length === 0 && !hasNote;
}
function NodeFacts({ details, insurance, request }: { details: UnifiedViewDetails; insurance: InsuranceSummary | null; request: boolean }) {
  const { rows, hasNote } = nodeFactContent(details);
  // 空の枠で縦を取らない
  if (rows.length === 0 && !hasNote) return null;
  return (
    <div className="text-xs text-mirai-text-secondary">
      {(details.column === 'revenue' || details.revenueKind === 'internal-transfer') && (
        <p className="mb-2 border-l-2 border-mirai-border pl-2 leading-relaxed text-mirai-text">
          {details.revenueKind === 'internal-transfer' && '他の会計・勘定からの受入です。新たな税収ではなく、国全体で合算すると重複する分を含みます。'}
          {details.column === 'revenue' && '会計から先の金額は支出の構成比で按分した推計です。この収入が実際に個別事業に充てられた額を示しません。'}
        </p>
      )}
      {insurance && details.column === 'revenue' && (
        <div className="mb-2 rounded-lg bg-mirai-surface-teal p-2 leading-relaxed text-mirai-text">
          <p className="font-medium">うち保険料収入 {formatBudgetFromYen(insurance.premiumTotal)}</p>
          <p>{insurance.account === 'pension'
            ? insurance.premiums.map(r => r.sub + ' ' + formatBudgetFromYen(r.amount)).join('、') + '。図の保険収入には健康勘定の収入なども含みます。'
            : '徴収勘定の保険料です。図の保険収入には労災・雇用勘定に移した額も含みます。'}</p>
        </div>
      )}
      {details.kind === 'unmatched' && (
        <div className="mb-2 border-l-2 border-mirai-border pl-2 leading-relaxed text-mirai-text">
          <p>{request ? '概算要求書' : '予算書'}と行政事業レビューの事業との対応を確認できていない額です。これだけで使途が不明とは判断できません。</p>
          <details className="mt-1 text-mirai-text-secondary">
            <summary className="cursor-pointer">未突合に含めた範囲</summary>
            RS事業が1件も紐づかず、国債費・交付税・繰入・予備費・人件費等・給付や金融取引のいずれにも当たらない目の残余です。
          </details>
        </div>
      )}
      {rows.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
          {rows.map(([k, v]) => (
            <FactRow key={k} k={k} v={v} />
          ))}
        </dl>
      )}
      {details.kind === 'outside' && (
        <p className="mt-2 text-[11px] text-mirai-text-muted">
          {request ? 'レビューシートの翌年度要求額のうち、概算要求書の項・目と金額の対応を確認できなかった分と、目の金額を超えた分です。'
            : '事業の歳出予算現額のうち、予算書（当初予算）の目からの流入で説明できない分。補正・前年度繰越・予備費使用・RS側の項目未記載が含まれます。'}
        </p>
      )}
      {details.column === 'account' && details.revenueAmount !== undefined && (
        <div className="mt-1 space-y-1 leading-relaxed">
          {details.accountType === 'general' && <p>一般会計は、税収などで国の幅広い事業をまかなう基本の会計です。</p>}
          {details.accountType === 'special' && <p>特別会計は、特定の事業などの収入と支出を一般会計と分けて管理します。</p>}
          <details>
            <summary className="cursor-pointer text-primary-accent">歳入・歳出と帯の太さ</summary>
            歳入と歳出が異なる場合も、金額を合わせる補正はしていません。帯の太さは両方を収めるための値です。
          </details>
        </div>
      )}
      {details.award?.fiscalEvidence ? <RequestAwardEvidence evidence={details.award.fiscalEvidence} /> : details.award && (
        <div className="mt-2">
          {details.award.basis === 'prior-year' ? (
            <p className="text-[11px] text-stance-neutral">
              この年度の支払いの記載（行政事業レビュー）はまだ公開されていないため、前年度に同じ法人・同じ府省へ件名の似た契約を出した事業に仮につないでいます（推定）。
              ノードの金額は税込の落札価格（事業の予算を超える分は抑えています）で、支払額ではありません。
            </p>
          ) : (
            <p className="text-[11px] text-mirai-text-muted">
              調達ポータルの落札実績です。ノードの金額は、この落札と照合できた RS の支出額の合計で、落札価格ではありません。
              「一致」は法人番号・府省が同じで件名も似ており、RS の金額が落札価格の税込額（税込で落札したものは落札価格そのもの）と一致、または税込で 0.1% 以内のもの。
              「推定」には、前年度にも一致した落札、金額だけが合う候補、件名が似ていて RS の金額が税込の落札価格より小さいもの（複数年契約の当年度払い・分割払いなど）があります。
            </p>
          )}
          <div className="mt-2 font-semibold text-mirai-text">{details.award.basis === 'prior-year' ? '手がかりにした前年度の RS の契約' : '照合した RS の契約'}</div>
          <ul className="mt-1 space-y-1" data-testid={testId('unified-award-contracts')}>
            {details.award.contracts.map((c, i) => (
              <li key={i} className="border-l-2 pl-2" style={{ borderStyle: c.tier === 'exact' ? 'solid' : 'dashed' }}>
                <div className="text-mirai-text">{c.overview || '（契約概要の記載なし）'}</div>
                <div className="text-[11px] text-mirai-text-muted">
                  {c.priorAmount !== undefined ? `前年度 ${formatBudgetFromYen(c.priorAmount)}` : formatBudgetFromYen(c.amount)}・{`${c.tier === 'exact' ? '一致' : '推定'}（${AWARD_RULE_LABELS[c.rule]}）`}・{c.recipientName}・予算事業ID {c.projectId}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {details.kind === 'non-program' && (
        <p className="mt-2 text-[11px] text-mirai-text-muted">補填金・利子などの金融取引、年金制度の間の資金移転（共済組合連合会等交付金）、政党交付金など、目の名前から事業ではないと判断した支出です。制度上レビューシートの対象外と推定しています。</p>
      )}
    </div>
  );
}


/** スワイプと拡大縮小の後も、画面の左端に一番近い列を現在地として示す。 */
function MobileColumnPicker({ columns, labels, positions, zoom, panX, move }: {
  columns: UnifiedColumn[];
  labels: Record<UnifiedColumn, string>;
  positions: Map<number, number>;
  zoom: number;
  panX: number;
  move: (x: number) => void;
}) {
  const stops = columns.flatMap((column, index) => {
    const x = positions.get(index);
    if (x === undefined) return [];
    return [{ column, name: labels[column], offset: UNIFIED_LAYOUT.margin.left - x * zoom }];
  });
  if (stops.length < 2) return null;
  const current = stops.reduce((near, stop, i) =>
    Math.abs(panX - stop.offset) < Math.abs(panX - stops[near].offset) ? i : near, 0);
  const step = (dir: -1 | 1) => {
    const stop = stops[current + dir];
    const Icon = dir < 0 ? ChevronLeft : ChevronRight;
    return <button type="button" disabled={!stop} onClick={() => move(stop.offset)}
      aria-label={(dir < 0 ? '左の列へ' : '右の列へ') + (stop ? ' ' + stop.name : '')}
      className={cn('flex h-9 min-w-0 flex-1 items-center gap-1 text-primary-accent disabled:text-mirai-text-muted', dir > 0 && 'flex-row-reverse')}>
      <Icon aria-hidden className="size-4 shrink-0" />
      <span className="truncate">{stop?.name ?? (dir < 0 ? '左端' : '右端')}</span>
    </button>;
  };
  return <div data-pan-disabled="true" role="group" aria-label="図の列を移動"
    className="absolute inset-x-3 top-[52px] z-10 flex items-center gap-2 rounded-xl bg-card/95 px-2 text-xs shadow-xs">
    {step(-1)}
    <select aria-label="左端に表示する列" value={current} onChange={event => move(stops[Number(event.target.value)].offset)}
      className="h-9 max-w-[48%] bg-transparent font-bold text-mirai-text">
      {stops.map(({ column, name }, index) => <option key={column} value={index}>{index + 1}/{stops.length}　{name}</option>)}
    </select>
    {step(1)}
  </div>;
}

function ZoomButton({ icon: Icon, title, onClick }: { icon: LucideIcon; title: string; onClick: () => void }) {
  return (
    <Button variant="outline" size="icon-sm" title={title} aria-label={title} onMouseDown={e => e.stopPropagation()} onClick={onClick} className="rounded-md border-mirai-border text-mirai-text-subtle">
      <Icon />
    </Button>
  );
}

const ACCOUNT_TYPE_LABELS = { general: '一般会計', special: '特別会計' };

function UnifiedTooltip({ node, x, y, amountLabel, contract, basis }: {
  basis: UnifiedBasis;
  node: MOFLayoutNode<UnifiedViewDetails>;
  x: number;
  y: number;
  amountLabel: string;
  /** 支出先ノードのとき、契約の概要（何に支払ったか）を引く年度と支出元の事業 */
  contract?: { year: number; pids: number[] };
}) {
  const d = node.details;
  return (
    <div className="pointer-events-none fixed z-20 max-w-md rounded border border-mirai-border bg-card px-3 py-2 shadow-soft" style={{ left: x + 12, top: y + 12 }}>
      {d?.column && (
        <div className="text-[11px] font-medium text-mirai-text-muted">
          {unifiedColumnLabels(basis)[d.column]}
          {d.kind && d.kind !== 'rs' ? ` / ${basis === 'request' && d.kind === 'outside' ? '翌年度要求額の未突合分' : UNIFIED_PROGRAM_KIND_LABELS[d.kind]}` : ''}
        </div>
      )}
      <div className="font-semibold text-mirai-text">{node.name}</div>
      {d?.accountType && <div className="text-xs text-mirai-text-subtle">会計区分：{ACCOUNT_TYPE_LABELS[d.accountType]}</div>}
      <div className="text-lg font-bold text-mirai-text">{nodeAmountText(node.value, d)}</div>
      {d?.column === 'revenue' && <div className="mt-1 text-xs text-mirai-text-subtle">{revenueAmountLabel(d)}。個別事業への充当額を示すものではありません。</div>}
      {d?.revenueKind === 'internal-transfer' && <div className="mt-1 text-xs text-mirai-text-subtle">会計・勘定間の受入（国全体の単純合計では重複）</div>}
      {d?.linkedInflow != null && <InflowNote amount={d.linkedInflow} />}
      {d?.column === 'program' && d.spendingFlow !== undefined && d.spendingFlow > node.value && <div className="mt-1 text-xs">支出フロー：{formatBudgetFromYen(d.spendingFlow)}。選択した予算基準との差には補正・前年度繰越等が含まれ得ます。帯の太さは支出も収める描画用の値です。</div>}
      {d?.aggregated && <div className="mt-1 text-xs text-mirai-text-subtle">表示数から溢れた {d.aggregatedCount} 件をまとめたもの</div>}
      {d?.column === 'program' && (!d.kind || d.kind === 'rs') && d.rsMinistry && <div className="mt-1 text-xs text-mirai-text-subtle">{d.rsMinistry}（{amountLabel}）</div>}
      {d?.sectionName && d.column === 'koumoku' && <div className="mt-1 text-xs text-mirai-text-subtle">項: {d.sectionName}</div>}
      {d?.award && (
        <div className="mt-1 text-xs text-mirai-text-subtle">
          {d.award.fiscalEvidence ? '落札決定日 ' : `落札価格 ${formatBudgetFromYen(d.award.yen)}（税抜）・`}{d.award.date}・{d.award.method}
          <div>{d.award.vendor}・{d.award.ministry}・{d.award.fiscalEvidence ? EVIDENCE_LABELS[d.award.fiscalEvidence.kind] : AWARD_TIER_LABELS[d.award.tier]}</div>
          {d.award.fiscalEvidence && <div>{d.award.fiscalEvidence.period}</div>}
        </div>
      )}
      {contract && contract.pids.length > 0 && <RecipientContractSummary className="mt-1.5 border-t border-border pt-1.5" year={contract.year} name={node.name} pids={contract.pids} />}
    </div>
  );
}

function AwardVendorLink({ award, year }: { award: NonNullable<UnifiedViewDetails['award']>; year: number }) {
  const target = awardVendorLink(award, year);
  if (!target) return null;
  if (!target.matched) return <span className="text-xs text-mirai-text-secondary">
    {target.year}年度の明細に同じ法人番号がありません。{' '}
    <Link href={target.url} prefetch={false} className="font-medium text-primary-accent underline underline-offset-2">
      事業者別で同名の候補を探す
    </Link>
  </span>;
  return (
    <Link href={target.url} prefetch={false} className="text-xs font-medium text-primary-accent underline underline-offset-2">
      {award.basis === 'prior-year' ? '参考 ' : ''}事業者別で見る（{target.year}年度実績）
    </Link>
  );
}

const AWARD_TIER_LABELS = { exact: '一致（金額・件名）', estimated: '推定（契約の候補）', mixed: '一致と推定が混在' } as const;
const AWARD_RULE_LABELS = { tax: '税込額', pretax: '落札価格そのまま', 'tax-near': '税込で 0.1% 以内', 'name-partial': '件名が似ていて RS が小さい', 'prior-year': '前年度の契約と件名が似ている' } as const;

const INFERRED_LABELS = { note: '補足情報に書かれた項・目', 'amount+name': '金額と名前の一致', reviewed: '候補を確認した対応表' } as const;

function UnifiedLinkTooltip({ link, x, y, contractSheetYear }: { link: MOFLayoutLink<UnifiedViewDetails>; x: number; y: number; contractSheetYear: number | null }) {
  // 事業 → 支出先の帯は「この事業がこの支出先に何を払ったか」と 1 対 1 なので、契約の概要を添える
  const src = link.source.details;
  const contractPid = link.target.details?.column === 'recipient' && !link.target.details.aggregated
    && src && !src.aggregated && src.projectId !== undefined && (!src.kind || src.kind === 'rs') ? src.projectId : undefined;
  const accountTypes = [...new Set([link.source.details?.accountType, link.target.details?.accountType].filter((type): type is 'general' | 'special' => !!type))];
  return (
    <div data-testid={testId('unified-link-tooltip')} className="pointer-events-none fixed z-20 max-w-md rounded border border-mirai-border bg-card px-3 py-2 shadow-soft" style={{ left: x + 12, top: y + 12 }}>
      <div className="text-xs text-mirai-text-subtle">
        {link.source.name} → {link.target.name}
      </div>
      {accountTypes.length > 0 && <div className="text-xs text-mirai-text-subtle">会計区分：{accountTypes.map(type => ACCOUNT_TYPE_LABELS[type]).join(' → ')}</div>}
      {!link.target.details?.individualPrices && <div className="text-lg font-bold text-mirai-text">{formatBudgetFromYen(link.value)}</div>}
      {link.inferred === 'award-office'
        ? <div className="mt-1 text-xs text-mirai-text-subtle">点線は発注所管との対応です。落札価格には単価契約を含み、支払額は未確認です。</div>
        : link.target.details?.award?.basis === 'prior-year'
        ? <div className="mt-1 text-xs text-stance-neutral">推定の対応：この年度の支払いの記載はまだ公開されていません。前年度に同じ法人・同じ府省へ件名の似た契約を出した事業につないでいます。帯の額は税込の落札価格（事業の予算を超える分は抑えています）で、支払額ではありません。</div>
        : link.inferred === 'procurement'
        ? <div className="mt-1 text-xs text-stance-neutral">推定の対応を含みます。前年度にも一致した場合、金額だけが合う場合、件名は似ていても支払額と落札価格が異なる場合があります。</div>
        : link.inferred === 'request-scale'
        ? <div className="mt-1 text-xs text-stance-neutral">要求書の「目」を超える分があるため、事業の要求額に比例して帯を縮小しています。事業額はレビューシートの記載額です。</div>
        : link.inferred
          ? <div className="mt-1 text-xs text-stance-neutral">推定の対応：レビューシートの項・目が空欄のため、{INFERRED_LABELS[link.inferred]}で予算書の目に結びつけています。</div>
          : link.target.details?.column === 'award' && <div className="mt-1 text-xs text-mirai-text-subtle">落札と一致：法人番号・府省が同じで件名も似ており、RS の支出額が落札価格の税込額（税込で落札したものは落札価格そのもの）と一致、または税込で 0.1% 以内の契約です。</div>}
      {contractPid !== undefined && contractSheetYear !== null && (
        <RecipientContractSummary className="mt-1.5 border-t border-border pt-1.5" year={contractSheetYear} name={link.target.name} pids={[contractPid]} />
      )}
    </div>
  );
}

const TWIN_REASON_TEXT = {
  'no-budget': 'この表示基準では事業側の正の金額を確認できないため、支出への帯を描いていません。',
  'no-spending': '支出先への支出の記載がありません。',
  'both-empty': '事業と支出を結ぶ金額の帯がありません。',
} as const;

function TwinConnectorTooltip({ twin, x, y }: { twin: TwinConnector<MOFLayoutNode<UnifiedViewDetails>>; x: number; y: number }) {
  return (
    <div data-testid={testId('unified-twin-tooltip')} className="pointer-events-none fixed z-20 max-w-md rounded border border-mirai-border bg-card px-3 py-2 shadow-soft" style={{ left: x + 12, top: y + 12 }}>
      <div className="text-xs text-mirai-text-subtle">{twin.program.name}</div>
      <div className="text-sm font-bold text-mirai-text">同じ事業（金額の流れなし）</div>
      <div className="mt-1 text-xs text-mirai-text-subtle">
        事業 {nodeAmountText(twin.program.value, twin.program.details)} / 支出額 {formatBudgetFromYen(twin.spending.value)}
      </div>
      <div className="mt-1 text-xs text-mirai-text-subtle">{TWIN_REASON_TEXT[twin.reason]}</div>
    </div>
  );
}

export { columnIndex };
