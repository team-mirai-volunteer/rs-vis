/**
 * 統合ビュー（/budget-sankey）の表示側の型。
 *
 * 生成物 `UnifiedGraph`（types/unified-budget.ts）を、列の畳み込み・絞り込み・TopN 集約を
 * 通して図に出せる形（`UnifiedViewNode` + `SankeyLink`）にしたもの。
 * 変換は app/lib/unified-budget/*.ts の純関数、描画は client/components/unified-budget/。
 */

import type { SankeyLink, SankeyNode } from './sankey';
import type { AwardFiscalEvidence, UnifiedColumn, UnifiedNode, UnifiedProgramKind } from './unified-budget';
import type { OutcomeIndicatorCondition } from './sankey-query';

/** 表示ノードに添える詳細。元ノードの属性をそのまま持ち、集約・畳み込みの情報を足す */
export interface UnifiedViewDetails extends Omit<UnifiedNode, 'id' | 'name' | 'value' | 'col'> {
  /** 選んだ基準の RS 2-1 の記載状態 */
  budgetAmountStatus?: import('@/app/lib/quality-amounts').AmountStatus;
  /** 目からの流入がシート記載額を超える場合の、絞り込み前の流入合計 */
  linkedInflow?: number;
  /** 所管や事業で絞り込む前の、全事業からの受領額 */
  recipientTotal?: number;
  /** Outgoing spending flow, which can exceed the selected budget basis. */
  spendingFlow?: number;
  column: UnifiedColumn;
  /** TopN から溢れた分をまとめたノードか */
  aggregated?: boolean;
  /** 個別価格に単価契約を含むため、集約時に合計金額を表示しない。 */
  individualPrices?: boolean;
  /** まとめた元の件数（集約ノードのみ） */
  aggregatedCount?: number;
  /** まとめた中身の上位（集約ノードのみ・金額の大きい順） */
  aggregatedTop?: Array<{ id: string; name: string; amount: number }>;
}

export type UnifiedViewNode = SankeyNode & {
  name: string;
  value: number;
  details: UnifiedViewDetails;
};

export interface UnifiedViewGraph {
  nodes: UnifiedViewNode[];
  links: SankeyLink[];
}

/** 列ごとの表示数（TopN）。指定の無い列は既定値（DEFAULT_UNIFIED_TOP_N）、0 は無制限 */
export type UnifiedTopN = Partial<Record<UnifiedColumn, number>>;
/** 履歴を戻したときだけ復元する候補一覧。入力途中の検索語は共有URLには含めない。 */
export type UnifiedSearchSnapshot = {
  source: 'header' | 'related';
  query: string;
  scope: UnifiedViewFilter['awardScope'];
  limit: number;
  scrollTop: number;
  cursor: number;
};

export type UnifiedSearchHistory = { revision: number; restore?: UnifiedSearchSnapshot; fromResults?: string };

/** 列ごとの表示開始位置（0始まり） */
export type UnifiedOffset = Partial<Record<UnifiedColumn, number>>;

/** 図の絞り込み */
export interface UnifiedViewFilter {
  /** 国債整理基金特会・交付税特会（collapsedByDefault の会計）を含めるか。既定 false */
  includeCollapsedAccounts: boolean;
  /** 非事業支出（繰入・国債費・地方財政移転・予備費・人件費）と未突合のノードを出すか。既定 true */
  showNonRs: boolean;
  /** 所管の絞り込み（空なら全て） */
  ministries: string[];
  /** 会計区分の絞り込み（空なら全て） */
  accountTypes: Array<'general' | 'special'>;
  /** ノード名・落札者名の部分一致、落札者の法人番号の完全一致（空なら無し）。全列のノードが対象で、一致したノードの上流・下流だけを残す */
  nameQuery: string;
  /** 「落札」から絞り込んだときだけ、照合した事業と契約に対象を限定する。 */
  awardScope: 'all' | 'awards' | 'exact';
  /** 予算年度を推定した落札の根拠で絞り込む場合のみ。 */
  evidence?: AwardFiscalEvidence['kind'];

  // ---- 以下は /sankey-svg から移植した絞り込み（RS事業・支出先が対象） ----

  /** 事業の予算額（事業列の値）の下限・上限。金額の文字列（"100億" 等。parseAmountToYen で解釈）。空なら無し */
  budgetMin: string;
  budgetMax: string;
  /** 事業の支出額（事業(支出)列の値）の下限・上限。金額の文字列。空なら無し */
  spendingMin: string;
  spendingMax: string;
  /** AI 検索・旧図の支出先単位の条件。事業の支出額とは区別する。 */
  recipientMin: string;
  recipientMax: string;
  /** 事業ID（pid）の明示リスト（RS事業ノードのみ対象）。AI が集中度・注目シグナル等で選んだ事業を残すときに使う。空なら無し */
  projectIds: string[];
  /** 事業名の絞り込み（RS事業ノードのみ対象）。空なら無し */
  projectQuery: string;
  /** projectQuery を正規表現（大文字小文字を区別しない）として扱う */
  projectRegex: boolean;
  /** 支出先名の絞り込み（支出先ノードのみ対象）。一致しない支出先を落とし、支出先が無くなった事業も落とす。空なら無し */
  recipientQuery: string;
  /** recipientQuery を正規表現として扱う */
  recipientRegex: boolean;
  /**
   * 支出先名の絞り込みで「再委託先も含める」（/sankey-svg の fnrs）。
   * オンのときは事業単位の判定になり、直接支出先または再委託先（subcontractRecipients）のどちらかに一致する事業を残す。
   * 支出先ノード自体は名前で隠さない
   */
  recipientIncludeSub: boolean;
  /** 再委託の有無。has = 再委託あり（subcontractMinDepth 以上）、none = 再委託の記載なし */
  subcontract: 'any' | 'has' | 'none';
  /** subcontract = 'has' のときの階層の下限（2 = 再委託、3 = 再々委託…）。既定 2 */
  subcontractMinDepth: number;
  /** 政策評価スコアの範囲（0〜100）。総合点 o・成果設計 d・検証可能性 e・執行透明性 t・費用対内容 x・代替困難性 n。空なら無し */
  scoreO: UnifiedScoreRange;
  scoreD: UnifiedScoreRange;
  scoreE: UnifiedScoreRange;
  scoreT: UnifiedScoreRange;
  scoreX: UnifiedScoreRange;
  scoreN: UnifiedScoreRange;
  /** 継続年数の範囲。範囲を指定すると開始前・年数不明は除く */
  years: UnifiedScoreRange;
  /** 成果指標（アウトカム指標）の有無。'' = 指定なし。none = 指標なし、noActual = 指標はあるが実績なし、hasActual = 実績あり */
  outcome: OutcomeIndicatorCondition | '';
}

/** 政策評価スコアの項目（UnifiedViewFilter のキー・UnifiedPolicyScores のキー・表示名） */
export const UNIFIED_SCORE_FIELDS = [
  { field: 'scoreO', key: 'o', label: '総合点', short: '総合', title: 'AI政策評価の総合点（0〜100）' },
  { field: 'scoreD', key: 'd', label: '成果設計', short: '設計', title: '成果設計（0〜100）。誰のどんな課題をどう改善するかが特定できる形で説明されているか' },
  { field: 'scoreE', key: 'e', label: '検証可能性', short: '検証', title: '検証可能性（0〜100）。成果を測る指標と目標が書かれているか' },
  { field: 'scoreT', key: 't', label: '執行透明性', short: '透明', title: '執行透明性（0〜100）。支出先・使途・収支の記載の明確さ' },
  { field: 'scoreX', key: 'x', label: '費用対内容', short: '費用', title: '費用対内容（0〜100）。金額が活動の規模に見合っているか' },
  { field: 'scoreN', key: 'n', label: '代替困難性', short: '代替', title: '代替困難性（0〜100）。廃止したら誰が具体的に困るか、他の手段で代替できないか' },
] as const;
export type UnifiedScoreField = (typeof UNIFIED_SCORE_FIELDS)[number]['field'];

/** スコア範囲（0〜100 の数値文字列。空欄 = 指定なし） */
export interface UnifiedScoreRange {
  min: string;
  max: string;
}

export const UNIFIED_SCORE_RANGE_EMPTY: UnifiedScoreRange = { min: '', max: '' };

export const UNIFIED_FILTER_DEFAULT: UnifiedViewFilter = {
  includeCollapsedAccounts: false,
  showNonRs: true,
  ministries: [],
  accountTypes: [],
  nameQuery: '',
  awardScope: 'all',
  budgetMin: '',
  budgetMax: '',
  spendingMin: '',
  spendingMax: '',
  recipientMin: '',
  recipientMax: '',
  projectIds: [],
  projectQuery: '',
  projectRegex: false,
  recipientQuery: '',
  recipientRegex: false,
  recipientIncludeSub: false,
  subcontract: 'any',
  subcontractMinDepth: 2,
  scoreO: UNIFIED_SCORE_RANGE_EMPTY,
  scoreD: UNIFIED_SCORE_RANGE_EMPTY,
  scoreE: UNIFIED_SCORE_RANGE_EMPTY,
  scoreT: UNIFIED_SCORE_RANGE_EMPTY,
  scoreX: UNIFIED_SCORE_RANGE_EMPTY,
  scoreN: UNIFIED_SCORE_RANGE_EMPTY,
  years: UNIFIED_SCORE_RANGE_EMPTY,
  outcome: '',
};

export const hasScoreRange = (r: UnifiedScoreRange) => r.min.trim() !== '' || r.max.trim() !== '';

/**
 * 絞り込み条件が有効か（検索ピルの「絞込」の強調と解除 × の表示に使う）。
 * showNonRs・includeCollapsedAccounts は図の表示オプション（ギアの設定）で、条件で事業を落とすものではないので数えない。
 */
export function hasActiveUnifiedFilter(f: UnifiedViewFilter): boolean {
  return (
    f.ministries.length > 0 ||
    f.accountTypes.length > 0 ||
    f.nameQuery.trim() !== '' ||
    f.awardScope !== 'all' ||
    f.budgetMin.trim() !== '' ||
    f.budgetMax.trim() !== '' ||
    f.spendingMin.trim() !== '' ||
    f.spendingMax.trim() !== '' ||
    f.recipientMin.trim() !== '' ||
    f.recipientMax.trim() !== '' ||
    f.projectQuery.trim() !== '' ||
    f.projectIds.length > 0 ||
    f.recipientQuery.trim() !== '' ||
    f.subcontract !== 'any' ||
    UNIFIED_SCORE_FIELDS.some(s => hasScoreRange(f[s.field])) ||
    hasScoreRange(f.years) ||
    f.outcome !== ''
  );
}

/** 政策評価スコア（/api/policy-summary の items を絞り込みに必要な 3 値へ落としたもの）。キーは事業ID の文字列 */
export type UnifiedPolicyScores = Record<string, { o: number | null; d: number | null; e: number | null; t: number | null; x: number | null; n: number | null; y: number | null; oi?: number; oa?: number }>;

/** applyFilter に渡す外部データ */
export interface UnifiedFilterContext {
  /** 政策評価スコア。未取得（undefined）のときはスコアの絞り込みを効かせない（取得前に事業が消えるのを避ける） */
  policy?: UnifiedPolicyScores;
}

/** 事業列の並べ替え（事業(支出) も従う）。amount=金額（既定） */
export const UNIFIED_PROGRAM_SORTS = ['amount', 'score-asc', 'score-desc', 'years', 'diff', 'ratio'] as const;
export type UnifiedProgramSort = (typeof UNIFIED_PROGRAM_SORTS)[number];

export const UNIFIED_PROGRAM_SORT_LABELS: Record<UnifiedProgramSort, string> = {
  amount: '金額',
  'score-asc': '総合点（低い順）',
  'score-desc': '総合点（高い順）',
  years: '継続年数（長い順）',
  diff: '差額（大きい順）',
  ratio: '差額%（大きい順）',
};

/** 列見出しに添える短い表記 */
export const UNIFIED_PROGRAM_SORT_SHORT: Record<UnifiedProgramSort, string> = {
  amount: '',
  'score-asc': '総合点の低い順',
  'score-desc': '総合点の高い順',
  years: '継続年数の長い順',
  diff: '差額の大きい順',
  ratio: '差額%の大きい順',
};

/**
 * 事業の並べ替えキー（事業ID → 値）と向き。applyTopN・sortForDisplay・offsetToReveal に渡す。
 * 値の無い事業は値のある事業の後ろ。同値・値無しどうしは金額の大きい順
 */
export interface UnifiedProgramRanking {
  values: ReadonlyMap<number, number>;
  order: 'asc' | 'desc';
}

/** プリセット（表示する列の組み合わせ）。設計 3.1 */
export type UnifiedPreset = 'full' | 'rs' | 'mof' | 'section';

export const UNIFIED_PRESET_LABELS: Record<UnifiedPreset, string> = {
  full: '統合',
  rs: 'RSのみ',
  mof: '予算書のみ',
  section: '項→目→事業',
};

export const UNIFIED_PRESET_COLUMNS: Record<UnifiedPreset, UnifiedColumn[]> = {
  full: ['revenue', 'account', 'ministry', 'section', 'program', 'program-spending', 'recipient'],
  rs: ['ministry', 'program', 'program-spending', 'recipient'],
  mof: ['revenue', 'account', 'ministry', 'organization', 'section', 'program'],
  section: ['section', 'koumoku', 'program', 'program-spending', 'recipient'],
};

/** 列ごとの表示数の既定。0 は無制限 */
export const DEFAULT_UNIFIED_TOP_N: Record<UnifiedColumn, number> = {
  revenue: 40,
  account: 0,
  ministry: 0,
  organization: 40,
  section: 40,
  koumoku: 40,
  program: 40,
  'program-spending': 40,
  recipient: 60,
  award: 60,
};

/** 集約ノードの名前に使う単位（「41項」のように件数で出す） */
export const UNIFIED_AGGREGATE_UNITS: Record<UnifiedColumn, string> = {
  revenue: '歳入科目',
  account: '会計',
  ministry: '所管',
  organization: '組織',
  section: '項',
  koumoku: '目',
  program: '事業',
  'program-spending': '事業',
  recipient: '支出先',
  award: '件の落札',
};

export const AGGREGATE_ID_PREFIX = '__others__';
export const aggregateId = (column: UnifiedColumn) => `${AGGREGATE_ID_PREFIX}${column}`;

export type { UnifiedColumn, UnifiedProgramKind };
