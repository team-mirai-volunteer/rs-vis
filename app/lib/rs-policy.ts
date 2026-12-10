/**
 * RS 政策体系（府省 > 政策 > 施策）のパンくず・集計・検索（純関数）。
 *
 * 金額の数え方（設計: docs/tasks/20261208_1441_RS政策体系（施策）取り込み設計.md）
 * - 按分しない: 複数の施策に紐づく事業は、それぞれの施策に全額を数える。按分の根拠が公開データに無いため
 * - 上の階層では重複して数えない: 政策・府省は、配下の施策に1つでも紐づく事業の集合で数える（施策の合計ではない）
 * - 他の施策にも紐づく事業の数と金額（shared*）を返し、合計に重なりがあることを示せるようにする
 * - 施策の府省で数える: 他府省の施策に紐づく事業は、施策の側の府省に入る（事業の府省には入らない）
 */
import type { RsPoliciesData, RsPolicyLevel, RsPolicyNode } from '@/types/rs-policies';

/** 事業ごとの数値。呼び出し側（API）が品質スコア・AI 評価から渡す */
export interface RsPolicyProjectMetric {
  budget: number | null;
  execution: number | null;
  /** AI 評価の総合点（試行）。未評価は null */
  score: number | null;
}

export interface RsPolicyTreeRow {
  id: string;
  name: string;
  level: RsPolicyLevel;
  parentId: string | null;
  childIds: string[];
  unaffiliated: boolean;
  projectCount: number;
  budget: number;
  execution: number;
  /** AI 総合点の加重平均（重みは執行額。執行額の無い事業・年度は予算額）。評価済みの事業が無ければ null */
  score: number | null;
  /** 重みのうち AI 評価のある事業の割合（0–1）。重みが無ければ null */
  scoreCoverage: number | null;
  /** このノードの外の施策にも紐づく事業の数・執行額 */
  sharedProjects: number;
  sharedExecution: number;
  /** 事業の府省がこのノードの府省と違う事業の数 */
  otherMinistryProjects: number;
}

export interface RsPolicyProjectRow {
  pid: string;
  name: string;
  ministry: string;
  budget: number | null;
  execution: number | null;
  score: number | null;
  /** この事業が紐づく施策の数 */
  policyCount: number;
  /** 施策の府省と事業の府省が違う */
  otherMinistry: boolean;
}

/** 府省 > 政策 > 施策 のパンくず（根から順）。不明な ID は空配列 */
export function policyPath(data: RsPoliciesData, policyId: string): RsPolicyNode[] {
  const out: RsPolicyNode[] = [];
  for (let n: RsPolicyNode | undefined = data.nodes[policyId]; n; n = n.parentId ? data.nodes[n.parentId] : undefined) out.unshift(n);
  return out;
}

function ministryOf(data: RsPoliciesData, policyId: string): string {
  return policyPath(data, policyId)[0]?.name ?? '';
}

/** ノード ID → 配下の施策に紐づく事業の集合 */
function projectsByNode(data: RsPoliciesData): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const [pid, links] of Object.entries(data.byProject)) {
    for (const link of links) {
      for (const n of policyPath(data, link.policyId)) {
        let set = map.get(n.id);
        if (!set) map.set(n.id, (set = new Set()));
        set.add(pid);
      }
    }
  }
  return map;
}

/** ノードの配下（自分を含む）の施策 ID */
function leafIdsUnder(data: RsPoliciesData, children: Map<string, string[]>, id: string): Set<string> {
  const out = new Set<string>();
  const walk = (x: string) => {
    if (data.nodes[x]?.level === 3) out.add(x);
    for (const c of children.get(x) ?? []) walk(c);
  };
  walk(id);
  return out;
}

const positive = (v: number | null | undefined) => (v != null && v > 0 ? v : 0);

/** 全ノードの集計。並びは府省 → 政策 → 施策の順で、同じ段の中は code・名前順 */
export function buildPolicyTree(data: RsPoliciesData, metrics: Map<string, RsPolicyProjectMetric>): RsPolicyTreeRow[] {
  const children = new Map<string, string[]>();
  for (const n of Object.values(data.nodes)) if (n.parentId) children.set(n.parentId, [...(children.get(n.parentId) ?? []), n.id]);
  const order = (a: RsPolicyNode, b: RsPolicyNode) =>
    Number(!!a.unaffiliated) - Number(!!b.unaffiliated) || (a.code ?? 1e9) - (b.code ?? 1e9) || a.name.localeCompare(b.name, 'ja');
  for (const [k, v] of children) children.set(k, v.sort((a, b) => order(data.nodes[a], data.nodes[b])));
  const byNode = projectsByNode(data);

  const rows: RsPolicyTreeRow[] = [];
  const visit = (node: RsPolicyNode) => {
    const pids = [...(byNode.get(node.id) ?? [])];
    const leaves = leafIdsUnder(data, children, node.id);
    const ministry = node.level === 1 ? node.name : ministryOf(data, node.id);
    let budget = 0, execution = 0, totalWeight = 0, scoreSum = 0, scoreWeight = 0, sharedProjects = 0, sharedExecution = 0, otherMinistry = 0;
    for (const pid of pids) {
      const m = metrics.get(pid);
      const exec = positive(m?.execution);
      const weight = exec || positive(m?.budget);
      budget += positive(m?.budget);
      execution += exec;
      totalWeight += weight;
      if (m?.score != null && weight > 0) { scoreSum += m.score * weight; scoreWeight += weight; }
      if (data.byProject[pid].some(l => !leaves.has(l.policyId))) { sharedProjects++; sharedExecution += exec; }
      if (data.projects[pid]?.ministry !== ministry) otherMinistry++;
    }
    rows.push({
      id: node.id, name: node.name, level: node.level, parentId: node.parentId, childIds: children.get(node.id) ?? [],
      unaffiliated: !!node.unaffiliated, projectCount: pids.length, budget, execution,
      score: scoreWeight > 0 ? Math.round((scoreSum / scoreWeight) * 10) / 10 : null,
      scoreCoverage: totalWeight > 0 ? scoreWeight / totalWeight : null,
      sharedProjects, sharedExecution, otherMinistryProjects: otherMinistry,
    });
    for (const c of children.get(node.id) ?? []) visit(data.nodes[c]);
  };
  Object.values(data.nodes).filter(n => n.level === 1).sort(order).forEach(visit);
  return rows;
}

/** ノード（施策・政策・府省）に紐づく事業。執行額（無ければ予算額）の大きい順 */
export function projectsOfPolicy(data: RsPoliciesData, policyId: string, metrics: Map<string, RsPolicyProjectMetric>): RsPolicyProjectRow[] | null {
  if (!data.nodes[policyId]) return null;
  const ministry = ministryOf(data, policyId);
  const rows: RsPolicyProjectRow[] = [];
  for (const [pid, links] of Object.entries(data.byProject)) {
    if (!links.some(l => policyPath(data, l.policyId).some(n => n.id === policyId))) continue;
    const m = metrics.get(pid);
    rows.push({
      pid, name: data.projects[pid]?.name ?? pid, ministry: data.projects[pid]?.ministry ?? '',
      budget: m?.budget ?? null, execution: m?.execution ?? null, score: m?.score ?? null,
      policyCount: links.length, otherMinistry: data.projects[pid]?.ministry !== ministry,
    });
  }
  return rows.sort((a, b) => (positive(b.execution) || positive(b.budget)) - (positive(a.execution) || positive(a.budget)) || Number(a.pid) - Number(b.pid));
}

const normalize = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase();

/** 集計結果の行から、府省 › 政策 › 施策 の名前を引く */
export function rowPath(byId: Map<string, RsPolicyTreeRow>, id: string): RsPolicyTreeRow[] {
  const out: RsPolicyTreeRow[] = [];
  for (let r = byId.get(id); r; r = r.parentId ? byId.get(r.parentId) : undefined) out.unshift(r);
  return out;
}

/** 政策・施策名のキーワード検索（正規化部分一致）。府省名で絞れる。府省そのものは返さない。集計結果の行だけで動く（ブラウザでも使う） */
export function searchPolicies(rows: RsPolicyTreeRow[], query: string, ministry?: string): RsPolicyTreeRow[] {
  const byId = new Map(rows.map(r => [r.id, r]));
  const q = normalize(query);
  const m = ministry ? normalize(ministry) : null;
  return rows.filter(r => r.level > 1 && (!q || normalize(r.name).includes(q))
    && (!m || normalize(rowPath(byId, r.id)[0]?.name ?? '').includes(m)));
}

/** API・AI ツールの応答に添える留意事項 */
export const RS_POLICY_NOTES: readonly string[] = [
  '政策体系（府省 > 政策 > 施策）は、各府省がレビューシートで事業ごとに選んだ分類です（RS 公開 API の policies_for_project）。府省の政策評価の結果（評定）ではありません',
  '複数の施策に紐づく事業は、それぞれの施策に全額を数えています（按分していません）。施策ごとの金額を足し合わせないでください。政策・府省の段では同じ事業を重複して数えていません',
  'sharedProjects / sharedExecution は、そのノードの外の施策にも紐づく事業の数と執行額です',
  '他府省の施策に紐づく事業は、施策の側の府省に数えています',
  'score は rs-vis の AI 評価（試行・非公式）の総合点を執行額（無ければ予算額）で加重平均したものです。scoreCoverage は重みのうち評価のある事業の割合です',
];

/**
 * 画面に出す名前。経済産業省は政策の下に施策を分けず、施策名に「ー」だけを入れている。
 * 「関連しないもの」の受け皿の施策は「なし」なので、そう読めるように言い換える。
 */
export function policyDisplayName(name: string, unaffiliated = false): string {
  const t = name.trim();
  if (/^[ー－‐―\-]$/.test(t)) return '（施策の区分なし）';
  if (unaffiliated && t === 'なし') return '（いずれの施策にも属さない）';
  return t;
}
