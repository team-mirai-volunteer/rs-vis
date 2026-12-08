/**
 * 政策体系（府省 > 政策 > 施策）のツール（search_rs_policies / get_rs_policy）の応答整形。
 * サーバー実装（ローダ直呼び）とクライアント実装（/api/rs-policies を fetch）の両方がここを通り、payload の形を揃える。
 * 純粋関数。fs・fetch・React を含めない。
 */
import { policyDisplayName, rowPath, RS_POLICY_NOTES, searchPolicies, type RsPolicyTreeRow } from '@/app/lib/rs-policy';
import type { RsPolicyDetailResponse } from '@/app/api/rs-policies/[policyId]/route';
import type { ProjectRsPolicy } from '@/types/rs-policies';

export const RS_POLICY_SEARCH_LIMIT = 15;
export const RS_POLICY_PROJECT_LIMIT = 20;

const LEVEL_LABEL = { 1: '府省', 2: '政策', 3: '施策' } as const;
const amountOf = (r: { execution: number | null; budget: number | null }) => (r.execution && r.execution > 0 ? r.execution : r.budget ?? 0);

function pathText(names: string[], unaffiliated = false): string {
  return names.map((n, i) => policyDisplayName(n, unaffiliated && i === names.length - 1)).join(' › ');
}

/** 事業詳細（get_project_detail）に載せる施策のパンくず */
export function shapeProjectRsPolicies(policies: ProjectRsPolicy[] | null | undefined): string[] | null {
  return policies ? policies.map(p => pathText(p.path, p.unaffiliated)) : null;
}

/** 政策・施策名の検索。金額の大きい順に上位 N 件 */
export function shapeRsPolicySearch(rows: RsPolicyTreeRow[], q: string, ministry: string) {
  const byId = new Map(rows.map(r => [r.id, r]));
  const hits = searchPolicies(rows, q, ministry || undefined).sort((a, b) => amountOf(b) - amountOf(a));
  return {
    total: hits.length,
    items: hits.slice(0, RS_POLICY_SEARCH_LIMIT).map(r => ({
      policyId: r.id,
      level: LEVEL_LABEL[r.level],
      path: pathText(rowPath(byId, r.id).map(x => x.name), r.unaffiliated),
      projectCount: r.projectCount,
      budget: r.budget,
      execution: r.execution,
      aiScore: r.score,
      aiScoreCoverage: r.scoreCoverage === null ? null : Math.round(r.scoreCoverage * 100) / 100,
      sharedProjects: r.sharedProjects,
    })),
    ...(hits.length > RS_POLICY_SEARCH_LIMIT ? { notice: `上位${RS_POLICY_SEARCH_LIMIT}件のみ。府省（ministry）や語を足して絞ってください` } : {}),
    notes: [...RS_POLICY_NOTES, '詳細と配下の事業は get_rs_policy(policyId)'],
  };
}

/** 施策（または政策・府省）1 件と配下の事業（金額の大きい順・上位 N 件） */
export function shapeRsPolicyDetail(detail: RsPolicyDetailResponse) {
  const { row, projects } = detail;
  return {
    policyId: row.id,
    level: LEVEL_LABEL[row.level],
    path: pathText(detail.path, row.unaffiliated),
    projectCount: row.projectCount,
    budget: row.budget,
    execution: row.execution,
    aiScore: row.score,
    aiScoreCoverage: row.scoreCoverage === null ? null : Math.round(row.scoreCoverage * 100) / 100,
    sharedProjects: row.sharedProjects,
    sharedExecution: row.sharedExecution,
    otherMinistryProjects: row.otherMinistryProjects,
    projects: projects.slice(0, RS_POLICY_PROJECT_LIMIT).map(p => ({
      pid: p.pid, name: p.name, ministry: p.ministry, budget: p.budget, execution: p.execution, aiScore: p.score,
      ...(p.policyCount > 1 ? { alsoInOtherPolicies: p.policyCount - 1 } : {}),
    })),
    ...(projects.length > RS_POLICY_PROJECT_LIMIT ? { notice: `事業は金額の大きい上位${RS_POLICY_PROJECT_LIMIT}件のみ（全${projects.length}件）` } : {}),
    notes: RS_POLICY_NOTES,
  };
}
