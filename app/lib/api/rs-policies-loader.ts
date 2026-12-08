/**
 * rs-policies-{年}.json（RS 政策体系と事業 → 施策の紐づけ）の読み込みと、集計用の事業ごとの数値。
 * /api/rs-policies・/api/rs-policies/[policyId]・/api/project-details が共用する。
 */
import { readDataJson } from '@/app/lib/api/data-file';
import { loadQualityScores } from '@/app/lib/api/quality-scores-loader';
import { loadPolicyEvaluations } from '@/app/lib/api/policy-evaluations-loader';
import { buildPolicyTree, policyPath, type RsPolicyProjectMetric, type RsPolicyTreeRow } from '@/app/lib/rs-policy';
import { qualitySourceYear, type QualityYear } from '@/app/lib/api/quality-year';
import type { ProjectRsPolicy, RsPoliciesData } from '@/types/rs-policies';

/** 配布データのある年度。2026 は暫定（事業パネル用）で、集計（品質スコア）は無い */
export const RS_POLICY_YEARS = ['2024', '2025', '2026'] as const;
export type RsPolicyYear = (typeof RS_POLICY_YEARS)[number];

export const RS_POLICY_NOTES: readonly string[] = [
  '政策体系（府省 > 政策 > 施策）は、各府省がレビューシートで事業ごとに選んだ分類です（RS 公開 API の policies_for_project）。府省の政策評価の結果（評定）ではありません',
  '複数の施策に紐づく事業は、それぞれの施策に全額を数えています（按分していません）。施策ごとの金額を足し合わせないでください。政策・府省の段では同じ事業を重複して数えていません',
  'sharedProjects / sharedExecution は、そのノードの外の施策にも紐づく事業の数と執行額です',
  '他府省の施策に紐づく事業は、施策の側の府省に数えています',
  'score は rs-vis の AI 評価（試行・非公式）の総合点を執行額で加重平均したものです。scoreCoverage は執行額のうち評価のある事業の割合です',
];

const cache = new Map<RsPolicyYear, RsPoliciesData>();

export function loadRsPolicies(year: RsPolicyYear): RsPoliciesData {
  const hit = cache.get(year);
  if (hit) return hit;
  const data = readDataJson<RsPoliciesData>(`rs-policies-${year}.json`, `npx tsx scripts/generate-rs-policies.ts ${year} を実行してください。`);
  cache.set(year, data);
  return data;
}

const metricsCache = new Map<QualityYear, Map<string, RsPolicyProjectMetric>>();

/**
 * 事業ごとの予算額・執行額・AI 総合点。年度は /quality と同じ（2026 は 2025年版シートの採点で、
 * 予算額が 2026年度要求額・執行額なし）
 */
export function loadRsPolicyMetrics(year: QualityYear): Map<string, RsPolicyProjectMetric> {
  const hit = metricsCache.get(year);
  if (hit) return hit;
  const evaluations = loadPolicyEvaluations(year);
  const metrics = new Map<string, RsPolicyProjectMetric>();
  for (const item of loadQualityScores(year).items) {
    metrics.set(item.pid, { budget: item.budgetAmount ?? null, execution: item.execAmount ?? null, score: evaluations.get(item.pid)?.overallScore ?? null });
  }
  metricsCache.set(year, metrics);
  return metrics;
}

const treeCache = new Map<QualityYear, RsPolicyTreeRow[]>();

/** /quality の年度の政策体系（紐づけは採点元のシート年度のもの）と集計 */
export function loadRsPolicyTree(year: QualityYear): RsPolicyTreeRow[] {
  const hit = treeCache.get(year);
  if (hit) return hit;
  const rows = buildPolicyTree(loadRsPolicies(qualitySourceYear(year)), loadRsPolicyMetrics(year));
  treeCache.set(year, rows);
  return rows;
}


/** 事業詳細パネル用: 事業が紐づく施策とパンくず。データが無い年度・事業は null */
export function projectRsPolicies(year: RsPolicyYear, pid: string): ProjectRsPolicy[] | null {
  const data = loadRsPolicies(year);
  const links = data.byProject[pid];
  if (!links) return null;
  return links.map(l => ({
    policyId: l.policyId, path: policyPath(data, l.policyId).map(n => n.name), url: l.url,
    unaffiliated: !!data.nodes[l.policyId]?.unaffiliated,
  }));
}
