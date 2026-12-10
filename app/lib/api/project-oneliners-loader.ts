/**
 * 事業の1行要約（AI生成）を読む。生成: scripts/generate-project-oneliners.py
 * 事業IDごとに最新の版の事業内容から作っているので、年度は問わない。ファイルが無ければ常に null。
 */
import { tryReadDataJson } from '@/app/lib/api/data-file';

interface OneLinersFile {
  metadata: { model: string; generatedAt: string; sheets: number[]; count: number };
  items: Record<string, { text: string; sheetYear: number }>;
}

let cache: OneLinersFile | null | undefined;

export function projectOneLiner(pid: string | number): string | null {
  if (cache === undefined) cache = tryReadDataJson<OneLinersFile>('project-oneliners.json');
  return cache?.items[String(pid)]?.text ?? null;
}
