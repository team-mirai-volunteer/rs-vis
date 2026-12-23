import { buildNameMatcher } from '../search-pattern';
import { sourceAmountStatus, type RsAmountStatus } from '../rs-amount-status';

/**
 * 統合グラフ → 表示グラフ の変換（純関数。React・DOM に依存しない）。
 *
 * パイプライン: toViewGraph → applyFilter → collapseColumns → applyTopN → sortForDisplay
 *   1. toViewGraph: 生成物のノードを表示ノード（details 付き）に写す
 *   2. applyFilter: 会計・所管・非事業ノードの除外。除外後に値を辺から再計算する
 *   3. collapseColumns: 非表示の列を畳む。中間ノードは流入×流出の比例配分で辺を繋ぎ直す
 *   4. applyTopN: 列ごとに上位N件を残し、溢れた分を「N項」のような集約ノードにまとめる
 *
 * 値の再計算: 中間ノードは max(流入, 流出)、流入の無いノードは流出、流出の無いノードは流入。
 * 事業の表示値は RS 2-1 の金額。目からの流入や支出先への流出のほうが大きい場合は、
 * 帯を収めるための layoutValue だけを大きくする。
 */

import type { SankeyLink } from '@/types/sankey';
import { appendByNode } from '@/app/lib/sankey-focus';
import { parseAmountToYen } from '@/app/lib/format/yen';
import type { UnifiedAward, UnifiedColumn, UnifiedGraph } from '@/types/unified-budget';
import { RS_TOTAL_ID, RS_TOTAL_NAME, UNIFIED_COLUMNS, UNIFIED_RS_MINISTRY_COLUMNS, rsMinistryId } from '@/types/unified-budget';
import { ministryMatches } from '@/app/lib/unified-budget/ministry-names';
import { matchesOutcomeCondition } from '@/app/lib/sankey-query';
import { filterAwards, indexAwards, normalizeText, queryTerms } from './node-search';
import { requiresAwardAllocation } from './request-awards';
import {
  AGGREGATE_ID_PREFIX,
  DEFAULT_UNIFIED_TOP_N,
  UNIFIED_AGGREGATE_UNITS,
  aggregateId,
  type UnifiedFilterContext,
  type UnifiedOffset,
  type UnifiedProgramRanking,
  type UnifiedTopN,
  type UnifiedViewDetails,
  type UnifiedViewFilter,
  type UnifiedViewGraph,
  type UnifiedViewNode,
} from '@/types/unified-budget-view';

/**
 * 事業の並べ替え（ranking が無ければ金額の大きい順）。
 * 値のある事業を先に、値の無い事業を後ろに置き、同値・値無しどうしは金額の大きい順
 */
function compareByRanking(ranking: UnifiedProgramRanking | undefined, a: UnifiedViewNode, b: UnifiedViewNode): number {
  if (ranking) {
    const va = a.details.projectId !== undefined ? ranking.values.get(a.details.projectId) : undefined;
    const vb = b.details.projectId !== undefined ? ranking.values.get(b.details.projectId) : undefined;
    if (va !== undefined && vb !== undefined) {
      if (va !== vb) return ranking.order === 'asc' ? va - vb : vb - va;
    } else if (va !== undefined) return -1;
    else if (vb !== undefined) return 1;
  }
  return b.value - a.value;
}

const COLUMN_INDEX = new Map<UnifiedColumn, number>(UNIFIED_COLUMNS.map((c, i) => [c, i]));
export const columnIndex = (c: UnifiedColumn) => COLUMN_INDEX.get(c) ?? 0;

/**
 * 1. 生成物 → 表示ノード。
 *
 * 生成物には「その基準では 0 円だが歳出予算現額はある」RS事業（当初予算 0 円＝補正・繰越のみ）が
 * value 0 で入っている。予算書の基準ではこれを落とす。府省庁基準は keepZeroPrograms で残す。
 * ただし個別シートの歳出予算現額も0円で支出実績がある事業は、予算0円のまま両側を残す。
 */
export function toViewGraph(graph: UnifiedGraph, opts?: { keepZeroPrograms?: boolean; amountStatus?: RsAmountStatus['budget'] }): UnifiedViewGraph {
  // 一括計上などで個別の予算記載がなくても、支出実績のある事業は0円の予算とともに残す。
  const projectsWithSpending = new Set(graph.nodes.filter(n => n.col === 'program-spending' && n.value > 0).map(n => n.projectId));
  const excludedProjects = new Set(opts?.keepZeroPrograms ? [] : graph.nodes
    .filter(n => n.col === 'program' && n.kind === 'rs' && n.value <= 0
      && !((n.rsCurrentBudget ?? n.budgetSummary?.totalBudget ?? 0) === 0 && projectsWithSpending.has(n.projectId))).map(n => n.projectId));
  const source = graph.nodes.filter(n => !((n.col === 'program' || n.col === 'program-spending') && excludedProjects.has(n.projectId)));
  const nodes: UnifiedViewNode[] = source.map(n => {
    const { id, name, value: inflow, col, ...rest } = n;
    let value = inflow;
    const details: UnifiedViewDetails = { ...rest, column: col };
    if (col === 'recipient') details.recipientTotal = value;
    if (col === 'program' && rest.kind === 'rs' && rest.projectId != null) {
      const b = rest.budgetSummary;
      // 生成時は目からの流入が多いと value を増やしている。流入を執行額や予算額に数えない。
      if (b && b.fiscalYear === graph.metadata?.budgetYear) {
        switch (graph.metadata.basis) {
          case 'initial': value = b.initialBudget; break;
          case 'supplementary': value = b.initialBudget + b.supplementaryBudget; break;
          case 'settlement': value = b.executedAmount; break;
        }
        if (inflow > value) details.linkedInflow = inflow;
      }
      if (opts?.amountStatus) details.budgetAmountStatus = sourceAmountStatus(value, rest.projectId, opts.amountStatus);
    }
    return { id, name, value, type: col, details, ...(inflow > value ? { layoutValue: inflow } : {}) };
  });
  const ids = new Set(nodes.map(n => n.id));
  const links: SankeyLink[] = graph.edges
    .filter(e => ids.has(e.source) && ids.has(e.target))
    .map(e => ({ source: e.source, target: e.target, value: e.value, ...(e.isScaled && graph.metadata?.basis === 'request'
      ? { inferred: 'request-scale' as const } : e.inferred ? { inferred: e.inferred } : {}) }));
  return { nodes, links };
}

/**
 * 1'. 府省庁基準: MOF 側（会計〜目・非事業区分・outside）を捨て、RS事業を RS システムの府省庁に直接ぶら下げる
 * （旧 /sankey-svg と同じ 予算総計 → 府省庁 → 事業 → 事業(支出) → 支出先。総計は会計列に置く）。
 * 事業の値は歳出予算現額（rsCurrentBudget。旧 /sankey-svg と同じ。当初予算 0 円の事業も出る）。
 * 府省庁ノードの値は配下事業の合計、総計は府省庁の合計。府省庁名の無い事業は「（府省庁不明）」に入れる
 */
export const RS_MINISTRY_UNKNOWN = '（府省庁不明）';
export function toRsMinistryGraph(view: UnifiedViewGraph, status?: RsAmountStatus): UnifiedViewGraph {
  const keepColumns = new Set<UnifiedColumn>(UNIFIED_RS_MINISTRY_COLUMNS);
  const kept = view.nodes.filter(n => {
    const d = n.details;
    if (!keepColumns.has(d.column)) return false;
    if (d.column === 'program') return d.kind === 'rs' && d.projectId !== undefined;
    return d.column !== 'ministry' && d.column !== 'account'; // MOF 所管・会計は捨てて RS府省庁・予算総計で作り直す
  });
  const ministryTotal = new Map<string, number>();
  const links: SankeyLink[] = [];
  // 事業の値は歳出予算現額。基準ファイル側の value（当初予算など）ではないので、補正・繰越だけの事業も出る
  const programValue = (n: UnifiedViewNode) => n.details.rsCurrentBudget ?? n.value;
  for (const n of kept) {
    if (n.details.column !== 'program') continue;
    const v = programValue(n);
    if (v <= 0) continue;
    const name = n.details.rsMinistry ?? RS_MINISTRY_UNKNOWN;
    ministryTotal.set(name, (ministryTotal.get(name) ?? 0) + v);
    links.push({ source: rsMinistryId(name), target: n.id, value: v });
  }
  const ministries: UnifiedViewNode[] = [...ministryTotal.entries()].map(([name, value]) => ({
    id: rsMinistryId(name),
    name,
    value,
    type: 'ministry',
    details: { column: 'ministry', ministry: name, rsMinistry: name },
  }));
  let total = 0;
  for (const m of ministries) {
    total += m.value;
    links.push({ source: RS_TOTAL_ID, target: m.id, value: m.value });
  }
  const totalNode: UnifiedViewNode = { id: RS_TOTAL_ID, name: RS_TOTAL_NAME, value: total, type: 'account', details: { column: 'account' } };
  const ids = new Set(kept.map(n => n.id));
  // 発注所管との対応は同名のRS府省庁がある場合だけ引き継ぐ。事業への付け替えはしない。
  const agencies = new Map(kept.filter(n => n.details.award?.fiscalEvidence).map(n => [n.id, n.details.ministry]));
  for (const l of view.links) {
    if (ids.has(l.source) && ids.has(l.target)) links.push(l);
    else if (l.inferred === 'award-office') {
      const office = agencies.get(l.target);
      if (office && ministryTotal.has(office)) links.push({ ...l, source: rsMinistryId(office) });
    }
  }
  const programs = kept.map(n => {
    if (n.details.column !== 'program') return n;
    const value = programValue(n);
    const budgetAmountStatus = status && n.details.projectId != null
      ? sourceAmountStatus(value, n.details.projectId, status.budget) : undefined;
    return { ...n, value, details: { ...n.details, linkedInflow: undefined, budgetAmountStatus } };
  });
  return recomputeValues({ nodes: [totalNode, ...ministries, ...programs], links });
}

/** 辺から値を作り直す（変換のたびに呼ぶ） */
export function recomputeValues(view: UnifiedViewGraph): UnifiedViewGraph {
  // 所管などを絞って歳出先がなくなった会計に、歳入だけをぶら下げて残さない。
  const hasOutgoing = new Set(view.links.map(l => l.source));
  const emptyAccounts = new Set(view.nodes.filter(n => n.details.column === 'account' && !hasOutgoing.has(n.id)).map(n => n.id));
  const links = emptyAccounts.size ? view.links.filter(l => !emptyAccounts.has(l.target)) : view.links;
  const inflow = new Map<string, number>();
  const outflow = new Map<string, number>();
  for (const l of links) {
    inflow.set(l.target, (inflow.get(l.target) ?? 0) + l.value);
    // 所管からの点線は掲載価格の参照。既に全額を項などに配分した所管には足さない。
    if (l.inferred !== 'award-office') outflow.set(l.source, (outflow.get(l.source) ?? 0) + l.value);
  }
  // 所管を非表示にした場合も、落札列があれば案件単独で掲載価格を残す。
  const detached = (n: UnifiedViewNode) => n.details.award?.fiscalEvidence || n.details.individualPrices;
  const nodes = view.nodes
    .map(n => {
      const i = inflow.get(n.id) ?? 0;
      const o = outflow.get(n.id) ?? 0;
      const budget = n.details.column === 'program' && (n.details.kind === 'rs' || n.details.aggregated);
      // 会計の表示額は歳出。積立等で歳入が多くても予算額に上書きしない。
      const rsProject = (n.details.kind === 'rs' || n.details.aggregated) && (n.details.column === 'program' || n.details.column === 'program-spending');
      const raw = budget || detached(n) || (rsProject && i === 0 && o === 0) ? n.value : n.details.column === 'account' ? o : Math.max(i, o);
      // 概算要求は総額と内訳を別々に億円単位で公表する。絞り込みで内訳が減った場合は表示分だけを使う。
      const total = n.details.requestTotal;
      // 所管は特別会計分が加わっても、流入と流出の差が原表の丸め差なら流入を優先する。
      const value = total && n.details.column === 'ministry' && i > 0 && Math.abs((o - i) - (total.itemized - total.published)) < 1
        ? i : total && Math.abs(total.itemized - raw) < 1 ? total.published : raw;
      return { ...n, value, layoutValue: Math.max(value, i, o),
        details: budget ? { ...n.details, spendingFlow: o } : n.details };
    })
    // 支出の記載がない事業(支出)も、金額の辺を捏造せず独立したノードとして残す。
    .filter(n => detached(n) || (inflow.get(n.id) ?? 0) > 0 || (outflow.get(n.id) ?? 0) > 0
      || ((n.details.kind === 'rs' || n.details.aggregated) && (n.details.column === 'program' || n.details.column === 'program-spending')));
  const ids = new Set(nodes.map(n => n.id));
  return { nodes, links: links.filter(l => ids.has(l.source) && ids.has(l.target) && l.value > 0) };
}

function removeNodes(view: UnifiedViewGraph, remove: Set<string>): UnifiedViewGraph {
  if (remove.size === 0) return view;
  return recomputeValues({
    nodes: view.nodes.filter(n => !remove.has(n.id)),
    links: view.links.filter(l => !remove.has(l.source) && !remove.has(l.target)),
  });
}

/**
 * 2. 絞り込み。
 * - 会計の除外は、その会計に属する 組織/勘定・項・目 も一緒に落とす（ID に会計名が含まれ会計ごとに排他なので正確に落ちる）。
 *   共有ノード（所管・事業区分・事業）は辺が減ったぶん値が再計算で縮む。
 * - 所管の絞り込みは、その所管の 組織〜目 と、そこから流れない事業・支出先を落とす（下流は到達可能性で判定）。
 * - 非事業ノード（np-*）の除外は単純にノードを落とす。
 * - 名前検索は、一致したノードとその祖先・子孫だけを残す（関連フォーカスと同じ集合）。
 * - 最後に事業・支出先単位の絞り込み（予算額・支出額・事業名・支出先名・再委託・政策評価スコア。applyProgramFilters）。
 *   スコアは ctx.policy（/api/policy-summary）が渡されたときだけ効く
 */
export function applyFilter(view: UnifiedViewGraph, filter: UnifiedViewFilter, ctx?: UnifiedFilterContext): UnifiedViewGraph {
  let current = view;
  const remove = new Set<string>();

  if (requiresAwardAllocation(filter)) {
    for (const n of current.nodes) if (n.details.award?.fiscalEvidence) remove.add(n.id);
  }
  if (!filter.includeCollapsedAccounts) {
    const collapsedAccounts = new Set(current.nodes.filter(n => n.details.column === 'account' && n.details.collapsedByDefault).map(n => n.details.organization ?? n.name));
    for (const n of current.nodes) {
      const d = n.details;
      if (d.column === 'account' && d.collapsedByDefault) remove.add(n.id);
      else if ((d.column === 'revenue' || d.column === 'organization' || d.column === 'section' || d.column === 'koumoku') && d.accountType === 'special' && d.organization && collapsedAccounts.has(d.organization)) remove.add(n.id);
    }
  }
  if (filter.accountTypes.length > 0) {
    const allowed = new Set<string>(filter.accountTypes);
    for (const n of current.nodes) {
      const d = n.details;
      if ((d.column === 'revenue' || d.column === 'account' || d.column === 'organization' || d.column === 'section' || d.column === 'koumoku') && d.accountType && !allowed.has(d.accountType)) remove.add(n.id);
    }
  }
  if (filter.ministries.length > 0) {
    // 共管の所管（「内閣府及び厚生労働省」など）は、構成する省庁のいずれかが選ばれていれば残す
    const allowed = new Set(filter.ministries);
    for (const n of current.nodes) {
      const d = n.details;
      if ((d.column === 'ministry' || d.column === 'organization' || d.column === 'section' || d.column === 'koumoku' || d.award?.fiscalEvidence) && d.ministry && !ministryMatches(allowed, d.ministry)) remove.add(n.id);
    }
  }
  if (!filter.showNonRs) {
    for (const n of current.nodes) {
      if (n.details.column === 'program' && n.details.kind && n.details.kind !== 'rs') remove.add(n.id);
    }
  }
  current = removeNodes(current, remove);

  // 所管・会計を絞ったときは、上流から到達できない事業・支出先も落とす（他の所管の事業が残ると図が読めない）。
  // ただし擬似ノード outside からしか流入の無い事業は、上流が無いのが正常なので残す
  if (filter.ministries.length > 0 || filter.accountTypes.length > 0 || !filter.includeCollapsedAccounts) {
    const reachable = new Set<string>();
    const childrenOf = new Map<string, string[]>();
    for (const l of current.links) appendByNode(childrenOf, l.source, l.target);
    // 金額の辺がなくても、事業と事業(支出)は同じ事業IDに属する。
    const programs = new Map(current.nodes.filter(isRsProgram).map(n => [n.details.projectId, n.id]));
    for (const n of current.nodes) {
      if (n.details.column !== 'program-spending') continue;
      const program = programs.get(n.details.projectId);
      if (program) appendByNode(childrenOf, program, n.id);
    }
    const roots = current.nodes.filter(n => n.details.column === 'revenue' || n.details.column === 'account' || n.details.column === 'ministry' || n.details.standalone).map(n => n.id);
    // 元から予算の接続がない事業は、RSの府省庁・会計区分で絞り込む。
    // フィルタで接続が切れた事業を復活させないよう、元のグラフの流入を確認する。
    const originalIncoming = new Set(view.links.map(l => l.target));
    for (const n of current.nodes) {
      if (originalIncoming.has(n.id)) continue;
      // 府省庁基準で該当するRS府省庁がない場合（裁判所など）は、単独の案件として残す。
      if (n.details.award?.fiscalEvidence) roots.push(n.id);
      if (!isRsProgram(n)) continue;
      const d = n.details;
      if (filter.ministries.length > 0 && !ministryMatches(new Set(filter.ministries), d.rsMinistry ?? '')) continue;
      if (filter.accountTypes.length > 0 && !filter.accountTypes.some(type => d.accountCategory === type || d.accountCategory === 'both')) continue;
      roots.push(n.id);
    }
    const stack = [...roots];
    for (const r of roots) reachable.add(r);
    while (stack.length > 0) {
      const id = stack.pop() as string;
      for (const c of childrenOf.get(id) ?? []) {
        if (reachable.has(c)) continue;
        reachable.add(c);
        stack.push(c);
      }
    }
    if (filter.ministries.length > 0 || filter.accountTypes.length > 0) {
      // 所管を絞ったときは outside だけから流入する事業も落とす（所管に属さない事業が全部残ってしまう）
      const outsideOnly = new Set<string>();
      const inflowSources = new Map<string, Set<string>>();
      for (const { source, target } of current.links) {
        const sources = inflowSources.get(target);
        if (sources) sources.add(source);
        else inflowSources.set(target, new Set([source]));
      }
      const standaloneIds = new Set(current.nodes.filter(n => n.details.standalone).map(n => n.id));
      for (const n of current.nodes) {
        if (n.details.column !== 'program') continue;
        const srcs = inflowSources.get(n.id);
        if (srcs && [...srcs].every(s => standaloneIds.has(s))) outsideOnly.add(n.id);
      }
      const drop = new Set(current.nodes.filter(n => !reachable.has(n.id) || outsideOnly.has(n.id)).map(n => n.id));
      const droppedProjects = new Set(current.nodes.filter(n => n.details.column === 'program' && drop.has(n.id)).map(n => n.details.projectId));
      for (const n of current.nodes) {
        if (n.details.column === 'program-spending' && droppedProjects.has(n.details.projectId)) drop.add(n.id);
      }
      current = removeNodes(current, drop);
      // 事業を落としたので、その下流（支出・支出先）で孤立したものを落とす
      current = removeUnreachable(current);
    } else {
      current = removeNodes(current, new Set(current.nodes.filter(n => !reachable.has(n.id)).map(n => n.id)));
    }
  }

  if (filter.awardScope !== 'all') {
    // 所管・金額等で対象外になった契約を先に外し、検索候補と同じ集合・照合区分から選ぶ。
    current = restrictAwards(applyProgramFilters(current, filter, ctx));
    const entries = indexAwards(current.nodes);
    const terms = queryTerms(filter.nameQuery);
    const awards = (terms.length ? filterAwards(entries, terms) : entries)
      .filter(e => filter.awardScope !== 'exact' || e.award.tier === 'exact')
      .filter(e => !filter.evidence || !e.award.fiscalEvidence || e.award.fiscalEvidence.kind === filter.evidence)
      .map(e => e.node);
    const related = awards.length ? awardFilterIds(current, awards) : null;
    if (!related) return { nodes: [], links: [] };
    return restrictAwards(removeNodes(current, new Set(current.nodes.filter(n => !related.has(n.id)).map(n => n.id))));
  }

  if (filter.nameQuery.trim()) {
    const q = filter.nameQuery.trim();
    const normalized = normalizeText(q);
    const hit = new Set(current.nodes.filter(n => !n.details.award && normalizeText(n.name).includes(normalized)).map(n => n.id));
    const related = hit.size ? relatedSet(current.links, hit) : new Set<string>();
    const awards = filterAwards(indexAwards(current.nodes), queryTerms(q)).map(entry => entry.node);
    if (awards.length) {
      for (const id of awardFilterIds(current, awards) ?? []) related.add(id);
    }
    current = removeNodes(current, new Set(current.nodes.filter(n => !related.has(n.id)).map(n => n.id)));
  }

  current = applyProgramFilters(current, filter, ctx);
  return restrictAwards(current);
}

const nfkc = (s: string) => s.normalize('NFKC').trim();

/** 同じ落札に複数の支出先があるときは、今の帯の契約に限る。表記ゆれで一致が無ければ全件を使う。 */
export function contractsForRecipient(contracts: UnifiedAward['contracts'], recipient: string) {
  const name = nfkc(recipient);
  const mine = contracts.filter(c => nfkc(c.recipientName) === name);
  return mine.length ? mine : contracts;
}

/**
 * 落札列を、残っている事業の契約だけに合わせる（絞り込みのあとに呼ぶ）。
 * - 落札が持つ照合済みの契約（award.contracts）のうち、図に残っている事業の分だけを残し、支出先 → 落札 の帯をその額にする
 *   （所管などで絞ったとき、外した事業の契約が落札へ流れ続けて支出先が膨らまないように）
 * - 帯の推定の印は、残った契約がすべて一致なら外し、推定が混ざれば付ける
 * - 支出先から落札へ出る額は、支出先への流入を超えないように抑える
 */
export function restrictAwards(view: UnifiedViewGraph): UnifiedViewGraph {
  const awards = view.nodes.filter(n => n.details.column === 'award' && n.details.award?.contracts.length);
  if (awards.length === 0) return view;
  const liveProjects = new Set(view.nodes
    .filter(n => (n.details.column === 'program' || n.details.column === 'program-spending') && n.details.projectId !== undefined)
    .map(n => n.details.projectId!));
  const byId = new Map(view.nodes.map(n => [n.id, n]));
  // 落札へ流れ込んでいる支出先の名前（支出先名で絞ったとき、外れた支出先の契約を落とすため）
  const feeders = new Map<string, Set<string>>();
  for (const l of view.links) {
    const src = byId.get(l.source);
    if (src?.details.column !== 'recipient') continue;
    (feeders.get(l.target) ?? feeders.set(l.target, new Set()).get(l.target)!).add(nfkc(src.name));
  }
  const nodes = view.nodes.map(n => {
    const a = n.details.award;
    if (n.details.column !== 'award' || !a?.contracts.length) return n;
    const names = feeders.get(n.id);
    // 名前の表記ゆれで契約の支出先名がどれも当たらないときは、支出先では絞らない
    const byName = !!names && a.contracts.some(c => names.has(nfkc(c.recipientName)));
    const contracts = a.contracts.filter(c => liveProjects.has(c.projectId) && (!byName || names!.has(nfkc(c.recipientName))));
    if (contracts.length === a.contracts.length) return n;
    const tier = contracts.every(c => c.tier === 'exact') ? 'exact' as const : contracts.every(c => c.tier === 'estimated') ? 'estimated' as const : 'mixed' as const;
    return { ...n, details: { ...n.details, award: { ...a, contracts, tier } } };
  });
  const newById = new Map(nodes.map(n => [n.id, n]));
  let links = view.links.map(l => {
    const before = byId.get(l.target)?.details.award;
    const after = newById.get(l.target)?.details.award;
    if (!before?.contracts.length || !after) return l;
    // この支出先の名前の契約だけを見る（名前の表記ゆれで 1 件も当たらなければ落札の契約すべて）
    const src = nfkc(byId.get(l.source)?.name ?? '');
    const byName = before.contracts.some(c => nfkc(c.recipientName) === src);
    const was = byName ? before.contracts.filter(c => nfkc(c.recipientName) === src) : before.contracts;
    const now = byName ? after.contracts.filter(c => nfkc(c.recipientName) === src) : after.contracts;
    const wasYen = was.reduce((s, c) => s + c.amount, 0);
    const nowYen = now.reduce((s, c) => s + c.amount, 0);
    const value = wasYen > 0 ? l.value * (nowYen / wasYen) : l.value;
    const allExact = now.length > 0 && now.every(c => c.tier === 'exact');
    const { inferred: _, ...rest } = l;
    void _;
    return { ...rest, value, ...(allExact ? {} : { inferred: 'procurement' as const }) };
  });
  // 支出先 → 落札 が支出先への流入を超えないように抑える。
  // 事業 → 落札（前年度の契約からの推定）は事業の値で抑える。事業の値は絞り込みで流入が減っても予算額のままなので、流入では抑えない
  const inflow = new Map<string, number>();
  const awardOut = new Map<string, number>();
  const isAward = (id: string) => newById.get(id)?.details.column === 'award';
  for (const l of links) {
    if (isAward(l.target)) awardOut.set(l.source, (awardOut.get(l.source) ?? 0) + l.value);
    else inflow.set(l.target, (inflow.get(l.target) ?? 0) + l.value);
  }
  links = links.map(l => {
    if (!isAward(l.target)) return l;
    const out = awardOut.get(l.source) ?? 0;
    const src = newById.get(l.source);
    const cap = src?.details.column === 'program' ? src.value : inflow.get(l.source) ?? 0;
    return out > cap ? { ...l, value: out > 0 ? (l.value * cap) / out : 0 } : l;
  });
  return recomputeValues({ nodes, links });
}

// ---- /sankey-svg から移植した事業・支出先単位の絞り込み ----

const isRsProgram = (n: UnifiedViewNode) => n.details.column === 'program' && n.details.kind === 'rs' && n.details.projectId !== undefined;

export { buildNameMatcher };

/** スコア範囲の境界（空欄・数値でないものは無し） */
function parseScoreBound(t: string): number | null {
  const s = t.trim();
  if (s === '') return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

/**
 * 事業単位の絞り込み（予算額・支出額・事業名・支出先名・再委託・政策評価スコア）。
 * - 事業（program）と事業(支出)（program-spending）は同じ事業IDの双子なので、片方を落とすときはもう片方も落とす
 * - 支出先名の絞り込みは、一致しない支出先を落としたうえで、支出先が1つも残らなかった事業も落とす
 *   （/sankey-svg の Pass 2 と同じ。支出先の列が無い年度では何もしない）
 * - 「再委託先を含む」（recipientIncludeSub）は事業単位の OR 判定。直接支出先か再委託先名のどちらかに一致する事業を残し、
 *   支出先ノードは名前で隠さない（/sankey-svg と同じ）
 * - スコアは ctx.policy が渡されたときだけ効く。範囲を指定した項目で評価が無い事業は落とす（0点扱いで残すと絞り込みの意味が薄れる）
 * - 事業名・支出先名の正規表現が不正なときは何も一致しない（図が空になる）。UI は unifiedFilterIssues で警告を出す
 * - 事業を落とした後は recomputeValues で上流（目・項…）の値が縮み、流れの無くなったノードは消える
 */
function applyProgramFilters(view: UnifiedViewGraph, filter: UnifiedViewFilter, ctx?: UnifiedFilterContext): UnifiedViewGraph {
  const budgetMin = filter.budgetMin.trim() ? parseAmountToYen(filter.budgetMin) : null;
  const budgetMax = filter.budgetMax.trim() ? parseAmountToYen(filter.budgetMax) : null;
  const spendingMin = filter.spendingMin.trim() ? parseAmountToYen(filter.spendingMin) : null;
  const spendingMax = filter.spendingMax.trim() ? parseAmountToYen(filter.spendingMax) : null;
  const hasBudget = budgetMin !== null || budgetMax !== null;
  const hasSpending = spendingMin !== null || spendingMax !== null;
  const projectQuery = filter.projectQuery.trim();
  const recipientQuery = filter.recipientQuery.trim();
  const hasSubcontract = filter.subcontract !== 'any';
  const subMinDepth = Math.max(2, Math.floor(filter.subcontractMinDepth) || 2);
  const scoreFilters = (
    [
      ['o', filter.scoreO],
      ['d', filter.scoreD],
      ['e', filter.scoreE],
      ['t', filter.scoreT],
      ['x', filter.scoreX],
      ['n', filter.scoreN],
      ['y', filter.years],
    ] as const
  )
    .map(([key, r]) => ({ key, min: parseScoreBound(r.min), max: parseScoreBound(r.max) }))
    .filter(f => f.min !== null || f.max !== null);
  // 成果指標の有無も評価データ（oi・oa）で判定するので、スコア範囲と同じく ctx.policy があるときだけ効く
  const policy = scoreFilters.length > 0 || filter.outcome !== '' ? ctx?.policy : undefined;
  const hasScore = policy !== undefined;

  const hasRecipients = view.nodes.some(n => n.details.column === 'recipient');
  const hasRecipientQuery = recipientQuery !== '' && hasRecipients;
  const recipientMin = parseAmountToYen(filter.recipientMin);
  const recipientMax = parseAmountToYen(filter.recipientMax);
  const hasRecipientAmount = hasRecipients && (recipientMin != null || recipientMax != null);
  const projectIdSet = new Set(filter.projectIds.map(String));
  const hasProjectIds = projectIdSet.size > 0;

  if (!hasBudget && !hasSpending && !projectQuery && !hasRecipientQuery && !hasRecipientAmount && !hasSubcontract && !hasScore && !hasProjectIds) return view;

  const matchesProject = projectQuery ? buildNameMatcher(projectQuery, filter.projectRegex) : undefined;
  const matchesRecipient = hasRecipientQuery ? buildNameMatcher(recipientQuery, filter.recipientRegex) : undefined;
  const includeSub = hasRecipientQuery && filter.recipientIncludeSub;

  const spendingByPid = new Map<number, UnifiedViewNode>();
  const programByPid = new Map<number, UnifiedViewNode>();
  for (const n of view.nodes) {
    if (n.details.projectId === undefined) continue;
    if (n.details.column === 'program-spending') spendingByPid.set(n.details.projectId, n);
    else if (n.details.column === 'program') programByPid.set(n.details.projectId, n);
  }

  // 支出先名（再委託先を含むモード）: 直接支出先が一致する事業(支出)の集合
  let spendingWithDirectMatch: Set<string> | null = null;
  const recipientNameById = new Map(view.nodes.filter(n => n.details.column === 'recipient').map(n => [n.id, n.name] as const));
  if (matchesRecipient !== undefined && includeSub) {
    spendingWithDirectMatch = new Set<string>();
    for (const l of view.links) {
      const name = recipientNameById.get(l.target);
      if (name !== undefined && matchesRecipient !== null && matchesRecipient(name)) spendingWithDirectMatch.add(l.source);
    }
  }

  const remove = new Set<string>();
  const dropProject = (pid: number) => {
    const p = programByPid.get(pid);
    const s = spendingByPid.get(pid);
    if (p) remove.add(p.id);
    if (s) remove.add(s.id);
  };

  for (const n of view.nodes) {
    if (isRsProgram(n)) {
      const pid = n.details.projectId as number;
      const s = spendingByPid.get(pid);
      const failBudget = hasBudget && ((n.details.budgetAmountStatus != null && n.details.budgetAmountStatus !== 'reported')
        || (budgetMin !== null && n.value < budgetMin) || (budgetMax !== null && n.value > budgetMax));
      // 支出額は事業(支出)の値。支出の無い事業（事業(支出)ノードが無い）は下限指定で落ち、上限のみなら残す
      const spendingValue = s?.value ?? 0;
      const failSpending = hasSpending && ((spendingMin !== null && spendingValue < spendingMin) || (spendingMax !== null && spendingValue > spendingMax));
      const failName = matchesProject !== undefined && (matchesProject === null || !matchesProject(n.name));
      const depth = n.details.subcontractDepth ?? 1;
      const failSubcontract = hasSubcontract && (filter.subcontract === 'has' ? depth < subMinDepth : depth >= 2);
      const failAnyRecipient =
        spendingWithDirectMatch !== null &&
        !((s !== undefined && spendingWithDirectMatch.has(s.id)) || (matchesRecipient != null && (n.details.subcontractRecipients ?? []).some(name => matchesRecipient(name))));
      let failScore = false;
      if (hasScore) {
        const entry = policy[String(pid)];
        for (const f of scoreFilters) {
          const v = entry?.[f.key];
          if (v === null || v === undefined || (f.min !== null && v < f.min) || (f.max !== null && v > f.max)) {
            failScore = true;
            break;
          }
        }
        if (!failScore && filter.outcome !== '' && !matchesOutcomeCondition(filter.outcome, entry ? { outcome: entry.oi, outcomeActual: entry.oa } : undefined)) failScore = true;
      }
      const failIds = hasProjectIds && !projectIdSet.has(String(pid));
      if (failBudget || failSpending || failName || failSubcontract || failAnyRecipient || failScore || failIds) dropProject(pid);
    } else if (n.details.column === 'recipient') {
      const received = n.details.recipientTotal ?? n.value;
      if ((recipientMin != null && received < recipientMin) || (recipientMax != null && received > recipientMax)) remove.add(n.id);
      // 支出先ノードを名前で落とす（再委託先を含むモードでは隠さない）
      if (matchesRecipient !== undefined && !includeSub && (matchesRecipient === null || !matchesRecipient(n.name))) remove.add(n.id);
    }
  }

  // 直接支出先の条件を指定したときは、支出先が1つも残らなかった事業（と双子）も落とす
  if (hasRecipientAmount || (matchesRecipient !== undefined && !includeSub)) {
    const spendingWithSurvivor = new Set<string>();
    for (const l of view.links) {
      if (recipientNameById.has(l.target) && !remove.has(l.target)) spendingWithSurvivor.add(l.source);
    }
    for (const pid of programByPid.keys()) {
      const s = spendingByPid.get(pid);
      if (!s || !spendingWithSurvivor.has(s.id)) dropProject(pid);
    }
  }

  // ノードを落として値を辺から作り直す。上流で流れの無くなった目・項と、事業(支出)を失った支出先は removeUnreachable が消す
  return removeUnreachable(removeNodes(view, remove));
}

/** 入力の不備（UI が警告を出すため）。絞り込み自体は不正な正規表現を「何も一致しない」として扱う */
export function unifiedFilterIssues(filter: UnifiedViewFilter): { projectRegexInvalid: boolean; recipientRegexInvalid: boolean } {
  const bad = (q: string, useRegex: boolean) => useRegex && q.trim() !== '' && buildNameMatcher(q, true) === null;
  return {
    projectRegexInvalid: bad(filter.projectQuery, filter.projectRegex),
    recipientRegexInvalid: bad(filter.recipientQuery, filter.recipientRegex),
  };
}

/** 値を再計算し、RS事業以外で流入も流出も無くなったノードを落とす */
function removeUnreachable(view: UnifiedViewGraph): UnifiedViewGraph {
  return recomputeValues(view);
}

function adjacency(links: SankeyLink[], direction: 'up' | 'down'): Map<string, string[]> {
  const edges = new Map<string, string[]>();
  for (const { source, target } of links) {
    const from = direction === 'up' ? target : source;
    const to = direction === 'up' ? source : target;
    appendByNode(edges, from, to);
  }
  return edges;
}

function reachableIds(seeds: Iterable<string>, edges: Map<string, string[]>): Set<string> {
  const visited = new Set(seeds);
  const stack = [...visited];
  while (stack.length) {
    const current = stack.pop()!;
    for (const id of edges.get(current) ?? []) {
      if (visited.has(id)) continue;
      visited.add(id);
      stack.push(id);
    }
  }
  return visited;
}

/**
 * 落札の選択・検索では、照合した契約の事業からだけ上流をたどる。
 * 落札から支出先を経由すると、同じ支出先へ払う無関係な事業・府省まで残ってしまう。
 * 事業列が畳まれている場合など、起点がなければ null を返す。
 */
export function relatedAwardIds(view: UnifiedViewGraph, awards: UnifiedViewNode[]): Set<string> | null {
  if (awards.every(n => n.details.award?.fiscalEvidence)) {
    // 所管から会計へは遡らない。どの会計で支払うかは未確認。
    const ids = new Set(awards.map(n => n.id));
    for (const l of view.links) if (l.inferred === 'award-office' && ids.has(l.target)) ids.add(l.source);
    return ids;
  }
  const pids = new Set(awards.flatMap(n => n.details.award?.contracts.map(c => c.projectId) ?? []));
  const seeds = view.nodes.filter(n => (n.details.column === 'program' || n.details.column === 'program-spending')
    && n.details.projectId !== undefined && pids.has(n.details.projectId)).map(n => n.id);
  if (seeds.length === 0) return null;
  const parents = adjacency(view.links, 'up');
  const related = reachableIds(seeds, parents);
  for (const award of awards) {
    related.add(award.id);
    for (const id of parents.get(award.id) ?? []) related.add(id);
  }
  return related;
}

/** 年度を推定した案件で絞るときも所管の予算図を残し、他の案件だけを外す。 */
function awardFilterIds(view: UnifiedViewGraph, awards: UnifiedViewNode[]) {
  const ids = relatedAwardIds(view, awards);
  if (!ids || !awards.some(n => n.details.award?.fiscalEvidence)) return ids;
  const offices = new Set(view.nodes.filter(n => n.details.column === 'ministry' && ids.has(n.id)).map(n => n.id));
  for (const id of relatedSet(view.links.filter(l => l.inferred !== 'award-office'), offices)) ids.add(id);
  return ids;
}

/** 集合に連なる全ノード（祖先＋子孫） */
export function relatedSet(links: SankeyLink[], seeds: Set<string>): Set<string> {
  // 上流から別の事業へ折り返したり、共有支出先から別事業へ逆流したりしない。
  // 発注所管と案件の関係は直接の選択だけ。会計から案件（または逆）へ連鎖させない。
  const financial = links.filter(l => l.inferred !== 'award-office');
  const related = reachableIds(seeds, adjacency(financial, 'up'));
  for (const id of reachableIds(seeds, adjacency(financial, 'down'))) related.add(id);
  for (const l of links) if (l.inferred === 'award-office') {
    if (seeds.has(l.source)) related.add(l.target);
    if (seeds.has(l.target)) related.add(l.source);
  }
  return related;
}

/**
 * 同じ辺（source→target）の帯を1本に合流させる。
 * 推定の印は、合流する帯がすべて同じ推定方法のときだけ残す（確定の帯や別の推定方法が混ざる帯には付けない）。
 * ただし落札との照合の推定（procurement）は、一致の帯と合流しても残す。
 */
function mergeLink(merged: Map<string, SankeyLink>, source: string, target: string, value: number, inferred: SankeyLink['inferred']): void {
  const key = `${source}→${target}`;
  const existing = merged.get(key);
  if (!existing) {
    merged.set(key, { source, target, value, ...(inferred ? { inferred } : {}) });
    return;
  }
  existing.value += value;
  // 落札との照合の推定は、一致と合流しても残す（一部でも金額で確かめられていないことを隠さない）
  if (existing.inferred === 'procurement' || inferred === 'procurement') existing.inferred = 'procurement';
  else if (existing.inferred === 'request-scale' || inferred === 'request-scale') existing.inferred = 'request-scale';
  else if (existing.inferred !== inferred) delete existing.inferred;
}

/**
 * 3. 列の畳み込み。
 * 非表示列のノードを左から順に取り除き、流入 s→h と流出 h→t を s→t（vin × vout / Σout）に繋ぎ直す。
 * 支出先だけは Σout の代わりに max(Σin, Σout)（落札へは一部しか流れないため）。
 * - 流出の無いノード（終端。RS事業が無い年度の事業、非事業区分など）は落とす。金額は図から消える
 * - 流入の無いノード（起点。会計、擬似ノード outside）は、standalone なら表示列のうち最も近い左の列へ
 *   移して残す（事業の歳出予算現額を保つため）。会計のような普通の起点は落とし、下流の値は再計算で保つ
 */
export function collapseColumns(view: UnifiedViewGraph, visible: UnifiedColumn[]): UnifiedViewGraph {
  const visibleSet = new Set(visible);
  if (visibleSet.has('revenue')) visibleSet.add('account');
  const hiddenColumns = UNIFIED_COLUMNS.filter(c => !visibleSet.has(c));
  if (hiddenColumns.length === 0) return view;

  let nodes = view.nodes;
  let links = view.links;
  for (const col of hiddenColumns) {
    const hidden = new Set(nodes.filter(n => n.details.column === col && !n.details.standalone).map(n => n.id));
    if (hidden.size === 0) continue;
    const inBy = new Map<string, SankeyLink[]>();
    const outBy = new Map<string, SankeyLink[]>();
    const kept: SankeyLink[] = [];
    for (const l of links) {
      const sh = hidden.has(l.source);
      const th = hidden.has(l.target);
      if (!sh && !th) {
        kept.push(l);
        continue;
      }
      if (th) appendByNode(inBy, l.target, l);
      // 所管を畳んでも落札価格を会計別に按分しない。
      if (sh && l.inferred !== 'award-office') appendByNode(outBy, l.source, l);
    }
    const merged = new Map<string, SankeyLink>();
    const push = (s: string, t: string, v: number, inferred: SankeyLink['inferred']) => {
      if (v > 0) mergeLink(merged, s, t, v, inferred);
    };
    const byId = col === 'recipient' ? new Map(nodes.map(n => [n.id, n])) : null;
    for (const h of hidden) {
      const ins = inBy.get(h) ?? [];
      let outs = outBy.get(h) ?? [];
      if (ins.length === 0 || outs.length === 0) continue; // 起点・終端は落とす
      // 落札へは契約の事業から直接つなぐ。直接つないだ分は流入の帯から差し引き、残りで按分する
      const consumed = new Map<SankeyLink, number>();
      if (byId) outs = outs.filter(o => !reconnectAward(byId, h, ins, o, push, consumed));
      if (outs.length === 0) continue;
      const rest = (i: SankeyLink) => Math.max(0, i.value - (consumed.get(i) ?? 0));
      const outTotal = outs.reduce((s, o) => s + o.value, 0);
      // 支出先 → 落札 は支出先のうち落札と照合できた分だけが流れる（部分流出）。流出で割ると
      // 支出先の流入がすべて落札へ流れたことになるので、支出先だけは max(流入, 流出) で割る
      const total = col === 'recipient' ? Math.max(outTotal, ins.reduce((s, i) => s + rest(i), 0)) : outTotal;
      if (total <= 0) continue;
      // 繋ぎ直した帯は、流入・流出のどちらかが推定ならその推定方法を引き継ぐ
      for (const i of ins) for (const o of outs) push(i.source, o.target, (rest(i) * o.value) / total, i.inferred ?? o.inferred);
    }
    // 同じ辺（s→t）が畳み込み前から存在していれば合流させる
    for (const l of kept) push(l.source, l.target, l.value, l.inferred);
    links = [...merged.values()];
    nodes = nodes.filter(n => !hidden.has(n.id));
  }

  // standalone（擬似ノード）は、表示列のうち自分の列より左で最も近い列へ移す。無ければ最左の表示列
  const visibleOrdered = UNIFIED_COLUMNS.filter(c => visibleSet.has(c));
  nodes = nodes.map(n => {
    if (!n.details.standalone || visibleSet.has(n.details.column)) return n;
    const myIdx = columnIndex(n.details.column);
    const left = [...visibleOrdered].reverse().find(c => columnIndex(c) < myIdx) ?? visibleOrdered[0];
    return left ? { ...n, type: left, details: { ...n.details, column: left } } : n;
  });
  return recomputeValues({ nodes, links });
}

/**
 * 支出先を畳むとき、落札への帯を、照合した契約の事業へ直接つなぎ直す（比例配分すると、
 * 同じ支出先へ払っている別の事業（給付など）が落札を払ったように見えるため）。
 * 流入元に契約の事業が 1 つも無ければ false（呼び出し側で比例配分する）
 */
function reconnectAward(byId: Map<string, UnifiedViewNode>, recipientId: string, ins: SankeyLink[], out: SankeyLink,
  push: (s: string, t: string, v: number, inferred: SankeyLink['inferred']) => void, consumed: Map<SankeyLink, number>): boolean {
  const contracts = byId.get(out.target)?.details.award?.contracts;
  if (!contracts?.length) return false;
  const byPid = new Map<number, number>();
  for (const c of contractsForRecipient(contracts, byId.get(recipientId)?.name ?? '')) {
    byPid.set(c.projectId, (byPid.get(c.projectId) ?? 0) + c.amount);
  }
  const matched = ins.filter(i => {
    const pid = byId.get(i.source)?.details.projectId;
    return pid !== undefined && byPid.has(pid);
  });
  if (matched.length === 0) return false;
  const pidTotal = [...new Set(matched.map(i => byId.get(i.source)!.details.projectId!))].reduce((s, pid) => s + byPid.get(pid)!, 0);
  for (const pid of new Set(matched.map(i => byId.get(i.source)!.details.projectId!))) {
    const share = (out.value * byPid.get(pid)!) / pidTotal;
    const fromPid = matched.filter(i => byId.get(i.source)!.details.projectId === pid);
    const inTotal = fromPid.reduce((s, i) => s + i.value, 0);
    for (const i of fromPid) {
      const v = Math.min(share, inTotal) * (i.value / inTotal);
      push(i.source, out.target, v, i.inferred ?? out.inferred);
      consumed.set(i, (consumed.get(i) ?? 0) + v);
    }
  }
  return true;
}

/**
 * 4. 列ごとの TopN。
 * 値の大きい順に [offset, offset+N) を残し、それ以外を集約ノード「N項」にまとめる。
 * 事業区分ノード（np-*）と擬似ノードは常に残す。事業(支出) は事業（program）と同じ事業IDの集合に揃える
 * （上下の列で同じ事業が出るように。/sankey-svg と同じ）。
 * 集約ノードへ向かう辺・集約ノードから出る辺は同じ相手ごとに合流させる。
 * ranking を渡すと、事業列は金額ではなくその並べ替えキーの上位N件を残す（総合点の低い順など）。
 */
export function applyTopN(view: UnifiedViewGraph, topN: UnifiedTopN, offset: UnifiedOffset, ranking?: UnifiedProgramRanking): UnifiedViewGraph {
  let nodes = view.nodes;
  let links = view.links;
  const keptProjectIds = new Set<number>();
  const columnCounts = new Map<UnifiedColumn, number>();

  for (const col of UNIFIED_COLUMNS) {
    const limit = topN[col] ?? DEFAULT_UNIFIED_TOP_N[col];
    const candidates = nodes.filter(n => n.details.column === col && !n.details.standalone && !(n.details.kind && n.details.kind !== 'rs'));
    columnCounts.set(col, candidates.length);
    if (limit <= 0 || candidates.length <= limit) {
      if (col === 'program') for (const n of candidates) if (n.details.projectId !== undefined) keptProjectIds.add(n.details.projectId);
      continue;
    }
    let keep: Set<string>;
    if (col === 'program-spending') {
      keep = new Set(candidates.filter(n => n.details.projectId !== undefined && keptProjectIds.has(n.details.projectId)).map(n => n.id));
    } else {
      const sorted = [...candidates].sort(col === 'program' ? (a, b) => compareByRanking(ranking, a, b) : (a, b) => b.value - a.value);
      const start = Math.max(0, Math.min(offset[col] ?? 0, Math.max(0, sorted.length - limit)));
      keep = new Set(sorted.slice(start, start + limit).map(n => n.id));
      if (col === 'program') for (const id of keep) {
        const pid = candidates.find(n => n.id === id)?.details.projectId;
        if (pid !== undefined) keptProjectIds.add(pid);
      }
    }
    const overflow = candidates.filter(n => !keep.has(n.id));
    if (overflow.length === 0) continue;
    const aggId = aggregateId(col);
    const overflowIds = new Set(overflow.map(n => n.id));
    const total = overflow.reduce((s, n) => s + n.value, 0);
    const top = [...overflow].sort((a, b) => b.value - a.value).slice(0, 20).map(n => ({ id: n.id, name: n.name, amount: n.value }));
    const aggNode: UnifiedViewNode = {
      id: aggId,
      name: `${overflow.length.toLocaleString()}${UNIFIED_AGGREGATE_UNITS[col]}`,
      value: total,
      type: col,
      details: { column: col, aggregated: true, aggregatedCount: overflow.length, aggregatedTop: top,
        ...(col === 'award' && overflow.some(n => n.details.award?.fiscalEvidence) && { individualPrices: true }) },
    };
    const merged = new Map<string, SankeyLink>();
    for (const l of links) {
      const s = overflowIds.has(l.source) ? aggId : l.source;
      const t = overflowIds.has(l.target) ? aggId : l.target;
      if (s === t) continue;
      mergeLink(merged, s, t, l.value, l.inferred);
    }
    links = [...merged.values()];
    nodes = [...nodes.filter(n => !overflowIds.has(n.id)), aggNode];
  }
  void columnCounts;
  return recomputeValues({ nodes, links });
}

/** 列ごとの候補件数（TopN スライダーの分母）。applyTopN の前のグラフに対して数える */
export function countByColumn(view: UnifiedViewGraph): Partial<Record<UnifiedColumn, number>> {
  const counts: Partial<Record<UnifiedColumn, number>> = {};
  for (const n of view.nodes) {
    if (n.details.standalone || (n.details.kind && n.details.kind !== 'rs')) continue;
    counts[n.details.column] = (counts[n.details.column] ?? 0) + 1;
  }
  return counts;
}

export const isAggregateId = (id: string) => id.startsWith(AGGREGATE_ID_PREFIX);

/**
 * 5. sortForDisplay: 列内の並び順を決める（レイアウトは入力順に上から積む）。
 *
 * - 基本は金額の大きい順
 * - 事業列は RS事業を上、事業区分ノード（np-*: 国債費・繰入・人件費・未突合 など）と擬似ノード（outside）を下に置く
 *   （読者が見たいのは個々の事業で、区分ノードは「残り」の説明だから）
 * - 集約ノード（「N項」など）は各列の最下段
 * - 事業(支出) は事業と同じ事業IDの並びに揃え、事業→事業(支出) の帯が平行に流れるようにする
 * - ranking を渡すと、事業列の RS事業はその並べ替えキーの順（値の無い事業は後ろ、区分・集約ノードより前）
 */
export function sortForDisplay(view: UnifiedViewGraph, ranking?: UnifiedProgramRanking): UnifiedViewGraph {
  const rank = (n: UnifiedViewNode): number => {
    if (n.details.aggregated) return 2;
    if (n.details.standalone) return 1;
    if (n.details.kind && n.details.kind !== 'rs') return 1;
    return 0;
  };
  const byValue = (a: UnifiedViewNode, b: UnifiedViewNode) => rank(a) - rank(b) || b.value - a.value || a.id.localeCompare(b.id);
  const byProgram = (a: UnifiedViewNode, b: UnifiedViewNode) =>
    rank(a) - rank(b) || (rank(a) === 0 ? compareByRanking(ranking, a, b) : b.value - a.value) || a.id.localeCompare(b.id);

  const programOrder = new Map<number, number>();
  view.nodes
    .filter(n => n.details.column === 'program')
    .sort(byProgram)
    .forEach((n, i) => {
      if (n.details.projectId !== undefined) programOrder.set(n.details.projectId, i);
    });
  const bySpending = (a: UnifiedViewNode, b: UnifiedViewNode) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    const pa = a.details.projectId !== undefined ? programOrder.get(a.details.projectId) : undefined;
    const pb = b.details.projectId !== undefined ? programOrder.get(b.details.projectId) : undefined;
    if (pa !== undefined && pb !== undefined) return pa - pb;
    if (pa !== undefined) return -1;
    if (pb !== undefined) return 1;
    return b.value - a.value || a.id.localeCompare(b.id);
  };

  const nodes = UNIFIED_COLUMNS.flatMap(col =>
    view.nodes.filter(n => n.details.column === col).sort(col === 'program-spending' ? bySpending : col === 'program' ? byProgram : byValue)
  );
  // 列に属さないノードは無いはずだが、落とさないよう末尾に付ける
  const placed = new Set(nodes.map(n => n.id));
  for (const n of view.nodes) if (!placed.has(n.id)) nodes.push(n);
  return { nodes, links: view.links };
}

/**
 * 6. offsetToReveal: 選択ノードが TopN の窓から溢れて図に出ていないとき、その列の表示開始位置を
 * ノードが窓の中央付近に来るように動かす（一覧のリンクや検索から来たときに「図に出ていません」で
 * 止まらないようにする）。
 * - 対象は applyTopN が TopN の候補として扱うノード（集約・区分・擬似ノードは常に出るので対象外）
 * - 事業(支出) は事業と同じ事業IDの窓に従うので、事業列の位置を動かす
 * - 事業列の順位は applyTopN と同じ ranking で数える
 * - 動かす必要が無い（既に窓内）・対象外なら null
 */
export function offsetToReveal(view: UnifiedViewGraph, topN: UnifiedTopN, offset: UnifiedOffset, nodeId: string, ranking?: UnifiedProgramRanking): Partial<UnifiedOffset> | null {
  const node = view.nodes.find(n => n.id === nodeId);
  if (!node) return null;
  let target = node;
  let column = node.details.column;
  if (column === 'program-spending') {
    if (node.details.projectId === undefined) return null;
    const program = view.nodes.find(n => n.details.column === 'program' && n.details.projectId === node.details.projectId);
    if (!program) return null;
    target = program;
    column = 'program';
  }
  if (target.details.standalone || target.details.aggregated || (target.details.kind && target.details.kind !== 'rs')) return null;
  const limit = topN[column] ?? DEFAULT_UNIFIED_TOP_N[column];
  if (limit <= 0) return null;
  const candidates = view.nodes
    .filter(n => n.details.column === column && !n.details.standalone && !(n.details.kind && n.details.kind !== 'rs'))
    .sort(column === 'program' ? (a, b) => compareByRanking(ranking, a, b) : (a, b) => b.value - a.value);
  if (candidates.length <= limit) return null;
  const rank = candidates.findIndex(n => n.id === target.id);
  if (rank < 0) return null;
  const maxOffset = Math.max(0, candidates.length - limit);
  const current = Math.min(offset[column] ?? 0, maxOffset);
  if (rank >= current && rank < current + limit) return null; // 既に窓内
  const next = Math.max(0, Math.min(rank - Math.floor(limit / 2), maxOffset));
  return { [column]: next };
}
