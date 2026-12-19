/**
 * 本サービスが用いる公開データの出典一覧。
 * 利用規約 第6条（app/terms/page.tsx）と LP の「出典と利用条件」（app/lp/page.tsx）で共用する。
 * 公共データ利用規約（PDL1.0）が求める「出典の個別表示と URL の記載」をここで満たすので、
 * データの公開元を増減したときはこの一覧も更新する。出典情報の更新日と規約本文の改定日は分ける。
 */
import { IGOMUNI_DATASET, IGOMUNI_URL, IGOMUNI_VERSION, REQUEST_INDEX_URL } from './budget-request-sources';

export const SOURCES_UPDATED = '2026年12月20日';
const MOF_TERMS = 'https://www.mof.go.jp/about_mof/notice/index.html';

export type DataSource = {
  /** 公開元の名称（出典表示に用いる） */
  name: string;
  /** 公開元の URL（出典表示に用いる） */
  href: string;
  /** 公開元の利用規約のページ（公開元の名称と異なる場所にある場合のみ） */
  termsHref?: string;
  /** 公開元が定める利用条件と、本サービスでの表示方法 */
  terms: string;
};

export const DATA_SOURCES: readonly DataSource[] = [
  { name: '行政事業レビュー見える化サイト（内閣官房・RSシステム）', href: 'https://rssystem.go.jp/', termsHref: 'https://rssystem.go.jp/terms', terms: '公共データ利用規約（PDL1.0）準拠。チームみらいがレビューシート・基金シート・セグメントシート・公開APIのデータを整理・集計。外部連携データには各提供元の条件が適用されます。' },
  { name: '各府省・機関の歳出概算要求書（財務省の掲載先一覧）', href: REQUEST_INDEX_URL, terms: 'チームみらいが明細表の科目と金額を整理し、千円単位の額を円に換算。原資料の利用条件は掲載元ごとに異なります。' },
  { name: `${IGOMUNI_DATASET}（${IGOMUNI_VERSION}）`, href: IGOMUNI_URL, terms: '経済産業省・公正取引委員会の2027年度概算要求と、2023〜2026年度の推移に抽出データを利用。MITライセンスは同プロジェクトのコードに適用され、データは各出典の条件に従います。' },
  { name: '財務省 予算書・決算書データベース', href: 'https://www.bb.mof.go.jp/', termsHref: 'https://www.bb.mof.go.jp/terms/', terms: '原則PDL1.0準拠。予算書・決算書の金額を会計や科目ごとに集計。' },
  { name: '会計検査院Webサイト（検査報告データベース）', href: 'https://report.jbaudit.go.jp/', termsHref: 'https://www.jbaudit.go.jp/general/term.html', terms: '原則PDL1.0準拠。検査報告の指摘事項を整理。' },
  { name: '財務省 予算執行調査', href: 'https://www.mof.go.jp/policy/budget/topics/budget_execution_audit/', termsHref: MOF_TERMS, terms: '原則PDL1.0。調査結果を整理。' },
  { name: '財務省 租税特別措置の適用実態調査', href: 'https://www.mof.go.jp/tax_policy/reference/stm_report/', termsHref: MOF_TERMS, terms: '原則PDL1.0。原表Excelの行番号と原本のハッシュを保持。' },
  { name: '総務省 家計調査（e-Stat 政府統計の総合窓口）', href: 'https://www.e-stat.go.jp/', termsHref: 'https://www.e-stat.go.jp/terms-of-use', terms: '政府統計の総合窓口の利用規約。出典を明記。' },
  { name: '国税庁法人番号公表サイト', href: 'https://www.houjin-bangou.nta.go.jp/', termsHref: 'https://www.houjin-bangou.nta.go.jp/riyokiyaku/', terms: '原則PDL1.0準拠。法人番号を支出先の照合に利用。' },
  { name: 'e-Gov法令検索', href: 'https://laws.e-gov.go.jp/', termsHref: 'https://www.e-gov.go.jp/terms', terms: '原則PDL1.0。RSシステムの根拠法令名等の提供元。' },
  { name: 'Wikidata', href: 'https://www.wikidata.org/', terms: '構造化データはCC0。' },
  { name: 'Wikipedia', href: 'https://ja.wikipedia.org/', terms: '冒頭文はCC BY-SA 4.0で出典とリンクを表示。' },
];

/** 公共データ利用規約（PDL1.0）の原文（デジタル庁） */
export const PUBLIC_DATA_LICENSE_URL = 'https://www.digital.go.jp/resources/open_data/public_data_license_v1.0';
