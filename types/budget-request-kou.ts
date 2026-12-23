/**
 * 概算要求を「項」の粒度で見るための型（/budget-requests の項一覧・詳細）。
 * 元は public/data/budget-requests-{FY}.json の明細表の行（app/lib/budget-request-kou.ts で組み立てる）。
 * 金額はすべて円。
 */

/** 前年度予算との関係。前年度が 0・空欄なら新規、要求が 0 なら前年度限り（皆減） */
export type RequestKouPattern = 'continuing' | 'new' | 'ended';

export interface RequestKouRow {
  /** 項の識別子（会計・組織/勘定・項コード・項名・額から作る。データ更新で変わりうる） */
  id: string;
  /** この額で同じ項を載せている府省（共管の特会は複数） */
  ministries: string[];
  account: string | null;
  /** 一般会計の組織名、または特別会計の勘定名。どちらも無ければ null */
  organization: string | null;
  kouCode: string;
  kouName: string;
  requestYen: number | null;
  previousYen: number | null;
  /** 要求額が「事項要求」（額を示さない要求）を含む */
  itemRequest: boolean;
  pattern: RequestKouPattern;
  /** 目の名前に「繰入」を含む（他会計への繰入）。横断で足すと二重計上になる */
  transfer: boolean;
  jikouCount: number;
  mokuCount: number;
  /** この項の目と歳出予算項目が一致した RS 事業の数（項・目の一致だけ数える） */
  rsProjectCount: number;
  /** 抽出時の検証上の注意（小計不一致など）がある */
  hasWarnings: boolean;
  /** 外部（igomuni）の抽出から取り込んだ資料 */
  external: boolean;
  url: string;
  page: number | null;
  documentTitle: string;
  /** 年度ごとの要求額（RequestKouListResponse.historyYears の順。たどれない年度は null）。推移データが無ければ空 */
  trend: (number | null)[];
}

export interface RequestKouListResponse {
  requestedFY: number;
  generatedAt: string;
  rows: RequestKouRow[];
  /** 一般会計の項の合計（資料間で重複しない） */
  generalAccount: { requestYen: number; previousYen: number; organizations: number };
  ministries: string[];
  coverage: { ministries: number; documents: number; extractedDocuments: number; records: number };
  rsLinkedProjects: number;
  rsSheetYear: number;
  /** 推移の年度（古い順。当年度を含む）。推移データが無ければ空 */
  historyYears: number[];
  /** 推移の出典 */
  historySource: string | null;
}

export interface RequestMokuRow {
  code: string;
  name: string;
  requestYen: number | null;
  previousYen: number | null;
  itemRequest: boolean;
  page: number | null;
}

export interface RequestJikouRow {
  code: string;
  name: string;
  requestNumber: string | null;
  requestYen: number | null;
  previousYen: number | null;
  itemRequest: boolean;
  page: number | null;
  /** 同じ名前の目は合算済み（事項内の小区分をまたいで同名の目が出るため） */
  moku: RequestMokuRow[];
}

export interface RequestKouProject {
  pid: string;
  name: string;
  ministry: string;
  /** その事業が使う、この項の目 */
  moku: string[];
  /** RS 記載のその事業の当初予算（この項に対応した目の記載分） */
  rsBudgetYen: number | null;
  /** RS 記載のその事業の翌年度要求額（この項に対応した目の記載分） */
  rsNextRequestYen: number | null;
}

export interface RequestKouDetail {
  row: RequestKouRow;
  jikou: RequestJikouRow[];
  projects: RequestKouProject[];
  rsSheetYear: number;
  notes: string[];
  /** 年度推移（古い順。当年度を含む）。推移データが無ければ空 */
  history: RequestKouHistoryPoint[];
}

/** 項の 1 年度分。requestYen はその年度の要求額、previousYen はその年度の要求書に載る前年度の当初予算額 */
export interface RequestKouHistoryPoint {
  fy: number;
  requestYen: number | null;
  previousYen: number | null;
  url: string;
  page: number | null;
  /** その年度の項名・組織（名称変更をつないだときに違う） */
  kouName: string;
  organization: string | null;
}

/** 過年度の項 1 行: [会計, 組織/勘定, 項名, 府省, 要求額, 前年度予算額, urls の添字, ページ] */
export type PastKouTuple = [string | null, string | null, string, string[], number | null, number | null, number, number | null];

/** scripts/generate-budget-request-history.ts の生成物（過年度の項の一覧。当年度とのつなぎは読み込み時） */
export interface BudgetRequestHistoryFile {
  schemaVersion: 2;
  /** つなぐ先の当年度 */
  requestedFY: number;
  /** 過年度（古い順） */
  years: number[];
  generatedAt: string;
  source: string;
  /** 年度ごとの一般会計の項の合計（その年度の全部の項。確認用） */
  generalTotals: { fy: number; requestYen: number; previousYen: number; kou: number }[];
  urls: string[];
  /** 年度 → 項の一覧 */
  past: Record<string, PastKouTuple[]>;
}
