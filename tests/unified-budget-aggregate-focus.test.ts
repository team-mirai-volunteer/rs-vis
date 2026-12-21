import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTopN } from '../app/lib/unified-budget/transform';
import { descendantsByColumn, focusGraph, relatedThroughAggregates } from '../app/lib/unified-budget/focus';
import { awardColumnsToReveal } from '../app/lib/unified-budget/node-search';
import type { UnifiedViewGraph, UnifiedViewNode } from '../types/unified-budget-view';
import type { UnifiedColumn } from '../types/unified-budget';

const node = (id: string, column: UnifiedColumn, value: number, projectId?: number): UnifiedViewNode =>
  ({ id, name: id, value, type: column, details: { column, kind: 'rs', ...(projectId === undefined ? {} : { projectId }) } } as UnifiedViewNode);

// 府省A・Bの小さな事業は「N事業」に集約される。支出先Xは府省Aの小事業からだけ受け取る。
const full: UnifiedViewGraph = {
  nodes: [node('m-a', 'ministry', 30), node('m-b', 'ministry', 120),
    node('p-big', 'program', 100, 1), node('p-a', 'program', 30, 2), node('p-b', 'program', 20, 3),
    node('r-x', 'recipient', 30), node('r-y', 'recipient', 120)],
  links: [{ source: 'm-a', target: 'p-a', value: 30 }, { source: 'm-b', target: 'p-big', value: 100 }, { source: 'm-b', target: 'p-b', value: 20 },
    { source: 'p-a', target: 'r-x', value: 30 }, { source: 'p-big', target: 'r-y', value: 100 }, { source: 'p-b', target: 'r-y', value: 20 }],
};
const display = applyTopN(full, { program: 1 }, {});

test('集約ノードを経由しても、実際に流れていない府省は関連にしない', () => {
  assert.ok(display.nodes.some(n => n.id === '__others__program'));
  const related = relatedThroughAggregates(display, full, 'r-x');
  assert.ok(related.has('m-a'));
  assert.ok(related.has('__others__program'));
  assert.ok(!related.has('m-b'), '府省Bは支出先Xへ流れていない');
  const focused = focusGraph(display.nodes, display.links, 'r-x', related);
  assert.deepEqual(focused.nodes.map(n => n.id).sort(), ['__others__program', 'm-a', 'r-x']);
});

test('集約ノード自体を選ぶと、中身の事業に連なるノードを関連にする', () => {
  const related = relatedThroughAggregates(display, full, '__others__program');
  assert.ok(related.has('m-a') && related.has('m-b') && related.has('r-x') && related.has('r-y'));
  assert.ok(!related.has('p-big'));
});

test('支出先を共有する事業の「落札」は照合した契約だけを表示・強調し、案件をまたぐ額を混ぜない', () => {
  const award = (id: string, amounts: [number, number][]) => {
    const value = amounts.reduce((sum, [, amount]) => sum + amount, 0);
    const n = node(id, 'award', value);
    n.details.award = {
      caseNo: id, vendor: 'Y社', ministry: 'B', corporateNumber: '1234567890123',
      date: '2025-04-10', method: '一般競争', yen: value, tier: 'exact',
      contracts: amounts.map(([projectId, amount]) => ({ projectId, amount, recipientName: 'r-y', overview: id, tier: 'exact', rule: 'tax' })),
    };
    return n;
  };
  const awards = [award('a1', [[1, 50]]), award('a3', [[3, 15]]), award('a13', [[1, 20], [3, 5]])];
  const graph = {
    nodes: [...full.nodes, ...awards],
    links: [...full.links, ...awards.map(({ id, value }) => ({ source: 'r-y', target: id, value }))],
  };
  const list = (id: string) => descendantsByColumn(graph.nodes, graph.links, id).get('award')?.map(n => [n.id, n.value]);
  assert.deepEqual(list('p-big'), [['a1', 50], ['a13', 20]]);
  assert.deepEqual(list('p-b'), [['a3', 15], ['a13', 5]]);
  assert.deepEqual(list('r-y'), [['a1', 50], ['a13', 25], ['a3', 15]]);
  assert.deepEqual(list('m-b'), list('r-y'));
  const highlighted = relatedThroughAggregates(graph, graph, 'p-b');
  assert.ok(highlighted.has('a3') && highlighted.has('a13') && !highlighted.has('a1'));
  const upstream = relatedThroughAggregates(graph, graph, 'a1');
  assert.ok(upstream.has('p-big') && upstream.has('r-y') && !upstream.has('p-b'));
  const fallback = [{ source: 'p-big', target: 'a3', value: 15 }];
  assert.equal(descendantsByColumn(graph.nodes, fallback, 'p-big').has('award'), false);
  assert.deepEqual(awardColumnsToReveal(awards[0], ['program'], graph.nodes, true), ['award']);
  assert.deepEqual(awardColumnsToReveal(awards[0], ['ministry'], graph.nodes, false), ['program', 'award']);

  // 決算は金額があっても予算側から支出側へ帯が無い事業がある。
  const budget = node('budget-3', 'program', 20, 3);
  budget.details.spendingFlow = 0;
  const split = [budget, ...graph.nodes.map(n => n.id === 'p-b' ? node('p-b', 'program-spending', 20, 3) : n)];
  assert.deepEqual(awardColumnsToReveal(awards[1], ['program'], split, true), ['program-spending', 'award']);
  assert.deepEqual(awardColumnsToReveal(awards[1], ['program-spending'], split, true), ['award']);
  assert.deepEqual(descendantsByColumn(split, graph.links, budget.id).get('award')?.map(n => n.id), ['a3', 'a13']);
});
