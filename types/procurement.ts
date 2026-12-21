/**
 * 調達ポータル（デジタル庁）の落札実績オープンデータ（全件データ）。仕様: docs/procurement.md
 *
 * 年度ファイル（`public/data/procurement-{年度}.json.gz`）の 1 行は、原本の CSV の 1 行。
 * 列の並びは原本と同じ。落札者だけは、同じ（商号又は名称・法人番号）の組を `vendors` にまとめ、行はその添字を持つ。
 * 府省コード・入札方式コードは原本のまま持つ。名前は `procurement-meta.json.gz` で引く。
 */

/**
 * 1 行。並びは原本の列と同じ: 調達案件番号、調達案件名称、落札決定日（YYYY-MM-DD）、落札価格、府省コード、入札方式コード、落札者（`vendors` の添字）。
 * 落札価格は円。原本は小数 2 桁で、円未満が 0 でない行（単価契約の単価とみられる）がある。
 */
export type ProcurementRow = [caseNo: string, name: string, date: string, yen: number, ministry: string, method: string, vendor: number];

/** 年度ファイル */
export interface ProcurementYearData {
  schemaVersion: 1;
  /** 会計年度。原本のファイルの年度で、落札決定日はその年の 4 月〜翌年 3 月 */
  year: number;
  /** 落札者: [商号又は名称, 法人番号]。原本の法人番号が空なら空文字 */
  vendors: [string, string][];
  rows: ProcurementRow[];
}

/** 原本 zip 1 つの記録 */
export interface ProcurementSourceFile {
  year: number;
  url: string;
  zipSha256: string;
  zipBytes: number;
  csvSha256: string;
  rows: number;
  /** その年度の落札決定日の最小・最大（0 行なら空文字） */
  dateMin: string;
  dateMax: string;
}

/** `procurement-meta.json.gz` */
export interface ProcurementMeta {
  schemaVersion: 1;
  source: { page: string; terms: string; credit: string };
  /** 原本を取得した日時（ISO 8601） */
  retrievedAt: string;
  /** 仕様書の版（例: 令和 8 年 10 月版） */
  specEdition: string;
  /** 公開データに入れた年度（昇順） */
  years: ProcurementSourceFile[];
  /** 府省コード → 名称（仕様書 3.1 の全件） */
  ministries: [code: string, name: string][];
  /** 入札方式コード → 名称（仕様書 3.2 の全件） */
  methods: [code: string, name: string][];
  /** 画面・API が合計に添える注意 */
  notes: string[];
}
