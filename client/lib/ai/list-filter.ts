/**
 * AI ナビの結果（ResolvedSankeyQuery）を、一覧型のページ（評価一覧・委託構造・バブルチャート）の
 * 事業リストにその場で当てるための判定。
 *
 * 一覧の行は「事業名・府省庁・予算額・pid」しか持たないので、当てられるのは
 * 事業名（部分一致・正規表現）・府省庁・予算額の範囲・AI が選んだ事業 ID の 4 条件。
 * 支出先名・支出額・再委託・会計区分はサンキー図の行データでしか判定できないので「このページでは適用できない条件」として返し、
 * UI で「サンキー図で見る」へ誘導する。
 */
import type { ResolvedSankeyQuery } from '@/types/sankey-query';
import { literalNameMatcher } from '@/app/lib/search/project-search';
import type { SankeyChatResult } from '@/types/sankey-ai-chat';
import { applySankeyQueryToUnifiedFilter } from '@/client/lib/unified-ai-filter';
import { UNIFIED_FILTER_DEFAULT } from '@/types/unified-budget-view';

export interface AiListFilter {
  query: ResolvedSankeyQuery;
  /** チップに出す短い説明（applySankeyQueryToUnifiedFilter と同じ文言） */
  summary: string;
  /** このページでは適用できなかった条件の名前（空なら全部適用できた） */
  unsupported: string[];
  /** 事業名の部分一致、またはサンキー図と同じ正規表現で判定する。 */
  matchName: ((name: string) => boolean) | null;
  /**
   * 一覧では判定できない条件をサーバー（/api/sankey/matches）で評価した結果の事業 ID 集合。
   * これがあれば行の判定はこの集合だけで行う（全条件を反映済み）
   */
  resolvedPids?: ReadonlySet<string>;
  /** サーバーで評価中（unsupported がある間だけ true） */
  resolving?: boolean;
}

/** 一覧では判定できない条件をサーバーで評価し、条件に合う事業 ID の集合を得る。失敗時は null（部分適用のまま） */
export async function resolveAiListFilterPids(query: ResolvedSankeyQuery): Promise<Set<string> | null> {
  try {
    const res = await fetch('/api/sankey/matches', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query }) });
    if (!res.ok) return null;
    const data = await res.json() as { projectIds?: string[] };
    return Array.isArray(data.projectIds) ? new Set(data.projectIds) : null;
  } catch {
    return null;
  }
}

/** 一覧の 1 行から判定に必要な値だけを取り出した形 */
export interface AiListItem {
  pid: string;
  name: string;
  ministry: string;
  /** 予算額（円）。無ければ null（金額条件があると落ちる） */
  budget: number | null;
}

export async function aiListFilterFrom(result: SankeyChatResult): Promise<AiListFilter> {
  const f = result.query.filter;
  const unsupported: string[] = [];
  let matchName: AiListFilter['matchName'] = null;
  if (f.projectName?.regex) {
    // 一覧を開いただけで正規表現エンジンを読み込まない。取得失敗時はほかの条件と同様にサーバーで判定する。
    try {
      const { compileSearchPattern } = await import('@/app/lib/search-pattern');
      matchName = compileSearchPattern(f.projectName.query);
    } catch {
      unsupported.push('事業名の正規表現');
    }
  } else if (f.projectName) {
    matchName = literalNameMatcher(f.projectName.query);
  }
  if (f.recipientName) unsupported.push(`支出先「${f.recipientName.query}」`);
  if (f.spending.min !== null || f.spending.max !== null) unsupported.push('支出額の範囲');
  if (f.subcontract.hasRedelegation) unsupported.push('再委託の有無');
  // 会計区分は 4 種すべて = 条件なし
  if (f.accountCategories.length > 0 && f.accountCategories.length < 4) unsupported.push('会計区分');
  // 政策評価スコア・継続年数は一覧の行に値が無い（評価一覧も AI の結果はサーバーの判定で揃える）
  if (Object.values(f.scores).some(r => r.min !== null || r.max !== null)) unsupported.push('政策評価スコア');
  if (f.yearsRunning.min !== null || f.yearsRunning.max !== null) unsupported.push('継続年数');
  if (f.outcomeIndicators !== null) unsupported.push('成果指標の有無');
  return {
    query: result.query,
    summary: applySankeyQueryToUnifiedFilter(UNIFIED_FILTER_DEFAULT, result.query).summary,
    unsupported,
    matchName,
  };
}

export function matchesAiListFilter(ai: AiListFilter, item: AiListItem): boolean {
  // サーバーで全条件を評価済みなら、その集合だけで判定する
  if (ai.resolvedPids) return ai.resolvedPids.has(item.pid);
  const f = ai.query.filter;
  if (f.projectIds.length > 0 && !f.projectIds.includes(item.pid)) return false;
  if (f.ministries.length > 0 && !f.ministries.includes(item.ministry)) return false;
  if (ai.matchName && !ai.matchName(item.name)) return false;
  if (f.budget.min !== null && (item.budget === null || item.budget < f.budget.min)) return false;
  if (f.budget.max !== null && (item.budget === null || item.budget > f.budget.max)) return false;
  return true;
}
