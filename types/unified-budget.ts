/**
 * 統合ビュー（/budget-sankey）用の統合グラフ。
 *
 * 当初・補正・決算の同じ基準の税目・款別歳入を会計へ接続する。国の歳出予算（一般会計＋特別会計）は
 * MOF予算書の階層（会計→所管→組織/勘定→項→目）で流し、
 * 目から RS事業（→ 支出）へ、RS事業が無い分は非事業支出の区分または「未突合」へ落とす。
 * 設計: docs/tasks/20260913_0428_財務省予算書とRS事業の完全統合サンキー設計.md（3章）
 * 生成: scripts/generate-unified-budget-graph.ts、検証: scripts/validate-unified-budget-graph.ts
 *
 * 金額の基準:
 * - 会計〜目〜事業区分の流量は MOF目の `basisBudgetType`（既定: 当初予算）の金額。補正予算の目は
 *   「改予算額」で当初と識別子が一致しない目が多く（2024年度: 843件）、単純合算すると二重計上になる
 *   ため予算種別は1つに固定する。
 * - RS事業ノードの value は図の流入額。目からの流入がシート額より少ないときは擬似ノード
 *   `outside` から差額を流す。流入が上回る場合もあるため、表示・絞り込みには基準ごとに
 *   budgetSummary から取り出す金額を使う。府省庁基準は rsCurrentBudget を使う。
 * - 事業(支出)・支出先は sankey-svg-{RSシート年度}-graph.json をそのまま引き継ぐ（執行年度のみ）。
 */

import type { BudgetBreakdownItem, BudgetSummary } from './sankey-svg';
import type { MOFBudgetType } from './mof-jikou';
import type { ProcurementMatchRule, ProcurementMatchTier } from '@/app/lib/procurement-match';
import type { MofRsAmountKind } from './mof-rs-kou-moku-linkage';

/** 列。左から右へ。ページ側は列単位で表示/非表示（畳み込み）できる */
export type UnifiedColumn =
  | 'revenue'
  | 'account'
  | 'ministry'
  | 'organization'
  | 'section'
  | 'koumoku'
  | 'program'
  | 'program-spending'
  | 'recipient'
  | 'award';

export const UNIFIED_COLUMNS: readonly UnifiedColumn[] = [
  'revenue',
  'account',
  'ministry',
  'organization',
  'section',
  'koumoku',
  'program',
  'program-spending',
  'recipient',
  'award',
] as const;

export const UNIFIED_COLUMN_LABELS: Record<UnifiedColumn, string> = {
  revenue: '歳入',
  account: '会計',
  ministry: '所管',
  organization: '組織/勘定',
  section: '項',
  koumoku: '目',
  program: '事業',
  'program-spending': '事業(支出)',
  recipient: '支出先',
  award: '落札',
};

/**
 * 事業列（program）のノード種別。
 * - rs: RS事業（個別）
 * - transfer: 他会計へ繰入（使途別分類6。純計では控除される会計間重複）
 * - debt: 国債費（主要経費20）
 * - local-transfer: 地方交付税・地方特例交付金・地方譲与税（主要経費31/32/33）
 * - reserve: 予備費（主要経費98・目的別107〜110）
 * - personnel: 人件費・旅費（使途別分類1/2）と、共済組合負担金・退職者給付金など人件費に準じる目（目名で判定）
 * - non-program: 補填金・利子などの金融取引、年金制度の間の資金移転（共済組合連合会等交付金）、政党交付金。
 *   目名で明らかに事業でないと分かる支出で、制度上レビューシートの対象外と推定
 * - unmatched: 上記のいずれでもなく RS事業も付かない残余。事業費・補助・委託・施設など、対応づけ漏れの可能性（要精査。品質指標）
 * - outside: 擬似ノード。事業ノードの歳出予算現額と目からの流入の差分（補正・繰越・予備費等・未突合）
 */
export type UnifiedProgramKind =
  | 'rs'
  | 'transfer'
  | 'debt'
  | 'local-transfer'
  | 'reserve'
  | 'personnel'
  | 'non-program'
  | 'unmatched'
  | 'outside';

export const UNIFIED_PROGRAM_KIND_LABELS: Record<UnifiedProgramKind, string> = {
  rs: 'RS事業',
  transfer: '他会計へ繰入',
  debt: '国債費',
  'local-transfer': '地方財政移転（交付税等）',
  reserve: '予備費',
  personnel: '人件費・旅費等',
  'non-program': '給付・金融取引など（RS対象外と推定）',
  unmatched: '未突合（対応づけ漏れの可能性）',
  outside: '予算書外（補正・繰越・予備費等）／未突合分',
};

export interface UnifiedNode {
  id: string;
  col: UnifiedColumn;
  name: string;
  /** 円 */
  value: number;
  /** 歳入の区分。会計・勘定間の受入を新たな税収と混同しないため区別する */
  revenueKind?: 'tax' | 'bond' | 'insurance' | 'internal-transfer' | 'other';
  revenueCategory?: string;
  /** 元予算書の歳入額。表示の絞り込み・按分とは別に保持する */
  revenueAmount?: number;
  revenueBasis?: UnifiedBasis;
  /** 事業列のみ。RS事業は 'rs'、擬似ノードは 'outside' */
  kind?: UnifiedProgramKind;
  /** account〜koumoku 列 */
  accountType?: 'general' | 'special';
  /** MOF所管（account〜koumoku 列、事業列のRS事業は rsMinistry を使う） */
  ministry?: string;
  /** 組織（一般会計）または特別会計名（特別会計） */
  organization?: string;
  subAccount?: string;
  sectionCode?: string;
  sectionName?: string;
  subItemCode?: string;
  subItemName?: string;
  majorExpenseCode?: string;
  purposeCode?: string;
  objectiveCode?: string;
  /** MOF予算書の出典ページ（目ノード） */
  sourceUrl?: string;
  /** 概算要求書の「項」から明細画面を直接開く。 */
  requestKouId?: string;
  /** 一般会計は億円単位の丸め差があるため、所管が揃う場合だけ原表の総額を表示する。 */
  requestTotal?: { published: number; itemized: number };
  /** RS事業（program / program-spending） */
  projectId?: number;
  /** RS側の府省庁名（MOF所管と異なることがある: 林野庁→農林水産省 等） */
  rsMinistry?: string;
  /**
   * RS事業の歳出予算現額（当初＋補正＋繰越＋予備費。旧 /sankey-svg が表示していた値）。
   * 基準に依存しないので、当初予算 0 円（補正・繰越のみ）の事業もここには値が入る。
   * 府省庁基準（RSの基準）はこの値を使う。value は基準ごとの流入額。
   */
  rsCurrentBudget?: number;
  accountCategory?: 'general' | 'special' | 'both';
  budgetSummary?: BudgetSummary;
  /** 事業列のRS事業のみ。会計区分・歳出項目ごとの予算内訳（サイドパネルの予算・執行アコーディオン用） */
  budgetBreakdown?: BudgetBreakdownItem[];
  /**
   * 再委託ブロック階層数（事業列のRS事業のみ・2以上＝再委託ありの場合のみ）。
   * sankey-svg の project-budget ノード（subcontracts-{年度}.json の maxDepth）から引き継ぐ。
   * 未設定 = 再委託の記載なし。絞り込み（filter.subcontract）が使う
   */
  subcontractDepth?: number;
  /** 再委託ブロックの支出先名一覧（事業列のRS事業・再委託ありのみ）。支出先名の絞り込み「再委託先を含む」が使う */
  subcontractRecipients?: string[];
  /** 支出先ノード（sankey-svg から引き継ぎ） */
  representativeCorporateNumber?: string;
  corporateNumberCount?: number;
  /**
   * 既定で折り畳んで表示する会計（国債整理基金特別会計・交付税及び譲与税配付金特別会計）。
   * 展開しないと他の会計が視認できないほど大きい
   */
  collapsedByDefault?: boolean;
  /** 上流を持たない擬似ノード（列畳み込み時にそのまま残す） */
  standalone?: boolean;
  /** 落札列のノード: 調達ポータルの落札 1 件（procurement-links-{シート年度}.json） */
  award?: UnifiedAward;
}

/** 支出の公表前に、落札の対象年度を判断した根拠。予算の充当額・支払年度は未確認。 */
export interface AwardFiscalEvidence {
  kind: 'budget' | 'period' | 'archive';
  period: string;
  note: string;
  source: { label: string; url: string };
  /** 調達ポータルの落札実績（全件または差分） */
  recordUrl: string;
  unitContract?: boolean;
}

/** 落札列のノードが持つ落札の情報と、照合した RS の契約 */
export interface UnifiedAward {
  caseNo: string;
  /** 落札決定日（YYYY-MM-DD） */
  date: string;
  /** 落札価格（円。単価契約は総額とは限らない） */
  yen: number;
  ministry: string;
  method: string;
  vendor: string;
  corporateNumber: string;
  /** 照合した RS の契約がすべて一致なら exact、すべて推定なら estimated、混ざっていれば mixed */
  tier: 'exact' | 'estimated' | 'mixed';
  /**
   * prior-year: 支払いの実績（RS の執行）がまだ無い年度の落札を、前年度の RS の契約から事業へ仮につないだもの。
   * 帯の額は税込の落札価格で、contracts は手がかりにした前年度の契約（priorAmount がその金額）
   */
  basis?: 'prior-year';
  /** 予算条件・履行期間で年度を推定したもの。RSと未照合なので contracts は空。 */
  fiscalEvidence?: AwardFiscalEvidence;
  contracts: { projectId: number; recipientName: string; overview: string; amount: number; priorAmount?: number; tier: ProcurementMatchTier; rule: ProcurementMatchRule }[];
}

/** 年度の推定と、RSの事業・支払との対応付けを分ける。 */
export type RequestAward = Omit<UnifiedAward, 'tier' | 'contracts' | 'basis' | 'fiscalEvidence'> & {
  title: string;
  fiscalEvidence: AwardFiscalEvidence;
};

export interface UnifiedEdge {
  source: string;
  target: string;
  /** 円 */
  value: number;
  /** 同一目に複数事業が付き合計が目額を超えたため比例縮小した（rawValue が縮小前） */
  isScaled?: boolean;
  rawValue?: number;
  /** 推定値（決算の按分など） */
  estimated?: boolean;
  /**
   * 推定の対応。note / amount+name / reviewed: RS 2-2 の項・目が空欄の行を、補足情報・金額と名前・確認済みの対応表で結びつけた。
   * award-office: 発注所管と案件の対応のみ。値は掲載価格で、所管の歳出に加算しない
   * procurement: 支出先→落札で、件名が似ていて RS の金額が落札価格より小さい（金額では確かめられない）
   */
  inferred?: 'note' | 'amount+name' | 'reviewed' | 'procurement' | 'award-office';
}

/**
 * 予算の基準（当初・補正・決算）。統合グラフは基準ごとに別ファイルとして生成する
 * （unified-budget-{年度}-{basis}-graph.json）。
 * - initial: MOF 当初予算の目額 / RS事業は当初予算
 * - supplementary: MOF 補正予算（第1号）の目額（改予算額。補正予算書に載る目のみ）/ RS事業は当初+補正
 * - settlement: MOF 決算の支出済歳出額 / RS事業は執行額
 * 目の識別子が予算種別間で完全には一致しない（補正は「…外N目」に束ねられる）ため、基準をまたいだ合成はしない
 */
export type UnifiedBasis = 'initial' | 'supplementary' | 'settlement' | 'ministry' | 'request';

export const UNIFIED_BASES: readonly UnifiedBasis[] = ['initial', 'supplementary', 'settlement', 'ministry', 'request'];

/**
 * 「府省庁」は予算の基準ではなく紐づけの基準: MOF 予算書（会計〜目）を使わず、旧 /sankey-svg と同じ
 * RS システムの府省庁 → 事業 の紐づけで見る。値は当初予算ファイルの RS事業値（RS 当初予算）。
 * 別ファイルは持たず、当初予算の統合グラフをクライアント側で組み替える（app/lib/unified-budget/transform.ts toRsMinistryGraph）
 */
export const isRsMinistryBasis = (basis: UnifiedBasis): boolean => basis === 'ministry';

/** 基準 → 読むファイルの基準（府省庁は当初予算ファイルの上に載せる） */
export const unifiedFileBasis = (basis: UnifiedBasis, year?: number): Exclude<UnifiedBasis, 'ministry'> =>
  basis !== 'ministry' ? basis : year !== undefined && UNIFIED_BASES_BY_YEAR[year]?.includes('request') ? 'request' : 'initial';

export const UNIFIED_BASIS_LABELS: Record<UnifiedBasis, string> = {
  initial: '当初予算',
  supplementary: '補正予算',
  settlement: '決算',
  ministry: '府省庁',
  request: '概算要求等',
};

/** 列見出しに添える MOF 側の測定量 */
export const UNIFIED_BASIS_MOF_MEASURE: Record<UnifiedBasis, string> = {
  initial: '当初予算',
  supplementary: '補正後（改予算額）',
  settlement: '支出済額',
  ministry: '歳出予算現額',
  request: '概算要求等',
};

/** 列見出しに添える RS事業側の測定量（執行年度） */
export const UNIFIED_BASIS_RS_MEASURE: Record<UnifiedBasis, string> = {
  initial: '当初予算',
  supplementary: '当初＋補正',
  settlement: '執行額',
  ministry: '歳出予算現額',
  request: '翌年度要求額',
};

/** 基準 → MOF 予算種別 */
export const UNIFIED_BASIS_MOF_BUDGET_TYPE: Record<Exclude<UnifiedBasis, 'request'>, MOFBudgetType> = {
  initial: '当初予算',
  supplementary: '補正予算（第1号）',
  settlement: '決算',
  ministry: '当初予算',
};

/** 年度ごとに生成済みの基準。決算は年度終了後、補正は補正予算成立後に増える */
export const UNIFIED_BASES_BY_YEAR: Record<number, readonly UnifiedBasis[]> = {
  2023: ['initial', 'supplementary', 'settlement', 'ministry'],
  2024: ['initial', 'supplementary', 'settlement', 'ministry'],
  2025: ['initial', 'supplementary', 'ministry'],
  2026: ['initial', 'supplementary', 'ministry'],
  2027: ['request', 'ministry'],
};

export const unifiedGraphFileName = (budgetYear: number, basis: UnifiedBasis) => `unified-budget-${budgetYear}-${unifiedFileBasis(basis, budgetYear)}-graph.json`;

/** 府省庁基準で使う列（予算総計 → RS府省庁 → 事業 → 事業(支出) → 支出先 → 落札。総計は会計列に置く） */
export const UNIFIED_RS_MINISTRY_COLUMNS: readonly UnifiedColumn[] = ['account', 'ministry', 'program', 'program-spending', 'recipient', 'award'];
/** 府省庁基準の列見出し（会計列は予算総計、所管列は府省庁） */
export const UNIFIED_RS_MINISTRY_COLUMN_LABELS: Record<UnifiedColumn, string> = {
  ...UNIFIED_COLUMN_LABELS, account: '予算総計', ministry: '府省庁',
};
/** 図・詳細・AIで同じ列名を使う。 */
export const unifiedColumnLabels = (basis?: UnifiedBasis) =>
  basis === 'ministry' ? UNIFIED_RS_MINISTRY_COLUMN_LABELS : UNIFIED_COLUMN_LABELS;
/** 府省庁基準の事業の値（旧 /sankey-svg と同じ歳出予算現額） */
export const UNIFIED_RS_MINISTRY_MEASURE = '歳出予算現額';
/** 府省庁基準の RS府省庁ノード ID の接頭辞（MOF 所管 `min-` と衝突させない） */
export const RS_MINISTRY_ID_PREFIX = 'min-rs-';
export const rsMinistryId = (name: string) => `${RS_MINISTRY_ID_PREFIX}${name}`;
/** 府省庁基準の予算総計ノード（旧 /sankey-svg の total 相当） */
export const RS_TOTAL_ID = 'total-rs';
export const RS_TOTAL_NAME = '予算総計';

export interface UnifiedGraphMetadata {
  /** 予算年度（MOF会計年度） */
  budgetYear: number;
  /** 予算の基準（当初・補正・決算）。旧ファイルには無い */
  basis?: UnifiedBasis;
  /** 基準の表示名（当初予算 / 補正予算 / 決算） */
  basisLabel?: string;
  /** RS事業ノードの測定量の表示名（執行年度のみ。当初予算 / 当初＋補正 / 執行額） */
  rsMeasureLabel?: string;
  /** 正としたRSシート年度 */
  rsSheetYear: number;
  /** 事業(支出)・支出先の列があるか（執行年度 = シート年度-1 のみ） */
  hasSpending: boolean;
  /** RS側金額の意味（'request' は翌年度要求額。要求→査定ビュー） */
  rsAmountKind: MofRsAmountKind;
  /** 会計〜目の流量の基準となるMOF予算種別 */
  basisBudgetType: MOFBudgetType | '概算要求等';
  eraLabel: string;
  unit: 'yen';
  generatedAt: string;
  /** 接続した歳入の科目別CSVを収録したZIPの出典・ハッシュ */
  revenueSources?: Array<{ url: string; sha256: string; retrievedOn: string }>;
  totals: {
    /** 会計列の合計（一般＋特別。会計間の繰入を含む重複込み） */
    gross: number;
    /** 他会計へ繰入（使途別分類6）の合計 */
    transfer: number | null;
    /** gross − transfer */
    net: number | null;
    /** 事業列のうちRS事業ノードに流れた額（目→事業） */
    rsLinked: number;
    /** 描画用のRS事業ノードの流入合計。事業の金額合計には表示ノードを使う */
    rsProgram: number;
    /** 擬似ノード outside からの流入合計 */
    outside: number;
    /** 目→事業の縮小で切り捨てた額（RS側の計上が目額を超えた分） */
    scaledDown: number;
    /** 事業区分ごとの額 */
    byKind: Record<UnifiedProgramKind, number>;
    /** 参考: 政府関係機関（グラフには含めない） */
    agency: number;
    /** 参考: mof-budget-overview の純計（同じ年度があれば） */
    overviewNet: number | null;
  };
  counts: Record<UnifiedColumn, number> & { edges: number; scaledEdges: number };
  /** 既定で折り畳む会計ノードID */
  collapsedAccounts: string[];
  notes: string[];
}

export interface UnifiedGraph {
  metadata: UnifiedGraphMetadata;
  nodes: UnifiedNode[];
  edges: UnifiedEdge[];
}
