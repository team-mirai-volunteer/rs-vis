/**
 * rs{YEAR}-project-indicators.json（成果目標・実績）の読み込み・メモリキャッシュ。
 * /api/project-indicators/[projectId] が使う。生成は scripts/generate-project-outcomes.py
 */
import type { ProjectIndicatorsData, ProjectIndicators } from '@/types/project-indicators';
import type { SupportedYear } from '@/app/lib/api/api-notes';
import { tryReadDataJson } from '@/app/lib/api/data-file';

const cache = new Map<SupportedYear, ProjectIndicatorsData | null>();

/** 年度ぶんの成果目標・実績。ファイルが無ければ null（未生成の年度） */
export function loadProjectIndicators(year: SupportedYear): ProjectIndicatorsData | null {
  if (cache.has(year)) return cache.get(year)!;
  const data = tryReadDataJson<ProjectIndicatorsData>(`rs${year}-project-indicators.json`);
  // 壊れた旧ファイルを「全事業の実績なし」として集計・キャッシュしない。
  const fiscal = String(Number(year) - 1);
  if (data && !Object.values(data).some(p => p.indicators.some(i => fiscal in i.actual))) {
    throw new Error(`RS ${year} の成果指標に ${fiscal} 年度の実績値がありません。配布データを確認してください。`);
  }
  cache.set(year, data);
  return data;
}

/** 1 事業の成果目標・実績。データ未生成・指標なしはどちらも undefined */
export function getProjectIndicators(year: SupportedYear, pid: string): ProjectIndicators | undefined {
  return loadProjectIndicators(year)?.[pid];
}
