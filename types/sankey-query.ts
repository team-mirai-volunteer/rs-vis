import type { SupportedYear } from './rs-year';
/**
 * SankeyQuery — /sankey-svg のフィルタ・表示状態を表す構造化クエリ。
 *
 * UIフィルタパネル状態・URLパラメータ・/api/sankey/query の3者がこの型を共有する。
 * 全金額は1円単位（UIの「億円」テキスト入力との換算は変換層が担う）。
 * 全フィールド optional。省略時の既定値は /sankey-svg の初期状態と一致する
 * （app/lib/sankey-query.ts の resolveSankeyQuery が補完する）。
 */

export interface SankeyNameFilter {
  /** 検索文字列。regex=false のときは全角・半角、大文字・小文字、空白を区別しない部分一致 */
  query: string;
  /** true なら query を正規表現（フラグ i）として解釈 */
  regex?: boolean;
  /**
   * recipientName のみ有効: true なら再委託先名にもマッチさせる（直接支出先 OR 再委託先）。
   * このとき判定は事業単位（支出先ノード自体は隠さない — 再委託側だけがマッチした事業の
   * 支出先が全滅してカスケード除外されるのを防ぐため）
   */
  includeSubcontract?: boolean;
}

export interface SankeyAmountRange {
  /** 下限（1円単位）。null/省略 = 無制限 */
  min?: number | null;
  /** 上限（1円単位）。null/省略 = 無制限 */
  max?: number | null;
}

/** 会計区分。'none' = 会計区分情報なしの事業 */
export type AccountCategoryKey = 'general' | 'special' | 'both' | 'none';

/**
 * 再委託条件（Issue #270）。グラフの project ノードに埋め込まれた
 * ブロック階層数（subcontractDepth。1=直接支出のみ・2以上=再委託あり）で判定する
 */
export interface SankeySubcontractFilter {
  /** true = 再委託の記載がある事業（階層2以上）のみ残す */
  hasRedelegation?: boolean;
  /** ブロック階層数の下限（2=再委託あり、3=再々委託以上…）。指定時は記載なし事業を除外 */
  minDepth?: number | null;
}

/** プレフィルタ条件（どのノードを残すか）。条件は AND で結合される */
export interface SankeyQueryFilter {
  projectName?: SankeyNameFilter;
  recipientName?: SankeyNameFilter;
  /** 府省庁名の完全一致リスト（いずれかに一致すれば残す） */
  ministries?: string[];
  /** 事業予算額の範囲 */
  budget?: SankeyAmountRange;
  /** 支出先の受領額の範囲 */
  spending?: SankeyAmountRange;
  /** 含める会計区分。省略 or 全4種指定 = フィルタなし */
  accountCategories?: AccountCategoryKey[];
  /** 再委託条件。省略 = フィルタなし */
  subcontract?: SankeySubcontractFilter;
  /**
   * 事業ID（pid）の明示リスト。名前や金額では表せない基準（支出先集中・注目シグナル・品質スコア・執行率など）
   * で選んだ事業だけを残すときに使う。他の条件と AND。省略・空 = フィルタなし
   */
  projectIds?: string[];
  /**
   * 政策評価スコア（0〜100）の範囲。総合点 overall・成果設計 design・検証可能性 evidence・執行透明性 transparency・
   * 費用対内容 proportionality・代替困難性 necessity。範囲を指定した項目で評価が無い事業は落ちる（/budget-sankey の絞り込みと同じ）
   */
  scores?: Partial<Record<SankeyScoreKey, { min?: number | null; max?: number | null }>>;
  /** 継続年数の範囲。期間は app/lib/project-period に従い、開始前・年数不明は対象外 */
  yearsRunning?: { min?: number | null; max?: number | null };
  /**
   * 成果指標（RS シート 3-1 のアウトカム指標）の有無。none = アウトカム指標が 1 つも無い事業、
   * noActual = 指標はあるが実績値が 1 つも無い事業、hasActual = 実績値のある指標が 1 つ以上ある事業。省略・null = フィルタなし
   */
  outcomeIndicators?: OutcomeIndicatorCondition | null;
}

/** 成果指標（アウトカム指標）の有無の条件 */
export const OUTCOME_INDICATOR_CONDITIONS = ['none', 'noActual', 'hasActual'] as const;
export type OutcomeIndicatorCondition = (typeof OUTCOME_INDICATOR_CONDITIONS)[number];
export const OUTCOME_INDICATOR_LABELS: Record<OutcomeIndicatorCondition, string> = {
  none: 'アウトカム指標なし',
  noActual: 'アウトカム実績なし',
  hasActual: 'アウトカム実績あり',
};

/** 政策評価スコアの項目（/api/policy-summary の o・d・e・t・x・n に対応） */
export const SANKEY_SCORE_KEYS = ['overall', 'design', 'evidence', 'transparency', 'proportionality', 'necessity'] as const;
export type SankeyScoreKey = (typeof SANKEY_SCORE_KEYS)[number];
export type SankeyScoreRange = { min: number | null; max: number | null };

/** 表示条件（TopN集約・ピン・フォーカス等、どう見せるか） */
export interface SankeyQueryView {
  topMinistry?: number;
  topProject?: number;
  topRecipient?: number;
  pin?: {
    /** project-spending ノードID（例: "project-spending-5297"） */
    projectId?: string | null;
    /** recipient ノードID（例: "r-国立研究開発法人..."） */
    recipientId?: string | null;
    ministryName?: string | null;
  };
  /** ピンしたノードの関連のみ表示 */
  focusRelated?: boolean;
  offset?: {
    target?: 'recipient' | 'project';
    recipient?: number;
    project?: number;
  };
  projectSortBy?: 'budget' | 'spending';
  showAggProject?: boolean;
  showAggRecipient?: boolean;
  scaleBudgetToVisible?: boolean;
}

export interface SankeyQuery {
  year?: SupportedYear;
  filter?: SankeyQueryFilter;
  view?: SankeyQueryView;
}

/** resolveSankeyQuery による既定値補完・クランプ後の確定形 */
export interface ResolvedSankeyQuery {
  year: SupportedYear;
  filter: {
    projectName: SankeyNameFilter | null;
    recipientName: SankeyNameFilter | null;
    ministries: string[];
    budget: { min: number | null; max: number | null };
    spending: { min: number | null; max: number | null };
    accountCategories: AccountCategoryKey[];
    subcontract: { hasRedelegation: boolean; minDepth: number | null };
    projectIds: string[];
    scores: Record<SankeyScoreKey, SankeyScoreRange>;
    yearsRunning: SankeyScoreRange;
    outcomeIndicators: OutcomeIndicatorCondition | null;
  };
  view: {
    topMinistry: number;
    topProject: number;
    topRecipient: number;
    pin: { projectId: string | null; recipientId: string | null; ministryName: string | null };
    focusRelated: boolean;
    offset: { target: 'recipient' | 'project'; recipient: number; project: number };
    projectSortBy: 'budget' | 'spending';
    showAggProject: boolean;
    showAggRecipient: boolean;
    scaleBudgetToVisible: boolean;
  };
}
