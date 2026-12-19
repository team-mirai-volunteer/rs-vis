import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { MOFBudgetOverview } from '@/types/mof-budget-overview';

/**
 * 画面・原票検証・統合グラフで同じ年度の同じ生成物を使う。
 * 旧版の 2023 年度 JSON は specialAccount が単数で、繰入や純計を持たない。
 * この旧形式だけを飛ばし、生成直後の JSON の不備を既存の .gz で隠さない。
 */
export function readMofBudgetOverviewFile(base: string, year: number): MOFBudgetOverview | null {
  for (const file of [base, `${base}.gz`]) {
    if (!existsSync(file)) continue;
    const bytes = readFileSync(file);
    const data = JSON.parse((file === base ? bytes : gunzipSync(bytes)).toString('utf8'));
    if (!data?.metadata && data?.fiscalYear === year && data.specialAccount && !data.specialAccounts) {
      continue;
    }
    if (data?.metadata?.fiscalYear !== year || !data.generalAccount || !data.specialAccounts ||
        !data.agencies || !data.transfers || !Number.isFinite(data.totals?.net)) {
      throw new Error(`${year}年度の予算全体データの年度または形式が不正です: ${file}`);
    }
    return data;
  }
  return null;
}
