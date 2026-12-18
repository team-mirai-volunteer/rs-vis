/**
 * MOF 予算全体ビューの集計データ読み込み。
 *
 * 年度ごとに1ファイル（`mof-budget-overview-{YEAR}.json`）。
 * 旧形式しか残っていない年度は選択肢に出さない。
 */

import type { MOFBudgetOverview } from '@/types/mof-budget-overview';
import { readMofBudgetOverviewFile } from '@/lib/mof-budget-overview-file';
import { dataFileCandidates } from './data-file';

/**
 * 収録候補の会計年度（新しい順）。
 * 実際に返せるのは JSON が生成済みの年度だけ。
 */
const CANDIDATE_YEARS = [2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017] as const;

const fileName = (year: number) => `mof-budget-overview-${year}.json`;

const cache = new Map<number, MOFBudgetOverview>();
let cachedYears: number[] | null = null;

function findYear(year: number): MOFBudgetOverview | null {
  const cached = cache.get(year);
  if (cached) return cached;
  for (const base of dataFileCandidates(fileName(year))) {
    const data = readMofBudgetOverviewFile(base, year);
    if (data) {
      cache.set(year, data);
      return data;
    }
  }
  return null;
}

/** 読み込める年度（新しい順）。1年度の破損で他年度まで開けなくなるのを防ぐ。 */
export function availableYears(): number[] {
  return cachedYears ??= CANDIDATE_YEARS.filter(year => {
    try {
      return findYear(year) !== null;
    } catch (error) {
      console.error(`予算全体データの読み込みに失敗しました（${year}年度）`, error);
      return false;
    }
  });
}

/** 1年度分を読む（プロセス内キャッシュ） */
export function loadYear(year: number): MOFBudgetOverview {
  const data = findYear(year);
  if (data) return data;
  throw new Error(`${year}年度の予算全体データがありません。npm run generate-mof-data -- ${year} を実行してください。`);
}
