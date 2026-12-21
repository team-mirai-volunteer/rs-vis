import test from 'node:test';
import assert from 'node:assert/strict';
import { awardFiscalYear, awardVendorLink, indexAwards, queryTerms, searchAwards } from '../app/lib/unified-budget/node-search';
import type { UnifiedViewNode } from '../types/unified-budget-view';

function awardNode(id: string, name: string, vendor: string, yen: number, corporateNumber = '1234567890123'): UnifiedViewNode {
  return {
    id, name, value: 1000 - yen, type: 'award',
    details: {
      column: 'award',
      award: { caseNo: id, date: '2025-04-10', ministry: '所管A', method: '一般競争', vendor, corporateNumber, yen, tier: 'exact', contracts: [] },
    },
  };
}

const a = awardNode('a', '電子窓口（ｅ－Ｇｏｖ）の運用', '株式会社ＡＢＣ', 100);
const b = awardNode('b', 'ＡＢＣの保守', '株式会社ＡＢＣ', 200);
const c = awardNode('c', '電子窓口の運用', '合同会社ＡＢＣＤ', 300, '1234567890999');
const entries = indexAwards([a, b, c]);
const ids = (query: string) => searchAwards(entries, queryTerms(query)).map(entry => entry.node.id);

test('落札年度は4月始まり。法人番号で開く事業者別は支出実績の年度を引き継ぐ', () => {
  assert.equal(awardFiscalYear('2024-03-31'), 2023);
  assert.equal(awardFiscalYear('2024-04-01'), 2024);
  assert.equal(awardFiscalYear('2024-02-29'), 2023);
  for (const date of ['2025-02-29', '2024-00-01', '2026-11-00', '']) assert.equal(awardFiscalYear(date), null);
  const award = { ...a.details.award!, date: '2024-03-19', corporateNumber: '1020001071491' };
  for (const target of [awardVendorLink(award, 2025), awardVendorLink({ ...award, basis: 'prior-year' }, 2026)]) {
    assert.equal(target?.year, 2025);
    assert.equal(target?.matched, true);
    const params = new URL(target!.url, 'http://localhost').searchParams;
    assert.equal(params.get('vendor'), award.corporateNumber);
    assert.equal(params.get('q'), award.corporateNumber);
    assert.equal(params.get('search'), 'all');
  }
  const missing = awardVendorLink({ ...award, corporateNumber: '6030001012325' }, 2025)!;
  assert.equal(missing.matched, false);
  const query = new URL(missing.url, 'http://localhost').searchParams;
  assert.equal(query.has('vendor'), false);
  assert.equal(query.get('q'), award.vendor);
  assert.equal(awardVendorLink({ ...award, corporateNumber: '' }, 2025), null);
});

test('落札者名と件名の全角・半角と大文字・小文字をそろえ、空白区切りの語を両方の項目から探す', () => {
  assert.deepEqual(ids('株式 会社ａbc　E-Gov'), ['a']);
  assert.deepEqual(ids('電子窓口 合同会社'), ['c']);
  assert.deepEqual(ids('保守　運用'), []);
  assert.deepEqual(ids('　 '), []);
});

test('落札者の法人番号は13桁の完全一致。短い事業IDや似た番号を拾わない', () => {
  assert.deepEqual(ids('１２３４５６７８９０１２３'), ['b', 'a']);
  assert.deepEqual(ids('1234 5678 90123'), ['b', 'a']);
  assert.deepEqual(ids('1234567890123 電子窓口'), ['a']);
  assert.deepEqual(ids('1234567890124'), []);
  assert.deepEqual(ids('12'), []);
});

test('落札者名と件名の両方に一致しても同じ案件は1回。一致度が同じなら帯の額ではなく落札価格の大きい順', () => {
  assert.deepEqual(ids('株式会社abc'), ['b', 'a']);
  assert.deepEqual(ids('電子窓口'), ['c', 'a']);
  assert.deepEqual(ids('abc'), ['b', 'c', 'a']);
});

test('支出先・集約ノード・落札情報のない行は落札候補に混ぜない', () => {
  const filtered = indexAwards([
    a,
    { ...b, details: { ...b.details, aggregated: true } },
    { ...a, type: 'recipient', details: { column: 'recipient' } },
    { ...c, details: { column: 'award' } },
  ]);
  assert.deepEqual(filtered.map(entry => entry.node.id), ['a']);
});
