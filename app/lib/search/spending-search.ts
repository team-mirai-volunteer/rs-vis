/**
 * 使途検索（Pure関数）。
 * 支出行（role=事業を行う上での役割 / cc=契約概要）に対する正規化部分一致。
 * 直接支出（d=0）と再委託（d>0）の二重計上を避けるため、集計は必ず分離して返す。
 */
import type { SpendingSearchRow } from '@/app/lib/api/quality-recipients-loader';
import { normalizeQuery } from '@/app/lib/search/project-search';
import { buildExcerpt } from '@/app/lib/search/excerpt';

export type SpendingMatchField = 'role' | 'cc';

export interface SpendingSearchHit {
  row: SpendingSearchRow;
  matchedIn: SpendingMatchField;
  /** マッチ箇所の前後を含めた抜粋（約120字） */
  excerpt: string;
}

export interface SpendingTopProject {
  pid: string;
  /** 直接支出（d=0）行の合計。転記にはこちらを基本とする */
  amountDirect: number;
  /** 再委託（d>0）行の合計。直接分との単純合算は資金通過分の二重計上になりうる */
  amountSubcontract: number;
}

export interface SpendingSearchAggregate {
  hitCount: number;
  projectCount: number;
  /** マッチ行のうち直接支出（d=0）の金額合計 */
  amountDirect: number;
  /** マッチ行のうち再委託（d>0）の金額合計。amountDirectとの単純合算は資金通過分の二重計上になる */
  amountSubcontract: number;
  topProjects: SpendingTopProject[];
}

export interface SpendingSearchResult {
  aggregate: SpendingSearchAggregate;
  totalHits: number;
  items: SpendingSearchHit[];
}

export interface SpendingSearchOptions {
  limit: number;
  offset: number;
  /** aggregate.topProjects の件数（既定10） */
  topProjectsLimit?: number;
}

export function searchSpending(
  rows: SpendingSearchRow[],
  query: string,
  opts: SpendingSearchOptions,
): SpendingSearchResult {
  const q = normalizeQuery(query);
  if (!q) {
    return { aggregate: { hitCount: 0, projectCount: 0, amountDirect: 0, amountSubcontract: 0, topProjects: [] }, totalHits: 0, items: [] };
  }

  const hits: SpendingSearchHit[] = [];
  for (const row of rows) {
    const roleMatch = row.roleNorm.includes(q);
    const ccMatch = !roleMatch && row.ccNorm.includes(q);
    if (!roleMatch && !ccMatch) continue;
    const matchedIn: SpendingMatchField = roleMatch ? 'role' : 'cc';
    const sourceText = matchedIn === 'role' ? row.role : row.cc;
    hits.push({ row, matchedIn, excerpt: buildExcerpt(sourceText ?? '', q) });
  }

  // 集計はページングに依存しない全マッチ対象
  let amountDirect = 0;
  let amountSubcontract = 0;
  const projectAmounts = new Map<string, { direct: number; sub: number }>();
  for (const hit of hits) {
    const amount = hit.row.a2 ?? 0;
    const acc = projectAmounts.get(hit.row.pid) ?? { direct: 0, sub: 0 };
    if (hit.row.d > 0) {
      amountSubcontract += amount;
      acc.sub += amount;
    } else {
      amountDirect += amount;
      acc.direct += amount;
    }
    projectAmounts.set(hit.row.pid, acc);
  }
  const topProjectsLimit = opts.topProjectsLimit ?? 10;
  // 順位付けは直接+再委託の合算規模で行うが、金額は分離して返す（転記時の二重計上防止）
  const topProjects: SpendingTopProject[] = [...projectAmounts.entries()]
    .sort((a, b) => (b[1].direct + b[1].sub) - (a[1].direct + a[1].sub))
    .slice(0, topProjectsLimit)
    .map(([pid, acc]) => ({ pid, amountDirect: acc.direct, amountSubcontract: acc.sub }));

  // 表示順は金額（絶対値の大きさ）降順にしておく（ページングの意味を持たせるため）
  hits.sort((a, b) => (b.row.a2 ?? 0) - (a.row.a2 ?? 0));

  return {
    aggregate: {
      hitCount: hits.length,
      projectCount: projectAmounts.size,
      amountDirect,
      amountSubcontract,
      topProjects,
    },
    totalHits: hits.length,
    items: hits.slice(opts.offset, opts.offset + opts.limit),
  };
}
