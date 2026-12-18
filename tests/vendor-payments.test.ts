import test from 'node:test';
import assert from 'node:assert/strict';
import { loadNpoReport, loadVendors } from '../app/lib/api/vendors-loader';
import { loadVendorCatalog, queryVendorPayments } from '../app/lib/api/vendor-payments-loader';
import { displaySignals, readVendorFilter, vendorParams, VENDOR_PAGE_SIZE } from '../app/lib/vendor-filter';
import { npoRows, NPO_ROUTES } from '../app/lib/npo-spending';
import { summarizeVendor } from '../app/lib/vendor-payments';
import { fromVendorRow } from '../app/lib/vendors';
import type { PaymentRoute } from '../types/vendor-payments';

const source = loadVendors()!;
const scope = (query: string) => readVendorFilter(new URLSearchParams(query));
const response = (query: string) => queryVendorPayments(source, new URLSearchParams(query));
const dance = '6140005005140';

test('事業者一覧は最新実績を開き、全期間の指定と旧リンクの複数年度の条件を復元する', () => {
  assert.equal(scope('').fiscalYear, 2025);
  assert.equal(response(vendorParams(scope(''))).summary.vendors, 8456);
  assert.equal(scope('fiscalYear=all').fiscalYear, null);
  assert.equal(vendorParams(scope('fiscalYear=all')), 'fiscalYear=all');
  for (const query of ['signal=repeatSingle', 'signal=repeatSole', 'sort=repeatSingle']) {
    const f = scope(query);
    assert.equal(f.fiscalYear, null);
    assert.deepEqual(scope(vendorParams(f)), f);
  }
  assert.equal(scope('payment=grant&funding=both').funding, 'all');
});

test('年度・経路・法人種別を同じ条件として復元し、旧NPOリンクの支出区分とIDを移す', () => {
  const old = scope('view=npo&kind=grant&cn=' + dance + '&q=1782&fiscalYear=2024');
  assert.equal(old.route, 'direct');
  assert.equal(old.vendor, dance);
  assert.equal(old.kind, 'npo');
  assert.equal(old.payment, 'grant');
  assert.equal(old.q, '');
  assert.equal(old.project, '1782');
  assert.equal(old.fiscalYear, 2024);
  assert.equal(scope('kind=npo&route=onward').fiscalYear, 2025);
  assert.equal(scope('kind=npo&route=onward&fiscalYear=all').fiscalYear, null);
  assert.equal(scope('kind=unknown&fiscalYear=2027').fiscalYear, 2025);
  for (const f of [old, { ...old, q: '1234', project: '' }, scope('kind=company&route=onward&payment=grant&fiscalYear=2025'),
    scope('kind=public&sort=name&order=desc&project=1234&page=10'), scope('kind=npo&route=direct&fiscalYear=all')]) {
    assert.deepEqual(scope(vendorParams(f)), f);
  }
});

test('旧リンクの文字検索は事業者名と事業名のどちらも対象にし、年度比較にも同じ条件を使う', () => {
  const report = loadNpoReport();
  const project = '障害者等による文化芸術活動';
  const old = scope('view=npo&q=' + project + '&cn=' + dance);
  assert.equal(old.keyword, project);
  assert.deepEqual(scope(vendorParams(old)), old);
  const selected = response(vendorParams(old)).selected!;
  assert.deepEqual(selected.payments.map(p => p.projectId), ['1782']);
  for (const { fiscalYear, amount } of selected.directHistory!) {
    const ref = npoRows(report, { route: 'direct', fiscalYear, ministry: '', kind: '', q: project });
    assert.equal(amount, ref.rows.find(r => r.number === dance)?.amount ?? null);
  }
  for (const q of [project, '文化', '支援', 'ＮＰＯ法人 ダンスボックス']) {
    const ref = npoRows(report, { route: 'direct', fiscalYear: 2025, ministry: '', kind: '', q });
    const list = response('kind=npo&route=direct&fiscalYear=2025&q=' + q);
    assert.equal(list.summary.vendors, ref.rows.length);
    assert.equal(list.summary.count, ref.count);
    assert.equal(list.summary.direct, ref.amount);
  }
  const current = { ...old, keyword: '', q: '文化' };
  assert.deepEqual(scope(vendorParams(current)), current);
  assert.equal(response(vendorParams(current)).summary.vendors, 3);
});

test('単年や経由だけを選んだときに非表示の論点・ソートを持ち越さない', () => {
  const annual = scope('fiscalYear=2025&signal=repeatSingle&sort=repeatSingle');
  assert.equal(annual.signal, null);
  assert.equal(annual.sort, 'contractAmount');
  assert.equal(displaySignals(annual).includes('repeatSole'), false);
  const onward = scope('kind=company&route=onward&signal=multiMinistry&sort=directGrantAmount&funding=both');
  assert.equal(onward.signal, null);
  assert.equal(onward.sort, 'count');
  assert.equal(onward.funding, 'all');
  assert.deepEqual(displaySignals(onward), []);
  assert.equal(scope('kind=constructor&route=constructor&payment=toString').kind, '');
});

test('全事業者の年度別の契約・交付・競争性が従来の事前集計と一致する', () => {
  const catalog = loadVendorCatalog(source);
  assert.equal(catalog.entries.size, 38288);
  for (const old of source.vendors) {
    const entry = catalog.entries.get(old.key)!;
    const v = summarizeVendor(entry, entry.payments, false);
    assert.equal(v.repeatSingleCount, old.repeatSingleCount, old.key);
    assert.equal(v.repeatSoleCount, old.repeatSoleCount, old.key);
    for (const prev of old.years) {
      const next = v.years.find(y => y.sheetYear === prev.sheetYear);
      for (const key of ['contractCount', 'contractAmount', 'directGrantCount', 'directGrantAmount',
        'competitiveWithApplicants', 'competitiveAmount', 'singleAmount', 'singleCount', 'soleAmount',
        'soleCount', 'singleBidRateN', 'multiBidRateN', 'negotiatedCompetitiveAmount', 'multiYearAmount'] as const) {
        assert.equal(next?.[key] ?? 0, prev[key], old.key + '/' + prev.sheetYear + '/' + key);
      }
    }
  }
  const result = response('');
  assert.equal(result.summary.vendors, 15047);
  assert.equal(result.rows.length, VENDOR_PAGE_SIZE);
  assert.equal(response('funding=grantOnly').summary.vendors, 1800);
  assert.equal(response('funding=grant').summary.vendors, 3139);
  assert.equal(response('funding=both').summary.vendors, 1339);
  assert.equal(response('search=all').summary.vendors, 38288);
});

test('経由のみなどを含む照合済み656法人を網羅し、金額は照合済みの明細に限る', () => {
  const report = loadNpoReport();
  const all = response('kind=npo');
  assert.equal(all.summary.vendors, 656);
  assert.equal(all.summary.count, 1694);
  assert.equal(all.summary.contract, 9249435430);
  assert.equal(all.summary.single, 2506534374);
  assert.equal(all.summary.grant, 97555408472);
  assert.equal(response('kind=npo&funding=contract').summary.vendors, 308);
  assert.equal(response('kind=npo&funding=grantOnly').summary.vendors, 116);
  for (const y of report.years) {
    for (const route of Object.keys(NPO_ROUTES) as PaymentRoute[]) {
      const q = 'kind=npo&route=' + route + '&fiscalYear=' + y.fiscalYear;
      const ref = npoRows(report, { route, fiscalYear: y.fiscalYear, ministry: '', kind: '', q: '' });
      const first = response(q);
      assert.equal(first.summary.count, ref.count);
      assert.equal(first.summary.vendors, ref.rows.length);
      assert.equal(first.summary.direct, ref.amount);
      const amounts = new Map(ref.rows.map(r => [r.number, r.amount]));
      for (let page = 1; page <= Math.ceil(ref.rows.length / VENDOR_PAGE_SIZE); page++) {
        for (const row of response(q + '&page=' + page).rows) {
          assert.ok(amounts.has(row.key));
          const { total } = fromVendorRow(row);
          assert.equal(total.amount, amounts.get(row.key) ?? 0);
          if (route !== 'direct') assert.equal(total.directGrantCount + total.contractCount, 0);
          amounts.delete(row.key);
        }
      }
      assert.equal(amounts.size, 0);
    }
  }
});

test('事業・府省・区分と年度は明細に適用し、経由分を直接額や年度比較に入れない', () => {
  const common = 'kind=npo&fiscalYear=2025&ministry=文化庁&q=' + dance + '&vendor=' + dance;
  const direct = response(common + '&route=direct');
  assert.equal(direct.summary.direct, 16750000);
  assert.equal(direct.selected!.vendor.total.contractAmount, 12750000);
  assert.equal(direct.selected!.vendor.total.directGrantAmount, 4000000);
  assert.deepEqual(direct.selected!.payments.map(p => p.projectId), ['1782', '1786']);
  assert.equal(direct.selected!.directHistory?.find(v => v.fiscalYear === 2024)?.amount, 17300000);
  assert.deepEqual(direct.selected!.annualHistory?.map(y =>
    [y.sheetYear, y.contractAmount, y.directGrantAmount, y.directGrantCount]), [
    [2024, 13500000, 0, 0], [2025, 13500000, 3800000, 1], [2026, 12750000, 4000000, 1],
  ]);
  const project = response(common + '&route=direct&project=１７８２');
  assert.equal(project.summary.direct, 12750000);
  assert.deepEqual(project.selected!.annualHistory?.map(y => y.directGrantCount), [0, 0, 0]);
  assert.equal(response(common + '&route=direct&project=障害者等による文化芸術活動').summary.direct, 12750000);
  assert.equal(response(common + '&route=direct&project=178').summary.vendors, 0);
  const via = response(common + '&route=onward&payment=grant');
  assert.equal(via.summary.direct, null);
  assert.equal(via.selected!.directHistory, undefined);
  assert.equal(via.selected!.annualHistory, undefined);
  assert.equal(via.selected!.payments[0].amount, 26760000);
  assert.equal(via.selected!.vendor.total.directGrantCount, 0);
});

test('単年の選択に直近3年の比較を添え、契約額・応札件数は各年度の明細集計と一致する', () => {
  const query = 'fiscalYear=2025&q=1020001071491&vendor=1020001071491&search=all';
  const { selected } = response(query);
  assert.deepEqual(selected!.vendor.years.map(y => y.sheetYear), [2026]);
  assert.deepEqual(selected!.annualHistory?.map(y =>
    [y.sheetYear, y.contractAmount, y.singleCount, y.competitiveWithApplicants]), [
    [2024, 196230899535, 70, 90], [2025, 239043455066, 77, 87], [2026, 245085623179, 123, 139],
  ]);
  assert.deepEqual(selected!.annualHistory, response(query.replace('2025', 'all')).selected!.vendor.years);
});

test('会社・自治体も同じ経路で検索でき、0円と該当なしを区別する', () => {
  assert.equal(response('kind=company&route=direct&fiscalYear=2025&q=6500001002963').summary.direct, 9993000);
  assert.equal(response('kind=public&route=direct&fiscalYear=2025&payment=grant').summary.vendors, 717);
  const via = response('kind=company&route=onward&fiscalYear=2025&payment=grant');
  assert.equal(via.summary.vendors, 1937);
  assert.equal(via.summary.direct, null);
  const zero = 'route=direct&payment=other&fiscalYear=2025&q=1010005014068';
  assert.equal(response(zero).summary.direct, 0);
  assert.equal(response(zero + '&project=123456789').summary.direct, null);
});
