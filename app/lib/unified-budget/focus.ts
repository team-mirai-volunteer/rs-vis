import { appendByNode, focusSankey, relatedNodeIds as relatedByLinks } from '@/app/lib/sankey-focus';

/**
 * 統合ビューの「選択したノードに連なる筋」の計算（純関数）。
 *
 * `mof-section-rs-focus.ts` と同じアルゴリズムを、列の集合を UnifiedColumn に替えて持つ。
 * 集約ノード（「N項」）は複数の親から流れ込むので、祖先も按分も枝分かれ前提で書く。
 */

import type { SankeyLink } from '@/types/sankey';
import type { UnifiedColumn } from '@/types/unified-budget';
import { aggregateId, type UnifiedViewNode } from '@/types/unified-budget-view';
import { columnIndex, contractsForRecipient, isAggregateId, relatedAwardIds, relatedSet } from './transform';

function relatedProjectIds(nodes: UnifiedViewNode[], related: Set<string>) {
  const pids = new Set<number>();
  for (const { id, details } of nodes) {
    if (details.projectId !== undefined && (details.column === 'program' || details.column === 'program-spending') && related.has(id)) {
      pids.add(details.projectId);
    }
  }
  return pids;
}

/** 金額の辺がない双子も、同じ事業として選択・強調表示する。 */
function projectTwins(nodes: UnifiedViewNode[], related: Set<string>): Set<string> {
  const projectIds = relatedProjectIds(nodes, related);
  return new Set(nodes.filter(n => n.details.projectId !== undefined
    && projectIds.has(n.details.projectId)
    && (n.details.column === 'program' || n.details.column === 'program-spending')
    && !related.has(n.id)).map(n => n.id));
}

export function relatedNodeIds(links: SankeyLink[], selectedId: string, nodes: UnifiedViewNode[] = []): Set<string> {
  const selected = nodes.find(n => n.id === selectedId);
  if (selected?.details.award) {
    const related = relatedAwardIds({ nodes, links }, [selected]);
    if (related) return related;
  }
  const related = relatedByLinks(selected?.details.column === 'account'
    ? links.filter(l => l.inferred !== 'award-office') : links, selectedId);
  const twins = projectTwins(nodes, related);
  // 予算と支出の間に線がない事業をまとめてたどる。事業数だけ全リンクを走査しない。
  if (twins.size) {
    for (const id of relatedSet(links, twins)) related.add(id);
  }
  // 共通の支出先につながっていても、別事業の落札まで強調しない。
  if (selected && selected.details.column !== 'recipient' && nodes.some(n => n.details.award)) {
    const pids = relatedProjectIds(nodes, related);
    if (pids.size) {
      for (const n of nodes) {
        const contracts = n.details.award?.contracts;
        if (contracts?.length && related.has(n.id) && !contracts.some(c => pids.has(c.projectId))) related.delete(n.id);
      }
    }
  }
  return related;
}

type Graph = { nodes: UnifiedViewNode[]; links: SankeyLink[] };

/**
 * TopN の集約ノード（「N事業」など）は多くの親を持つので、表示グラフのまま辿ると、
 * 集約ノード経由で無関係な府省・項まで全部が関連扱いになる。
 * 集約前のグラフで辿り、表示に無いノードはその列の集約ノードへ写す。
 * 集約ノード自体を選んだときは、中身（溢れたノード）を起点に辿る。
 */
export function relatedThroughAggregates(display: Graph, full: Graph | undefined, selectedId: string): Set<string> {
  const shown = new Set(display.nodes.map(n => n.id));
  const fullById = new Map(full?.nodes.map(n => [n.id, n]) ?? []);
  if (!full || (!isAggregateId(selectedId) && !fullById.has(selectedId))) return relatedNodeIds(display.links, selectedId, display.nodes);
  let related: Set<string>;
  if (isAggregateId(selectedId)) {
    const column = display.nodes.find(n => n.id === selectedId)?.details.column;
    related = relatedSet(full.links, new Set(full.nodes.filter(n => n.details.column === column && !shown.has(n.id)).map(n => n.id)));
  } else {
    related = relatedNodeIds(full.links, selectedId, full.nodes);
  }
  const out = new Set<string>([selectedId]);
  for (const id of related) {
    if (shown.has(id)) { out.add(id); continue; }
    const column = fullById.get(id)?.details.column;
    if (column && shown.has(aggregateId(column))) out.add(aggregateId(column));
  }
  return out;
}

/**
 * 選択ノードの子孫を列ごとに、選択ノードからの寄与額（辺を按分して伝播）で並べる。
 * 事業列は複数の目から流入するので、ノードの値ではなく辺の値を使う。
 */
export function descendantsByColumn(nodes: UnifiedViewNode[], links: SankeyLink[], selectedId: string): Map<UnifiedColumn, UnifiedViewNode[]> {
  const nodeById = new Map(nodes.map(n => [n.id, n]));
  const outgoing = new Map<string, SankeyLink[]>();
  for (const l of links) appendByNode(outgoing, l.source, l);
  const weight = new Map<string, number>();
  const selected = nodeById.get(selectedId);
  weight.set(selectedId, selected?.details.linkedInflow ?? selected?.value ?? 0);
  if (selected?.details.column === 'program' && !outgoing.has(selectedId) && selected.details.projectId !== undefined) {
    for (const node of nodes) {
      if (node.details.column === 'program-spending' && node.details.projectId === selected.details.projectId) {
        weight.set(node.id, node.value);
      }
    }
  }
  // 支出先は複数事業で共有する。落札への寄与額には、照合した事業ごとの割合を使う。
  const projectRatios = new Map<number, number>();
  // 列順に伝播（DAG なので列の昇順で処理すれば親が先に確定する）
  const order = [...nodes].sort((a, b) => columnIndex(a.details.column) - columnIndex(b.details.column));
  for (const n of order) {
    const w = weight.get(n.id);
    if (!w) continue;
    const outs = outgoing.get(n.id) ?? [];
    const total = outs.reduce((s, l) => s + l.value, 0);
    if (total <= 0) continue;
    // 複数の目からの流入がシート額を超える場合も、全流入のうち選んだ目が占める割合で伝播する。
    const ratio = Math.min(1, w / Math.max(n.details.linkedInflow ?? n.value, 1e-9));
    if ((n.details.column === 'program' || n.details.column === 'program-spending') && n.details.projectId !== undefined) {
      projectRatios.set(n.details.projectId, ratio);
    }
    for (const l of outs) {
      // 発注所管に対する参照は、その所管を選択した場合に限って表示する。
      if (l.inferred === 'award-office' && n.id !== selectedId) continue;
      let share = ratio;
      const contracts = nodeById.get(l.target)?.details.award?.contracts;
      if (contracts?.length && n.details.column === 'recipient' && projectRatios.size) {
        const mine = contractsForRecipient(contracts, n.name);
        const amount = mine.reduce((s, c) => s + c.amount, 0);
        const matched = mine.reduce((s, c) => s + c.amount * (projectRatios.get(c.projectId) ?? 0), 0);
        share = amount > 0 ? matched / amount : 0;
      } else if (contracts?.length && n.details.projectId !== undefined && !contracts.some(c => c.projectId === n.details.projectId)) {
        // 支出先を畳んだ図で、契約の事業が無く按分された帯を別事業の案件として扱わない。
        continue;
      }
      if (share > 0) weight.set(l.target, (weight.get(l.target) ?? 0) + l.value * share);
    }
  }
  const result = new Map<UnifiedColumn, UnifiedViewNode[]>();
  for (const [id, w] of weight) {
    if (id === selectedId || w <= 0) continue;
    const node = nodeById.get(id);
    if (!node) continue;
    const list = result.get(node.details.column) ?? [];
    list.push({ ...node, value: w });
    result.set(node.details.column, list);
  }
  for (const list of result.values()) {
    list.sort((a, b) => {
      const byAgg = (a.details.aggregated ? 1 : 0) - (b.details.aggregated ? 1 : 0);
      return byAgg !== 0 ? byAgg : b.value - a.value;
    });
  }
  return result;
}

/**
 * 落札ノードの、照合した契約の事業（事業(支出)、無ければ事業）ごとの金額。
 * 契約の事業が 1 件も図に無ければ null（按分で遡る）
 */
function awardProjectSeeds(node: UnifiedViewNode | undefined, nodeById: Map<string, UnifiedViewNode>): Map<string, number> | null {
  const contracts = node?.details.award?.contracts;
  if (!contracts?.length) return null;
  const seeds = new Map<string, number>();
  for (const c of contracts) {
    const id = [`project-spending-${c.projectId}`, `project-budget-${c.projectId}`].find(i => nodeById.has(i));
    if (id) seeds.set(id, (seeds.get(id) ?? 0) + c.amount);
  }
  return seeds.size > 0 ? seeds : null;
}

/** 選択ノードの祖先を列ごとに、選択ノードへの寄与額（辺を按分して逆伝播）で並べる */
export function ancestorsByColumn(nodes: UnifiedViewNode[], links: SankeyLink[], selectedId: string): Map<UnifiedColumn, UnifiedViewNode[]> {
  const nodeById = new Map(nodes.map(n => [n.id, n]));
  const incoming = new Map<string, SankeyLink[]>();
  for (const l of links) appendByNode(incoming, l.target, l);
  const weight = new Map<string, number>();
  const selected = nodeById.get(selectedId);
  weight.set(selectedId, selected?.details.linkedInflow ?? selected?.value ?? 0);
  // 落札は照合した契約の事業が分かるので、支出先から先は按分せずその事業から遡る
  // （支出先ノードは多くの事業から流れ込むので、按分すると無関係な事業・府省に広がる）
  const seeds = awardProjectSeeds(nodeById.get(selectedId), nodeById);
  if (seeds) for (const [id, w] of seeds) weight.set(id, (weight.get(id) ?? 0) + w);
  const order = [...nodes].sort((a, b) => columnIndex(b.details.column) - columnIndex(a.details.column));
  for (const n of order) {
    const w = weight.get(n.id);
    if (!w) continue;
    if (seeds && n.details.column === 'recipient') continue;
    if (selected?.details.award?.fiscalEvidence && n.id !== selectedId) continue;
    const ins = incoming.get(n.id) ?? [];
    const total = ins.reduce((s, l) => s + l.value, 0);
    if (total <= 0) continue;
    const ratio = Math.min(1, w / Math.max(total, 1e-9));
    for (const l of ins) {
      // 落札から直接の親が契約の事業（支払い実績の無い年度の事業 → 落札）なら、種で数え済みなので足さない
      if (seeds && n.id === selectedId && seeds.has(l.source)) continue;
      weight.set(l.source, (weight.get(l.source) ?? 0) + l.value * ratio);
    }
  }
  const result = new Map<UnifiedColumn, UnifiedViewNode[]>();
  for (const [id, w] of weight) {
    if (id === selectedId || w <= 0) continue;
    const node = nodeById.get(id);
    if (!node) continue;
    const list = result.get(node.details.column) ?? [];
    list.push({ ...node, value: w });
    result.set(node.details.column, list);
  }
  for (const list of result.values()) list.sort((a, b) => b.value - a.value);
  return result;
}

/**
 * 選択した筋だけのノードとリンクを作る。金額は2方向に付け替える（mof-section-rs-focus.focusHierarchy と同じ）。
 * 上流: 選択ノードの値を祖先へ比例配分で遡らせる。下流: 集約ノードの流出を流入に合わせて縮める。
 */
export function focusGraph(allNodes: UnifiedViewNode[], allLinks: SankeyLink[], selectedId: string,
  allowed?: Set<string>): { nodes: UnifiedViewNode[]; links: SankeyLink[] } {
  // allowed（relatedThroughAggregates）で先に絞り、集約ノード経由で無関係な上流へ広がらないようにする
  const nodes = allowed ? allNodes.filter(n => allowed.has(n.id)) : allNodes;
  const links = allowed ? allLinks.filter(l => allowed.has(l.source) && allowed.has(l.target)) : allLinks;
  const focusedNodes = new Map<string, UnifiedViewNode>();
  const focusedLinks = new Map<string, SankeyLink>();
  const twins = projectTwins(nodes, relatedByLinks(links, selectedId));
  for (const seed of [selectedId, ...twins]) {
    const branch = focusSankey(nodes, links, seed, { columnIndex: column => columnIndex(column as UnifiedColumn), downstream: 'all' });
    for (const n of branch.nodes) if (!focusedNodes.has(n.id)) focusedNodes.set(n.id, n);
    // 0円で孤立した選択ノードも描画対象にする。
    const selected = nodes.find(n => n.id === seed);
    if (selected && (selected.details.kind === 'rs' || selected.details.aggregated)
      && (selected.details.column === 'program' || selected.details.column === 'program-spending')
      && !focusedNodes.has(seed)) focusedNodes.set(seed, selected);
    for (const l of branch.links) {
      const key = `${l.source}→${l.target}`;
      if (!focusedLinks.has(key)) focusedLinks.set(key, l);
    }
  }
  const focused = { nodes: nodes.filter(n => focusedNodes.has(n.id)).map(n => focusedNodes.get(n.id)!), links: [...focusedLinks.values()] };
  const original = new Map(nodes.map(n => [n.id, n]));
  return { ...focused, nodes: focused.nodes.map(n => n.details.column === 'account'
    ? { ...n, value: Math.min(n.value, original.get(n.id)?.value ?? n.value) } : n) };
}
