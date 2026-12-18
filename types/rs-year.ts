/** RS sheet years actually included in the published dataset. */
export const SUPPORTED_YEARS = ['2024', '2025', '2026'] as const;
export type SupportedYear = (typeof SUPPORTED_YEARS)[number];

/** 既存API・MCPで year を省略した場合の年版。画面の初期表示は最新の実績年度。 */
export const DEFAULT_API_SHEET_YEAR = '2024' satisfies SupportedYear;
