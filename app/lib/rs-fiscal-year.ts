/**
 * UI は実績年度、既存 API と旧 URL の year/yr はレビューシート年度。
 *
 * 年度のキーは2種類ある:
 *   - シート年度 '2024'〜（N年版シート = N-1年度の実績）
 *   - 要求年度 'r2026' など（最新シートの「翌年度要求額」を予算額として見せる仮想年度。実績は無い）。
 *     URL では fiscalYear=2026 のように実績年度と同じ数字で表す（実績の無い年度なので取り違えない）
 */

/** 実データのあるレビューシート年度（新しい順） */
export const RS_SHEET_YEARS = [2026, 2025, 2024] as const;
export const LATEST_SHEET_YEAR = RS_SHEET_YEARS[0];
export const LATEST_ACTUAL_FISCAL_YEAR = LATEST_SHEET_YEAR - 1;

/** 事業を集計する API、MCP、チャットと外部 AI の案内で共有する。 */
export const RS_COVERAGE_NOTE =
  '集計対象は行政事業レビューシートに掲載された事業です。掲載例に基礎年金給付があります。掲載事業の合計は国の予算総額とは異なります。';
export const RS_EDITION_NOTE =
  '予算・執行の金額と記載状態はサイト取得時点のものです。公式CSVの更新で金額や0円・空欄の扱いが変わる場合があります。年度別集計の meta.sources に取得日時と元ZIPのSHA-256があります。';

/**
 * 要求年度（予算年度、新しい順）。最新シートには前年度の行と当年度の行があり、
 * それぞれの「翌年度要求額」が当年度・翌年度の要求額になる。
 */
export const REQUEST_FISCAL_YEARS = [LATEST_SHEET_YEAR + 1, LATEST_SHEET_YEAR] as const;

export const requestYearKey = (fiscal: number) => `r${fiscal}`;
export const isRequestYearKey = (year: string | number) => /^r\d{4}$/.test(String(year));

export function fiscalYear(sheetYear: string | number): number {
  const key = String(sheetYear);
  return isRequestYearKey(key) ? Number(key.slice(1)) : Number(key) - 1;
}

/**
 * URL の年度指定を年度キーに直す。fiscalYear（実績年度）を優先し、無ければ旧 year/yr（シート年度）。
 * allowRequest のときは要求年度（fiscalYear=2026 / 2027。実績のある年度とは重ならない）も受ける。
 */
export function sheetYearFromParams(
  params: Pick<URLSearchParams, 'get'>, legacyKey = 'year', allowRequest = false,
): string {
  const sheets = RS_SHEET_YEARS as readonly number[];
  const fiscal = Number(params.get('fiscalYear'));
  if (sheets.includes(fiscal + 1)) return String(fiscal + 1);
  if (allowRequest && (REQUEST_FISCAL_YEARS as readonly number[]).includes(fiscal)) return requestYearKey(fiscal);
  const legacy = params.get(legacyKey) ?? '';
  if (allowRequest && legacy === '2026') return 'r2026';
  if (sheets.map(String).includes(legacy)) return legacy;
  if (allowRequest && isRequestYearKey(legacy) && (REQUEST_FISCAL_YEARS as readonly number[]).includes(fiscalYear(legacy))) return legacy;
  return String(LATEST_SHEET_YEAR);
}

/** 画面の主表示（docs/年度表記ルール.md）。実績は「YYYY年度実績」、要求年度は翌年度要求額なので「YYYY年度要求」 */
export function fiscalYearLabel(sheetYear: string | number): string {
  return `${fiscalYear(sheetYear)}年度${isRequestYearKey(sheetYear) ? '要求' : '実績'}`;
}

/** 補足に出す資料の版。要求年度は最新シートの要求額を指す */
export function rsSheetLabel(sheetYear: string | number): string {
  return `${isRequestYearKey(sheetYear) ? LATEST_SHEET_YEAR : Number(sheetYear)}年版レビューシート`;
}

export function rsViewUrl(path: string, sheetYear: string | number): string {
  return `${path}${path.includes('?') ? '&' : '?'}fiscalYear=${fiscalYear(sheetYear)}`;
}

/** 事業者一覧の事業欄は数字を事業IDの完全一致として扱う。年度は支出の実績年度。 */
export function projectVendorsUrl(pid: string | number, sheetYear: string | number) {
  return rsViewUrl('/vendors', sheetYear) + '&project=' + encodeURIComponent(pid);
}

/** 実績年度（要求年度を含む）ごとに、その年度を持つ RS ビュー */
const VIEW_FISCAL_YEARS: Record<string, readonly number[]> = {
  '/quality': [...REQUEST_FISCAL_YEARS, ...RS_SHEET_YEARS.map(y => y - 1)],
  '/funds': RS_SHEET_YEARS.map(y => y - 1),
  '/vendors': RS_SHEET_YEARS.map(y => y - 1),
  '/subcontracts': RS_SHEET_YEARS.map(y => y - 1),
  '/project-bubble': RS_SHEET_YEARS.map(y => y - 1),
};

/** 同じ年度があるビューへの移動時は選択を保持。null は全期間、undefined は指定なし。 */
export function fiscalNavigationUrl(path: string, year?: number | null): string {
  if (year === undefined) return path;
  if (year === null) return path === '/funds' || path === '/vendors' ? `${path}?fiscalYear=all` : path;
  if (path === '/budget-sankey') return `${path}?year=${year}`;
  if (VIEW_FISCAL_YEARS[path]?.includes(year)) return `${path}?fiscalYear=${year}`;
  return path;
}
