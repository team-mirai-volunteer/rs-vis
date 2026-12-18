import { rsViewUrl } from './rs-fiscal-year';

/** URL から直接開ける事業詳細の節。目次・本文と同じ id を使う。 */
export const DETAIL_SECTION = { money: 'pd-money', recipients: 'pd-recipients' } as const;
export type DetailSectionId = typeof DETAIL_SECTION[keyof typeof DETAIL_SECTION];

export function detailSectionFromHash(hash: string): DetailSectionId | undefined {
  return Object.values(DETAIL_SECTION).find(id => hash === `#${id}`);
}

export function qualityDetailUrl(pid: string, sheetYear: string, section?: DetailSectionId): string {
  return `${rsViewUrl('/quality', sheetYear)}&detail=${encodeURIComponent(pid)}${section ? `#${section}` : ''}`;
}
