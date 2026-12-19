import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { analyzeOrigins, classifySpendingBlocks } from '../scripts/spending-blocks';
import type { GraphData } from '../types/sankey-svg';

function flow(pid: number, source: string, target: string, direct = 'FALSE') {
  return {
    '予算事業ID': String(pid),
    '支出元の支出先ブロック': source,
    '支出先の支出先ブロック': target,
    '担当組織からの支出': direct,
  };
}

test('支出元だけに現れ、他の支出元と合流するブロックを事業単位で除く', () => {
  const { indirectOnlyBlocks, separateOriginBlocks } = classifySpendingBlocks([
    flow(1, '', 'A', 'TRUE'),
    flow(1, 'A', 'D'), flow(1, ' B ', 'D'), flow(1, 'C', 'D'),
    flow(2, 'B', 'D'), flow(2, 'B', 'D'), // 同じ支出元の複数行は合流ではない
    flow(2, 'C', ''), // 間接経費の付記には支出先がない
    flow(3, 'B', 'D'), flow(3, '', 'D', 'TRUE'), // 空の支出元は数えない
    flow(4, 'C', 'D', ''), // フラグが空の受け手
  ]);
  assert.deepEqual([...indirectOnlyBlocks].sort(), ['1:D', '2:D']);
  assert.deepEqual([...separateOriginBlocks].sort(), ['1:B', '1:C']);
});

test('TRUE は行順に関係なく優先し、受け手でもあるブロックは別財源にしない', () => {
  const rows = [
    flow(1, '', 'A', ' true '), flow(1, 'B', 'A'), flow(1, 'A', 'D'), flow(1, 'C', 'D'),
  ];
  for (const order of [rows, [...rows].reverse()]) {
    const { indirectOnlyBlocks, separateOriginBlocks } = classifySpendingBlocks(order);
    assert.deepEqual([...indirectOnlyBlocks], ['1:D']);
    assert.deepEqual([...separateOriginBlocks], ['1:C']);
  }
  const origin = analyzeOrigins([
    { sourceBlock: '県', targetBlock: '市' }, { sourceBlock: '県', targetBlock: '町' },
  ], new Set());
  assert.deepEqual([...origin.broadSeparateOriginBlocks], ['県']);
  assert.equal(origin.strongSeparateOriginBlocks.size, 0);
  assert.equal(origin.branchingBlockCount, 1);
  assert.equal(origin.mergeTargetCount, 0);
});

test('公開グラフの支出額・支出先と共有URLのIDを確認する（#52）', () => {
  for (const [sheet, pid, value, id] of [
    [2024, 1672, 22_414_176_000, 'r-121'],
    [2025, 1406, 81_330_000_000, 'r-119'],
    [2026, 1406, 58_380_000_000, 'r-154'],
  ] as const) {
    const graph: GraphData = JSON.parse(gunzipSync(readFileSync(`public/data/sankey-svg-${sheet}-graph.json.gz`)).toString());
    const nodes = new Map(graph.nodes.map(n => [n.id, n]));
    const source = `project-spending-${pid}`;
    assert.equal(nodes.get(source)?.value, value);
    assert.deepEqual(graph.edges.filter(e => e.source === source), [{ source, target: id, value }]);
    if (pid === 1406) assert.equal(nodes.get(id)?.name, '一般会計出資金');
    if (sheet === 2025) {
      assert.equal(nodes.get('project-spending-2776')?.value, 1_587_409_847_000, '都道府県経由の給付を残す');
      assert.ok(!nodes.has('r-12') && !nodes.has('r-13'), '消えた財源のIDを再利用しない');
    }
    if (sheet === 2026) {
      assert.equal(nodes.get('project-spending-1675')?.value, 18_851_340_000, '合流しない起点まで除かない');
    }
  }
});
