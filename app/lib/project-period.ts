import { fiscalYear, isRequestYearKey } from './rs-fiscal-year';
import type { ProjectDetail } from '@/types/project-details';

export type ProjectPeriod = Partial<Pick<ProjectDetail, 'startYear' | 'endYear' | 'noEndDate'>>;

/** 1-2の「事業終了（予定）年度」と「終了予定なし」は独立した列で、同じ行に両方の記載があり得る。 */
export function hasBothEndEntries(period: ProjectPeriod): boolean {
  return period.endYear != null && period.noEndDate === true;
}

export function endDescription(period: ProjectPeriod): string {
  if (hasBothEndEntries(period)) return `終了欄に${period.endYear}年度と「終了予定なし」を併記`;
  if (period.endYear != null) return `終了（予定）年度は${period.endYear}年度`;
  return period.noEndDate ? '終了予定なし' : '終了年度の記載なし';
}

export function periodReferenceYear(year: string | number | undefined): number | null {
  if (year == null) return null;
  const target = isRequestYearKey(year) ? fiscalYear(year) : Number(year);
  return Number.isInteger(target) && target > 0 ? target : null;
}

/**
 * 開始年度を含み、シート年度（要求表示では要求年度）までの年数。
 * 早い終了（予定）年度があればそこで止める。併記により年数が一意に決まらないときは欠測とする。
 */
export function yearsRunning(period: ProjectPeriod, year: string | number | undefined): number | null {
  const target = periodReferenceYear(year);
  const { startYear, endYear } = period;
  if (!startYear || !target || startYear > target) return null;
  if (endYear != null && endYear < target) {
    if (hasBothEndEntries(period) || endYear < startYear) return null;
    return endYear - startYear + 1;
  }
  return target - startYear + 1;
}

export const DURATION_HELP = '開始年度を1年目とし、シート年度（要求表示では要求年度）と終了予定年度の早い方までを数えます。開始前や年数が確定できない事業は、年数で絞り込むと除かれます。';

/** 要求年度の画面も、評価元シートの実績年度と比較する。開始前の年度に実績値を持つ原票もある。 */
export function laterStartNote(period: ProjectPeriod, sourceYear: string | number): string | null {
  const actual = fiscalYear(sourceYear);
  if (period.startYear == null || !Number.isInteger(actual) || period.startYear <= actual) return null;
  return `原票の開始年度は${period.startYear}年度です。評価が参照する${actual}年度の実績から、開始後の成果は判断できません。`;
}

/** サーバーとブラウザの AI ツールで、終了欄の片方だけを根拠にしない。 */
export function periodForTool(period: ProjectPeriod | null | undefined) {
  return {
    startYear: period?.startYear ?? null,
    endYear: period?.endYear ?? null,
    noEndDate: period?.noEndDate ?? null,
    ...(period && hasBothEndEntries(period) ? { endYearNote: `${endDescription(period)}。終了や継続を断定できません。` } : {}),
  };
}
