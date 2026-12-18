import test from 'node:test';
import assert from 'node:assert/strict';
import {
  avgSingleBidRate, emptyVendorYear, fromVendorRow, inVendorList, mainVendorMinistry, matchesVendorFunding, matchVendor, nonCompetitiveShare, singleBidRatio, parseVendorFunding, sortVendors, toVendorRow, vendorKindGroup, vendorSignals,
} from '../app/lib/vendors';
import type { Vendor, VendorYear, VendorsFile } from '../types/vendors';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { shapeVendor, shapeVendorSearch } from '../app/lib/ai/tool-shaping-extra';

const year = (over: Partial<VendorYear>): VendorYear => ({ ...emptyVendorYear(2025), ...over });
const vendor = (over: Partial<Vendor>, total: Partial<VendorYear> = {}): Vendor => ({
  key: '1234567890123', name: '株式会社テスト', corporateNumber: '1234567890123', kind: '301', years: [], total: year({ sheetYear: 0, ...total }),
  ministries: [{ ministry: 'A省', amount: 100, projects: 2 }], repeatSingle: [], repeatSingleCount: 0, repeatSoleCount: 0, ...over,
});

test('1者応札率・落札率の平均・競争を経ない割合', () => {
  const t = year({ contractAmount: 1000, competitiveWithApplicants: 10, singleCount: 6, singleAmount: 300, soleAmount: 200, singleBidRateSum: 285, singleBidRateN: 3 });
  assert.equal(singleBidRatio(t), 60);
  assert.equal(avgSingleBidRate(t), 95);
  assert.equal(nonCompetitiveShare(t), 50);
  assert.equal(singleBidRatio(year({})), null, '応札者数の記載が無ければ率を出さない');
  assert.equal(nonCompetitiveShare(year({})), null);
});

test('論点の判定', () => {
  const v = vendor({ repeatSingleCount: 2, repeatSoleCount: 1 },
    { contractAmount: 1000, competitiveWithApplicants: 5, singleCount: 3, soleAmount: 600, singleBidRateSum: 288, singleBidRateN: 3, contractMinistries: 3 });
  assert.deepEqual(vendorSignals(v), ['singleMajority', 'repeatSingle', 'soleMajor', 'repeatSole', 'highBidRate', 'multiMinistry']);
  assert.deepEqual(vendorSignals(vendor({}, { contractAmount: 100, competitiveWithApplicants: 4, singleCount: 4 })), [], '競争入札が5件未満なら1者過半は付けない');
});

test('並べ替えは記載なし（null）を末尾に、同点は契約額の大きい順', () => {
  const a = vendor({ key: 'a', name: 'a' }, { contractAmount: 10, competitiveWithApplicants: 4, singleCount: 2 });
  const b = vendor({ key: 'b', name: 'b' }, { contractAmount: 20, competitiveWithApplicants: 2, singleCount: 2 });
  const c = vendor({ key: 'c', name: 'c' }, { contractAmount: 30, competitiveWithApplicants: 4, singleCount: 2 });
  assert.deepEqual(sortVendors([a, b, c], 'singleRatio', true).map(v => v.key), ['c', 'a', 'b'], '3件未満は率を出さず末尾');
  assert.deepEqual(sortVendors([a, b, c], 'name', false).map(v => v.key), ['a', 'b', 'c']);
});

test('一覧の行への詰め込みと復元', () => {
  const v = vendor({ repeatSingleCount: 3 }, { contractAmount: 500, singleAmount: 50, projects: 4, ministries: 2 });
  const back = fromVendorRow(toVendorRow(v));
  assert.equal(back.total.contractAmount, 500);
  assert.equal(back.total.singleAmount, 50);
  assert.equal(back.total.projects, 4);
  assert.equal(back.repeatSingleCount, 3);
  assert.equal(back.ministries[0].ministry, 'A省');
});

test('名前・法人番号の検索と法人種別の区分', () => {
  assert.ok(matchVendor({ name: '富士通株式会社', corporateNumber: '1020001071491' }, 'ふじつう') === false);
  assert.ok(matchVendor({ name: '富士通株式会社', corporateNumber: '1020001071491' }, '富士通'));
  assert.ok(matchVendor({ name: '富士通株式会社', corporateNumber: '1020001071491' }, '10200010'));
  assert.ok(matchVendor({ name: 'ＮＴＴデータ', corporateNumber: '' }, 'ntt'), 'NFKC と小文字化で全角英字も引ける');
  assert.ok(matchVendor({ name: '特定非営利活動法人みんなのコード', corporateNumber: '' }, 'ＮＰＯ法人　みんなのコード'));
  assert.ok(matchVendor({ name: 'ＮＰＯ法人ＴＯＭＯＲＲＯＷ', corporateNumber: '' }, '特定非営利活動法人 TOMORROW'));
  assert.equal(vendorKindGroup('301'), 'company');
  assert.equal(vendorKindGroup('399'), 'other');
  assert.equal(vendorKindGroup('101'), 'public');
  assert.equal(vendorKindGroup(undefined), 'unknown');
});

test('契約と直接交付は明細の有無で区別し、合算して金額基準を超えた扱いにはしない', () => {
  const both = vendor({ grantMinistries: [{ ministry: 'B省', amount: 6e6, projects: 1 }] },
    { contractAmount: 6e6, contractCount: 1, directGrantAmount: 6e6, directGrantCount: 1, ministries: 3, contractMinistries: 1 });
  const back = fromVendorRow(toVendorRow(both));
  assert.equal(inVendorList(back), false);
  assert.equal(mainVendorMinistry(back), 'A省');
  assert.equal(mainVendorMinistry(back, 'grant'), 'B省');
  assert.deepEqual(vendorSignals(back), []);
  for (const type of ['all', 'both', 'contract', 'grant'] as const) assert.ok(matchesVendorFunding(back, type));
  assert.ok(!matchesVendorFunding(back, 'grantOnly'));
  assert.equal(parseVendorFunding('constructor'), 'all');
  const grant = vendor({ key: 'grant', ministries: [] }, { directGrantCount: 1, directGrantAmount: 1e7, ministries: 3 });
  assert.ok(inVendorList(grant));
  assert.ok(matchesVendorFunding(grant, 'grantOnly'));
  assert.ok(!matchesVendorFunding(grant, 'contract'));
  assert.deepEqual(vendorSignals(grant), []);
  assert.equal(nonCompetitiveShare(grant.total), null);
});

test('補助金も契約も明細なしは0円と区別し、昇順でも降順でも末尾に置く', () => {
  const zero = vendor({ key: 'zero' }, { directGrantCount: 1, contractCount: 1 });
  const grant = vendor({ key: 'grant' }, { directGrantCount: 1, directGrantAmount: 123 });
  const noGrant = vendor({ key: 'other' }, { nonContractAmount: 10e9, contractCount: 1, contractAmount: 12 });
  assert.ok(matchesVendorFunding(zero, 'grant'));
  assert.ok(!matchesVendorFunding(noGrant, 'grant'));
  assert.ok(!inVendorList(noGrant));
  const list = [grant, noGrant, zero];
  assert.deepEqual(sortVendors(list, 'directGrantAmount', true).map(v => v.key), ['grant', 'zero', 'other']);
  assert.deepEqual(sortVendors(list, 'directGrantAmount', false).map(v => v.key), ['zero', 'grant', 'other']);
  assert.deepEqual(sortVendors(list, 'contractAmount', false).map(v => v.key), ['zero', 'other', 'grant']);
});

test('配布する事業者別の直接交付を年度別の原票検算値に照合し、契約と二重に加算しない', () => {
  const { vendors }: VendorsFile = JSON.parse(gunzipSync(readFileSync('public/data/vendors.json.gz')).toString());
  assert.equal(new Set(vendors.map(v => v.key)).size, vendors.length);
  assert.equal(vendors.length, 27903);
  assert.equal(vendors.filter(inVendorList).length, 15047);
  assert.equal(vendors.filter(v => v.total.contractCount).length, 25058);
  assert.equal(vendors.filter(v => v.total.directGrantCount).length, 4287);
  assert.equal(vendors.filter(v => matchesVendorFunding(v, 'grantOnly')).length, 2845);
  assert.equal(vendors.reduce((sum, v) => sum + v.total.contractAmount, 0), 24_760_774_970_315);
  const annual = new Map<number, [number, number]>();
  for (const v of vendors) {
    const t = v.total;
    assert.equal(t.amount, t.contractAmount + t.nonContractAmount);
    assert.equal(t.directGrantAmount, v.years.reduce((sum, y) => sum + y.directGrantAmount, 0));
    assert.equal(t.directGrantCount, v.years.reduce((sum, y) => sum + y.directGrantCount, 0));
    if (!t.contractCount) assert.deepEqual(vendorSignals(v), []);
    if (!t.directGrantCount) continue;
    assert.ok(v.corporateNumber && v.grantMinistries?.length);
    for (const y of v.years) {
      const [count, amount] = annual.get(y.sheetYear) ?? [0, 0];
      annual.set(y.sheetYear, [count + y.directGrantCount, amount + y.directGrantAmount]);
    }
  }
  assert.deepEqual(annual, new Map([
    [2024, [8776, 24_874_847_296_050]], [2025, [9406, 21_777_955_977_931]], [2026, [9563, 22_733_491_962_823]],
  ]));
});

test('AIの一覧・詳細でも補助金なしと0円を区別し、その他を直接交付と扱わない', () => {
  const recipient = vendor({}, { directGrantCount: 1, directGrantAmount: 0, nonContractAmount: 100 });
  assert.equal(shapeVendor(recipient).total.directGrantAmount, 0);
  assert.equal(shapeVendorSearch([toVendorRow(recipient)], 'テスト').items[0].directGrantAmount, 0);
  const other = vendor({}, { nonContractAmount: 123 });
  assert.equal(shapeVendor(other).total.directGrantAmount, null);
  assert.equal(shapeVendorSearch([toVendorRow(other)], 'テスト').items[0].directGrantAmount, null);
});
