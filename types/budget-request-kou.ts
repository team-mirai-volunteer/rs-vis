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
}

export interface RequestKouListResponse {
  requestedFY: number;
  generatedAt: string;
  rows: RequestKouRow[];
  /** 一般会計の組織の総計行の合計（資料間で重複しない） */
  generalAccount: { requestYen: number; previousYen: number; organizations: number };
  ministries: string[];
  coverage: { ministries: number; documents: number; extractedDocuments: number; records: number };
  rsLinkedProjects: number;
  rsSheetYear: number;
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
  /** RS 記載のその事業の当初予算（この項の目の分の合計） */
  rsBudgetYen: number;
  /** RS 記載のその事業の翌年度要求額（この項の目の分の合計） */
  rsNextRequestYen: number;
}

export interface RequestKouDetail {
  row: RequestKouRow;
  jikou: RequestJikouRow[];
  projects: RequestKouProject[];
  rsSheetYear: number;
  notes: string[];
}
