import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasRange, inQualityRange, parseAmountInput, qualityRange, stepAmount } from '../app/lib/quality-filter-range';

test('amount input accepts full-width numerals, thousands separators and exact yen boundaries', () => {
  for (const [input, yen] of [
    ['０', 0], ['１００億円', 10_000_000_000], ['２，０００．５ 万円', 20_005_000],
    ['1.2兆', 1_200_000_000_000], ['.29億', 29_000_000], ['1.00000001億', 100_000_001],
    ['2千円', 2000], ['１００', 100], [' 10,000 円 ', 10000], ['0.000000000001兆', 1],
  ] as const) assert.equal(parseAmountInput(input), yen, input);
});

test('amount steps round-trip to a valid yen amount even at the edges', () => {
  assert.equal(stepAmount('', -1), '');
  assert.equal(stepAmount('', 1), '0.1億');
  assert.equal(stepAmount('1.2.3億', 1), '1.2.3億');
  assert.equal(stepAmount('１，０００万円', -1), '0円');
  assert.equal(stepAmount('10000001', -1), '1円');
  assert.equal(stepAmount(String(Number.MAX_SAFE_INTEGER), 1), String(Number.MAX_SAFE_INTEGER));
  for (const yen of [1, 99, 100, 10001, 12_345_678, 100_000_000_001, Number.MAX_SAFE_INTEGER - 10_000_000]) {
    const up = stepAmount(String(yen), 1);
    assert.equal(parseAmountInput(up), yen + 10_000_000);
    assert.equal(parseAmountInput(stepAmount(up, -1)), yen);
  }
});

test('an invalid amount cannot become a partial match or a rounded yen boundary', () => {
  for (const value of ['', '千円', '1,00', '1.2.3億', '100億以上', '-5', '1e9', '0.001円', '.', '99999999999999999999']) {
    assert.equal(parseAmountInput(value), null, value);
  }
});

test('empty, invalid, reversed and valid ranges have distinct states', () => {
  const blank = qualityRange({ min: '', max: '' }, 'score');
  assert.equal(hasRange(blank), false);
  assert.equal(blank.error, null);
  assert.equal(inQualityRange(null, blank), true);
  const score = qualityRange({ min: '７９．５', max: '８０' }, 'score');
  assert.equal(inQualityRange(79.5, score), true);
  assert.equal(inQualityRange(80, score), true);
  assert.equal(inQualityRange(81, score), false);
  assert.equal(qualityRange({ min: 'ABC', max: '50' }, 'score').invalid, 'min');
  assert.equal(qualityRange({ min: '10', max: '101' }, 'score').invalid, 'max');
  assert.equal(qualityRange({ min: '１２', max: '12.5' }, 'years').invalid, 'max');
  const reverse = qualityRange({ min: '２億', max: '１億' }, 'amount');
  assert.equal(hasRange(reverse), false);
  assert.equal(reverse.invalid, 'both');
  assert.match(reverse.error!, /下限/);
  assert.equal(inQualityRange(3e8, reverse), true);
});

test('a zero upper bound matches an explicit zero and excludes a missing value', () => {
  const upper = qualityRange({ min: '', max: '０円' }, 'amount');
  assert.equal(hasRange(upper), true);
  assert.equal(inQualityRange(0, upper), true);
  assert.equal(inQualityRange(1, upper), false);
  assert.equal(inQualityRange(null, upper), false);
  assert.equal(inQualityRange(undefined, upper), false);
});
