/**
 * API応答に同梱する共通メタ情報（データ留意事項・年度検証）。
 * 全APIで metadata.notes として同じ文言を返し、AIエージェント等の誤読を防ぐ。
 */
import { NextResponse } from 'next/server';

import { DEFAULT_API_SHEET_YEAR, SUPPORTED_YEARS, type SupportedYear } from '@/types/rs-year';
import { RS_COVERAGE_NOTE, RS_EDITION_NOTE } from '@/app/lib/rs-fiscal-year';
export { SUPPORTED_YEARS, type SupportedYear } from '@/types/rs-year';

export const DEFAULT_YEAR: SupportedYear = DEFAULT_API_SHEET_YEAR;

/** 対象外の year への 400 応答の文言 */
export const YEAR_ERROR = `対応していない年度です（${SUPPORTED_YEARS.join(' | ')}）`;

/** year パラメータの検証。未指定はデフォルト、対象外は null を返す（呼び出し側で400にする） */
export function parseYear(value: string | null): SupportedYear | null {
  if (value == null || value === '') return DEFAULT_YEAR;
  return (SUPPORTED_YEARS as readonly string[]).includes(value)
    ? (value as SupportedYear)
    : null;
}

/** 全API共通のデータ留意事項 */
export const COMMON_NOTES: readonly string[] = [
  'RS の金額は1円単位です',
  'year は行政事業レビューのシートの年で、year=YEAR のデータは YEAR-1年度の予算と執行を表します（例: year=2025 は2024年度の予算・執行。metadata.fiscalYear が予算の年度）',
  'null は未確定・未報告です。0 として数えたりグラフに描いたりしないでください',
  RS_COVERAGE_NOTE,
  RS_EDITION_NOTE,
  '「その他」(支出先名がそのまま報告されたもの)と「その他の支出先」(表示件数制限からの集計ノード)は別物です',
];

/** 支出先（受領側）系APIに追加する留意事項 */
export const RECIPIENT_NOTES: readonly string[] = [
  '直接受注額と再委託受注額の合算は二重計上になります。常に分離して扱ってください',
  '同一支出先が1事業内の複数ブロックに出現する場合があります（appearancesは全件保持、集計済み値はtotalsを参照）',
];

/** 品質スコア系APIに追加する留意事項 */
export const QUALITY_SCORE_NOTES: readonly string[] = [
  '金額が0でも、実績はbudgetAmountStatus・execAmountStatusがreported、要求額はrequestAmountMissingがfalseの場合だけ原票に0円の記載があります',
  '要求年度のrequestAmountStatusは、reportedが金額記載あり、blankが要求欄の空欄、no-rowが前年度の行なし、unverifiedが未確認です',
  '支出先合計と再委託を除く支出は spendTotalStatus・spendNetTotalStatus が reported のときに金額を確認できます。blank は未記載、no-route は直接の経路を確認できない場合です',
  'spendingCheck がある場合は執行額との比較を保留します。no-direct-route は直接の経路不明、no-direct-amount は直接支出額未記載で、spendNetTotal の0は実支出0円を示しません。matches-next-level は次の段階の合計と執行額が一致しています',
  'axisBudget と totalScore は機械計算を含む内部の品質指標です。評価一覧の総合点 overallScore には収支の一致を算入していません',
  '品質スコアは報告の形式品質（支出先の特定可能性・使途の説明性・成果設計の明確さ）を測るものであり、資金経路の透明性や事業の実効性そのものを保証しません',
  '例: 支出先が執行団体1件のみの事業はスコアが高く出ますが、その先の資金の流れはレビューデータに現れません',
  'axisStructure（構造の整合性）は参考表示であり総合スコアには算入されません',
];

/** 共通メタデータの組み立て */
export function buildMetadata(
  year: SupportedYear,
  extra?: Record<string, unknown>,
  extraNotes?: readonly string[],
): Record<string, unknown> {
  return {
    year: Number(year),
    /** 予算の年度（シートの年の前年度） */
    fiscalYear: Number(year) - 1,
    unit: 'JPY',
    generatedAt: new Date().toISOString(),
    notes: [...COMMON_NOTES, ...(extraNotes ?? [])],
    ...extra,
  };
}

/**
 * 全APIルート共通のキャッシュヘッダ。
 * データはデプロイ時のみ更新されるため、CDNで1日キャッシュ + 1週間 stale 配信を許容する。
 */
export const API_CACHE_CONTROL = 'public, s-maxage=86400, stale-while-revalidate=604800';

/**
 * 予期しない例外を 500 として返す共通ハンドラ。
 * 詳細はサーバーログにのみ記録し、クライアントには汎用文言を返す（内部情報の漏洩防止）。
 */
export function serverErrorResponse(context: string, e: unknown): NextResponse {
  console.error(`[${context}]`, e);
  return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
}
