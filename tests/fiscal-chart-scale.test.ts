import test from 'node:test';
import assert from 'node:assert/strict';
import { annualDifferenceScale, fiscalChartScale } from '../client/lib/fiscal-chart-scale';

test('15年の差は単位に応じて目盛りを決め、単一のゼロ線から正負を比較できる', () => {
  const scale = annualDifferenceScale([3.8, 3.29, 2.5, -1.83, -1.76, -0.76, -0.09, 0.17], 0.01);
  assert.deepEqual(scale.ticks, [-2, 0, 2, 4]);
  assert.deepEqual(annualDifferenceScale([0.12, -0.113], 0.001).ticks, [-0.2, -0.1, 0, 0.1, 0.2]);
  assert.deepEqual(annualDifferenceScale([0, 0], 0.001).ticks, [-0.001, 0, 0.001]);
  for (const values of [[-2, -1], [1, 3], [-0.00004, 0.00001], [-0.035, 0.021], [-1.1, 0.001], [-200, 15000]]) {
    const { low, high, ticks } = annualDifferenceScale(values, 0.001);
    assert(low <= Math.min(...values) && high >= Math.max(...values));
    assert.equal(ticks.filter(v => v === 0).length, 1);
    assert(ticks.length >= 2 && ticks.length <= 5);
    assert(ticks.every((v, i) => i === 0 || v > ticks[i - 1]));
    assert(high - low >= 0.001);
  }
});

test('GDP chart keeps ordinary 50-trillion ticks and bounds extreme scenario rendering', () => {
  assert.deepEqual(fiscalChartScale([689.2e12, 739.2e12]).ticks, [650e12, 700e12, 750e12]);
  for (const values of [[600e12, 34000e12], [1e12, 1e25], [700e12, 700e12]]) {
    const scale = fiscalChartScale(values);
    assert(scale.ticks.length >= 2 && scale.ticks.length <= 9);
    assert(scale.low <= Math.min(...values));
    assert(scale.high >= Math.max(...values));
    assert(scale.high > scale.low);
    assert.equal(scale.ticks.at(-1), scale.high);
  }
});
