import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLegend, buildColorLookup, legendKeyOf, OTHER_COLOR } from '../app/lib/project-map-view';
import type { ProjectMapPoint } from '../types/project-map';

const point = (ministry: string, budget = 1): ProjectMapPoint => ({
  pid: ministry, name: ministry, ministry, budget, exec: 0, x: 0, y: 0, c: 0,
  score: null, prop: null, nec: null, years: null, cat: null, rec: null,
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
