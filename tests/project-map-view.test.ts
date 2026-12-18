import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLegend, formatYenShort, buildColorLookup, legendKeyOf, OTHER_COLOR } from '../app/lib/project-map-view';
import { joinProjectMap } from '../app/lib/project-map';
import type { ProjectMapPoint } from '../types/project-map';

const point = (ministry: string, budget = 1): ProjectMapPoint => ({
  pid: ministry, name: ministry, ministry, budget, exec: 0, x: 0, y: 0, c: 0,
  score: null, prop: null, nec: null, years: null, cat: null, rec: null,
});

test('バブル図は記載のない予算と執行を0円に補完しない', () => {
  const missing = { pid: '11', name: '空欄', ministry: '府省', budgetAmount: 0, execAmount: 246336727, budgetAmountStatus: 'blank' as const };
  const zero = { ...missing, pid: '12', budgetAmountStatus: 'reported' as const, execAmount: 0, execAmountStatus: 'no-row' as const };
  const quality = [missing, zero];
  const result = joinProjectMap({
    map: {
      year: 2026, model: '', generatedAt: '', bounds: { minX: 0, maxX: 1, minY: 0, maxY: 1 }, clusters: [],
      params: { neighbors: 1, minDist: 0, clusters: 1, seed: 0, maxChars: 1 }, quality: { kmeansAriVsPolicyCategory: 0 },
      points: quality.map(({ pid }) => ({ pid, x: 0, y: 0, c: 0 })),
    },
    quality, policies: new Map(),
  });
  assert.deepEqual(result.points.map(p => [p.budget, p.exec]), [[null, 246336727], [0, null]]);
  assert.equal(formatYenShort(result.points[0].budget), '記載なし');
  assert.equal(formatYenShort(result.points[1].budget), '0円');
});

test('ministry colors survive changes in annual counts, budgets and membership', () => {
  for (const dark of [false, true]) {
    const previous = buildLegend([
      point('厚生労働省'), point('厚生労働省'), point('環境省'), point('総務省'),
    ], 'ministry', dark);
    const current = buildLegend([
      point('総務省', 1000), point('総務省'), point('環境省'), point('こども家庭庁'),
    ], 'ministry', dark);
    for (const ministry of ['総務省', '環境省']) {
      assert.equal(buildColorLookup(previous)(ministry), buildColorLookup(current)(ministry));
      assert.notEqual(buildColorLookup(current)(ministry), OTHER_COLOR);
    }
    assert.equal(buildColorLookup(current)('総務省'), dark ? '#c678e6' : '#b45fd6');
    assert.equal(buildColorLookup(current)('環境省'), dark ? '#b07f35' : '#9a6a22');
  }
});

test('ministries outside the fixed palette stay grouped as other regardless of rank', () => {
  const unknown = point('未登録の府省庁', 1e15);
  const legend = buildLegend([unknown, unknown, point('こども家庭庁')], 'ministry', false);
  assert.equal(buildColorLookup(legend)(legendKeyOf(unknown, 'ministry', legend)), OTHER_COLOR);
  assert.equal(legend.find(e => e.isOther)?.count, 2);
  assert.equal(buildColorLookup(legend)('こども家庭庁'), '#647d0e');
});
