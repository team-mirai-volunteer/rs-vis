import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import {
  npoRows, npoUrl, parseNpoLocation, validateNpoReport, verifiedNpoVendor, type NpoFilter,
} from '../app/lib/npo-spending';
import type { NpoReport } from '../types/npo-spending';
import type { VendorsFile } from '../types/vendors';
import { VENDOR_LIST_MIN_CONTRACT } from '../app/lib/vendors';

const report: NpoReport = JSON.parse(gunzipSync(readFileSync('public/data/npo-spending.json.gz')).toString());
const initial = parseNpoLocation(new URLSearchParams()).filter;
const query = (patch: Partial<NpoFilter>) => npoRows(report, { ...initial, ...patch });
const dance = '6140005005140';

test('契約・直接交付の事業者のNPO絞り込みは、番号・名称と対象年度の照合が必要', () => {
  const { vendors }: VendorsFile = JSON.parse(gunzipSync(readFileSync('public/data/vendors.json.gz')).toString());
  const matched = vendors.filter(v => verifiedNpoVendor(v, report.organizations));
  const contracts = matched.filter(v => v.total.contractCount > 0);
  assert.equal(matched.length, 424);
  assert.equal(contracts.length, 308);
  assert.equal(contracts.filter(v => v.total.contractAmount < VENDOR_LIST_MIN_CONTRACT).length, 174);
  assert.equal(contracts.filter(v => v.total.directGrantCount).length, 28);
  assert.equal(matched.filter(v => !v.total.contractCount && v.total.directGrantCount).length, 116);
  const expected = new Map<string, number>();
  for (const year of report.years) for (const r of year.items) if (r.route === 'direct') {
    for (const entry of r.details) if (entry.kind === 'grant') {
      const key = year.fiscalYear + ':' + r.number;
      expected.set(key, (expected.get(key) ?? 0) + entry.amount);
    }
  }
  for (const v of matched) for (const y of v.years) {
    const key = (y.sheetYear - 1) + ':' + v.key;
    assert.equal(y.directGrantCount ? y.directGrantAmount : undefined, expected.get(key), key);
    expected.delete(key);
  }
  assert.equal(expected.size, 0);
  assert.equal(matched.reduce((sum, v) => sum + v.total.directGrantAmount, 0), 97_555_408_472);
  assert.equal(matched.reduce((sum, v) => sum + v.total.contractAmount, 0), 9_511_743_430);
  assert.equal(matched.reduce((sum, v) => sum + v.total.singleAmount, 0), 2_511_814_374);

  const v = matched.find(v => v.corporateNumber === dance)!;
  assert.ok(verifiedNpoVendor({ ...v, name: 'ＮＰＯ法人 ダンスボックス', kind: undefined }, report.organizations));
  assert.ok(!verifiedNpoVendor({ ...v, corporateNumber: '', kind: '399' }, report.organizations));
  assert.ok(!verifiedNpoVendor({ ...v, name: '特定非営利活動法人同名別団体', kind: '399' }, report.organizations));
  assert.ok(!verifiedNpoVendor({ ...v, years: [] }, report.organizations));
  const latest = { [dance]: { ...report.organizations[dance], activeFiscalYears: [2025] } };
  assert.ok(!verifiedNpoVendor(v, latest));
  assert.ok(!verifiedNpoVendor({ ...v, years: v.years.map(y => y.sheetYear === 2026 ? y : { ...y, contractCount: 0 }) }, latest));
  assert.ok(verifiedNpoVendor({ ...v, years: v.years.filter(y => y.sheetYear === 2026) }, latest));
  // 別の年度の支出を確認できても、契約年度の法人状態を確認できない。
  for (const number of ['2160005011297', '4040005022577']) {
    assert.ok(report.organizations[number]);
    assert.ok(!verifiedNpoVendor(vendors.find(row => row.corporateNumber === number)!, report.organizations));
  }
});

test('照合した支出の年度と法人の活動年度が矛盾したら配信しない', () => {
  const bad = structuredClone(report);
  bad.organizations[dance].activeFiscalYears = [2024];
  assert.throws(() => validateNpoReport(bad), /reference/);
  bad.organizations[dance].activeFiscalYears = [2026];
  assert.throws(() => validateNpoReport(bad), /organization/);
});

test('3年度の直接額を原票の支出先合計から別集計した値と照合。経由・未確認の合計は作らない', () => {
  assert.equal(validateNpoReport(report), report);
  assert.equal(initial.fiscalYear, 2025);
  for (const [fiscalYear, orgs, count, amount] of [
    [2023, 197, 278, 34_772_398_882],
    [2024, 197, 298, 42_935_313_729],
    [2025, 200, 308, 45_771_423_558],
  ]) {
    const direct = query({ fiscalYear });
    assert.deepEqual([direct.rows.length, direct.count, direct.amount], [orgs, count, amount]);
    for (const route of ['onward', 'unknown'] as const) {
      const r = query({ fiscalYear, route });
      assert.ok(r.count > 0);
      assert.equal(r.amount, null);
      assert.ok(r.rows.every(row => row.amount === null && row.blocks.every(b => b.route === route)));
    }
  }
});

test('照合済みの範囲と保留した候補、金額の未記載を区別する', () => {
  const result = query({});
  assert.equal(Object.values(result.excluded).reduce((n, record) => n + record.count, 0), 20);
  assert.equal(result.excluded.period?.count, 7);
  assert.equal(result.excluded.unreported?.unreported, 1);
  assert.equal(query({ fiscalYear: 2023, kind: 'unspecified' }).amount, 7_671_010_949);
  assert.equal(query({ fiscalYear: 2025, kind: 'unspecified' }).amount, null);
  assert.equal(query({ kind: 'other', q: '1010005014068' }).amount, 0);
  assert.equal(query({ kind: 'contract', q: '該当なしのテスト' }).amount, null);
});

test('契約と補助金の双方を受ける団体は明細で絞る。再委託等を直接額に足さない', () => {
  const result = query({ q: dance });
  assert.equal(result.rows.length, 1);
  assert.equal(result.amount, 16_750_000);
  assert.equal(query({ q: dance, kind: 'grant' }).amount, 4_000_000);
  assert.equal(query({ q: dance, kind: 'contract' }).amount, 12_750_000);
  const onward = query({ q: dance, route: 'onward' });
  assert.equal(onward.amount, null);
  assert.equal(onward.rows[0].blocks[0].details[0].amount, 26_760_000);
  assert.equal(query({ q: dance, ministry: '文化庁' }).amount, result.amount);
  assert.equal(query({ q: '地域文化共創基盤の構築' }).rows.find(r => r.number === dance)?.amount, 4_000_000);
  assert.equal(query({ q: dance, ministry: '総務省' }).count, 0);
});

test('契約のみ、補助金のみ、同名別法人、法人名の全半角・空白を区別する', () => {
  assert.equal(query({ q: '7010005007413' }).amount, 28_160_000);
  assert.equal(query({ q: '7010005007413', kind: 'grant' }).count, 0);
  assert.equal(query({ q: '7021005012294', kind: 'grant' }).amount, 100_000_000);
  assert.equal(query({ q: '7021005012294', kind: 'contract' }).count, 0);
  assert.equal(query({ q: 'ｎｐｏ法人 ダンスボックス' }).rows[0].number, dance);
  const a = query({ q: '特定非営利活動法人サンライズ', fiscalYear: 2024 }).rows[0];
  const b = query({ q: '特定非営利活動法人サンライズ', fiscalYear: 2025 }).rows[0];
  assert.equal(a.org.name, b.org.name);
  assert.notEqual(a.number, b.number);
  assert.equal(query({ q: a.number, fiscalYear: 2025 }).count, 0);
});

test('数字だけの検索は完全一致。短い事業IDを他のIDや法人番号の一部に一致させない', () => {
  for (const period of report.years) {
    const direct = period.items.filter(item => item.route === 'direct');
    for (const id of new Set(direct.map(item => item.projectId))) {
      const actual = query({ fiscalYear: period.fiscalYear, q: id });
      const expected = direct.filter(item => item.projectId === id);
      assert.equal(actual.count, expected.flatMap(item => item.details).length);
      assert.ok(actual.rows.every(row => row.blocks.every(block => block.projectId === id)));
    }
  }
  assert.equal(query({ q: dance.slice(0, 12) }).count, 0);
  assert.equal(query({ q: '６１４０００５００５１４０' }).amount, 16_750_000);
  assert.deepEqual(query({ q: '１７８２' }), query({ q: '1782' }));
});

test('再読込で年度・経路・区分・府省・検索語・法人番号を保つ。未知のキーは参照しない', () => {
  const filter: NpoFilter = { fiscalYear: 2024, route: 'onward', kind: 'grant', ministry: '文化庁', q: 'ダンス + Ａ' };
  const location = new URL(npoUrl(filter, dance), 'https://example.invalid');
  assert.equal(location.pathname, '/vendors');
  assert.equal(location.searchParams.has('view'), false);
  assert.equal(location.searchParams.get('kind'), 'npo');
  assert.equal(location.searchParams.get('payment'), 'grant');
  assert.deepEqual(parseNpoLocation(location.searchParams), { filter, selected: dance });
  const old = new URLSearchParams(location.search);
  old.set('view', 'npo');
  old.set('kind', 'grant');
  old.delete('payment');
  assert.deepEqual(parseNpoLocation(old), { filter, selected: dance });
  assert.equal(new URL(npoUrl(initial), location).searchParams.get('route'), 'direct');
  const bad = new URLSearchParams('fiscalYear=9999&route=constructor&payment=__proto__');
  assert.deepEqual(parseNpoLocation(bad), { filter: initial, selected: '' });
});

test('同じ原票行の重複・参照先不明・空欄・不正な年度で集計を止める', () => {
  const bad = structuredClone(report);
  const item = bad.years[0].items[0];
  item.details.push(item.details[0]);
  assert.throws(() => validateNpoReport(bad));
  item.details.pop();
  item.details[0].amount = NaN;
  assert.throws(() => validateNpoReport(bad));
  item.details[0].amount = 1;
  item.number = '9999999999999';
  assert.throws(() => validateNpoReport(bad));
  assert.throws(() => validateNpoReport({ ...report, years: [] }));
});

test('同じ支出先組の再取込、未対応の区分、保留件数や照合先の破損を拒否する', () => {
  const bad = structuredClone(report);
  const year = bad.years[0];
  const item = year.items[0];
  year.items.push({ ...item, details: [{ ...item.details[0], row: 9999999 }] });
  assert.throws(() => validateNpoReport(bad), /reference/);
  year.items.pop();
  const payment = { ...item.details[0] };
  Object.assign(item.details[0], { kind: '未対応' });
  assert.throws(() => validateNpoReport(bad), /payment/);
  item.details[0] = payment;
  year.excluded.direct.missing!.unreported = 999;
  assert.throws(() => validateNpoReport(bad), /exclusion/);
  year.excluded.direct.missing = report.years[0].excluded.direct.missing;
  bad.organizations[item.number].portalName = '';
  assert.throws(() => validateNpoReport(bad), /organization/);
});
