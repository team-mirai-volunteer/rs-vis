import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POLICIES } from '../app/lib/fiscal-space/assumptions';
import { defaults } from '../client/lib/fiscal-space-form';
import { changedConditions, policyRows } from '../client/lib/fiscal-space-guide';
import { decodeSharedScenario, encodeSharedScenario } from '../client/lib/fiscal-space-share';

test('shortcuts and amount fields share one row per policy, with both consumption tax rates together', () => {
  const rows = policyRows(POLICIES);
  assert.equal(rows[0].policy.id, 'social-insurance');
  assert.equal(rows.find(row => row.name === '消費税減税')?.partner?.id, 'consumption-tax-reduced');
  assert.deepEqual(rows.flatMap(({ policy, partner }) => partner ? [policy.id, partner.id] : [policy.id]).sort(),
    POLICIES.map(p => p.id).sort());
});

test('changed conditions use the selected dataset, ignore amounts and survive sharing', async () => {
  for (const dataset of ['latest', '2024'] as const) {
    const form = defaults(dataset);
    form.amounts['public-investment'] = 1;
    form.trade.selected = 'rd';
    assert.deepEqual(changedConditions(form), []);
    form.thresholds.inflation = 0.031;
    form.gap = -2;
    form.horizon = 15;
    form.calibration.multiplierScale = 1.5;
    form.policySettings.cash.duration = 7;
    const expected = ['評価期間 15年', 'CPI許容上限 3.1%', '初期GDPギャップ -2%', '現金給付の継続方法・期間', 'GDP乗数の感度倍率 1.5倍'];
    assert.deepEqual(changedConditions(form), expected);
    const restored = await decodeSharedScenario(await encodeSharedScenario(form));
    assert.deepEqual(changedConditions(restored.form), expected);
    assert.deepEqual(changedConditions(defaults(dataset)), []);
  }
});

test('nested assumptions and stresses are detected even without a positive policy amount', () => {
  const form = defaults();
  form.stresses.rate = true;
  form.calibration.taxRevenueElasticity += .1;
  form.insuranceHealthShare = .3;
  form.thresholds.labour = 1;
  const conditions = changedConditions(form);
  assert.equal(conditions.length, 4);
  assert.match(conditions[0], /^失業率の下限 /);
  assert.ok(conditions.includes('社会保険料の軽減額の内訳'));
  assert.ok(conditions.includes('経済モデル・税収・労働反応の条件'));
  form.thresholds.labour = defaults().thresholds.labour + Number.EPSILON;
  assert.equal(changedConditions(form).length, 3);
});

test('rounding noise in a shared capacity does not count as a changed setting', () => {
  const base = { ...defaults(), firmCapacity: 187.29 };
  const form = { ...base, firmCapacity: 187.29000000000002 };
  assert.deepEqual(changedConditions(form, base), []);
  form.firmCapacity = 187.3;
  assert.deepEqual(changedConditions(form, base), ['確実電力供給 187.3 GW']);
});
