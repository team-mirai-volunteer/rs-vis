'use client';

import { qualityYearQuery } from '@/app/lib/api/quality-year';
import LoadingSpinner from '@/client/components/LoadingSpinner';
import { SubcontractsHelp } from '@/client/components/subcontract/SubcontractsHelp';
import { BlockSources } from '@/client/components/subcontract/BlockSources';
import { ContractMethodBadge } from '@/client/components/quality/ContractMethodBadge';
import { contractCategory, findContract, type ContractMethodCode, type ContractMethodEntry } from '@/app/lib/contract-method';
import { subcontractSources } from '@/app/lib/subcontracts/block-sources';
import { fiscalYear, fiscalYearLabel, RS_SHEET_YEARS, sheetYearFromParams, rsViewUrl } from '@/app/lib/rs-fiscal-year';

/**
 * /subcontracts/[projectId]（詳細） URL=状態パラメータ一覧。
 * 既定値のときは省略する（クリーンなURL維持）。
 *
 *   fiscalYear : 実績年度（既定は最新の実績）。旧 year はシート年度。
 *   sel  : 選択中ブロックID（未選択時は省略）。選択・タブ変更は history.pushState（ブラウザバックで戻れる）
 *   tab  : アクティブタブの短縮コード（fl=フロー/bl=ブロック/rc=支出先/ic=間接経費。既定'fl'は省略）
 *   z    : ズーム倍率（絶対スケール値、小数第2位）。history.replaceState（debounce後、履歴を汚さない）
 *   tx/ty: パン位置（transform.x / transform.y、整数px）。z と同じ replaceState 経路で同期
 *   view : 表示モード（block=ブロック図。既定のフロー図(ribbon)は省略）。replaceState で同期
 */
import { useState, useEffect, useRef, useCallback, useMemo, Suspense, type CSSProperties } from 'react';
import { lastSubcontractsListUrl } from '@/client/lib/subcontracts-list-url';
import { largestSubcontractRecipients, onwardKindBreakdown, onwardKindByBlock, onwardShare, ONWARD_KIND_TAG, type OnwardKind } from '@/app/lib/subcontract-onward-share';
import { createPortal } from 'react-dom';
import { ScoreDetailDialog } from '@/client/components/quality/ScoreDetailDialog';
import type { QualityScoreItem } from '@/app/api/quality-scores/route';
import { useParams, useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { ChevronDown, Maximize, Minus, Move, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { YearSelect } from '@/components/navigation/YearSelect';
import { AppHeader } from '@/components/navigation/AppHeader';
import { cn } from '@/lib/utils';
import type {
  SubcontractGraph,
  BlockNode,
  BlockRecipient,
  BlockEdge,
  BlockOriginKind,
  FlowOrigin,
} from '@/types/subcontract';
import type { BudgetBreakdownItem, BudgetSummary } from '@/types/sankey-svg';
import { subcontractAmount } from '@/app/lib/rs-amount-status';
import { BudgetExecutionSection } from '@/client/components/BudgetExecutionSection';
import { ProjectOverviewSection } from '@/client/components/subcontract/ProjectOverviewSection';
import { BlockBalance } from '@/client/components/subcontract/BlockBalance';
import { ProjectComments } from '@/client/components/comments/ProjectComments';
import type { ProjectDetail } from '@/types/project-details';
import { sankeySvgProjectUrl } from '@/app/lib/subcontracts/links';
import {
  computeSubcontractLayout,
  backEdgePath,
  selfLoopPath,
  formatYen,
  COLOR_DIRECT,
  COLOR_SUBCONTRACT,
  COLOR_ROOT,
  NODE_PAD,
} from '@/app/lib/subcontract-layout';
import { SEMANTIC_SEPARATE_ORIGIN, SEMANTIC_PROJECT } from '@/app/lib/semantic-colors';
import { TagChip } from '@/client/components/TagChip';
import { getAccountBadgeStyle, classifyAccountCategory } from '@/app/lib/account-badge';
import { originKindLabel } from '@/client/components/subcontract/origin-kind';
import { PolicyEvaluationBlock, type PolicyEvaluationView } from '@/client/components/quality/PolicyEvaluationBlock';
import type { PolicyEvaluation } from '@/app/lib/policy-evaluation';
import {
  computeSubcontractRibbonLayout,
  ribbonFlowPath,
  ribbonBackEdgePath,
  ribbonSelfLoopPath,
  RIBBON_MARGIN,
  RIBBON_COL_W,
  RIBBON_COL_GAP,
  RIBBON_BAR_W,
  RIBBON_LABEL_W,
  truncateRibbonLabelName,
  describeBudgetBasis,
  type RibbonFlow,
  type RibbonBudgetItem,
} from '@/app/lib/subcontract-ribbon-layout';
import { summarizeOffFlowIndirectCosts, INDIRECT_COST_NODE_LABEL, type IndirectCostSummary } from '@/app/lib/subcontracts/indirect-costs';
import { SidePanelChrome, SIDE_PANEL_INSET } from '@/client/components/SidePanelChrome';
import { useSidePanel, SIDE_PANEL_WIDTH_MIN, SIDE_PANEL_WIDTH_MAX } from '@/client/hooks/useSidePanel';
import { useIsNarrow } from '@/client/hooks/useMediaQuery';
import { useBaseFontPx } from '@/client/hooks/useBaseFontPx';
import { createScaleFont, defaultBaseFontPxForWidth } from '@/app/lib/font-scale';
import { FontSizeControls } from '@/client/components/SankeySvg/FontSizeControls';
import { truncateName, Ellipsis } from '@/client/components/unified-budget/sankey-label';

// サイドパネルの既定幅。タブ一覧の支出先名・金額が詰まらないよう、サンキー（400）より少しだけ広く取る。最小/最大はサンキーと共通の値を使う
const SUBCONTRACT_PANEL_WIDTH_DEFAULT = 410;

/** 再委託サマリの「最大は 〜（金額）」と「その他 N件（金額）」。最大の相手は「その他」行を除いて選ぶ */
/**
 * ブロックのタグの呼び名。再委託ブロックは契約方式から「再委託」（委託・請負）／「補助・交付」／「支出委任等」／「種別不明」に分ける。
 * 契約方式の行が無いブロックは「再委託」のまま
 */
function blockTagLabel(kindByBlock: ReadonlyMap<string, OnwardKind>, blockId: string, originKind: BlockOriginKind): string {
  if (originKind !== 'subcontract') return originKindLabel(originKind);
  const k = kindByBlock.get(blockId);
  return k ? ONWARD_KIND_TAG[k] : '再委託';
}

function largestParts(g: SubcontractGraph): string[] {
  const { largest, others } = largestSubcontractRecipients(g);
  const out: string[] = [];
  if (largest) out.push(`最大は ${largest.name}（${formatYen(largest.amount)}）`);
  if (others) out.push(`その他${others.count !== null ? ` ${others.count.toLocaleString()}件` : ''}（${formatYen(others.amount)}）`);
  return out;
}

const COLOR_BACK_EDGE = 'rgba(217,69,69,0.65)';
const COLOR_DIRECT_BODY = '#f8d3d3';
const COLOR_SUBCONTRACT_BODY = '#f5e3c0';
const COLOR_DIRECT_BODY_TEXT = '#8f1f1f';
const COLOR_SUBCONTRACT_BODY_TEXT = '#7a5312';
const COLOR_DIRECT_BODY_SUBTLE = '#b33434';
const COLOR_SUBCONTRACT_BODY_SUBTLE = '#855a0f'; // 淡アンバー背景で 4.5:1 を満たす濃さ（TagChip と共通）
const COLOR_DIRECT_EDGE = 'rgba(217,69,69,0.48)';
const COLOR_SUBCONTRACT_EDGE = 'rgba(217,149,43,0.55)';
// 別財源ブロック（5-2の構造的に府省庁ルートでは説明できない財投借入・自己収入・利水者等）
// 色は紫（旧インディゴ #6366f1 はリンク青と衝突するため semantic-colors.ts に合わせて変更）
const COLOR_SEPARATE_ORIGIN_STRONG = SEMANTIC_SEPARATE_ORIGIN;
const COLOR_SEPARATE_ORIGIN_BODY = '#f2edf8';
const COLOR_SEPARATE_ORIGIN_BODY_TEXT = '#5b4483';
const COLOR_SEPARATE_ORIGIN_BODY_SUBTLE = '#6b4fa0';
const COLOR_SEPARATE_ORIGIN_EDGE = 'rgba(123,94,167,0.55)';
const COLOR_REFERENCE_EDGE = 'rgba(148,163,184,0.55)';
// 間接経費（国が直接支出・支出先ノードを持たない終端）。赤=直接/橙=再委託/紫=別財源/緑=予算 と
// 意味色が埋まっているため、「受け手がいない支出」は無彩色のグレーで表す
const COLOR_INDIRECT_COST = '#94a3b8';

interface OriginPalette {
  header: string;
  body: string;
  bodyText: string;
  bodySubtle: string;
  selectedStroke: string;
  badgeText: string;
}

function originPalette(originKind: BlockOriginKind): OriginPalette {
  // 別財源ブロックは broad/strong の内部区別を表示せず一律「別財源」として扱う
  if (originKind === 'separate-origin-strong' || originKind === 'separate-origin-broad') {
    return {
      header: COLOR_SEPARATE_ORIGIN_STRONG,
      body: COLOR_SEPARATE_ORIGIN_BODY,
      bodyText: COLOR_SEPARATE_ORIGIN_BODY_TEXT,
      bodySubtle: COLOR_SEPARATE_ORIGIN_BODY_SUBTLE,
      selectedStroke: '#312e81',
      badgeText: '別財源',
    };
  }
  if (originKind === 'direct') {
    return {
      header: COLOR_DIRECT,
      body: COLOR_DIRECT_BODY,
      bodyText: COLOR_DIRECT_BODY_TEXT,
      bodySubtle: COLOR_DIRECT_BODY_SUBTLE,
      selectedStroke: '#991b1b',
      badgeText: '直接支出',
    };
  }
  return {
    header: COLOR_SUBCONTRACT,
    body: COLOR_SUBCONTRACT_BODY,
    bodyText: COLOR_SUBCONTRACT_BODY_TEXT,
    bodySubtle: COLOR_SUBCONTRACT_BODY_SUBTLE,
    selectedStroke: '#9a3412',
    badgeText: '再委託',
  };
}

function flowEdgeStyle(origin: FlowOrigin): { stroke: string; dasharray?: string; width: number } {
  switch (origin) {
    case 'direct':
      return { stroke: COLOR_DIRECT_EDGE, width: 2.5 };
    case 'transfer':
      return { stroke: COLOR_DIRECT_EDGE, width: 2.5, dasharray: '6 3' };
    case 'separate-origin':
      return { stroke: COLOR_SEPARATE_ORIGIN_EDGE, width: 2.5, dasharray: '5 4' };
    case 'reference':
      return { stroke: COLOR_REFERENCE_EDGE, width: 1.5, dasharray: '3 3' };
    case 'subcontract':
    default:
      return { stroke: COLOR_SUBCONTRACT_EDGE, width: 2.5 };
  }
}

function flowOriginLabel(origin: FlowOrigin): string {
  switch (origin) {
    case 'direct': return '直接';
    case 'transfer': return '移替';
    case 'separate-origin': return '別財源';
    case 'reference': return '参考';
    case 'subcontract': return '再委託';
  }
}

function flowOriginSortRank(origin: FlowOrigin): number {
  switch (origin) {
    case 'direct': return 0;
    case 'transfer': return 1;
    case 'separate-origin': return 2;
    case 'subcontract': return 3;
    case 'reference': return 4;
  }
}

function flowOriginBadgeColor(origin: FlowOrigin): { bg: string; fg: string } {
  switch (origin) {
    case 'direct': return { bg: '#f9dddd', fg: COLOR_DIRECT_BODY_SUBTLE };
    // 移替・参考は意味色を持たせずグレー系（意味色は直接/再委託/別財源のみ）
    case 'transfer': return { bg: 'var(--mirai-surface-muted)', fg: 'var(--mirai-text-secondary)' };
    case 'separate-origin': return { bg: '#ece5f5', fg: COLOR_SEPARATE_ORIGIN_BODY_TEXT };
    case 'subcontract': return { bg: '#faedcf', fg: COLOR_SUBCONTRACT_BODY_SUBTLE };
    case 'reference': return { bg: 'var(--mirai-surface-gray)', fg: 'var(--mirai-text-secondary)' };
  }
}

function originKindBadgeColor(kind: BlockOriginKind): { bg: string; fg: string } {
  switch (kind) {
    case 'direct': return { bg: '#f9dddd', fg: COLOR_DIRECT_BODY_SUBTLE };
    case 'subcontract': return { bg: '#faedcf', fg: COLOR_SUBCONTRACT_BODY_SUBTLE };
    case 'separate-origin-strong':
    case 'separate-origin-broad':
      return { bg: '#ece5f5', fg: COLOR_SEPARATE_ORIGIN_BODY_TEXT };
  }
}

const COLOR_CONTEXT_BODY = '#d8f1df';
const COLOR_CONTEXT_BODY_TEXT = '#1f6b3a';
const COLOR_CONTEXT_BODY_SUBTLE = '#2d7d46';
// サイドパネル内の共通クラス（チームみらいデザインシステムのトークン。色はここで揃える）
const PANEL_INPUT_CLASS =
  'w-full min-w-0 rounded-md border border-mirai-border bg-card px-[9px] py-[7px] text-xs text-mirai-text placeholder:text-mirai-text-placeholder transition-colors focus-visible:border-primary';
const PANEL_SELECT_CLASS =
  'rounded-md border border-mirai-border bg-card px-2 py-[7px] text-xs text-mirai-text transition-colors focus-visible:border-primary';
/** 一覧行（ブロック / 支出先）のボタン。Button のピル既定を打ち消して罫線付きの全幅行にする */
const PANEL_ROW_BUTTON_CLASS =
  'flex h-auto w-full flex-col items-stretch gap-[3px] whitespace-normal rounded-none border-b border-border px-0 py-[7px] text-left text-xs font-normal text-mirai-text-secondary hover:bg-mirai-surface-teal/60';
/** フィルタチップ（すべて / 直接 / 再委託 …）の選択状態 */
const chipClass = (selected: boolean) =>
  cn('h-auto rounded-full px-[9px] py-1 text-[11px] font-bold', selected ? 'border-primary bg-primary/10 text-primary-accent' : 'border-mirai-border text-mirai-text-secondary');
// フォントスケール機構（サンキー = app/sankey-svg/page.tsx と共通の app/lib/font-scale.ts + client/hooks/useBaseFontPx.ts を使用）。
// 以下の "_DEFAULT" 定数は等倍（baseFontPx = BASE_FONT_PX_DEFAULT）時の値。実描画では scaleFont(...) を通す。
const BASE_FONT_PX_DEFAULT = 12;
const BASE_FONT_PX_MIN = 8;
const BASE_FONT_PX_MAX = 24;
const PANEL_TITLE_FONT_PX_DEFAULT = 14;
const PANEL_PRIMARY_VALUE_FONT_PX_DEFAULT = 15;
const PANEL_LIST_NAME_FONT_PX_DEFAULT = 12;
const PANEL_LIST_VALUE_FONT_PX_DEFAULT = 12;
const PANEL_META_FONT_PX_DEFAULT = 11;
const CARD_HEADER_H = 46;
const CARD_RADIUS = 8;
const CARD_BORDER_W = 1;
const CARD_BORDER_NEUTRAL = '#e2e8f0';
const CARD_SHADOW = 'drop-shadow(0 1px 2px rgba(15,23,42,0.10)) drop-shadow(0 1px 1px rgba(15,23,42,0.06))';
// 選択リング（UI の active 状態）はプライマリのティール。ノード色（意味色）とは別系統
const CARD_SELECTED_RING = 'rgba(42,166,147,0.35)';
// ズーム倍率レンジ（/sankey-svg の ZOOM_MIN_ABS/MAX_ABS/MULTIPLIER と同じ考え方: 絶対上下限と
// baseZoom（フィット倍率）からの相対上下限の両方で挟む）
const ZOOM_MIN_ABS = 0.05;
const ZOOM_MAX_ABS = 20;
const ZOOM_MIN_MULTIPLIER = 0.25;
const ZOOM_MAX_MULTIPLIER = 30;
// ズーム連動フォント拡大の上限（/sankey-svg の ZOOM_FONT_MAX_RATIO と同値）。
const ZOOM_FONT_MAX_RATIO = 2.0;
// ラベル衝突回避で確保する最小スロット高（画面px・等倍時）。/sankey-svg の MAP_LABEL_SLOT_PX_DEFAULT と同値。
const RIBBON_LABEL_SLOT_PX_BASE = 12;
// フロー図の横方向は「可視幅に収める列数」を固定にする（メイン画面の横幅に4列が収まる
// 制約に合わせる）。再委託階層が深く5列以上になる場合は圧縮せず横へオーバーフローさせる。
// 4列 = 予算・執行 / 事業 / 支出先(depth1) / 再委託先(depth2)。
const RIBBON_VISIBLE_COLS = 4;
// フロー図の縦フィットで上部に空ける画面px。上部ツールバー（一覧/表示切替）の下端 ~52px と、
// SVG 内に描く列見出し（列名 + 合計の 2 行）がノード上端より上に出るぶんを確保する
const RIBBON_FIT_TOP_RESERVE = 64;

// 1 列（棒＋ラベル＋間隔）に最低限確保する画面 px。スマホ幅で 4 列を詰めると見出しの金額が重なり、
// ラベルが金額だけになっていたため、これより狭いときは列を詰めずに横へはみ出させる（ドラッグで移動）
const RIBBON_MIN_COL_PITCH_PX = 210;

/**
 * ribbon図のフィット値を算出。横はフィット時に「可視幅に4列」となる横スケール（1 列 RIBBON_MIN_COL_PITCH_PX 以上）、
 * 縦は高さフィット（baseZoom）。resetViewport と URL復元の両方から使い、式の二重化を防ぐ。
 */
function computeRibbonFit(cW: number, cH: number, contentH: number): { horizontalScale: number; baseZoom: number } {
  return {
    horizontalScale: Math.max(cW / RIBBON_VISIBLE_COLS, RIBBON_MIN_COL_PITCH_PX) / (RIBBON_COL_W + RIBBON_COL_GAP),
    baseZoom: Math.max(0.05, Math.min(10, (Math.max(100, cH - RIBBON_FIT_TOP_RESERVE) / contentH) * 0.9)),
  };
}
// フロー図ラベルを「画面上ほぼ一定サイズ（baseZoom 超のズームインで最大 ZOOM_FONT_MAX_RATIO 倍まで拡大）」
// にするための係数。scaled <g> 内の fontSize に scale を打ち消す形で掛ける（/sankey-svg の getZoomLabelScale 相当）。
function getZoomLabelScale(zoomK: number, baseZoomK: number): number {
  if (baseZoomK <= 0 || zoomK <= baseZoomK + 0.001) return 1;
  return Math.min(zoomK / baseZoomK, ZOOM_FONT_MAX_RATIO);
}
// エッジ太さスケール（金額に応じて 2〜10px の平方根スケール。線が細すぎ/太すぎにならない範囲）
const EDGE_WIDTH_MIN = 2;
const EDGE_WIDTH_MAX = 10;
function edgeWidthForAmount(amount: number, maxAmount: number): number {
  if (amount <= 0 || maxAmount <= 0) return EDGE_WIDTH_MIN;
  const t = Math.sqrt(Math.min(1, amount / maxAmount));
  return EDGE_WIDTH_MIN + t * (EDGE_WIDTH_MAX - EDGE_WIDTH_MIN);
}
// キャンバス背景のドット格子（薄い格子点。パン位置に応じてずらし、キャンバスと一緒に動く見た目にする）
// サンキー（app/sankey-svg/page.tsx）のホバー流儀に合わせた定数
const HOVER_ENTER_DELAY_MS = 220;
const HOVER_SUPPRESS_AFTER_INTERACTION_MS = 500;
const CLAMP_2_LINES: CSSProperties = {
  display: '-webkit-box',
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
} as CSSProperties;

/**
 * 事業ノードの結合シェイプ（予算=左・緑・高さbH / 支出=右・オレンジ・高さsH。上端揃え）。
 * メイン /sankey-svg の mergedProjectPath と同型（絶対座標版）。幅は barW*2。
 */
function mergedProjectPath(x0: number, yTop: number, barW: number, bH: number, sH: number): string {
  const x2 = x0 + barW * 2;
  const mx = (x0 + x2) / 2;
  return `M${x0},${yTop} L${x2},${yTop} L${x2},${yTop + sH} C${mx},${yTop + sH} ${mx},${yTop + bH} ${x0},${yTop + bH} Z`;
}

interface ProjectQualityOrg {
  pid: string;
  bureau?: string;
  division?: string;
  section?: string;
  office?: string;
  team?: string;
  unit?: string;
}

/** 品質スコア表示に使う項目だけ抜き出したもの */

const ORG_LEVEL_LABELS = ['局庁', '部', '課', '室', '班', '係'];

function percentOf(amount: number, total: number): string {
  if (total <= 0) return '—';
  return `${((amount / total) * 100).toFixed(1)}%`;
}

function verticalBezierPath(x1: number, y1: number, x2: number, y2: number): string {
  const cy = (y1 + y2) / 2;
  return `M ${x1} ${y1} C ${x1} ${cy}, ${x2} ${cy}, ${x2} ${y2}`;
}

function roundedTopPath(x: number, y: number, w: number, h: number, r: number): string {
  return [
    `M ${x} ${y + r}`,
    `Q ${x} ${y} ${x + r} ${y}`,
    `H ${x + w - r}`,
    `Q ${x + w} ${y} ${x + w} ${y + r}`,
    `V ${y + h}`,
    `H ${x}`,
    'Z',
  ].join(' ');
}

function roundedBottomPath(x: number, y: number, w: number, h: number, r: number): string {
  return [
    `M ${x} ${y}`,
    `H ${x + w}`,
    `V ${y + h - r}`,
    `Q ${x + w} ${y + h} ${x + w - r} ${y + h}`,
    `H ${x + r}`,
    `Q ${x} ${y + h} ${x} ${y + h - r}`,
    'Z',
  ].join(' ');
}

function sortRecipients(
  recipients: BlockRecipient[],
  sortKey: 'amount-desc' | 'amount-asc' | 'name-asc',
): BlockRecipient[] {
  return [...recipients].sort((a, b) => {
    if (sortKey === 'amount-asc') return a.amount - b.amount;
    if (sortKey === 'name-asc') return (a.name || '').localeCompare(b.name || '', 'ja');
    return b.amount - a.amount;
  });
}

type HoveredNode =
  | { kind: 'root' }
  | { kind: 'block'; block: BlockNode }
  | { kind: 'ribbonFlow'; flow: RibbonFlow; flowKey: string }
  | { kind: 'budget'; item: RibbonBudgetItem }
  | { kind: 'indirect' };

type ViewMode = 'block' | 'ribbon';

// ─── サイドパネル（タブ式） ──────────────────────────────────────────────

type PaneTab = 'flow' | 'blocks' | 'recipients' | 'budget' | 'indirect-cost';

const TAB_TO_CODE: Record<PaneTab, string> = { flow: 'fl', blocks: 'bl', recipients: 'rc', budget: 'bg', 'indirect-cost': 'ic' };
const CODE_TO_TAB: Record<string, PaneTab> = { fl: 'flow', bl: 'blocks', rc: 'recipients', bg: 'budget', ic: 'indirect-cost' };

/**
 * API が返す再委託グラフ（+ サンキーグラフから合成した予算・執行）。
 * 予算内訳は再委託データ側に無いため /api/subcontracts が付与する。
 */
type SubcontractGraphWithBudget = SubcontractGraph & {
  budgetBreakdown?: BudgetBreakdownItem[];
  budgetSummary?: BudgetSummary | null;
};

function amountLabel(graph: SubcontractGraph, key: 'budget' | 'execution') {
  const amount = subcontractAmount(graph, key);
  if (amount != null) return amount === 0 ? '0円' : formatYen(amount);
  const status = key === 'budget' ? graph.budgetAmountStatus : graph.execAmountStatus;
  if (status === 'blank') return '合計欄が空欄';
  if (status === 'no-row') return '年度行なし';
  return '未確認';
}

interface DetailUrlState {
  sel: string;
  tab: PaneTab;
  zoom: number;
  tx: number;
  ty: number;
  view: ViewMode;
}

/** URL(検索パラメータ文字列)から sel/tab/z/tx/ty/view を復元する。存在しない・不正な値は省略する */
function parseDetailUrlState(sp: { get(key: string): string | null }): Partial<DetailUrlState> {
  const result: Partial<DetailUrlState> = {};
  const sel = sp.get('sel'); if (sel) result.sel = sel;
  const tab = sp.get('tab'); if (tab && CODE_TO_TAB[tab]) result.tab = CODE_TO_TAB[tab];
  const z = sp.get('z'); if (z !== null) { const n = parseFloat(z); if (!isNaN(n) && n > 0) result.zoom = n; }
  const tx = sp.get('tx'); if (tx !== null) { const n = parseFloat(tx); if (!isNaN(n)) result.tx = n; }
  const ty = sp.get('ty'); if (ty !== null) { const n = parseFloat(ty); if (!isNaN(n)) result.ty = n; }
  // 既定は 'ribbon'（フロー図）。旧リンクの view=ribbon もそのまま解決する
  const view = sp.get('view'); if (view === 'ribbon' || view === 'block') result.view = view;
  return result;
}

/** 選択・タブ変更を pushState で反映する（ブラウザバックで選択を戻れる）。sel=null は選択解除 */
function pushSelTabUrl(sel: string | null, tab: PaneTab) {
  const p = new URLSearchParams(window.location.search);
  if (sel !== null) p.set('sel', sel); else p.delete('sel');
  if (tab !== 'flow') p.set('tab', TAB_TO_CODE[tab]); else p.delete('tab');
  const qs = p.toString();
  window.history.pushState(null, '', qs ? `?${qs}` : window.location.pathname);
}

/** ビュー切替を replaceState で反映する（履歴を汚さない）。既定値(ribbon)は省略する */
function replaceViewUrl(view: ViewMode) {
  const p = new URLSearchParams(window.location.search);
  if (view !== 'ribbon') p.set('view', view); else p.delete('view');
  const qs = p.toString();
  window.history.replaceState(null, '', qs ? `?${qs}` : window.location.pathname);
}

function SidePane({
  block,
  graph,
  projectDetail,
  policyView,
  policyError,
  orgChain,
  year,
  activeTab,
  indirect,
  contractEntries,
  prevGraph,
  onChangeTab,
  onSelectBlock,
  scaleFont,
}: {
  block: BlockNode | null;
  graph: SubcontractGraphWithBudget;
  projectDetail: ProjectDetail | null;
  policyView: PolicyEvaluationView | null | undefined;
  policyError: string | null;
  orgChain: string[];
  year: number;
  activeTab: PaneTab;
  /** 間接経費の集計（フロー図と同じ値を使うため親から受け取る） */
  indirect: IndirectCostSummary;
  /** 契約方式（突き合わせできた行だけ）。null = 取得中 */
  contractEntries: ContractMethodEntry[] | null;
  /** 前年度の同じ事業。undefined = 取得中、null = 無し */
  prevGraph: SubcontractGraph | null | undefined;
  onChangeTab: (tab: PaneTab) => void;
  onSelectBlock: (block: BlockNode) => void;
  scaleFont: (px: number) => number;
}) {
  const PANEL_TITLE_FONT_PX = scaleFont(PANEL_TITLE_FONT_PX_DEFAULT);
  const PANEL_PRIMARY_VALUE_FONT_PX = scaleFont(PANEL_PRIMARY_VALUE_FONT_PX_DEFAULT);
  const PANEL_META_FONT_PX = scaleFont(PANEL_META_FONT_PX_DEFAULT);
  const [expandedRecipients, setExpandedRecipients] = useState<Set<number>>(new Set());
  // 図の予算（プラスの内訳の計）とパネルの予算額（予算現額）がずれる事業では呼び分けて差額を説明する
  const budgetBasis = describeBudgetBasis(graph.budgetBreakdown, graph.budget);
  const [overviewOpen, setOverviewOpen] = useState(false); // 既定は折りたたみ＝プレビュー表示（メイン同様）
  // 品質スコア詳細ダイアログ（/quality と共通の ScoreDetailDialog。メイン画面と同型）
  const [scoreDialogItem, setScoreDialogItem] = useState<QualityScoreItem | null>(null);
  const [scoreDialogLoading, setScoreDialogLoading] = useState(false);
  const openScoreDialog = useCallback((pid: string | number) => {
    setScoreDialogLoading(true);
    fetch(`/api/quality-scores/${pid}?${qualityYearQuery(year)}&full=1`)
      .then(res => res.ok ? res.json() : Promise.reject())
      .then((data: { score?: QualityScoreItem }) => { if (data.score) setScoreDialogItem(data.score); })
      .catch(() => { /* スコアなし等は何もしない */ })
      .finally(() => setScoreDialogLoading(false));
  }, [year]);
  const [recipientQuery, setRecipientQuery] = useState('');
  const [recipientSort, setRecipientSort] = useState<'amount-desc' | 'amount-asc' | 'name-asc'>('amount-desc');
  const [blockQuery, setBlockQuery] = useState('');
  const [blockFilter, setBlockFilter] = useState<'all' | 'direct' | 'subcontract' | 'separate-origin'>('all');
  const [blockSort, setBlockSort] = useState<'amount-desc' | 'name-asc'>('amount-desc');
  const [flowFilter, setFlowFilter] = useState<'all' | FlowOrigin>('all');

  useEffect(() => {
    setExpandedRecipients(new Set());
    setRecipientQuery('');
  }, [block?.blockId]);

  function toggleRecipient(i: number) {
    setExpandedRecipients((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  }

  const blockById = useMemo(() => new Map(graph.blocks.map((b) => [b.blockId, b])), [graph.blocks]);

  const downstreamBlocks = useMemo(() => {
    if (!block) return [];
    const ids = graph.flows.filter((f) => f.sourceBlock === block.blockId).map((f) => f.targetBlock);
    return ids.map((id) => blockById.get(id)).filter(Boolean) as BlockNode[];
  }, [block, blockById, graph.flows]);
  const upstreamBlocks = useMemo(() => {
    if (!block) return [];
    const ids = graph.flows.filter((f) => f.targetBlock === block.blockId && f.sourceBlock !== null).map((f) => f.sourceBlock as string);
    return ids.map((id) => blockById.get(id)).filter(Boolean) as BlockNode[];
  }, [block, blockById, graph.flows]);

  // ── 集計（フロー / ブロック） ──
  const filteredBlocks = graph.blocks
    .filter((b) => {
      if (blockFilter === 'all') return true;
      if (blockFilter === 'direct') return b.originKind === 'direct';
      if (blockFilter === 'subcontract') return b.originKind === 'subcontract';
      return b.originKind === 'separate-origin-broad' || b.originKind === 'separate-origin-strong';
    })
    .filter((b) => {
      const q = blockQuery.trim().toLowerCase();
      if (!q) return true;
      return `${b.blockId} ${b.blockName} ${b.role ?? ''}`.toLowerCase().includes(q);
    })
    .sort((a, b) => blockSort === 'name-asc'
      ? `${a.blockId} ${a.blockName}`.localeCompare(`${b.blockId} ${b.blockName}`, 'ja')
      : b.totalAmount - a.totalAmount);

  const filteredFlows = graph.flows
    .filter((f) => flowFilter === 'all' || f.origin === flowFilter)
    .sort((a, b) => {
      const ar = flowOriginSortRank(a.origin);
      const br = flowOriginSortRank(b.origin);
      if (ar !== br) return ar - br;
      return (a.sourceBlock ?? '').localeCompare(b.sourceBlock ?? '', 'ja');
    });

  const rq = recipientQuery.trim().toLowerCase();
  const sortedRecipients = block
    ? sortRecipients(block.recipients, recipientSort)
        .filter((r) => !rq || `${r.name} ${r.corporateNumber} ${r.contractSummaries.join(' ')}`.toLowerCase().includes(rq))
    : [];

  // ブロック未選択時の支出先タブ = 事業全体の支出先（どのブロック由来かを併記する）
  const allRecipients = useMemo(
    () => graph.blocks.flatMap((b) => b.recipients.map((r) => ({ r, blockId: b.blockId, originKind: b.originKind }))),
    [graph.blocks],
  );
  const filteredAllRecipients = sortRecipients(allRecipients.map(x => x.r), recipientSort)
    .map((r) => allRecipients.find((x) => x.r === r)!)
    .filter(({ r, blockId }) => !rq || `${blockId} ${r.name} ${r.corporateNumber} ${r.contractSummaries.join(' ')}`.toLowerCase().includes(rq));

  // 間接経費（支出先ブロックを持たない＝フロー図の終端ノードに載る分）は親から受け取る
  const indirectCount = indirect.count;
  const kindByBlock = onwardKindByBlock(graph, contractEntries ?? []);

  // タブ定義。フローを入口（初期選択）に置く。
  // 支出先はブロック未選択なら事業全体、選択中はそのブロック内訳を出す。
  // 間接経費は記載のある事業だけタブを出す（0件の事業が8割強あり、空のタブは並べない）。
  // 予算・執行はサンキー図の詳細パネルと同じく上の要約ではなくタブに置く（上部が長くなりタブの中身が見えなくなるため）。
  const tabs: Array<{ key: PaneTab; label: string; count?: number; disabled?: boolean }> = [
    { key: 'flow', label: 'フロー', count: graph.flows.length },
    { key: 'blocks', label: 'ブロック', count: graph.blocks.length },
    { key: 'budget', label: '予算', count: graph.budgetBreakdown?.length ?? 0 },
    { key: 'recipients', label: '支出先', count: block ? block.recipients.length : graph.totalRecipientCount },
    ...(indirectCount > 0 ? [{ key: 'indirect-cost' as const, label: '間接経費', count: indirectCount }] : []),
  ];
  // 共有 URL などで 0 件の間接経費タブが指定されていたら、フローを出す
  const shownTab: PaneTab = activeTab === 'indirect-cost' && indirectCount === 0 ? 'flow' : activeTab;

  return (
    <aside className="flex h-full w-full flex-col overflow-hidden bg-card">
      {/* ヘッダー・インスペクター・タブは固定（/sankey-svg と同様に、スクロールはリスト部のみ） */}
      {/* 上部（概要・意見・評価・再委託・予算）が伸びるとタブの中身が見えなくなるので、上部は高さの 52% までにして中でスクロールさせる（タブの一覧も広く取る） */}
      <div className="shrink-0 bg-card max-sm:max-h-[38%] max-sm:overflow-y-auto sm:max-h-[52%] sm:overflow-y-auto">
      {/* 事業ヘッダー（常時表示）。セクション並びはメイン画面と同じ 概要→品質→再委託→予算・執行 */}
      <div className="border-b border-border px-4 pb-3 pt-3.5">
        <div className="flex items-start gap-1.5">
          <div className="min-w-0 flex-1">
            <div className="break-all font-bold leading-[1.4] tracking-normal text-mirai-text" style={{ fontSize: PANEL_TITLE_FONT_PX }}>
              {graph.projectName}
            </div>
            {/* 2-1 の予算現額と執行額。5-1 の直接支出合計とは分けて示す。 */}
            <div className="mt-[5px] flex flex-wrap items-start gap-x-3 gap-y-1">
              {([[budgetBasis.totalLabel, 'budget'], ['執行額', 'execution']] as const).map(([label, key]) => (
                <div key={label} className="min-w-0" style={{ flex: `1 1 ${scaleFont(112)}px` }}>
                  <span className="mb-px block font-normal text-mirai-text-placeholder" style={{ fontSize: PANEL_META_FONT_PX }}>{label}</span>
                  <span className="block whitespace-nowrap font-bold text-mirai-text" style={{ fontSize: PANEL_PRIMARY_VALUE_FONT_PX }}>
                    {amountLabel(graph, key)}
                  </span>
                  <span className="mt-px block whitespace-nowrap text-mirai-text-muted" style={{ fontSize: PANEL_META_FONT_PX }}>
                    {graph[key] > 0 ? `${Math.round(graph[key]).toLocaleString()}円` : ''}
                  </span>
                </div>
              ))}
            </div>
            {budgetBasis.differs && subcontractAmount(graph, 'budget') != null && (
              <div className="mt-1 text-mirai-text-muted" style={{ fontSize: PANEL_META_FONT_PX }}>
                図の予算は{budgetBasis.drawnLabel} {formatYen(budgetBasis.drawnTotal)}（予算内訳のうち金額がプラスの行の合計）。
                {budgetBasis.adjustments.length > 0
                  ? <>差額は{budgetBasis.adjustments.map(a => `${a.budgetType || '調整'}${a.note ? `（${a.note}）` : ''} ${a.amount < 0 ? '−' : ''}${formatYen(Math.abs(a.amount))}`).join('・')}で、図には描いていません。</>
                  : <>予算現額との差 {formatYen(Math.abs(graph.budget - budgetBasis.drawnTotal))} は予算内訳に記載がありません。</>}
              </div>
            )}
            {/* 支出の内訳。図に現れる分（支出先ブロック）と現れない分（間接経費）を明示する。
                出典が別（5-1 ブロック支出 / 2-1 執行額）で合計は支出額に一致しないため、
                式ではなく併記に留める */}
            {/* 支出先の合計が支出額と同じ表示になるとき（大半の事業）は同じ数字が 2 回並ぶので出さない */}
            {((graph.directExpenseTotal > 0 && formatYen(graph.directExpenseTotal) !== formatYen(graph.execution)) || indirect.total > 0) && (
              <div className="mt-1 text-mirai-text-muted" style={{ fontSize: PANEL_META_FONT_PX }}>
                支出先 {graph.directExpenseTotal > 0 ? formatYen(graph.directExpenseTotal) : '—'}
                {indirect.total > 0 && <> ／ 間接経費 {formatYen(indirect.total)}</>}
              </div>
            )}
          </div>
        </div>
        {/* メイン画面と同型: 事業タグ＋PID＋省庁＋組織のみ（構造サマリは下の「再委託」節へ） */}
        <div className="mt-2 flex flex-wrap items-center gap-[5px]" style={{ fontSize: PANEL_META_FONT_PX }}>
          {/* 「事業」タグの緑は Sankey の事業ノード色（意味色）に合わせる */}
          <span className="rounded-full px-[7px] py-0.5 font-medium text-white" style={{ background: SEMANTIC_PROJECT }}>事業</span>
          <span className="text-mirai-text-placeholder">PID:{graph.projectId}</span>
          <span className="text-mirai-text-subtle">{graph.ministry}</span>
          {orgChain.length > 0 && <span className="text-mirai-text-muted">{orgChain.join(' / ')}</span>}
          {!orgChain.length && projectDetail?.bureau && <span className="text-mirai-text-muted">{projectDetail.bureau}</span>}
        </div>
      </div>

      {/* みんなの意見（AIインタビューで集めた匿名意見）。パネルの一番上（事業名のすぐ下）に置く。Supabase 未配布環境では描かれない */}
      <ProjectComments
        context={{
          pid: String(graph.projectId),
          year: String(year),
          projectName: graph.projectName,
          ministry: graph.ministry,
          detail: projectDetail,
          budget: subcontractAmount(graph, 'budget'),
          execution: subcontractAmount(graph, 'execution'),
        }}
        scaleFont={scaleFont}
      />

      {/* 事業概要（共有コンポーネント。メイン画面と同一のプレビュー＋展開詳細） */}
      {projectDetail && (
        <ProjectOverviewSection
          detail={projectDetail}
          projectName={graph.projectName}
          year={year}
          sankeyHref={sankeySvgProjectUrl(graph.projectId, graph.projectName, year)}
          scaleFont={scaleFont}
          expanded={overviewOpen}
          onToggle={() => setOverviewOpen(o => !o)}
          previewHeight={72}
        />
      )}

      {/* 再委託（構造サマリ）— 委託構造の詳細なので、事業概要のすぐ下・政策評価より上に置く。メイン画面の「再委託」節と同型。当ページはフロー詳細なので フロー↗ は出さない */}
      <div className="border-b border-border px-4 pb-[9px] pt-[7px]">
        <div className="font-bold text-mirai-text-subtle" style={{ fontSize: PANEL_META_FONT_PX }}>再委託</div>
        {/* 1 行要約: 階層・支出に占める再委託分の割合・最大の再委託先。数字の羅列より先に「この事業の委託構造の要点」を読めるようにする */}
        {(() => {
          const onward = onwardShare(graph).share;
          const share = onward === null ? null : Math.round(onward * 100);
          const parts: string[] = [];
          parts.push(graph.maxDepth >= 2 ? `再委託は ${graph.maxDepth - 1} 段（階層 ${graph.maxDepth}）` : '再委託なし（直接支出のみ）');
          if (share !== null && graph.maxDepth >= 2) parts.push(`直接支出の ${share}% が次の支出先へ`);
          // 「再委託」は 5-2 の資金のつながり全体を指す呼び名で、契約上の再委託とは限らない。種類の内訳を契約方式から添える
          const kinds = graph.maxDepth >= 2 && contractEntries ? onwardKindBreakdown(graph, contractEntries) : [];
          parts.push(...largestParts(graph));
          // 種類の内訳は 1 行要約に混ぜると読みにくいので、行を分けて出す
          const kindText = kinds.filter(k => k.share >= 0.01).map(k => `${k.kind} ${Math.round(k.share * 100)}%`).join(' / ');
          return (
            <>
              <p className="mt-1 leading-relaxed text-mirai-text-secondary" style={{ fontSize: PANEL_META_FONT_PX }}>{parts.join(' / ')}</p>
              {kindText && <p className="mt-0.5 leading-relaxed text-mirai-text-secondary" style={{ fontSize: PANEL_META_FONT_PX }}
                title="再委託先のブロックの契約方式から分けています（委託・請負／補助・交付／支出委任等／種別不明）。「種別不明」は、府省が契約方式を「その他」とだけ記載し、補足の記述も無いものです">内訳: {kindText}</p>}
            </>
          );
        })()}
        {/* 年度比較: 前年度の同じ事業との違い（段数・再委託先への割合・最大の再委託先）。前年のシートがあるときだけ */}
        {prevGraph && (() => {
          const pctOf = (g: typeof graph) => { const s = onwardShare(g).share; return s === null ? null : Math.round(s * 100); };
          const prevShare = pctOf(prevGraph);
          const curShare = pctOf(graph);
          const delta = (cur: number | null, prev: number | null) => cur !== null && prev !== null && cur !== prev ? `（${cur > prev ? '+' : ''}${cur - prev}pt）` : '';
          const parts = [
            `階層 ${prevGraph.maxDepth}${prevGraph.maxDepth !== graph.maxDepth ? ` → ${graph.maxDepth}` : '（同じ）'}`,
            prevShare !== null ? `次の支出先への割合 ${prevShare}%${delta(curShare, prevShare)}` : null,
            ...(prevGraph.maxDepth >= 2 ? largestParts(prevGraph) : ['再委託なし']),
          ].filter(Boolean);
          return (
            <p className="mt-0.5 leading-relaxed text-mirai-text-muted" style={{ fontSize: PANEL_META_FONT_PX }} title={`前年度（${fiscalYearLabel(year - 1)}）の同じ事業の委託構造との比較`}>
              前年度: {parts.join(' / ')}
            </p>
          );
        })()}
        <div className="mt-[5px] flex flex-wrap gap-1.5" style={{ fontSize: PANEL_META_FONT_PX }}>
          <span className="rounded-full bg-mirai-surface-light px-1.5 py-0.5 text-mirai-text-subtle">ブロック {graph.totalBlockCount}</span>
          <span className="rounded-full bg-mirai-surface-light px-1.5 py-0.5 text-mirai-text-subtle">支出先 {graph.totalRecipientCount.toLocaleString()}</span>
          <span className="rounded-full bg-mirai-surface-light px-1.5 py-0.5 text-mirai-text-subtle">階層 {graph.maxDepth}</span>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-[5px]">
          <TagChip kind="direct" fontSize={PANEL_META_FONT_PX}>直接 {graph.directBlockCount}</TagChip>
          {/* 再委託ブロックは種類ごとに件数を出す（補助・交付を「再委託」と数えない） */}
          {(() => {
            const counts = new Map<string, number>();
            for (const b of graph.blocks) if (b.originKind === 'subcontract') { const l = blockTagLabel(kindByBlock, b.blockId, b.originKind); counts.set(l, (counts.get(l) ?? 0) + 1); }
            return [...counts].map(([l, n]) => <TagChip key={l} kind="subcontract" fontSize={PANEL_META_FONT_PX}>{l} {n}</TagChip>);
          })()}
          {graph.separateOriginCount > 0 && (
            <TagChip kind="separate-origin" fontSize={PANEL_META_FONT_PX}>別財源 {graph.separateOriginCount}</TagChip>
          )}
        </div>
      </div>

      {/* 政策評価ブロック（メイン画面と共有コンポーネント） */}
      <PolicyEvaluationBlock
        view={policyView}
        error={policyError}
        pid={graph.projectId}
        year={year}
        labelPx={scaleFont(12)}
        metaPx={scaleFont(10)}
        onOpenDetail={() => openScoreDialog(graph.projectId)}
        detailLoading={scoreDialogLoading}
      />

      {/* 予算・執行は下の「予算」タブへ移した（サンキー図の詳細パネルと同じ置き方） */}

      {/* ブロックインスペクター（Phase 4）は一旦非表示（ユーザー要望）。選択自体は
          タブ内容（支出先＝ブロック内訳）とフロー図のハイライトに反映される。復活時は
          BlockInspector と selectedBlockFlows を戻す。 */}

      </div>
      {/* タブヘッダー */}
      <div className="flex border-b border-border bg-card" role="tablist">
        {tabs.map((tab) => {
          const isActive = shownTab === tab.key;
          const isDisabled = tab.disabled;
          return (
            <Button
              key={tab.key}
              variant="ghost"
              role="tab"
              aria-selected={isActive}
              onClick={() => !isDisabled && onChangeTab(tab.key)}
              disabled={isDisabled}
              className={cn(
                'h-auto flex-1 rounded-none border-b-2 px-1 pb-2 pt-2.5 text-xs font-bold',
                isActive
                  ? 'border-primary bg-primary/10 text-primary-accent hover:bg-primary/10 hover:text-primary-accent'
                  : 'border-transparent text-mirai-text-subtle hover:bg-mirai-surface hover:text-mirai-text',
              )}
            >
              {tab.label}
              {typeof tab.count === 'number' && (
                <span className={cn('ml-1 text-[10px]', isActive ? 'text-primary' : 'text-mirai-text-muted')}>
                  {tab.count.toLocaleString()}
                </span>
              )}
            </Button>
          );
        })}
      </div>

      {/* タブ本体 — ここだけがスクロールする（ヘッダ・タブは固定） */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {shownTab === 'flow' && (
          <>
            <div className="mb-2 flex items-baseline justify-between">
              <div className="text-[11px] text-mirai-text-subtle">{filteredFlows.length.toLocaleString()}本 / {graph.flows.length.toLocaleString()}本</div>
            </div>
            <div className="mb-2 flex flex-wrap gap-1">
              {([
                ['all', 'すべて'],
                ['direct', '直接'],
                ['transfer', '移替'],
                ['separate-origin', '別財源'],
                ['subcontract', '再委託'],
                ['reference', '参考'],
              ] as const).map(([key, label]) => (
                <Button
                  key={key}
                  variant="outline"
                  size="xs"
                  aria-pressed={flowFilter === key}
                  onClick={() => setFlowFilter(key)}
                  className={chipClass(flowFilter === key)}
                >
                  {label}
                </Button>
              ))}
            </div>
            {filteredFlows.length === 0 && (
              <div className="text-xs text-mirai-text-muted">該当するフローがありません</div>
            )}
            {/* 対象ブロックでグルーピング（合流は同一対象への複数流入を1グループに集約）。
                並びはフロー図に合わせ金額順。ただし群は 直接→再委託→別財源 の順にし、
                直接を再委託より上位に置く（移替の対象ブロックは originKind=direct のため直接群に入る）。 */}
            {(() => {
              const groups: { targetBlockId: string; incoming: BlockEdge[] }[] = [];
              const idx = new Map<string, number>();
              for (const f of filteredFlows) {
                let gi = idx.get(f.targetBlock);
                if (gi === undefined) { gi = groups.length; idx.set(f.targetBlock, gi); groups.push({ targetBlockId: f.targetBlock, incoming: [] }); }
                groups[gi].incoming.push(f);
              }
              const tierOf = (blockId: string): number => {
                const k = blockById.get(blockId)?.originKind;
                return k === 'direct' ? 0 : k === 'subcontract' ? 1 : 2; // 別財源(separate-origin)は最後
              };
              const amountOf = (blockId: string): number => blockById.get(blockId)?.totalAmount ?? 0;
              groups.sort((a, b) => {
                const t = tierOf(a.targetBlockId) - tierOf(b.targetBlockId);
                return t !== 0 ? t : amountOf(b.targetBlockId) - amountOf(a.targetBlockId);
              });
              return groups.map((g) => (
                <FlowGroupRow
                  key={g.targetBlockId}
                  targetBlockId={g.targetBlockId}
                  incoming={g.incoming}
                  graph={graph}
                  onSelectBlock={onSelectBlock}
                  scaleFont={scaleFont}
                  kindByBlock={kindByBlock}
                />
              ));
            })()}
          </>
        )}

        {shownTab === 'blocks' && (
          <>
            <div className="mb-2 text-[11px] text-mirai-text-subtle">
              {filteredBlocks.length.toLocaleString()}件 / {graph.blocks.length.toLocaleString()}件
            </div>
            <div className="mb-2 grid grid-cols-[1fr_112px] gap-2">
              <input
                value={blockQuery}
                onChange={(e) => setBlockQuery(e.target.value)}
                placeholder="ブロック名・役割で検索"
                className={PANEL_INPUT_CLASS}
              />
              <select
                value={blockSort}
                onChange={(e) => setBlockSort(e.target.value as typeof blockSort)}
                className={PANEL_SELECT_CLASS}
              >
                <option value="amount-desc">金額順</option>
                <option value="name-asc">名称順</option>
              </select>
            </div>
            <div className="mb-2.5 flex flex-wrap gap-1.5">
              {([
                ['all', 'すべて'],
                ['direct', '直接'],
                ['subcontract', '再委託'],
                ['separate-origin', '別財源'],
              ] as const).map(([key, label]) => (
                <Button
                  key={key}
                  variant="outline"
                  size="xs"
                  aria-pressed={blockFilter === key}
                  onClick={() => setBlockFilter(key)}
                  className={cn(chipClass(blockFilter === key), 'px-2.5 py-[5px]')}
                >
                  {label}
                </Button>
              ))}
            </div>
            {filteredBlocks.map((b) => (
              <BlockListRow
                key={b.blockId}
                block={b}
                graph={graph}
                onClick={() => onSelectBlock(b)}
                selected={block?.blockId === b.blockId}
                scaleFont={scaleFont}
                kindByBlock={kindByBlock}
              />
            ))}
          </>
        )}

        {shownTab === 'recipients' && (
          <>
            {!block && (
              <>
                <div className="mb-2 text-[11px] text-mirai-text-subtle">
                  {filteredAllRecipients.length.toLocaleString()}件 / {allRecipients.length.toLocaleString()}件（事業全体）
                </div>
                <div className="mb-2 grid grid-cols-[1fr_112px] gap-2">
                  <input
                    value={recipientQuery}
                    onChange={(e) => setRecipientQuery(e.target.value)}
                    placeholder="支出先名・契約・ブロックで検索"
                    className={PANEL_INPUT_CLASS}
                  />
                  <select
                    value={recipientSort}
                    onChange={(e) => setRecipientSort(e.target.value as typeof recipientSort)}
                    className={PANEL_SELECT_CLASS}
                  >
                    <option value="amount-desc">金額順</option>
                    <option value="amount-asc">金額昇順</option>
                    <option value="name-asc">名称順</option>
                  </select>
                </div>
                <div className="mb-1.5 text-[10.5px] text-mirai-text-muted">
                  ブロックを選ぶとそのブロック内訳（費目・使途）に切り替わります
                </div>
                {filteredAllRecipients.map(({ r, blockId, originKind }, i) => {
                  const b = blockById.get(blockId);
                  const badge = originKindBadgeColor(originKind);
                  const contract = r.contractSummaries.filter(s => s && s.trim()).join(' / ');
                  const expense = r.expenses
                    .map(e => [e.category, e.purpose].filter(s => s && s.trim()).join(': '))
                    .filter(Boolean).join(' ・ ');
                  const meta = [contract || null, expense || null].filter(Boolean).join(' ・ ');
                  return (
                    <Button
                      key={`${blockId}-${r.name}-${i}`}
                      variant="ghost"
                      onClick={() => b && onSelectBlock(b)}
                      title={`${blockId} ${b?.blockName ?? ''}\n${r.name}${meta ? `\n${meta}` : ''}`}
                      className={cn(PANEL_ROW_BUTTON_CLASS, 'gap-0.5')}
                    >
                      <div className="flex w-full items-baseline justify-between gap-2">
                        <span className="min-w-0 flex-1 truncate text-xs font-normal text-mirai-text-secondary">
                          <span className="mr-1 text-mirai-text-muted">{blockId}</span>
                          {r.name}
                        </span>
                        <span className="shrink-0 whitespace-nowrap text-xs font-bold text-mirai-text-subtle">{formatYen(r.amount)}</span>
                      </div>
                      <div className="flex w-full min-w-0 items-center gap-1.5">
                        {/* 種別バッジの色は意味色（直接=赤 / 再委託=橙 / 別財源=紫） */}
                        <span className="shrink-0 rounded-full px-1.5 text-[10px] font-bold" style={{ background: badge.bg, color: badge.fg }}>
                          {blockTagLabel(kindByBlock, blockId, originKind)}
                        </span>
                        {/* 契約方式（RS 公開 API との突き合わせ）。1者応札・随意契約が委託の深さと一緒に読める */}
                        {(() => {
                          const c = findContract(contractEntries ?? undefined, { b: blockId, n: r.name, a2: r.amount });
                          return c ? <span className="shrink-0"><ContractMethodBadge method={c.m} text={c.mt} applicants={c.ap} bidRate={c.br} /></span> : null;
                        })()}
                        {meta && (
                          <span className="min-w-0 truncate text-[10.5px] text-mirai-text-muted">{meta}</span>
                        )}
                      </div>
                    </Button>
                  );
                })}
              </>
            )}
            {block && (
              <>
                {/* 選択中ブロックの要約 */}
                <div className="mb-3 rounded-xl border border-mirai-border bg-mirai-surface px-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {(() => {
                      const badge = originKindBadgeColor(block.originKind);
                      return (
                        <span className="shrink-0 rounded-md px-1.5 py-px text-[10px] font-bold" style={{ background: badge.bg, color: badge.fg }}>
                          {blockTagLabel(kindByBlock, block.blockId, block.originKind)}
                        </span>
                      );
                    })()}
                    <span className="truncate text-[13px] font-bold text-mirai-text">
                      {block.blockId} {block.blockName}
                    </span>
                  </div>
                  <div className="mt-1.5 text-[11px] text-mirai-text-subtle">
                    {formatYen(block.totalAmount)} ／ 支出先 {block.recipientCount.toLocaleString()}件
                    ／ 構成比 {percentOf(block.totalAmount, Math.max(graph.execution, graph.budget, block.totalAmount))}
                  </div>
                  <BlockSources graph={graph} blockId={block.blockId} />
                  <BlockBalance graph={graph} block={block} />
                  {block.role && (
                    <div className="mt-1 rounded-md border border-border bg-card px-1.5 py-[3px] text-[11px] text-mirai-text-secondary">
                      {block.role}
                    </div>
                  )}
                  {(downstreamBlocks.length > 0 || upstreamBlocks.length > 0) && (
                    <div className="mt-1.5 text-[10px] text-mirai-text-subtle">
                      上流 {upstreamBlocks.length}件 ／ 下流 {downstreamBlocks.length}件
                    </div>
                  )}
                </div>

                <div className="mb-2 grid grid-cols-[1fr_112px] gap-2">
                  <input
                    value={recipientQuery}
                    onChange={(e) => setRecipientQuery(e.target.value)}
                    placeholder="支出先・法人番号・契約で検索"
                    className={PANEL_INPUT_CLASS}
                  />
                  <select
                    value={recipientSort}
                    onChange={(e) => setRecipientSort(e.target.value as typeof recipientSort)}
                    className={PANEL_SELECT_CLASS}
                  >
                    <option value="amount-desc">金額大</option>
                    <option value="amount-asc">金額小</option>
                    <option value="name-asc">名称順</option>
                  </select>
                </div>
                <div className="mb-1.5 text-[11px] text-mirai-text-subtle">{sortedRecipients.length.toLocaleString()}件</div>
                {sortedRecipients.map((r, i) => (
                  <RecipientCard
                    key={`${r.name}-${r.corporateNumber}-${i}`}
                    recipient={r}
                    expanded={expandedRecipients.has(i)}
                    onToggle={() => toggleRecipient(i)}
                    totalAmount={block.totalAmount}
                    barColor={originPalette(block.originKind).header}
                    scaleFont={scaleFont}
                  />
                ))}
                {sortedRecipients.length === 0 && (
                  <p className="text-xs text-mirai-text-muted">該当する支出先がありません</p>
                )}
              </>
            )}
          </>
        )}

        {shownTab === 'budget' && (
          // 予算・執行（共有コンポーネント。メイン画面と同一の会計集計・歳出項目カード表示）。タブ内なので見出しと内部スクロールは省く
          <BudgetExecutionSection
            budgetSummary={graph.budgetSummary}
            budgetBreakdown={graph.budgetBreakdown ?? []}
            scaleFont={scaleFont}
            presentation="tab"
          />
        )}

        {shownTab === 'indirect-cost' && (
          <>
            <div className="mb-2 text-[11px] text-mirai-text-subtle">
              国自らが支出する間接経費 {indirectCount.toLocaleString()}件
              {indirect.total > 0 && <> ・ 合計 {formatYen(indirect.total)}</>}
            </div>
            {indirectCount === 0 && (
              <div className="text-xs text-mirai-text-muted">間接経費の記録はありません</div>
            )}
            {indirect.items.map((cost, i) => (
              <div key={i} className="border-b border-border py-2">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="min-w-0 truncate text-xs font-normal text-mirai-text-secondary">
                    {cost.category || cost.kind || '（項目なし）'}
                  </div>
                  <div className="shrink-0 whitespace-nowrap text-xs font-bold text-mirai-text-subtle">
                    {cost.amount > 0 ? formatYen(cost.amount) : '—'}
                  </div>
                </div>
                <div className="mt-0.5 text-[10px] text-mirai-text-subtle">
                  {cost.kind && <span className="mr-2">{cost.kind}</span>}
                  {cost.blockHint && <span>{cost.blockHint}</span>}
                </div>
                {cost.note && (
                  <div className="mt-0.5 text-[10px] text-mirai-text-muted">{cost.note}</div>
                )}
              </div>
            ))}
          </>
        )}
      </div>
      {scoreDialogItem && createPortal(
        <ScoreDetailDialog
          item={scoreDialogItem}
          onClose={() => setScoreDialogItem(null)}
          year={String(year)}
        />,
        document.body,
      )}
    </aside>
  );
}

function BlockListRow({ block, graph, selected, onClick, scaleFont, kindByBlock }: { graph: SubcontractGraph; block: BlockNode; selected: boolean; onClick: () => void; scaleFont: (px: number) => number; kindByBlock: ReadonlyMap<string, OnwardKind> }) {
  const badge = originKindBadgeColor(block.originKind);
  const badgeText = blockTagLabel(kindByBlock, block.blockId, block.originKind);
  const PANEL_LIST_NAME_FONT_PX = scaleFont(PANEL_LIST_NAME_FONT_PX_DEFAULT);
  const PANEL_LIST_VALUE_FONT_PX = scaleFont(PANEL_LIST_VALUE_FONT_PX_DEFAULT);
  const PANEL_META_FONT_PX = scaleFont(PANEL_META_FONT_PX_DEFAULT);

  return (
    <Button
      variant="ghost"
      onClick={onClick}
      aria-pressed={selected}
      className={cn(PANEL_ROW_BUTTON_CLASS, selected && 'bg-primary/10 hover:bg-primary/10')}
    >
      <div className="flex w-full items-baseline justify-between gap-2">
        <div title={`${block.blockId} ${block.blockName}`} className="min-w-0 flex-1 truncate font-normal text-mirai-text-secondary" style={{ fontSize: PANEL_LIST_NAME_FONT_PX }}>
          {block.blockId} {block.blockName}
        </div>
        <div className="shrink-0 whitespace-nowrap font-bold text-mirai-text-subtle" style={{ fontSize: PANEL_LIST_VALUE_FONT_PX }}>{formatYen(block.totalAmount)}</div>
      </div>
      <div className="flex w-full min-w-0 items-center gap-1.5 text-mirai-text-muted" style={{ fontSize: PANEL_META_FONT_PX }}>
        {/* 種別バッジの色は意味色（直接=赤 / 再委託=橙 / 別財源=紫） */}
        <span className="shrink-0 rounded-full px-1.5 py-px font-bold" style={{ background: badge.bg, color: badge.fg }}>
          {badgeText}
        </span>
        <span>支出先 {block.recipientCount.toLocaleString()}件</span>
        {block.role && (
          <span title={block.role} className="min-w-0 truncate">
            {block.role}
          </span>
        )}
      </div>
      <BlockSources graph={graph} blockId={block.blockId} />
    </Button>
  );
}

/**
 * 流れタブの1グループ = 1つの対象ブロックへの流入。
 * 上段に「対象ブロック＋流入額（対象ブロックの totalAmount）」、下段に起点（上流）を列挙する。
 * 合流（対象へ複数ブロックから流入）のときは起点が複数行になり、視認性を高める。
 */
function FlowGroupRow({
  targetBlockId, incoming, graph, onSelectBlock, scaleFont, kindByBlock,
}: {
  kindByBlock: ReadonlyMap<string, OnwardKind>;
  targetBlockId: string;
  incoming: BlockEdge[];
  graph: SubcontractGraph;
  onSelectBlock: (block: BlockNode) => void;
  scaleFont: (px: number) => number;
}) {
  const NAME_PX = scaleFont(PANEL_LIST_NAME_FONT_PX_DEFAULT);
  const META_PX = scaleFont(PANEL_META_FONT_PX_DEFAULT);
  const VALUE_PX = scaleFont(PANEL_LIST_VALUE_FONT_PX_DEFAULT);
  const blockById = new Map(graph.blocks.map(b => [b.blockId, b]));
  const target = blockById.get(targetBlockId) ?? null;
  const targetLabel = target ? `${target.blockId} ${target.blockName}` : targetBlockId;
  const inflow = target ? target.totalAmount : 0;
  // 合流数は表示中（フィルタ後）の起点行数から導出する。構造的な targetIncomingBlockCount を
  // 使うと、フィルタで一部の起点が除かれても「合流 N本」が全数のままになり行数と食い違うため。
  const mergeCount = incoming.length;
  const isMerge = mergeCount >= 2;

  const notes = incoming.filter(f => f.note);
  // 他タブと同じ2行構成に合わせる。上流→下流を縦方向で表現し、
  // 上段=起点（上流。合流時は複数行）、下段=「→ 対象ブロック」＋流入額（右寄せ）。
  return (
    <div className="flex min-w-0 flex-col gap-0.5 border-b border-border py-[7px]">
      {/* 上段: 起点（上流）。合流時は複数行になる */}
      {incoming.map((f, i) => {
        const src = f.sourceBlock ? blockById.get(f.sourceBlock) ?? null : null;
        const srcLabel = f.sourceBlock === null
          ? `${graph.ministry}（直接）`
          : src ? `${src.blockId} ${src.blockName}` : f.sourceBlock;
        const badge = flowOriginBadgeColor(f.origin);
        return (
          <div key={`${f.sourceBlock ?? 'root'}-${i}`} className="flex min-w-0 items-center gap-[5px] text-mirai-text-subtle" style={{ fontSize: META_PX }}>
            {/* 起点種別バッジの色は意味色（直接=赤 / 再委託=橙 / 別財源=紫 / 移替・参考=グレー） */}
            <span className="shrink-0 rounded-full px-1.5 font-bold" style={{ background: badge.bg, color: badge.fg, fontSize: Math.max(9, META_PX - 1) }}>
              {f.origin === 'subcontract' ? blockTagLabel(kindByBlock, targetBlockId, 'subcontract') : flowOriginLabel(f.origin)}
            </span>
            {src ? (
              <Button
                variant="link"
                onClick={() => onSelectBlock(src)}
                title={srcLabel}
                className="min-w-0 flex-1 justify-start truncate text-left font-normal no-underline hover:text-primary-accent hover:underline"
                style={{ fontSize: META_PX }}
              >
                {srcLabel}
              </Button>
            ) : (
              <span title={srcLabel} className="min-w-0 flex-1 truncate text-mirai-text-secondary">
                {srcLabel}
              </span>
            )}
            {f.isReference && <span className="shrink-0 text-mirai-text-muted">参考</span>}
          </div>
        );
      })}
      {/* 下段: → 対象ブロック（下流）＋流入額（右寄せ・他タブと同様） */}
      <div className="mt-px flex min-w-0 items-baseline gap-[5px]">
        <span className="shrink-0 text-mirai-text-muted" style={{ fontSize: NAME_PX }}>→</span>
        {isMerge && (
          <span className="shrink-0 rounded-full bg-mirai-badge-yellow px-1.5 font-bold text-mirai-text-secondary" style={{ fontSize: Math.max(9, META_PX - 1) }}>
            合流 {mergeCount}本
          </span>
        )}
        {target ? (
          <Button
            variant="link"
            onClick={() => onSelectBlock(target)}
            title={targetLabel}
            className="min-w-0 flex-1 justify-start truncate text-left font-normal text-mirai-text-secondary no-underline hover:text-primary-accent hover:underline"
            style={{ fontSize: NAME_PX }}
          >
            {targetLabel}
          </Button>
        ) : (
          <span title={targetLabel} className="min-w-0 flex-1 truncate font-normal text-mirai-text-secondary" style={{ fontSize: NAME_PX }}>
            {targetLabel}
          </span>
        )}
        <span title="対象ブロックへの流入額（合計）" className="shrink-0 whitespace-nowrap font-bold text-mirai-text-subtle" style={{ fontSize: VALUE_PX }}>
          {inflow > 0 ? formatYen(inflow) : '—'}
        </span>
      </div>
      {/* 補足（note を持つ辺があれば列挙） */}
      {notes.map((f, i) => (
        <div key={`note-${i}`} title={f.note} className="truncate pl-3.5 text-mirai-text-muted" style={{ fontSize: META_PX }}>
          補足: {f.note}
        </div>
      ))}
    </div>
  );
}

function RecipientCard({
  recipient, expanded, onToggle, totalAmount, barColor, scaleFont,
}: {
  recipient: BlockRecipient;
  expanded: boolean;
  onToggle: () => void;
  totalAmount: number;
  barColor: string;
  scaleFont: (px: number) => number;
}) {
  const hasDetails = recipient.contractSummaries.length > 0 || recipient.expenses.length > 0;
  const share = totalAmount > 0 ? Math.max(2, Math.min(100, (recipient.amount / totalAmount) * 100)) : 0;
  const PANEL_LIST_NAME_FONT_PX = scaleFont(PANEL_LIST_NAME_FONT_PX_DEFAULT);
  const PANEL_LIST_VALUE_FONT_PX = scaleFont(PANEL_LIST_VALUE_FONT_PX_DEFAULT);
  const PANEL_META_FONT_PX = scaleFont(PANEL_META_FONT_PX_DEFAULT);

  return (
    <div className="border-b border-border" style={{ fontSize: PANEL_LIST_NAME_FONT_PX }}>
      <div
        className={cn('flex items-start gap-2 py-[7px]', hasDetails ? 'cursor-pointer' : 'cursor-default')}
        onClick={hasDetails ? onToggle : undefined}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <div title={recipient.name || '（氏名なし）'} className="min-w-0 flex-1 truncate font-normal text-mirai-text-secondary">{recipient.name || '（氏名なし）'}</div>
            <div className="shrink-0 whitespace-nowrap font-bold text-mirai-text-subtle" style={{ fontSize: PANEL_LIST_VALUE_FONT_PX }}>{formatYen(recipient.amount)}</div>
          </div>
          <div className="mt-1 flex items-center gap-2">
            {/* 構成比バー。バー色はブロック種別の意味色（barColor） */}
            <div className="h-[3px] w-[52px] shrink-0 overflow-hidden rounded-full bg-mirai-surface-light">
              <div className="h-full" style={{ width: `${share}%`, background: barColor }} />
            </div>
            <div className="whitespace-nowrap text-mirai-text-muted" style={{ fontSize: PANEL_META_FONT_PX }}>構成比 {percentOf(recipient.amount, totalAmount)}</div>
          </div>
          {recipient.corporateNumber && (
            <div className="mt-px text-mirai-text-placeholder" style={{ fontSize: PANEL_META_FONT_PX }}>法人番号: {recipient.corporateNumber}</div>
          )}
        </div>
        {hasDetails && (
          <ChevronDown aria-hidden="true" className={cn('mt-0.5 size-3.5 shrink-0 text-mirai-text-placeholder transition-transform', expanded && 'rotate-180')} />
        )}
      </div>

      {expanded && (
        <div className="bg-card pb-2 pl-[60px]">
          {recipient.contractSummaries.map((cs, j) => (
            <div key={j} className="mb-1 leading-normal text-mirai-text-subtle">{cs}</div>
          ))}
          {recipient.expenses.length > 0 && (
            <div className="mt-1.5">
              <div className="mb-1 font-bold text-mirai-text-muted" style={{ fontSize: PANEL_META_FONT_PX }}>費目・使途</div>
              {recipient.expenses.map((e, j) => (
                <div key={j} className="flex justify-between gap-2 py-0.5 text-mirai-text-subtle">
                  <span className="min-w-0 text-mirai-text-muted">{e.category} / {e.purpose}</span>
                  <span className="whitespace-nowrap font-medium text-mirai-text-subtle">{formatYen(e.amount)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── メインページ ──────────────────────────────────────────────

function SubcontractDetailPageInner() {
  const params = useParams<{ projectId: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();

  const projectId = params.projectId;
  const year = Number(sheetYearFromParams(searchParams));
  // 「← 一覧」は一覧で最後に見ていた検索・フィルタ・並び順に戻す（覚えていなければ素の一覧）
  const [listHref, setListHref] = useState<string | null>(null);
  useEffect(() => { setListHref(lastSubcontractsListUrl()); }, []);
  // マウント時のURL(sel/tab/z/tx/ty)を一度だけ捕捉。データ読み込み後の初回復元にのみ使う
  // （sel/tab の復元先はグラフ読み込み完了時、z/tx/ty の復元先は初回フィット時と別タイミングのため、
  //   オブジェクト自体は読み取り専用で保持し、消費側は各々の「適用済み」refで一度きりに制御する）
  const initialUrlStateRef = useRef<Partial<DetailUrlState> | null>(null);
  if (initialUrlStateRef.current === null) initialUrlStateRef.current = parseDetailUrlState(searchParams);
  const selRestoredRef = useRef(false);
  const viewportRestoredRef = useRef(false);
  // resetViewport() 呼び出しがURL復元由来か（=書き込み抑制すべきか）を伝えるフラグ
  const suppressViewportWriteRef = useRef(false);

  const [graph, setGraph] = useState<SubcontractGraph | null>(null);
  // 契約方式（RS 公開 API との突き合わせ。評価一覧の詳細と同じ /api/quality-scores/recipients）。支出先タブとフロー図に重ねる
  const [contractEntries, setContractEntries] = useState<ContractMethodEntry[] | null>(null);
  // 前年度（実績年度 −1）の同じ事業。年度比較の 1 行に使う。undefined = 取得中、null = 無し
  const [prevGraph, setPrevGraph] = useState<SubcontractGraph | null | undefined>(undefined);
  // フロー図のブロックに付ける契約方式の印: 1者応札（応札者 1）があれば赤、競争なしの随意契約があれば黄
  const blockContractFlags = useMemo(() => {
    const flags = new Map<string, 'single' | 'sole'>();
    for (const e of contractEntries ?? []) {
      if (e.ap === 1) flags.set(e.b, 'single');
      else if (contractCategory(e.m) === 'negotiated-sole' && !flags.has(e.b)) flags.set(e.b, 'sole');
    }
    return flags;
  }, [contractEntries]);
  // 再委託ブロックの種類（ブロック図のカード見出しの呼び名に使う）
  const kindByBlockMain = useMemo(() => graph ? onwardKindByBlock(graph, contractEntries ?? []) : new Map<string, OnwardKind>(), [graph, contractEntries]);
  const [projectDetail, setProjectDetail] = useState<ProjectDetail | null>(null);
  const [orgChain, setOrgChain] = useState<string[]>([]);
  // undefined = fetch中（ブロックは非表示）、null = スコアなし確定。メイン画面と同じ作法
  const [policyView, setPolicyView] = useState<PolicyEvaluationView | null | undefined>(undefined);
  // 取得失敗を黙って隠さない（サンキー図と同じ扱い）
  const [policyError, setPolicyError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedBlock, setSelectedBlock] = useState<BlockNode | null>(null);
  // ホバーはサンキーと同じ流儀: 進入は遅延、離脱は即時。パン/ズーム直後は抑制する
  const [hoveredNodeRaw, setHoveredNodeRaw] = useState<HoveredNode | null>(null);
  // カードのホバー枠色は即時反映（ツールチップの表示遅延とは別系統）
  const [hoveredBlockId, setHoveredBlockId] = useState<string | null>(null);
  // フロー図（B案）のリボンホバー（sankeyの hoveredLink 流儀）。key = `${sourceBlock ?? 'root'}->${targetBlock}-${index}`
  const [hoveredRibbonFlowKey, setHoveredRibbonFlowKey] = useState<string | null>(null);
  const [hoveredNodeStable, setHoveredNodeStable] = useState<HoveredNode | null>(null);
  const hoverEnterTimerRef = useRef<number | null>(null);
  const [isHoverSuppressed, setIsHoverSuppressed] = useState(false);
  const hoverSuppressTimerRef = useRef<number | null>(null);
  const [mousePos, setMousePos] = useState({ x: 0, y: 0 });
  const [activeTab, setActiveTab] = useState<PaneTab>('flow');
  // 表示切り替え: フロー図（サンキー風横フロー・既定）/ ブロック図（縦ブロック図）。
  // 既定をフロー図にすることで、初期表示が /sankey-svg と同じ「左パネル＋横フロー」になる。
  // URL `view=block` でブロック図を復元（既定は省略）
  const [viewMode, setViewModeState] = useState<ViewMode>('ribbon');
  const setViewMode = useCallback((mode: ViewMode) => {
    setViewModeState(mode);
    replaceViewUrl(mode);
  }, []);
  // サイドパネルの chrome 状態。ブロック図・フロー図ともに左表示（/sankey-svg・統合ビューと同じ配置）。
  // 幅・折りたたみ状態は useSidePanel が保持するため、ビュー切替をまたいでも保持される
  const sidePanel = useSidePanel({ side: 'left', defaultWidth: SUBCONTRACT_PANEL_WIDTH_DEFAULT });
  const isNarrow = useIsNarrow();
  // 左下・左上のフローティングUI（一覧リンク・凡例・フォントサイズ操作）は、パネルが開いている
  // ときだけ退避オフセットが必要（サンキーの left: selectedNodeId... と同じ流儀）
  // スマホ幅ではパネルが下からのシートになるので横の退避は要らない（退避すると画面の外に出ていた）
  const leftFloatOffset = !sidePanel.collapsed && !isNarrow ? sidePanel.effectiveWidth + SIDE_PANEL_INSET * 2 + 12 : 12;
  // 基準フォントサイズ（サンキーと同じ localStorage 永続化方式。キーはページごとに分離）
  const [baseFontPx, setBaseFontPx] = useBaseFontPx(
    // 旧実装が既定値も無条件保存していたため、v2 キーへ移行（明示設定のみ引き継ぐ）
    'subcontracts-detail-base-font-px-v2', BASE_FONT_PX_DEFAULT, BASE_FONT_PX_MIN, BASE_FONT_PX_MAX,
    // スマホ幅・フルHD以上ではラベルが体感的に小さすぎるため、未設定時のみ画面幅で既定を引き上げる
    defaultBaseFontPxForWidth,
    'subcontracts-detail-base-font-px',
  );
  const scaleFont = useMemo(() => createScaleFont(baseFontPx), [baseFontPx]);

  const beginHoverSuppressCooldown = useCallback(() => {
    setIsHoverSuppressed(true);
    if (hoverSuppressTimerRef.current) window.clearTimeout(hoverSuppressTimerRef.current);
    hoverSuppressTimerRef.current = window.setTimeout(() => setIsHoverSuppressed(false), HOVER_SUPPRESS_AFTER_INTERACTION_MS);
  }, []);

  useEffect(() => {
    if (hoverEnterTimerRef.current) {
      window.clearTimeout(hoverEnterTimerRef.current);
      hoverEnterTimerRef.current = null;
    }
    // 離脱は即時、進入は遅延（マウス通過時の意図しないポップアップ抑制）
    if (hoveredNodeRaw === null) {
      setHoveredNodeStable(null);
      return;
    }
    hoverEnterTimerRef.current = window.setTimeout(() => {
      setHoveredNodeStable(hoveredNodeRaw);
    }, HOVER_ENTER_DELAY_MS);
    return () => {
      if (hoverEnterTimerRef.current) {
        window.clearTimeout(hoverEnterTimerRef.current);
        hoverEnterTimerRef.current = null;
      }
    };
  }, [hoveredNodeRaw]);

  useEffect(() => () => {
    if (hoverSuppressTimerRef.current) window.clearTimeout(hoverSuppressTimerRef.current);
  }, []);

  // 選択解除（案C1）: Esc / パネルヘッダ✕ / キャンバス空白クリック / ルートノードクリックで共通利用。
  // アクティブタブは変更しない
  const handleDeselect = useCallback(() => {
    setSelectedBlock(null);
    pushSelTabUrl(null, activeTab);
  }, [activeTab]);

  // ノードクリック: 選択のみを変更する（案C1）。アクティブタブは動かさない。
  // 同一ノードの再クリックはトグル解除せず選択を維持する
  // 図中ノード（フロー図バー/ブロック図カード）クリック（Phase 4）。
  // 選択すると同時に支出先タブへ切り替え、そのブロックの支出先内訳（深掘り）を即表示する。
  // ブロックインスペクター（左パネル上部）＋支出先タブ内訳で「ノードのインスペクター」を構成する。
  const handleNodeClick = useCallback((node: BlockNode) => {
    setSelectedBlock(node);
    setActiveTab('recipients');
    pushSelTabUrl(node.blockId, 'recipients');
  }, []);

  // 間接経費ノード（支出先を持たない終端）クリック: ブロック選択を解除し、間接経費タブへ切り替える
  const handleIndirectClick = useCallback(() => {
    setSelectedBlock(null);
    setActiveTab('indirect-cost');
    pushSelTabUrl(null, 'indirect-cost');
  }, []);

  // フロー一覧/ブロック一覧の行から選択した場合は選択のみを変更する（タブは動かさない）
  const handleSelectFromList = useCallback((node: BlockNode) => {
    setSelectedBlock(node);
    pushSelTabUrl(node.blockId, activeTab);
  }, [activeTab]);

  // Esc キーで選択解除（input/textarea/select フォーカス中は無視。サンキーの作法に合わせる）
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      const el = document.activeElement as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
      handleDeselect();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleDeselect]);

  // ズーム/パン
  const [transform, setTransform] = useState({ x: 0, y: 0, scale: 1 });
  const [baseZoom, setBaseZoom] = useState(1);
  // フロー図の横スケール（フィット時に可視幅へ4列）。resetViewport / URL復元時に可視幅から算出して保持。
  // 拡大・縮小は transform.scale が縦横一様に担う（ix/iw で baseZoom を基準にする）。
  const [horizontalScale, setHorizontalScale] = useState(1);
  const [isEditingZoom, setIsEditingZoom] = useState(false);
  const [zoomInputValue, setZoomInputValue] = useState('');
  // スクロールモード: 'zoom' = 素のスクロールでズーム（既定）/ 'pan' = 素のスクロールで移動、
  // Ctrl/Cmd+スクロールでズーム（/sankey-svg と同じトグル）
  const [scrollMode, setScrollMode] = useState<'zoom' | 'pan'>('zoom');
  const svgRef = useRef<SVGSVGElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const isPanning = useRef(false);
  const panStart = useRef({ x: 0, y: 0 });
  const bgMouseDownPosRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setSelectedBlock(null);
    setActiveTab('flow');
    setHoveredNodeRaw(null);
    setProjectDetail(null);
    setOrgChain([]);
    setContractEntries(null);
    setPrevGraph(undefined);
    // 契約方式: 突き合わせできた行（m あり）だけを ContractMethodEntry の形にする。失敗しても図は出す
    fetch(`/api/quality-scores/recipients?pid=${projectId}&year=${year}`, { signal: controller.signal })
      .then(r => (r.ok ? r.json() : []))
      .then((rows: Array<{ b: string; n: string; cn: string; a2: number | null; m?: ContractMethodCode; mt?: string; ap?: number; br?: number }>) => {
        if (controller.signal.aborted) return;
        setContractEntries(rows.filter(r => r.m).map(r => ({ b: r.b, n: r.n, cn: r.cn, a: r.a2, m: r.m!, ...(r.mt ? { mt: r.mt } : {}), ...(r.ap !== undefined ? { ap: r.ap } : {}), ...(r.br !== undefined ? { br: r.br } : {}) })));
      })
      .catch(() => { if (!controller.signal.aborted) setContractEntries([]); });
    // 前年度の同じ事業（年度比較）。前年のシートがあるときだけ引く
    if ((RS_SHEET_YEARS as readonly number[]).includes(year - 1)) {
      fetch(`/api/subcontracts/${projectId}?year=${year - 1}`, { signal: controller.signal })
        .then(r => (r.ok ? r.json() : null))
        .then((data: SubcontractGraph | null) => { if (!controller.signal.aborted) setPrevGraph(data); })
        .catch(() => { if (!controller.signal.aborted) setPrevGraph(null); });
    } else {
      setPrevGraph(null);
    }
    fetch(`/api/subcontracts/${projectId}?year=${year}`, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data: SubcontractGraph) => {
        if (controller.signal.aborted) return;
        setGraph(data);
        // 主語は「事業」。ブロック選択はユーザーの明示クリックを起点とする。
        // ただしマウント時にURLへ sel/tab があれば復元する（存在しないblockIdは無視）。
        // この復元は最初の読み込みでのみ行い、以降の年度/事業切替では適用しない
        if (!selRestoredRef.current) {
          selRestoredRef.current = true;
          const restore = initialUrlStateRef.current;
          const restoredBlock = restore?.sel ? data.blocks.find((b) => b.blockId === restore.sel) ?? null : null;
          setSelectedBlock(restoredBlock);
          // 案C1: タブは URL の tab（=最後にユーザーが選んだタブ）をそのまま復元する。
          // tab 省略時は既定の 'flow'（selがあっても recipients へ自動遷移しない）
          setActiveTab(restore?.tab ?? 'flow');
          setViewModeState(restore?.view ?? 'ribbon');
        } else {
          setSelectedBlock(null);
        }
        setLoading(false);
      })
      .catch((e: Error) => {
        if (e.name === 'AbortError') return;
        setError(e.message);
        setLoading(false);
      });
    return () => controller.abort();
  }, [projectId, year]);

  useEffect(() => {
    if (!graph) return;
    const controller = new AbortController();
    fetch(`/api/project-details/${projectId}?year=${year}`, { signal: controller.signal })
      .then((r) => r.ok ? r.json() : null)
      .then((data: ProjectDetail | null) => {
        if (controller.signal.aborted) return;
        setProjectDetail(data);
      })
      .catch((e: Error) => {
        if (e.name === 'AbortError') return;
        setProjectDetail(null);
      });
    return () => controller.abort();
  }, [graph, projectId, year]);

  useEffect(() => {
    if (!graph) return;
    setPolicyView(undefined);   // 事業/年度切替時は fetch中（非表示）に戻す
    setPolicyError(null);
    const controller = new AbortController();
    // 組織階層は品質スコアの1事業分から取る（従来は全件 9MB を落としていた）
    fetch(`/api/quality-scores/${projectId}?${qualityYearQuery(year)}&full=1`, { signal: controller.signal })
      .then((r) => r.ok ? r.json() : null)
      .then((data: { score?: ProjectQualityOrg } | null) => {
        if (controller.signal.aborted) return;
        const item = data?.score;
        setOrgChain(item
          ? [item.bureau, item.division, item.section, item.office, item.team, item.unit]
              .map((v) => v?.trim() ?? '')
              .filter(Boolean)
          : []);
      })
      .catch((e: Error) => { if (e.name !== 'AbortError') setOrgChain([]); });
    // 政策評価は母集団依存のためサーバ側で全件計算した結果を1事業だけ引く
    fetch(`/api/policy-summary?${qualityYearQuery(year)}&pid=${projectId}`, { signal: controller.signal })
      .then((r) => {
        if (r.ok) return r.json();
        // 404 =「その事業の評価が無い」＝確定。それ以外は失敗として表示する
        if (r.status === 404) return null;
        throw new Error(String(r.status));
      })
      .then((data: { evaluation?: PolicyEvaluation } | null) => {
        if (controller.signal.aborted) return;
        const e = data?.evaluation;
        // パネル幅を広げたので、サンキー図の事業パネルと同じく 5 軸すべてを出す
        setPolicyView(e ? {
          overall: e.overallScore,
          designClarity: e.designClarityScore,
          evidence: e.evidenceScore,
          transparency: e.executionTransparency,
          proportionality: e.proportionalityScore,
          necessity: e.necessityScore,
          recommendation: e.recommendation,
          improvementAction: e.improvementAction,
          categoryLabel: e.policyCategoryLabel,
        } : null);
      })
      .catch((err: Error) => {
        if (err.name === 'AbortError') return;
        setPolicyError(err.message || '取得失敗');
        setPolicyView(null);
      });
    return () => controller.abort();
  }, [graph, projectId, year]);

  const handleWheel = useCallback((e: WheelEvent) => {
    e.preventDefault();
    beginHoverSuppressCooldown();

    const doZoom = (dy: number, clientX: number, clientY: number) => {
      setTransform((prev) => {
        const factor = dy > 0 ? 0.9 : 1.1;
        const minZoom = Math.max(ZOOM_MIN_ABS, baseZoom * ZOOM_MIN_MULTIPLIER);
        const maxZoom = Math.min(ZOOM_MAX_ABS, baseZoom * ZOOM_MAX_MULTIPLIER);
        const newScale = Math.max(minZoom, Math.min(maxZoom, prev.scale * factor));
        const rect = svgRef.current?.getBoundingClientRect();
        if (!rect) return { ...prev, scale: newScale };
        const cy = clientY - rect.top;
        const cx = clientX - rect.left;
        // フロー図・ブロック図とも縦横一様に拡大するので、横も縦もカーソル位置を固定して拡大する
        return {
          scale: newScale,
          x: cx - (cx - prev.x) * (newScale / prev.scale),
          y: cy - (cy - prev.y) * (newScale / prev.scale),
        };
      });
    };

    if (scrollMode === 'zoom') {
      doZoom(e.deltaY, e.clientX, e.clientY);
    } else {
      // 移動モード: Ctrl/Cmd+スクロール = ズーム、それ以外 = パン
      if (e.ctrlKey || e.metaKey) {
        doZoom(e.deltaY, e.clientX, e.clientY);
      } else {
        const speed = 1.2;
        setTransform((prev) => ({ ...prev, x: prev.x - e.deltaX * speed, y: prev.y - e.deltaY * speed }));
      }
    }
  }, [beginHoverSuppressCooldown, baseZoom, scrollMode]);

  useEffect(() => {
    if (!graph) return; // SVGがレンダリングされるまで待つ
    const el = svgRef.current;
    if (!el) return;
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [handleWheel, graph]);

  useEffect(() => {
    if (!graph) return;
    const title = `再委託 ${graph.projectName}`;
    const path = window.location.pathname;
    document.title = title;
    // 初回表示では親レイアウトの metadata が後から同じ title を一覧名に戻す場合がある。
    // この要素だけを監視し、ページを離れた後は遷移先のタイトルに触れない。
    const element = document.querySelector('head > title, body > title');
    if (!element) return;
    const observer = new MutationObserver(() => {
      if (window.location.pathname === path && element.textContent !== title) element.textContent = title;
    });
    observer.observe(element, { characterData: true, childList: true, subtree: true });
    return () => observer.disconnect();
  }, [graph]);

  // Hooks はすべて early return より前に呼ぶ必要がある
  const fallbackOrgChain = useMemo(() => {
    const bureau = projectDetail?.bureau?.trim();
    return bureau ? [bureau] : [];
  }, [projectDetail]);
  const visibleOrgChain = orgChain.length > 0 ? orgChain : fallbackOrgChain;

  const layout = useMemo(() => graph ? computeSubcontractLayout(graph) : null, [graph]);
  // B案（フロー図）のレイアウト。A案とは独立に計算するが computeDepths/mergeParallelFlows は共通利用
  const ribbonLayout = useMemo(() => graph ? computeSubcontractRibbonLayout(graph) : null, [graph]);
  const budgetBasis = useMemo(() => graph ? describeBudgetBasis((graph as SubcontractGraphWithBudget).budgetBreakdown, graph.budget) : null, [graph]);
  // 間接経費の集計。フロー図（終端ノードのツールチップ）と側パネルで同じ値を使い、
  // マウス移動によるツールチップ再描画のたびに再計算されないよう memo 化する
  const indirectSummary = useMemo(() => summarizeOffFlowIndirectCosts(graph?.indirectCosts), [graph]);
  // エッジ太さスケールの基準（このグラフ内の最大ブロック金額）
  const maxBlockAmount = useMemo(
    () => layout ? Math.max(0, ...layout.blocks.map((b) => b.totalAmount)) : 0,
    [layout],
  );
  // ズーム/パンのフィット計算に使う「現在のビューのコンテンツサイズ」（参照安定化のため useMemo で保持）
  const activeContentSize = useMemo(() => {
    if (viewMode === 'ribbon') return ribbonLayout ? { w: ribbonLayout.svgWidth, h: ribbonLayout.svgHeight } : null;
    return layout ? { w: layout.svgWidth, h: layout.svgHeight } : null;
  }, [viewMode, layout, ribbonLayout]);

  const applyZoom = useCallback((factor: number) => {
    setTransform((prev) => {
      const minZoom = Math.max(ZOOM_MIN_ABS, baseZoom * ZOOM_MIN_MULTIPLIER);
      const maxZoom = Math.min(ZOOM_MAX_ABS, baseZoom * ZOOM_MAX_MULTIPLIER);
      const newScale = Math.max(minZoom, Math.min(maxZoom, prev.scale * factor));
      const container = containerRef.current;
      if (!container) return { ...prev, scale: newScale };
      const cy = container.clientHeight / 2;
      // サイドパネルは container に重なるオーバーレイなので、パネルを除いた「見えている領域」の中央を固定する（resetViewport と同じ差し引き）
      const reserveLeft = !sidePanel.collapsed && !isNarrow ? sidePanel.effectiveWidth : 0;
      const cx = reserveLeft + (container.clientWidth - reserveLeft) / 2;
      // 縦横一様の拡大なので、横も縦も表示領域の中央を固定する
      return {
        scale: newScale,
        x: cx - (cx - prev.x) * (newScale / prev.scale),
        y: cy - (cy - prev.y) * (newScale / prev.scale),
      };
    });
  }, [baseZoom, sidePanel.collapsed, sidePanel.effectiveWidth, isNarrow]);

  const resetViewport = useCallback(() => {
    const container = containerRef.current;
    if (!container || !activeContentSize) return;
    // サイドパネルは position:fixed のオーバーレイで flex レイアウトの外にあるため、
    // container.clientWidth はパネルを含む全幅になる。フィット計算はパネル（左）が開いている
    // 幅を差し引いた「実際に見える領域」を基準にしないと、コンテンツの端（ルートカード等）が
    // パネルの下に隠れてしまう
    // スマホ幅ではパネルがボトムシートになり横幅を取らない
    const reserveLeft = !sidePanel.collapsed && !isNarrow ? sidePanel.effectiveWidth : 0;
    const cW = Math.max(100, container.clientWidth - reserveLeft);
    const cH = container.clientHeight;
    if (viewMode === 'ribbon') {
      // 横はフィット時に「可視幅に4列」となる横スケール、縦は高さフィットで baseZoom を決める。
      // pan.x は可視領域左端に左寄せ（予算・執行列が左端）。横フィットはしない（5列以上はオーバーフロー）。
      const { horizontalScale: hScale, baseZoom: fitZoomV } = computeRibbonFit(cW, cH, activeContentSize.h);
      setHorizontalScale(hScale);
      setBaseZoom(fitZoomV);
      setTransform({
        x: reserveLeft,
        y: RIBBON_FIT_TOP_RESERVE + (Math.max(100, cH - RIBBON_FIT_TOP_RESERVE) - activeContentSize.h * fitZoomV) / 2,
        scale: fitZoomV,
      });
      return;
    }
    // ブロック図（別経路）は従来どおり一様フィット。
    const fitZoom = Math.max(0.05, Math.min(10, Math.min(cW / activeContentSize.w, cH / activeContentSize.h) * 0.9));
    setHorizontalScale(1);
    setBaseZoom(fitZoom);
    setTransform({
      x: reserveLeft + (cW - activeContentSize.w * fitZoom) / 2,
      y: (cH - activeContentSize.h * fitZoom) / 2,
      scale: fitZoom,
    });
  }, [activeContentSize, sidePanel.collapsed, sidePanel.effectiveWidth, viewMode, isNarrow]);

  // グラフ読み込み後に全体表示。ただし最初の1回はURLにz/tx/tyがあればそれを優先復元する
  useEffect(() => {
    if (!activeContentSize) return;
    const container = containerRef.current;
    if (!viewportRestoredRef.current) {
      viewportRestoredRef.current = true;
      const restore = initialUrlStateRef.current;
      if (container && restore?.zoom !== undefined && restore.tx !== undefined && restore.ty !== undefined) {
        const cW = container.clientWidth;
        const cH = container.clientHeight;
        suppressViewportWriteRef.current = true;
        if (viewMode === 'ribbon') {
          // 横スケールは可視幅から再算出（URLには保存しない）。縦の baseZoom は高さフィット基準。
          const fit = computeRibbonFit(cW, cH, activeContentSize.h);
          setHorizontalScale(fit.horizontalScale);
          setBaseZoom(fit.baseZoom);
        } else {
          setHorizontalScale(1);
          setBaseZoom(Math.max(0.05, Math.min(10, Math.min(cW / activeContentSize.w, cH / activeContentSize.h) * 0.9)));
        }
        setTransform({ x: restore.tx, y: restore.ty, scale: restore.zoom });
        return;
      }
    }
    suppressViewportWriteRef.current = true;
    resetViewport();
  }, [activeContentSize]); // eslint-disable-line react-hooks/exhaustive-deps

  // ズーム/パンのURL同期。手動操作（ホイール/ボタン/ドラッグ）による変化のみ書き込む
  // （resetViewport起因の自動フィットは suppressViewportWriteRef で抑制）。history.replaceState、debounce後に反映
  useEffect(() => {
    if (!activeContentSize) return;
    if (suppressViewportWriteRef.current) { suppressViewportWriteRef.current = false; return; }
    const timer = window.setTimeout(() => {
      const p = new URLSearchParams(window.location.search);
      p.set('z', transform.scale.toFixed(2));
      p.set('tx', String(Math.round(transform.x)));
      p.set('ty', String(Math.round(transform.y)));
      const qs = p.toString();
      window.history.replaceState(null, '', qs ? `?${qs}` : window.location.pathname);
    }, 500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- activeContentSize intentionally excluded; only transform changes should retrigger this write
  }, [transform.scale, transform.x, transform.y]);

  // ブラウザバック/フォワードで sel/tab を復元する（同一ページ内の履歴移動。z/tx/tyも併せて反映）
  useEffect(() => {
    function onPopState() {
      const s = parseDetailUrlState(new URLSearchParams(window.location.search));
      if (s.sel) {
        const found = graph?.blocks.find((b) => b.blockId === s.sel) ?? null;
        setSelectedBlock(found);
      } else {
        setSelectedBlock(null);
      }
      setActiveTab(s.tab ?? 'flow');
      setViewModeState(s.view ?? 'ribbon');
      if (s.zoom !== undefined && s.tx !== undefined && s.ty !== undefined) {
        suppressViewportWriteRef.current = true;
        setTransform({ x: s.tx, y: s.ty, scale: s.zoom });
      }
    }
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [graph]);

  function onMouseDown(e: React.MouseEvent) {
    if (e.button !== 0) return;
    isPanning.current = true;
    panStart.current = { x: e.clientX - transform.x, y: e.clientY - transform.y };
    bgMouseDownPosRef.current = { x: e.clientX, y: e.clientY };
  }
  function onMouseMove(e: React.MouseEvent) {
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect) setMousePos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    if (!isPanning.current) return;
    beginHoverSuppressCooldown();
    setTransform((prev) => ({ ...prev, x: e.clientX - panStart.current.x, y: e.clientY - panStart.current.y }));
  }
  function onMouseUp() {
    if (isPanning.current) beginHoverSuppressCooldown();
    isPanning.current = false;
  }
  // キャンバス空白部のクリックで選択解除（案C1）。ノード上のクリックは e.target !== e.currentTarget で除外し、
  // パン操作（mousedown→mouseupの間に動いたドラッグ）はしきい値を超えた移動量で除外する
  const BACKGROUND_CLICK_DRAG_THRESHOLD_PX = 4;
  function onSvgBackgroundClick(e: React.MouseEvent<SVGSVGElement>) {
    if (e.target !== e.currentTarget) return;
    const start = bgMouseDownPosRef.current;
    if (start) {
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (Math.hypot(dx, dy) > BACKGROUND_CLICK_DRAG_THRESHOLD_PX) return;
    }
    handleDeselect();
  }

  if (loading) {
    return (
      <LoadingSpinner fullscreen />
    );
  }

  if (error || !graph) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background">
        <p className="text-destructive">エラー: {error ?? 'データなし'}</p>
        <Link href={listHref ?? '/subcontracts'} className="text-sm text-primary underline-offset-4 hover:text-primary-accent hover:underline">← 一覧に戻る</Link>
      </div>
    );
  }

  // ここに到達した時点で graph は必ず非 null
  const safeLayout = layout!;
  const safeRibbonLayout = ribbonLayout!;
  // ラベルが次列のバーへ食い込まないよう、列ごとに clipPath でラベル領域を切り取る
  // （sankey の clip-col-* と同じ流儀）。最終列だけはラベルが右マージンへ自由に伸びてよい
  const ribbonMaxDepth = safeRibbonLayout.bars.length > 0 ? Math.max(...safeRibbonLayout.bars.map((b) => b.depth)) : 0;
  // 予算・執行ノード列がある場合のみ、事業(depth0相当)以降を1列右へずらす。
  // 予算データが無い事業ではオフセットせず、レイアウト側 CONTENT_BASE_X と整合させる。
  const ribbonHasBudgetCol = safeRibbonLayout.root.budgetH != null;
  const ribbonColX = (depth: number) => RIBBON_MARGIN.left + (depth + (ribbonHasBudgetCol ? 1 : 0)) * (RIBBON_COL_W + RIBBON_COL_GAP);
  // フロー図ラベルはメイン流儀で画面上ほぼ一定サイズにする。scaled <g> 内なので
  // fontSize を transform.scale で割って群のスケールを打ち消し、getZoomLabelScale で
  // baseZoom 超のズームイン時に最大 ZOOM_FONT_MAX_RATIO 倍まで拡大する。
  const ribbonZoomLabelScale = getZoomLabelScale(transform.scale, baseZoom);
  const ribbonLabelFont = (px: number) => scaleFont(px) * ribbonZoomLabelScale / transform.scale;
  // 横の座標変換。フィット時（transform.scale = baseZoom）に「可視幅に4列」となる横スケールを掛け、baseZoom で割る。
  // 群の scale(transform.scale) がそのまま横にも効くので、拡大・縮小は縦横一様になる（統合ビューのサンキー図と同じ）。
  // 以前は transform.scale で割って横位置を zoom 不変にしていたが、拡大しても列幅が変わらず、
  // 文字だけ大きくなってラベルが省略されていた。
  const ix = (x: number) => (x * horizontalScale) / baseZoom;
  const iw = (w: number) => (w * horizontalScale) / baseZoom;
  // ラベル衝突回避（メインの nodeShiftInfo 相当）。列ごとに「最小ラベルスロット高」を確保し、
  // 高さがそれに満たない少額ノードは下方向へ余白を足して（cumShift）ラベルの重なりを防ぐ。
  // ノード自身は拡張スロットの中央（topShift）に置く。zoom連動：拡大でノードが十分高くなれば
  // スロット拡張は不要になり、縮小時ほど余白が増える（＝ズームでノード縦間隔が変化する）。
  const ribbonLabelSlotPx = scaleFont(RIBBON_LABEL_SLOT_PX_BASE) * ribbonZoomLabelScale;
  const ribbonColShifts = (items: { y: number; h: number }[]): number[] => {
    // items は y昇順である前提。返す値は各ノードに足す縦シフト（cumShift + topShift）。
    const out: number[] = [];
    let cum = 0;
    for (const it of items) {
      const slotExtra = it.h * transform.scale < ribbonLabelSlotPx
        ? Math.max(0, ribbonLabelSlotPx / transform.scale - it.h)
        : 0;
      out.push(cum + slotExtra / 2);
      cum += slotExtra;
    }
    return out;
  };
  // ブロックバー: 深度（＝視覚的な列）ごとに y昇順で衝突回避シフトを算出
  const ribbonBarShift = new Map<string, number>();
  {
    // 間接経費ノード（深度1列の最下段）も同じ列の衝突回避に含める。含めないと、
    // 少額ブロックの下方シフト分だけ終端ノードと重なる
    type ShiftItem = { key: string; depth: number; y: number; h: number };
    const items: ShiftItem[] = safeRibbonLayout.bars.map((b) => ({ key: b.blockId, depth: b.depth, y: b.y, h: b.h }));
    const iNode = safeRibbonLayout.indirectNode;
    if (iNode) items.push({ key: iNode.key, depth: 1, y: iNode.y, h: iNode.h });
    const byDepth = new Map<number, ShiftItem[]>();
    for (const item of items) {
      const arr = byDepth.get(item.depth);
      if (arr) arr.push(item); else byDepth.set(item.depth, [item]);
    }
    for (const group of byDepth.values()) {
      const sorted = [...group].sort((a, b) => a.y - b.y);
      const shifts = ribbonColShifts(sorted.map((b) => ({ y: b.y, h: b.h })));
      sorted.forEach((b, i) => ribbonBarShift.set(b.key, shifts[i]));
    }
  }
  const ribbonIndirectShift = safeRibbonLayout.indirectNode
    ? ribbonBarShift.get(safeRibbonLayout.indirectNode.key) ?? 0
    : 0;
  // 予算・執行列（上から積まれているので配列順＝y昇順）
  const ribbonBudgetShifts = ribbonColShifts(safeRibbonLayout.budgetItems.map((b) => ({ y: b.y, h: b.h })));
  // フロー端点用: ブロックID→シフト（root=null はシフト0）
  const ribbonShiftOf = (blockId: string | null): number => (blockId === null ? 0 : ribbonBarShift.get(blockId) ?? 0);
  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background">
      <AppHeader fiscalYear={fiscalYear(year)} current="/subcontracts">
        <SubcontractsHelp />
        <YearSelect labelForYear={fiscalYearLabel}
          value={String(year)}
          onChange={(y) => router.push(rsViewUrl(`/subcontracts/${projectId}`, y))}
          years={RS_SHEET_YEARS}
        />
      </AppHeader>
      <div className="flex min-h-0 flex-1 overflow-hidden">
      {/* SVGキャンバス（ページ背景の warm gray の上に描く。ノード・リンク色は意味色のまま） */}
      <div
        ref={containerRef}
        className="relative min-w-0 flex-1 overflow-hidden bg-background"
      >
        {/* 一覧へ戻る — 左上（サイドパネルが左表示のときは退避） */}
        <div style={{ position: 'absolute', top: 12, left: leftFloatOffset, zIndex: 15, transition: sidePanel.isResizing ? 'none' : 'left 0.2s ease' }}>
          <Button asChild variant="outline" size="sm" className="border-mirai-border text-[13px] font-medium">
            <Link href={listHref ?? rsViewUrl('/subcontracts', year)}>
              ← 一覧
            </Link>
          </Button>
        </div>

        {/* 表示切り替え — 上部中央（フロー図=既定 / ブロック図）。セグメント型トグル */}
        <div
          data-pan-disabled="true"
          role="group"
          aria-label="表示切り替え"
          className="flex overflow-hidden rounded-full border border-mirai-border bg-card shadow-xs"
          style={{ position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)', zIndex: 15 }}
        >
          {([
            ['ribbon', 'フロー図'],
            ['block', 'ブロック図'],
          ] as const).map(([mode, label]) => (
            <Button
              key={mode}
              variant="ghost"
              size="sm"
              aria-pressed={viewMode === mode}
              onClick={() => setViewMode(mode)}
              title={mode === 'block' ? '縦ブロック図' : 'サンキー風横フロー（既定）'}
              className={cn(
                'rounded-none px-3 text-xs',
                viewMode === mode
                  ? 'bg-primary/10 font-bold text-primary-accent hover:bg-primary/10 hover:text-primary-accent'
                  : 'font-medium text-mirai-text-subtle hover:bg-mirai-surface hover:text-mirai-text',
              )}
            >
              {label}
            </Button>
          ))}
        </div>

        <svg
          ref={svgRef}
          width="100%"
          height="100%"
          style={{ cursor: isPanning.current ? 'grabbing' : 'grab', display: 'block' }}
          onMouseDown={onMouseDown}
          onMouseMove={onMouseMove}
          onMouseUp={onMouseUp}
          onMouseLeave={onMouseUp}
          onClick={onSvgBackgroundClick}
        >
          <g transform={`translate(${transform.x},${transform.y}) scale(${transform.scale})`}>
          {viewMode === 'block' && (
          <>
            {/* 順方向エッジ */}
            {safeLayout.edges.filter(e => !e.isBackEdge).map((edge, i) => {
              const target = safeLayout.blocks.find((b) => b.blockId === edge.targetBlock);
              const amountLabel = target && target.totalAmount > 0 ? formatYen(target.totalAmount) : null;
              const edgeStyle = flowEdgeStyle(edge.origin);
              const edgeColor = edgeStyle.stroke;
              // 線幅は金額（対象ブロックの totalAmount）に応じてスケール（平方根スケール 2〜10px）
              const edgeWidth = target ? edgeWidthForAmount(target.totalAmount, maxBlockAmount) : edgeStyle.width;
              const labelX = (edge.x1 + edge.x2) / 2;
              const labelY = (edge.y1 + edge.y2) / 2 - 8;
              const labelW = 140;
              const labelH = amountLabel && edge.note ? 30 : 18;
              return (
                <g key={`fwd-${i}`}>
                  <path
                    d={verticalBezierPath(edge.x1, edge.y1, edge.x2, edge.y2)}
                    fill="none"
                    stroke={edgeColor}
                    strokeWidth={edgeWidth}
                    strokeDasharray={edgeStyle.dasharray}
                    strokeLinecap="round"
                  />
                  {(amountLabel || edge.note) && (
                    <foreignObject
                      x={labelX - labelW / 2}
                      y={labelY - labelH / 2}
                      width={labelW}
                      height={labelH}
                      style={{ pointerEvents: 'none' }}
                    >
                      <div style={{
                        width: labelW,
                        height: labelH,
                        boxSizing: 'border-box',
                        background: 'rgba(255,255,255,0.88)',
                        border: '1px solid rgba(148,163,184,0.5)',
                        borderRadius: 8,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '1px 6px',
                        fontFamily: 'inherit',
                      }}>
                        {amountLabel && (
                          <div style={{ fontSize: scaleFont(9), fontWeight: 700, color: 'var(--mirai-text-secondary)', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {amountLabel}
                          </div>
                        )}
                        {edge.note && (
                          <div style={{ fontSize: scaleFont(8), fontWeight: 600, color: 'var(--mirai-text-muted)', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {edge.note}
                          </div>
                        )}
                      </div>
                    </foreignObject>
                  )}
                </g>
              );
            })}

            {/* バックエッジ（循環・参照フロー） */}
            {safeLayout.edges.filter(e => e.isBackEdge).map((edge, i) => (
              <g key={`back-${i}`}>
                <path
                  d={edge.isSelfLoop
                    ? selfLoopPath(edge.x1, edge.y1)
                    : backEdgePath(edge.x1, edge.y1, edge.x2, edge.y2)}
                  fill="none"
                  stroke={COLOR_BACK_EDGE}
                  strokeWidth={1.5}
                  strokeDasharray="5 3"
                />
              </g>
            ))}

            {/* 事業コンテキストノード */}
            <g
              onClick={handleDeselect}
              onMouseEnter={() => setHoveredNodeRaw({ kind: 'root' })}
              onMouseLeave={() => setHoveredNodeRaw(null)}
              style={{ cursor: 'pointer' }}
            >
              <rect
                x={safeLayout.root.x}
                y={safeLayout.root.y}
                width={safeLayout.root.w}
                height={safeLayout.root.h}
                rx={CARD_RADIUS}
                fill="transparent"
                style={{ pointerEvents: 'all' }}
              />
              <path
                d={roundedTopPath(
                  safeLayout.root.x,
                  safeLayout.root.y,
                  safeLayout.root.w,
                  56,
                  CARD_RADIUS,
                )}
                fill={COLOR_ROOT}
                stroke={COLOR_ROOT}
                strokeWidth={CARD_BORDER_W}
                vectorEffect="non-scaling-stroke"
                style={{ pointerEvents: 'none' }}
              />
              <path
                d={roundedBottomPath(
                  safeLayout.root.x,
                  safeLayout.root.y + 56,
                  safeLayout.root.w,
                  safeLayout.root.h - 56,
                  CARD_RADIUS,
                )}
                fill={COLOR_CONTEXT_BODY}
                stroke={COLOR_ROOT}
                strokeWidth={CARD_BORDER_W}
                vectorEffect="non-scaling-stroke"
                style={{ pointerEvents: 'none' }}
              />
              <foreignObject
                x={safeLayout.root.x + 14}
                y={safeLayout.root.y + 6}
                width={safeLayout.root.w - 28}
                height={44}
                style={{ pointerEvents: 'none' }}
              >
                <div style={{ fontFamily: 'inherit', userSelect: 'none' }}>
                  <div style={{ fontSize: scaleFont(9), fontWeight: 700, color: 'rgba(255,255,255,0.78)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    事業 / PID {graph.projectId}
                  </div>
                  <div style={{ fontSize: scaleFont(11), fontWeight: 700, color: 'var(--card)', lineHeight: `${scaleFont(13)}px`, marginTop: 3, ...CLAMP_2_LINES }}>
                    {graph.projectName}
                  </div>
                </div>
              </foreignObject>
              <foreignObject
                x={safeLayout.root.x + 14}
                y={safeLayout.root.y + 60}
                width={safeLayout.root.w - 28}
                height={44}
                style={{ pointerEvents: 'none' }}
              >
                <div style={{ fontFamily: 'inherit', fontSize: scaleFont(9), userSelect: 'none' }}>
                  <div style={{ display: 'flex', gap: 4, alignItems: 'baseline' }}>
                    <span style={{ fontWeight: 700, color: COLOR_CONTEXT_BODY_SUBTLE, flexShrink: 0, width: 48 }}>府省庁</span>
                    <span style={{ fontWeight: 700, fontSize: scaleFont(10), color: COLOR_CONTEXT_BODY_TEXT, minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {graph.ministry}
                    </span>
                  </div>
                  {visibleOrgChain.length > 0 && (
                    <div style={{ display: 'flex', gap: 4, alignItems: 'baseline', marginTop: 4 }}>
                      <span style={{ fontWeight: 700, color: COLOR_CONTEXT_BODY_SUBTLE, flexShrink: 0, width: 48 }}>担当組織</span>
                      <span style={{ fontWeight: 600, color: COLOR_CONTEXT_BODY_TEXT, minWidth: 0, flex: 1, lineHeight: `${scaleFont(11)}px`, ...CLAMP_2_LINES }}>
                        {visibleOrgChain.map((v, i) => `${ORG_LEVEL_LABELS[i] ?? '組織'}:${v}`).join(' / ')}
                      </span>
                    </div>
                  )}
                </div>
              </foreignObject>
              <text
                x={safeLayout.root.x + safeLayout.root.w - 14}
                y={safeLayout.root.y + safeLayout.root.h - 24}
                textAnchor="end"
                fontSize={scaleFont(9)}
                fontWeight={700}
                fill={COLOR_CONTEXT_BODY_SUBTLE}
                style={{ userSelect: 'none' }}
              >
                <tspan x={safeLayout.root.x + safeLayout.root.w - 14}>{budgetBasis?.differs ? '予算現額' : '予算'} {amountLabel(graph, 'budget')}</tspan>
                <tspan x={safeLayout.root.x + safeLayout.root.w - 14} dy={scaleFont(12)}>執行 {amountLabel(graph, 'execution')}</tspan>
              </text>
            </g>

            {/* ブロックノード（縦型カードフロー） */}
            {safeLayout.blocks.map((lb) => {
              const isSelected = selectedBlock?.blockId === lb.blockId;
              const isHovered = hoveredBlockId === lb.blockId;
              const palette = originPalette(lb.originKind);
              const nodeColor = palette.header;
              // カード本体は白背景（意味色はヘッダ帯・ボーダーで表現。メイン画面のフラットな作法に統一）
              const bodyFill = 'var(--card)';
              const bodyTextColor = palette.bodyText;
              const bodySubtleTextColor = palette.bodySubtle;
              const recipients = lb.node.recipients;
              const topRecipients = sortRecipients(recipients, 'amount-desc').slice(0, 3);
              const selectedStroke = palette.selectedStroke;
              const headerKindLabel = lb.originKind === 'subcontract' ? blockTagLabel(kindByBlockMain, lb.blockId, lb.originKind) : palette.badgeText;
              // ボディ枠: 既定は控えめなグレー、ホバーでアクセント色、選択時は強調色
              const bodyBorderColor = isSelected ? selectedStroke : (isHovered ? nodeColor : CARD_BORDER_NEUTRAL);

              return (
                <g
                  key={lb.blockId}
                  onClick={() => handleNodeClick(lb.node)}
                  onMouseEnter={() => { setHoveredNodeRaw({ kind: 'block', block: lb.node }); setHoveredBlockId(lb.blockId); }}
                  onMouseLeave={() => { setHoveredNodeRaw(null); setHoveredBlockId(null); }}
                  style={{ cursor: 'pointer', filter: CARD_SHADOW }}
                >
                  {isSelected && (
                    <rect
                      x={lb.x - 3}
                      y={lb.y - 3}
                      width={lb.w + 6}
                      height={lb.h + 6}
                      rx={CARD_RADIUS + 3}
                      fill="none"
                      stroke={CARD_SELECTED_RING}
                      strokeWidth={4}
                      style={{ pointerEvents: 'none' }}
                    />
                  )}
                  <rect
                    x={lb.x}
                    y={lb.y}
                    width={lb.w}
                    height={lb.h}
                    rx={CARD_RADIUS}
                    fill="transparent"
                    style={{ pointerEvents: 'all' }}
                  />

                  <path
                    d={roundedTopPath(
                      lb.x,
                      lb.y,
                      lb.w,
                      CARD_HEADER_H,
                      CARD_RADIUS,
                    )}
                    fill={nodeColor}
                    stroke={nodeColor}
                    strokeWidth={CARD_BORDER_W}
                    vectorEffect="non-scaling-stroke"
                    style={{ pointerEvents: 'none' }}
                  />
                  <path
                    d={roundedBottomPath(
                      lb.x,
                      lb.y + CARD_HEADER_H,
                      lb.w,
                      lb.h - CARD_HEADER_H,
                      CARD_RADIUS,
                    )}
                    fill={bodyFill}
                    stroke={bodyBorderColor}
                    strokeWidth={CARD_BORDER_W}
                    vectorEffect="non-scaling-stroke"
                    style={{ pointerEvents: 'none' }}
                  />

                  <foreignObject
                    x={lb.x + NODE_PAD}
                    y={lb.y + 4}
                    width={lb.w - NODE_PAD * 2}
                    height={CARD_HEADER_H - 6}
                    style={{ pointerEvents: 'none' }}
                  >
                    <div style={{ fontFamily: 'inherit', userSelect: 'none' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                        <div style={{ flex: 1, minWidth: 0, fontSize: scaleFont(12), fontWeight: 700, color: 'var(--card)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {lb.blockName}
                        </div>
                        <span style={{
                          flexShrink: 0,
                          fontSize: scaleFont(9),
                          fontWeight: 700,
                          color: 'var(--card)',
                          background: 'rgba(255,255,255,0.26)',
                          borderRadius: 999,
                          padding: '2px 7px',
                        }}>
                          {headerKindLabel}
                        </span>
                      </div>
                      <div style={{ fontSize: scaleFont(9), fontWeight: 600, color: 'rgba(255,255,255,0.78)', marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        ブロック {lb.blockId}{subcontractSources(graph, lb.blockId).length > 0 && ` ／ 委託元：${subcontractSources(graph, lb.blockId).join(" ／ ")}`}
                      </div>
                    </div>
                  </foreignObject>

                  <foreignObject
                    x={lb.x + NODE_PAD}
                    y={lb.y + CARD_HEADER_H + 4}
                    width={lb.w - NODE_PAD * 2}
                    height={lb.h - CARD_HEADER_H - 8}
                    style={{ pointerEvents: 'none' }}
                  >
                    <div style={{ fontFamily: 'inherit', userSelect: 'none' }}>
                      {lb.node.role && (
                        <div style={{ fontSize: scaleFont(9), fontWeight: 500, color: bodySubtleTextColor, marginBottom: 4, lineHeight: `${scaleFont(12)}px`, ...CLAMP_2_LINES }}>
                          {lb.node.role}
                        </div>
                      )}
                      <div style={{ fontSize: scaleFont(11), fontWeight: 700, color: bodyTextColor, fontVariantNumeric: 'tabular-nums', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {lb.isZeroAmount ? '金額内訳なし' : `${formatYen(lb.totalAmount)} / 支出先 ${recipients.length.toLocaleString()}件`}
                      </div>
                      {!lb.isZeroAmount && topRecipients.map((r, i) => (
                        <div
                          key={`${r.name}-${r.corporateNumber}-${i}`}
                          style={{ display: 'flex', gap: 4, alignItems: 'baseline', fontSize: scaleFont(9), color: bodyTextColor, marginTop: i === 0 ? 6 : 3 }}
                        >
                          <span style={{ fontWeight: 700, flexShrink: 0 }}>{i + 1}.</span>
                          <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {r.name || '（氏名なし）'}
                          </span>
                          <span style={{ fontWeight: 700, color: bodySubtleTextColor, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
                            {formatYen(r.amount)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </foreignObject>
                </g>
              );
            })}
          </>
          )}

          {viewMode === 'ribbon' && (
          <>
            {/* 列ラベルの clipPath（ラベルが次列のバーへ食い込むのを防ぐ。sankeyのclip-col-*と同じ流儀） */}
            <defs>
              {/* 事業ノードの 予算(緑)｜支出(オレンジ) ドッキング用グラデ（メインの proj-node-grad と同じ 44/56 分割） */}
              <linearGradient id="budget-exec-grad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor={SEMANTIC_PROJECT} />
                <stop offset="44%" stopColor={SEMANTIC_PROJECT} />
                <stop offset="56%" stopColor="#e07040" />
                <stop offset="100%" stopColor="#e07040" />
              </linearGradient>
              {Array.from({ length: ribbonMaxDepth }, (_, i) => i + 1).map((d) => (
                <clipPath id={`ribbon-clip-col-${d}`} key={d}>
                  <rect
                    x={ix(ribbonColX(d) + RIBBON_BAR_W)}
                    y={0}
                    width={iw(Math.max(0, ribbonColX(d + 1) - (ribbonColX(d) + RIBBON_BAR_W)))}
                    height={safeRibbonLayout.svgHeight}
                  />
                </clipPath>
              ))}
            </defs>

            {/* 列見出し（統合ビューと同じ SVG 内描画: 列名 12px/700 + 合計 11px を先頭ノードの上に）。
                縦位置は全列で共通の RIBBON_MARGIN.top 基準（再委託先2 など深い列も同じ高さ）。
                文字サイズはラベル同様 ribbonLabelFont で zoom を打ち消して画面上ほぼ一定にする */}
            {(() => {
              const L = safeRibbonLayout;
              type Col = { key: string; label: string; amountText: string; x: number };
              const cols: Col[] = [];
              if (L.budgetItems.length > 0) {
                // 実際に描画している予算内訳ノードの合計を見出しに出す（レイアウトの funnel と一致）
                const budgetTotal = L.budgetItems.reduce((sum, b) => sum + b.amount, 0);
                cols.push({ key: 'budget', label: budgetBasis?.differs ? `予算・執行（${budgetBasis.drawnLabel}）` : '予算・執行', amountText: formatYen(budgetTotal), x: L.budgetItems[0].x });
              }
              cols.push({
                key: 'root', label: '事業',
                amountText: L.root.budgetH != null
                  ? `${formatYen(L.root.budgetAmount ?? 0)} / ${amountLabel(graph, 'execution')}`
                  : amountLabel(graph, 'execution'),
                x: L.root.x,
              });
              // 深度1列は間接経費ノード（ブロックではない）を含めた合計を見出しに出す。
              // ブロックが1件も無く間接経費のみの事業でも列見出しを出す
              const depths = [...new Set([...L.bars.map((b) => b.depth), ...(L.indirectNode ? [1] : [])])].sort((a, b) => a - b);
              for (const d of depths) {
                const barsAtD = L.bars.filter((b) => b.depth === d);
                const indirectAtD = d === 1 ? L.indirectNode : null;
                if (barsAtD.length === 0 && !indirectAtD) continue;
                const total = barsAtD.reduce((sum, b) => sum + b.totalAmount, 0) + (indirectAtD?.amount ?? 0);
                const anchor = barsAtD[0] ?? indirectAtD!;
                cols.push({
                  key: `d${d}`,
                  label: d === 1 ? '支出先' : d === 2 ? '再委託先' : `再委託先${d - 1}`,
                  amountText: formatYen(total),
                  x: anchor.x,
                });
              }
              const labelPx = ribbonLabelFont(12);
              const amountPx = ribbonLabelFont(11);
              const totalY = RIBBON_MARGIN.top - ribbonLabelFont(6);
              const labelY = totalY - amountPx - ribbonLabelFont(4);
              return (
                <g style={{ pointerEvents: 'none', userSelect: 'none' }}>
                  {cols.map((col) => (
                    <g key={col.key}>
                      <text x={ix(col.x)} y={labelY} fontSize={labelPx} fontWeight={700} style={{ fill: 'var(--mirai-text-secondary)' }}>
                        {col.label}
                      </text>
                      <text x={ix(col.x)} y={totalY} fontSize={amountPx} style={{ fill: 'var(--mirai-text-muted)' }}>
                        {col.amountText}
                      </text>
                    </g>
                  ))}
                </g>
              );
            })()}

            {/* 別財源レーンの区切り線（薄い破線 + ラベル。直接系バンド群と視覚的に区切る） */}
            {safeRibbonLayout.separateLane && (
              <g style={{ pointerEvents: 'none' }}>
                <line
                  x1={ix(0)}
                  y1={safeRibbonLayout.separateLane.top}
                  x2={ix(safeRibbonLayout.svgWidth)}
                  y2={safeRibbonLayout.separateLane.top}
                  stroke="var(--mirai-border)"
                  strokeWidth={1}
                  strokeDasharray="4 4"
                />
                <text
                  x={ix(RIBBON_MARGIN.left)}
                  y={safeRibbonLayout.separateLane.top - 6}
                  fontSize={ribbonLabelFont(10)}
                  fontWeight={700}
                  fill={COLOR_SEPARATE_ORIGIN_STRONG}
                  style={{ userSelect: 'none' }}
                >
                  別財源
                </text>
              </g>
            )}

            {/* 間接経費リボン（事業ノード支出側 → 支出先を持たない終端ノード。グレー） */}
            {safeRibbonLayout.indirectFlow && (
              <path
                d={ribbonFlowPath(
                  ix(safeRibbonLayout.indirectFlow.x1), safeRibbonLayout.indirectFlow.y1Top, safeRibbonLayout.indirectFlow.y1Bot,
                  ix(safeRibbonLayout.indirectFlow.x2), safeRibbonLayout.indirectFlow.y2Top + ribbonIndirectShift, safeRibbonLayout.indirectFlow.y2Bot + ribbonIndirectShift,
                )}
                fill={COLOR_INDIRECT_COST}
                fillOpacity={selectedBlock ? 0.06 : (hoveredNodeRaw?.kind === 'indirect' ? 0.5 : (hoveredBlockId ? 0.06 : 0.28))}
                style={{ pointerEvents: 'none' }}
              />
            )}

            {/* 順方向フロー（帯・sankey風のリンク表現） */}
            {safeRibbonLayout.flows.map((flow, i) => {
              const target = safeRibbonLayout.bars.find((b) => b.blockId === flow.targetBlock);
              const palette = target ? originPalette(target.originKind) : null;
              const edgeStyle = flowEdgeStyle(flow.origin);
              const isSeparateOrigin = flow.origin === 'separate-origin';
              const flowKey = `${flow.sourceBlock ?? 'root'}->${flow.targetBlock}-${i}`;
              const activeId = selectedBlock?.blockId ?? null;
              const isFlowHovered = hoveredRibbonFlowKey === flowKey;
              // 統合ビューと同じ 3 段（既定 0.28 / ホバー 0.5 / 選択・ホバーと無関係 0.06）
              const offSelection = activeId !== null && !(flow.sourceBlock === activeId || flow.targetBlock === activeId);
              const offHover = hoveredBlockId !== null && !(flow.sourceBlock === hoveredBlockId || flow.targetBlock === hoveredBlockId);
              const fillOpacity = offSelection || offHover ? 0.06 : (isFlowHovered ? 0.5 : 0.28);
              const sShift = ribbonShiftOf(flow.sourceBlock);
              const tShift = ribbonShiftOf(flow.targetBlock);
              return (
                <path
                  key={`rfwd-${i}`}
                  d={ribbonFlowPath(ix(flow.x1), flow.y1Top + sShift, flow.y1Bot + sShift, ix(flow.x2), flow.y2Top + tShift, flow.y2Bot + tShift)}
                  fill={palette ? palette.header : edgeStyle.stroke}
                  fillOpacity={fillOpacity}
                  stroke={isSeparateOrigin ? edgeStyle.stroke : 'none'}
                  strokeWidth={isSeparateOrigin ? 1.5 : 0}
                  strokeDasharray={isSeparateOrigin ? '5 4' : undefined}
                  style={{ cursor: 'pointer', transition: 'fill-opacity 0.12s ease' }}
                  onMouseEnter={() => {
                    setHoveredRibbonFlowKey(flowKey);
                    setHoveredNodeRaw({ kind: 'ribbonFlow', flow, flowKey });
                  }}
                  onMouseLeave={() => {
                    setHoveredRibbonFlowKey((k) => (k === flowKey ? null : k));
                    setHoveredNodeRaw((n) => (n && n.kind === 'ribbonFlow' && n.flowKey === flowKey ? null : n));
                  }}
                />
              );
            })}

            {/* バックエッジ・自己ループ（簡略表現: 細い破線で上方を迂回） */}
            {safeRibbonLayout.backEdges.map((edge, i) => {
              const eSShift = ribbonShiftOf(edge.sourceBlock);
              const eTShift = ribbonShiftOf(edge.targetBlock);
              return (
              <path
                key={`rback-${i}`}
                d={edge.isSelfLoop ? ribbonSelfLoopPath(ix(edge.x1), edge.y1 + eSShift) : ribbonBackEdgePath(ix(edge.x1), edge.y1 + eSShift, ix(edge.x2), edge.y2 + eTShift)}
                fill="none"
                stroke={COLOR_BACK_EDGE}
                strokeWidth={1.5}
                strokeDasharray="5 3"
              />
              );
            })}

            {/* 予算・執行列 → 事業(予算側) のリボン（緑） */}
            {safeRibbonLayout.budgetFlows.map((bf, i) => {
              const bShift = ribbonBudgetShifts[i] ?? 0; // 源=予算内訳ノード / 着地=事業(root, シフト0)
              return (
              <path
                key={`bflow-${i}`}
                d={ribbonFlowPath(ix(bf.x1), bf.y1Top + bShift, bf.y1Bot + bShift, ix(bf.x2), bf.y2Top, bf.y2Bot)}
                fill={SEMANTIC_PROJECT}
                fillOpacity={0.22}
                style={{ pointerEvents: 'none' }}
              />
              );
            })}

            {/* 予算・執行ノード列（最左・緑）。ラベルは 名前(金額) */}
            {safeRibbonLayout.budgetItems.map((bi, i) => {
              const biY = bi.y + (ribbonBudgetShifts[i] ?? 0);
              return (
              <g
                key={`bnode-${i}`}
                onMouseEnter={() => setHoveredNodeRaw({ kind: 'budget', item: bi })}
                onMouseLeave={() => setHoveredNodeRaw(null)}
                style={{ cursor: 'default' }}
              >
                <rect x={ix(bi.x)} y={biY} width={iw(bi.w)} height={Math.max(1, bi.h)} rx={2} fill={SEMANTIC_PROJECT} vectorEffect="non-scaling-stroke" />
                <text
                  x={ix(bi.x + bi.w + 6)}
                  y={biY + bi.h / 2}
                  dominantBaseline="middle"
                  fontSize={ribbonLabelFont(10)}
                  fontWeight={500}
                  fill="var(--mirai-text)"
                  stroke="var(--card)"
                  strokeWidth={3}
                  paintOrder="stroke"
                  style={{ userSelect: 'none', pointerEvents: 'none' }}
                >
                  {(() => {
                    const { text, truncated } = truncateName(bi.label, 15);
                    return (
                      <>
                        {text}
                        {truncated && <Ellipsis fontPx={ribbonLabelFont(10)} />}
                      </>
                    );
                  })()}
                  <tspan fill="var(--mirai-text-muted)"> ({formatYen(bi.amount)})</tspan>
                </text>
              </g>
              );
            })}

            {/* 事業ノード（予算=緑 / 支出=オレンジ の結合ドッキング。メインの mergedProjectPath 相当） */}
            <g
              onClick={handleDeselect}
              onMouseEnter={() => setHoveredNodeRaw({ kind: 'root' })}
              onMouseLeave={() => setHoveredNodeRaw(null)}
              style={{ cursor: 'pointer' }}
            >
              {safeRibbonLayout.root.budgetH != null ? (
                <path
                  d={mergedProjectPath(ix(safeRibbonLayout.root.x), safeRibbonLayout.root.y, iw(RIBBON_BAR_W), safeRibbonLayout.root.budgetH, safeRibbonLayout.root.h)}
                  fill="url(#budget-exec-grad)"
                  stroke={hoveredNodeRaw?.kind === 'root' ? 'var(--mirai-text)' : 'none'}
                  strokeWidth={hoveredNodeRaw?.kind === 'root' ? 1 : 0}
                  vectorEffect="non-scaling-stroke"
                  style={{ pointerEvents: 'all' }}
                />
              ) : (
                <rect
                  x={ix(safeRibbonLayout.root.x)}
                  y={safeRibbonLayout.root.y}
                  width={iw(safeRibbonLayout.root.w)}
                  height={Math.max(1, safeRibbonLayout.root.h)}
                  rx={2}
                  fill="#e07040"
                  stroke={hoveredNodeRaw?.kind === 'root' ? 'var(--mirai-text)' : 'none'}
                  strokeWidth={hoveredNodeRaw?.kind === 'root' ? 1 : 0}
                  vectorEffect="non-scaling-stroke"
                  style={{ pointerEvents: 'all' }}
                />
              )}
              <foreignObject
                x={ix(safeRibbonLayout.root.x + safeRibbonLayout.root.w + 6)}
                y={safeRibbonLayout.root.y - 4}
                width={iw(RIBBON_LABEL_W - 6)}
                height={Math.max(safeRibbonLayout.root.h + 8, 44)}
                style={{ pointerEvents: 'none' }}
              >
                <div style={{ fontFamily: 'inherit', userSelect: 'none', display: 'flex', flexDirection: 'column', justifyContent: 'center', height: '100%' }}>
                  <div style={{ fontSize: ribbonLabelFont(9), fontWeight: 700, color: 'var(--mirai-text-muted)' }}>事業 / PID {graph.projectId}</div>
                  <div style={{ fontSize: ribbonLabelFont(11), fontWeight: 700, color: 'var(--mirai-text)', lineHeight: `${ribbonLabelFont(13)}px`, marginTop: 2, ...CLAMP_2_LINES }}>
                    {graph.projectName}
                    <span style={{ fontWeight: 500, color: 'var(--mirai-text-muted)' }}> （執行 {amountLabel(graph, 'execution')}）</span>
                  </div>
                </div>
              </foreignObject>
              {/* メイン画面同様、予算額は緑（予算）側の左隣・ノード縦中央に表示（textAnchor=end）。
                  縦位置は max(支出,予算) の中央にし、予算=支出で緑=橙のときも中央に出る（右の事業名とは
                  左右に分かれるため重ならない）。 */}
              {safeRibbonLayout.root.budgetH != null && safeRibbonLayout.root.budgetAmount != null && (
                <text
                  x={ix(safeRibbonLayout.root.x) - iw(6)}
                  y={safeRibbonLayout.root.y + Math.max(safeRibbonLayout.root.h, safeRibbonLayout.root.budgetH) / 2}
                  dominantBaseline="middle"
                  textAnchor="end"
                  fontSize={ribbonLabelFont(11)}
                  fontWeight={500}
                  fill="var(--mirai-text)"
                  stroke="var(--card)"
                  strokeWidth={3}
                  paintOrder="stroke"
                  style={{ userSelect: 'none', pointerEvents: 'none' }}
                >
                  {budgetBasis?.differs ? budgetBasis.drawnLabel : '予算'} {formatYen(safeRibbonLayout.root.budgetAmount)}
                </text>
              )}
            </g>

            {/* ブロックバー（sankeyノード風の細帯。ラベルはバー右横のテキスト） */}
            {safeRibbonLayout.bars.map((bar) => {
              const isSelected = selectedBlock?.blockId === bar.blockId;
              const isHovered = hoveredBlockId === bar.blockId;
              const palette = originPalette(bar.originKind);
              const activeId = selectedBlock?.blockId ?? null;
              const isDimmed = activeId !== null && activeId !== bar.blockId && !safeRibbonLayout.flows.some(
                (f) => (f.sourceBlock === activeId && f.targetBlock === bar.blockId) || (f.targetBlock === activeId && f.sourceBlock === bar.blockId)
              );
              const barOpacity = isDimmed ? 0.25 : 1;
              const labelColor = isDimmed ? 'var(--mirai-text-muted)' : 'var(--mirai-text)';
              const amountLabel = bar.isZeroAmount ? '金額内訳なし' : formatYen(bar.totalAmount);
              const barLabelFontPx = ribbonLabelFont(11);
              const amountTspanText = ` (${amountLabel})`;
              // 金額部分（"(1,234億円)"）を必ず収めた上で名前部分を切り詰める（列幅からはみ出し・
              // 文字切れを防ぐ。clipPath は保険として残すが、通常ケースではここで収まる）。
              // 省略記号は統合ビューと同じ半角幅の <Ellipsis> で描くため、切り詰め結果の末尾「…」を外す
              const truncatedBlockName = truncateRibbonLabelName(bar.blockName, amountTspanText, iw(RIBBON_LABEL_W - 6), barLabelFontPx);
              const blockNameTruncated = truncatedBlockName !== bar.blockName;
              const displayBlockName = blockNameTruncated ? truncatedBlockName.slice(0, -1) : truncatedBlockName;
              const barY = bar.y + (ribbonBarShift.get(bar.blockId) ?? 0); // ラベル衝突回避の縦シフト

              return (
                <g
                  key={bar.blockId}
                  onClick={() => handleNodeClick(bar.node)}
                  onMouseEnter={() => { setHoveredNodeRaw({ kind: 'block', block: bar.node }); setHoveredBlockId(bar.blockId); }}
                  onMouseLeave={() => { setHoveredNodeRaw(null); setHoveredBlockId(null); }}
                  style={{ cursor: 'pointer' }}
                >
                  <rect
                    x={ix(bar.x)}
                    y={barY}
                    width={iw(bar.w)}
                    height={Math.max(1, bar.h)}
                    rx={2}
                    fill={palette.header}
                    stroke={isSelected || isHovered ? 'var(--mirai-text)' : 'none'}
                    strokeWidth={isSelected ? 1.5 : (isHovered ? 1 : 0)}
                    vectorEffect="non-scaling-stroke"
                    style={{ opacity: barOpacity, transition: 'opacity 0.12s ease' }}
                  />
                  {/* 契約方式の印（1者応札=赤 / 競争なしの随意契約=黄）。委託の深さと一緒に読めるようノードの左上に置く */}
                  {(() => {
                    const flag = blockContractFlags.get(bar.blockId);
                    if (!flag || bar.h < 8) return null;
                    return (
                      <circle cx={ix(bar.x) + 5} cy={barY + 5} r={3.5}
                        fill={flag === 'single' ? 'var(--status-bad)' : 'var(--status-warn)'} stroke="var(--card)" strokeWidth={1.5}
                        style={{ opacity: barOpacity, pointerEvents: 'none' }}>
                        <title>{flag === 'single' ? 'このブロックに1者応札の契約があります' : 'このブロックに競争なしの随意契約があります'}</title>
                      </circle>
                    );
                  })()}
                  <text
                    x={ix(bar.x + bar.w + 6)}
                    y={barY + bar.h / 2}
                    dominantBaseline="middle"
                    fontSize={barLabelFontPx}
                    fontWeight={isSelected || isHovered ? 700 : 500}
                    fill={labelColor}
                    stroke="var(--card)"
                    strokeWidth={3}
                    paintOrder="stroke"
                    clipPath={bar.depth === ribbonMaxDepth ? undefined : `url(#ribbon-clip-col-${bar.depth})`}
                    style={{ userSelect: 'none', pointerEvents: 'none' }}
                  >
                    {displayBlockName}
                    {blockNameTruncated && <Ellipsis fontPx={barLabelFontPx} />}
                    <tspan fill="var(--mirai-text-muted)">{amountTspanText}</tspan>
                  </text>
                </g>
              );
            })}

            {/* 間接経費の終端ノード（支出先を持たない支出。深度1列の最下段・グレー）。
                クリックで側パネルの間接経費タブへ */}
            {safeRibbonLayout.indirectNode && (() => {
              const iNode = safeRibbonLayout.indirectNode;
              const iY = iNode.y + ribbonIndirectShift;
              const isDimmed = selectedBlock !== null; // どのブロックとも関係を持たないため選択中は常に減光
              const iHovered = hoveredNodeRaw?.kind === 'indirect';
              const iFontPx = ribbonLabelFont(11);
              const iAmountText = ` (${formatYen(iNode.amount)})`;
              const iTruncatedLabel = truncateRibbonLabelName(iNode.label, iAmountText, iw(RIBBON_LABEL_W - 6), iFontPx);
              const iLabelTruncated = iTruncatedLabel !== iNode.label;
              const iDisplayLabel = iLabelTruncated ? iTruncatedLabel.slice(0, -1) : iTruncatedLabel;
              return (
                <g
                  onClick={handleIndirectClick}
                  onMouseEnter={() => setHoveredNodeRaw({ kind: 'indirect' })}
                  onMouseLeave={() => setHoveredNodeRaw((n) => (n?.kind === 'indirect' ? null : n))}
                  style={{ cursor: 'pointer' }}
                >
                  <rect
                    x={ix(iNode.x)}
                    y={iY}
                    width={iw(iNode.w)}
                    height={Math.max(1, iNode.h)}
                    rx={2}
                    fill={COLOR_INDIRECT_COST}
                    stroke={iHovered ? 'var(--mirai-text)' : 'none'}
                    strokeWidth={iHovered ? 1 : 0}
                    vectorEffect="non-scaling-stroke"
                    style={{ opacity: isDimmed ? 0.25 : 1, transition: 'opacity 0.12s ease' }}
                  />
                  <text
                    x={ix(iNode.x + iNode.w + 6)}
                    y={iY + iNode.h / 2}
                    dominantBaseline="middle"
                    fontSize={iFontPx}
                    fontWeight={iHovered ? 700 : 500}
                    fill={isDimmed ? 'var(--mirai-text-muted)' : 'var(--mirai-text)'}
                    stroke="var(--card)"
                    strokeWidth={3}
                    paintOrder="stroke"
                    clipPath={ribbonMaxDepth > 1 ? 'url(#ribbon-clip-col-1)' : undefined}
                    style={{ userSelect: 'none', pointerEvents: 'none' }}
                  >
                    {iDisplayLabel}
                    {iLabelTruncated && <Ellipsis fontPx={iFontPx} />}
                    <tspan fill="var(--mirai-text-muted)">{iAmountText}</tspan>
                  </text>
                </g>
              );
            })()}
          </>
          )}
          </g>

        </svg>

        {/* ホバーツールチップ — サンキー流儀のマウス追従 HTML div（220ms遅延・パン/ズーム直後は抑制） */}
        {hoveredNodeStable && !isPanning.current && !isHoverSuppressed && (() => {
          const isRoot = hoveredNodeStable.kind === 'root';
          const lb = hoveredNodeStable.kind === 'block' ? hoveredNodeStable.block : null;
          const rf = hoveredNodeStable.kind === 'ribbonFlow' ? hoveredNodeStable.flow : null;
          const bud = hoveredNodeStable.kind === 'budget' ? hoveredNodeStable.item : null;
          const isIndirect = hoveredNodeStable.kind === 'indirect';
          const indirectTopItems = isIndirect ? indirectSummary.items.slice(0, 3) : [];
          const tipW = 300;
          const rfTargetBar = rf ? safeRibbonLayout.bars.find((b) => b.blockId === rf.targetBlock) ?? null : null;
          const rfSourceName = rf
            ? (rf.sourceBlock === null
              ? graph.projectName
              : (safeRibbonLayout.bars.find((b) => b.blockId === rf.sourceBlock)?.blockName ?? rf.sourceBlock))
            : '';
          const rfTargetName = rfTargetBar?.blockName ?? rf?.targetBlock ?? '';
          const topRecipients = lb ? sortRecipients(lb.recipients, 'amount-desc').slice(0, 3) : [];
          const tipH = isRoot
            ? 126
            : isIndirect
            ? 92 + indirectTopItems.length * 18
            : bud
              ? 92 + ((bud.item || bud.subItem) ? 18 : 0) + (bud.note.trim() ? 22 : 0)
              : rf
                ? 88 + (rf.note ? 22 : 0)
                : 96 + (lb!.role ? 18 : 0) + topRecipients.length * 18;
          const containerW = containerRef.current?.clientWidth ?? 1000;
          const containerH = containerRef.current?.clientHeight ?? 800;
          const GAP = 12;
          // 横方向: カーソル右+GAP。画面端で左側に反転クランプ
          let tipX = mousePos.x + GAP;
          if (tipX + tipW + 4 > containerW) tipX = mousePos.x - GAP - tipW;
          tipX = Math.max(4, Math.min(tipX, containerW - tipW - 4));
          // 縦方向: カーソル上方が基本。上に収まらない場合は下方向へフォールバック
          let tipY = mousePos.y - tipH - GAP;
          if (tipY < 4) tipY = mousePos.y + GAP;
          tipY = Math.max(4, Math.min(tipY, containerH - tipH - 4));

          // タイトル横のバッジ。種別（事業/予算/直接/再委託…）バッジは廃止し、
          // 予算・執行ノードと事業ノードには会計区分（一般/特別）バッジを出す。
          const renderAccountBadge = (key: 'general' | 'special' | 'both' | null) => {
            const badge = getAccountBadgeStyle(key);
            if (!badge) return null;
            return (
              <span style={{ background: badge.background, color: 'var(--card)', padding: '1px 6px', borderRadius: 8, fontSize: scaleFont(9), fontWeight: 700, lineHeight: 1.4, whiteSpace: 'nowrap' }}>
                {badge.label}
              </span>
            );
          };
          // 事業(root)の会計区分は予算内訳ノードの一般/特別の有無から判定（両方あれば both）
          const rootAccountKey: 'general' | 'special' | 'both' | null = (() => {
            if (!isRoot) return null;
            let hasGeneral = false, hasSpecial = false;
            for (const bi of safeRibbonLayout.budgetItems) {
              const k = classifyAccountCategory(bi.accountCategory);
              if (k === 'general') hasGeneral = true; else if (k === 'special') hasSpecial = true;
            }
            return hasGeneral && hasSpecial ? 'both' : hasGeneral ? 'general' : hasSpecial ? 'special' : null;
          })();
          const titleTag = isRoot
            ? renderAccountBadge(rootAccountKey)
            : bud
              ? renderAccountBadge(classifyAccountCategory(bud.accountCategory))
              : null;
          const titleText = isRoot ? graph.projectName : isIndirect ? INDIRECT_COST_NODE_LABEL : bud ? bud.label : rf ? `${rfSourceName} → ${rfTargetName}` : lb!.blockName;
          return (
            <div
              className="pointer-events-none box-border break-words rounded-xl border border-mirai-border bg-card px-2.5 py-1.5 leading-[1.3] text-mirai-text shadow-soft"
              style={{ position: 'absolute', left: tipX, top: tipY, width: tipW, zIndex: 20 }}
            >
              <div className="mb-[5px] flex items-baseline gap-1.5">
                <span title={titleText} className="min-w-0 truncate font-bold text-mirai-text" style={{ fontSize: scaleFont(12) }}>
                  {titleText}
                </span>
                <span className="shrink-0">{titleTag}</span>
              </div>
              <div className="leading-[1.45] text-mirai-text-subtle" style={{ fontSize: scaleFont(11) }}>
                {isRoot ? (
                  <>
                    <div>PID {graph.projectId} ・ {graph.ministry}</div>
                    {visibleOrgChain.length > 0 && <div>{visibleOrgChain.join(' / ')}</div>}
                    <div>{budgetBasis?.differs ? '予算現額' : '予算'} <b className="text-mirai-text">{amountLabel(graph, 'budget')}</b>{budgetBasis?.differs && <>（図は{budgetBasis.drawnLabel} {formatYen(budgetBasis.drawnTotal)}）</>} ・ 執行 <b className="text-mirai-text">{amountLabel(graph, 'execution')}</b></div>
                  </>
                ) : isIndirect ? (
                  <>
                    <div><b className="text-mirai-text">{formatYen(indirectSummary.total)}</b> ・ {indirectSummary.count.toLocaleString()}件</div>
                    <div className="text-mirai-text-muted">支出先ブロックを持たない支出（クリックで一覧）</div>
                    {indirectTopItems.map((c, i) => (
                      <div key={`${c.category}-${i}`} className="mt-px flex justify-between gap-2">
                        <span className="truncate">{i + 1}. {c.category || c.kind || '（項目なし）'}</span>
                        <span className="shrink-0 text-mirai-text">{formatYen(c.amount)}</span>
                      </div>
                    ))}
                  </>
                ) : bud ? (
                  <>
                    <div>予算額 <b className="text-mirai-text">{formatYen(bud.amount)}</b>
                      {bud.nextYearRequestAmount != null && bud.nextYearRequestAmount > 0 && <> ・ 翌年度要求 <b className="text-mirai-text">{formatYen(bud.nextYearRequestAmount)}</b></>}
                    </div>
                    {(bud.item.trim() || bud.subItem.trim()) && (
                      <div className="text-mirai-text-muted">
                        {bud.item.trim() && <>項: {bud.item}</>}
                        {bud.subItem.trim() && <>{bud.item.trim() ? ' ・ ' : ''}目: {bud.subItem}</>}
                      </div>
                    )}
                    {bud.note.trim() && (
                      <div className="mt-1 border-t border-border pt-1">補足: {bud.note}</div>
                    )}
                  </>
                ) : rf ? (
                  <>
                    <div><b className="text-mirai-text">{formatYen(Math.round(rf.amount))}</b>
                      {rf.isReference && ' ・ 参考標記'}
                      {rf.targetIncomingBlockCount >= 2 && ` ・ 合流 ${rf.targetIncomingBlockCount}本`}
                    </div>
                    {rf.note && (
                      <div className="mt-1 border-t border-border pt-1">補足: {rf.note}</div>
                    )}
                  </>
                ) : (
                  <>
                    <div><b className="text-mirai-text">{formatYen(lb!.totalAmount)}</b> ・ 支出先 {lb!.recipients.length.toLocaleString()}件</div>
                    {lb!.role && <div className="text-mirai-text-muted">{lb!.role}</div>}
                    {topRecipients.map((r, i) => (
                      <div key={`${r.name}-${r.corporateNumber}-${i}`} className="mt-px flex justify-between gap-2">
                        <span className="truncate">{i + 1}. {r.name || '（氏名なし）'}</span>
                        <span className="shrink-0 text-mirai-text">{formatYen(r.amount)}</span>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </div>
          );
        })()}

        {/* ズームコントロール — 右下（サイドパネルは左表示のため退避不要。パネルは position:fixed の
            オーバーレイのため、キャンバスは全幅を使う＝このコントロールの座標系はビューポート全体に一致する） */}
        <div style={{
          position: 'absolute', bottom: 12, right: 12,
          zIndex: 15, display: 'flex', flexDirection: 'column', gap: 4,
        }}>
          {/* スクロールモード切替ボタン（/sankey-svg と同じ意匠） */}
          <div className="w-11 overflow-hidden rounded-xl border border-mirai-border bg-card shadow-xs">
            <Button
              variant="ghost"
              size="icon"
              aria-label={scrollMode === 'pan' ? 'スクロール移動モード（クリックでズームモードへ）' : 'スクロール移動モードに切替'}
              aria-pressed={scrollMode === 'pan'}
              title={scrollMode === 'pan' ? 'スクロール: 移動モード\nCtrl/Cmd+スクロール = ズーム\nクリックでズームモードへ' : 'スクロール: ズームモード\nクリックで移動モードへ'}
              onClick={() => setScrollMode(m => m === 'zoom' ? 'pan' : 'zoom')}
              className={cn(
                'h-8 w-full rounded-none',
                scrollMode === 'pan' ? 'bg-primary/10 text-primary hover:bg-primary/10 hover:text-primary-accent' : 'text-mirai-text-placeholder hover:text-mirai-text',
              )}
            >
              <Move className="size-[18px]" aria-hidden="true" />
            </Button>
          </div>
          {/* + / スライダー / - */}
          <div className="flex w-11 flex-col items-center overflow-hidden rounded-xl border border-mirai-border bg-card shadow-xs">
            <Button variant="ghost" size="icon" aria-label="ズームイン" onClick={() => applyZoom(1.5)} title="ズームイン" className="h-8 w-full rounded-none border-b border-border text-mirai-text-subtle hover:text-mirai-text">
              <Plus className="size-[18px]" aria-hidden="true" />
            </Button>
            <div className="flex justify-center border-b border-border py-1">
              <input
                type="range"
                aria-label="ズーム倍率"
                min={Math.log10(Math.max(ZOOM_MIN_ABS, baseZoom * ZOOM_MIN_MULTIPLIER))}
                max={Math.log10(Math.min(ZOOM_MAX_ABS, baseZoom * ZOOM_MAX_MULTIPLIER))}
                step={0.01}
                value={Math.log10(Math.max(Math.max(ZOOM_MIN_ABS, baseZoom * ZOOM_MIN_MULTIPLIER), Math.min(Math.min(ZOOM_MAX_ABS, baseZoom * ZOOM_MAX_MULTIPLIER), transform.scale)))}
                onChange={e => { const newK = Math.pow(10, parseFloat(e.target.value)); applyZoom(newK / transform.scale); }}
                className="policy-range policy-range-vertical"
                style={{ writingMode: 'vertical-lr', direction: 'rtl', width: 16, height: 80 }}
                title={`Zoom: ${Math.round(transform.scale / baseZoom * 100)}%`}
              />
            </div>
            <Button variant="ghost" size="icon" aria-label="ズームアウト" onClick={() => applyZoom(1 / 1.5)} title="ズームアウト" className="h-8 w-full rounded-none text-mirai-text-subtle hover:text-mirai-text">
              <Minus className="size-[18px]" aria-hidden="true" />
            </Button>
          </div>
          {/* Zoom% */}
          <div className="w-11 overflow-hidden rounded-xl border border-mirai-border bg-card shadow-xs">
            {isEditingZoom ? (
              <input
                type="number"
                autoFocus
                min={1} max={1000} step={1}
                value={zoomInputValue}
                onChange={e => setZoomInputValue(e.target.value)}
                onBlur={() => { const v = Number(zoomInputValue); if (!isNaN(v) && v > 0) applyZoom((v / 100 * baseZoom) / transform.scale); setIsEditingZoom(false); }}
                onKeyDown={e => { if (e.key === 'Enter') { const v = Number(zoomInputValue); if (!isNaN(v) && v > 0) applyZoom((v / 100 * baseZoom) / transform.scale); setIsEditingZoom(false); } else if (e.key === 'Escape') { setIsEditingZoom(false); } }}
                className="box-border w-full border-0 bg-transparent py-[3px] text-center text-[10px] text-mirai-text-subtle outline-none focus-visible:ring-[3px] focus-visible:ring-primary/40"
              />
            ) : (
              <Button
                variant="ghost"
                onClick={() => { setZoomInputValue(String(Math.round(transform.scale / baseZoom * 100))); setIsEditingZoom(true); }}
                title="クリックしてZoom率を入力"
                className="h-auto w-full cursor-text rounded-none px-0 py-1 text-[10px] font-normal text-mirai-text-muted hover:text-mirai-text"
              >{Math.round(transform.scale / baseZoom * 100)}%</Button>
            )}
          </div>
          {/* 全体表示 */}
          <div className="w-11 overflow-hidden rounded-xl border border-mirai-border bg-card shadow-xs">
            <Button variant="ghost" size="icon" aria-label="全体表示" onClick={resetViewport} title="全体表示" className="h-8 w-full rounded-none text-mirai-text-subtle hover:text-mirai-text">
              <Maximize className="size-[18px]" aria-hidden="true" />
            </Button>
          </div>
        </div>

        {/* フォントサイズコントロール — 左下フローティング（サンキー流儀と同じ配置・操作感。
            サイドパネルが左表示のときは退避。スマホ幅では下のシートに隠れるので出さない） */}
        <div
          data-pan-disabled="true"
          className="flex items-center rounded-xl border border-mirai-border bg-card px-2.5 py-1.5 shadow-xs max-sm:hidden"
          style={{
            position: 'absolute',
            left: leftFloatOffset,
            bottom: 12,
            zIndex: 15,
            transition: sidePanel.isResizing ? 'none' : 'left 0.2s ease',
          }}
        >
          <FontSizeControls
            baseFontPx={baseFontPx}
            setBaseFontPx={setBaseFontPx}
            markReplace={() => {}}
            isCompactWidth={false}
            min={BASE_FONT_PX_MIN}
            max={BASE_FONT_PX_MAX}
            defaultValue={BASE_FONT_PX_DEFAULT}
            controlSmallFontPx={scaleFont(12)}
            numberFontPx={11}
          />
        </div>

      </div>

        {/* サイドパネル — ブロック図・フロー図ともに左（/sankey-svg・統合ビューと同じ配置） */}
        <SidePanelChrome
          side="left"
          open={!sidePanel.collapsed}
          onToggle={sidePanel.toggleCollapsed}
          width={sidePanel.effectiveWidth}
          minWidth={SIDE_PANEL_WIDTH_MIN}
          maxWidth={SIDE_PANEL_WIDTH_MAX}
          onResizeStart={sidePanel.onResizeStart}
          isResizing={sidePanel.isResizing}
          onResetWidth={sidePanel.resetWidth}
        >
          <SidePane
            block={selectedBlock}
            graph={graph}
            projectDetail={projectDetail}
            policyView={policyView}
            policyError={policyError}
            orgChain={visibleOrgChain}
            year={year}
            activeTab={activeTab}
            indirect={indirectSummary}
            contractEntries={contractEntries}
            prevGraph={prevGraph}
            onChangeTab={(tab) => { setActiveTab(tab); pushSelTabUrl(selectedBlock?.blockId ?? null, tab); }}
            onSelectBlock={handleSelectFromList}
            scaleFont={scaleFont}
          />
        </SidePanelChrome>
      </div>
    </div>
  );
}

export default function SubcontractDetailPage() {
  return (
    <Suspense fallback={<LoadingSpinner />}>
      <SubcontractDetailPageInner />
    </Suspense>
  );
}
