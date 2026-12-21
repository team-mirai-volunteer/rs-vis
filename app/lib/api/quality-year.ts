/**
 * /quality 系 API の年度。
 *
 * 通常の年度（2024・2025・2026）は RS シート年度で、採点結果 project-quality-scores-{年度}.json がある。
 * 'r2026'・'r2027' は「要求ベースの仮想年度」: 最新シート（2026）の採点結果をそのまま使い、予算額だけを
 * その年度の要求額（前年度の行の「翌年度要求額」）に置き換えて見せる。執行額は無い。
 * 他の API（事業詳細・支出先など）はシート年度しか受けないので、
 * 呼び出し側は qualitySourceYear() でシート年度に戻してから叩く。
 */

import { SUPPORTED_YEARS, type SupportedYear } from '@/types/rs-year';

export const QUALITY_YEARS = ['2024', '2025', '2026', 'r2026', 'r2027'] as const;
export type QualityYear = (typeof QUALITY_YEARS)[number];
/** 年度セレクトの並び（要求年度 → 実績の新しい順） */
export const QUALITY_YEAR_OPTIONS: readonly QualityYear[] = ['r2027', 'r2026', '2026', '2025', '2024'];

/** 要求ベースの仮想年度 → 採点結果を持つシート年度 */
const SOURCE_YEAR: Partial<Record<QualityYear, SupportedYear>> = { r2026: '2026', r2027: '2026' };

export function parseQualityYear(value: string | null): QualityYear | null {
  if (value == null || value === '') return '2024';
  return (QUALITY_YEARS as readonly string[]).includes(value) ? (value as QualityYear) : null;
}

// 公開済みの year=2026 は要求年度。2026年版の実績は sheetYear=2026 で指定する。
export function parseQualityApiYear(params: URLSearchParams): QualityYear | null {
  const sheet = params.get('sheetYear');
  if (sheet !== null) return SUPPORTED_YEARS.find(year => year === sheet) ?? null;
  const year = params.get('year');
  return year === '2026' ? 'r2026' : parseQualityYear(year);
}

export function qualityYearQuery(year: string | number): string {
  return String(year) === '2026' ? 'sheetYear=2026' : `year=${year}`;
}

/** 採点結果・事業詳細を読むシート年度 */
export function qualitySourceYear(year: QualityYear): SupportedYear {
  return SOURCE_YEAR[year] ?? (year as SupportedYear);
}

/** 予算額が翌年度要求額に置き換わっている年度か */
export function isRequestYear(year: QualityYear): boolean {
  return SOURCE_YEAR[year] !== undefined;
}

/** 応答の year。シート年度は従来どおり数値、要求年度はキー（'r2027' など）のまま返す */
export type QualityYearValue = number | string;
export const qualityYearValue = (year: QualityYear): QualityYearValue => isRequestYear(year) ? year : Number(year);

export const QUALITY_YEAR_ERROR = `対応していない年度です（${QUALITY_YEARS.join(' | ')}）`;
/** year・sheetYear の両方を受ける API（parseQualityApiYear）のエラー。year=2026 は要求年度なので、2026 年版の実績は sheetYear で指定する */
export const QUALITY_API_YEAR_ERROR = `対応していない年度です（year=${QUALITY_YEARS.filter(y => y !== '2026').join(' | ')}。2026 は r2026 として読む。2026 年版の実績は sheetYear=${SUPPORTED_YEARS.join(' | ')}）`;

export { SUPPORTED_YEARS };
