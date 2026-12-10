import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVendorProcurement, topMinistry, withConsumptionTax, type RsContractForMatch } from '../app/lib/procurement';
import type { ProcurementMeta, ProcurementYearData } from '../types/procurement';

const CN = '5011101026184';
const meta: ProcurementMeta = {
  schemaVersion: 1,
  source: { page: 'p', terms: 't', credit: '出典：調達ポータル' },
  retrievedAt: '2026-12-08T14:43:55.190Z', specEdition: '令和 8 年 10 月版',
  years: [
    { year: 2024, url: '', zipSha256: '', zipBytes: 0, csvSha256: '', rows: 2, dateMin: '2024-04-02', dateMax: '2025-03-31' },
    { year: 2026, url: '', zipSha256: '', zipBytes: 0, csvSha256: '', rows: 1, dateMin: '2026-05-01', dateMax: '2026-12-04' },
  ],
  ministries: [['M1', '外務省'], ['S5', '海上保安庁'], ['K1', '総務省']],
  methods: [['8002040', '一般競争入札・総合評価']],
  notes: ['合計は総額ではない'],
};
const y2024: ProcurementYearData = {
  schemaVersion: 1, year: 2024,
  vendors: [['マーシュ・マーサー・ジャパン株式会社', CN], ['別の会社', '1111111111111']],
  rows: [
    ['0000000000000422452', '在外公館所在地における生計費等調査', '2024-04-02', 17520880, 'M1', '8002040', 0],
    ['0000000000000500000', '巡視船の修繕', '2024-06-01', 1000000, 'S5', '8002040', 0],
    ['0000000000000600000', '関係ない落札', '2024-06-02', 999, 'K1', '8002040', 1],
  ],
};
const y2026: ProcurementYearData = {
  schemaVersion: 1, year: 2026, vendors: [['マーシュ・マーサー・ジャパン株式会社', CN]],
  rows: [['0000000000000700000', '令和８年度の調査', '2026-05-01', 2000000, 'M1', '8002040', 0]],
};

test('税込: 円未満を切り捨てる', () => {
  assert.equal(withConsumptionTax(43000000), 47300000);
  assert.equal(withConsumptionTax(1234.5), 1357);
});

test('親府省: 外局と RS の空白区切りの表記をそろえる', () => {
  assert.equal(topMinistry('国土交通省　海上保安庁'), '国土交通省');
  assert.equal(topMinistry('海上保安庁'), '国土交通省');
  assert.equal(topMinistry('原子力安全庁'), '環境省');
  assert.equal(topMinistry('外務省'), '外務省');
});

test('法人番号でまとめ、新しい順に並べ、年度ごとに数える', () => {
  const r = buildVendorProcurement(CN, [y2024, y2026], meta, []);
  assert.equal(r.totalCount, 3);
  assert.deepEqual(r.awards.map(a => a.date), ['2026-05-01', '2024-06-01', '2024-04-02']);
  assert.deepEqual(r.years.map(y => [y.year, y.count, y.yen, y.dateMax]), [[2026, 1, 2000000, '2026-12-04'], [2024, 2, 18520880, '2025-03-31']]);
  assert.equal(r.awards[1]!.ministry, '海上保安庁');
  assert.equal(r.matchedCount, 0);
});

test('RS の契約との一致: 税込額・親府省・シート年度の範囲がそろうものだけ', () => {
  const taxed = withConsumptionTax(17520880);
  const rs: RsContractForMatch[] = [
    { sheetYear: 2025, pid: '10', amount: taxed, ministry: '外務省', projectName: '在外公館の事業' },
    { sheetYear: 2025, pid: '10', amount: taxed, ministry: '外務省', projectName: '在外公館の事業' }, // 同じ事業の重複は 1 つに
    { sheetYear: 2026, pid: '11', amount: taxed, ministry: '総務省' }, // 府省が違う
    { sheetYear: 2027, pid: '12', amount: taxed, ministry: '外務省' }, // 落札 2024 から見て範囲外のシート
    { sheetYear: 2025, pid: '13', amount: 17520880, ministry: '外務省' }, // 税抜のまま一致しても採らない
    { sheetYear: 2026, pid: '14', amount: 1100000, ministry: '国土交通省' }, // 外局（海上保安庁）の落札と親府省で一致
    { sheetYear: 2025, pid: '15', amount: 2200000 }, // 府省が分からない
  ];
  const r = buildVendorProcurement(CN, [y2024, y2026], meta, rs);
  const byCase = new Map(r.awards.map(a => [a.caseNo, a.rs?.map(m => m.pid) ?? []]));
  assert.deepEqual(byCase.get('0000000000000422452'), ['10']);
  assert.deepEqual(byCase.get('0000000000000500000'), ['14']);
  assert.deepEqual(byCase.get('0000000000000700000'), []);
  assert.equal(r.matchedCount, 2);
  assert.deepEqual(r.matchedAwards.map(a => a.caseNo), ['0000000000000500000', '0000000000000422452']);
});

test('法人番号が落札実績に無ければ 0 件', () => {
  const r = buildVendorProcurement('9999999999999', [y2024, y2026], meta, []);
  assert.equal(r.totalCount, 0);
  assert.deepEqual(r.awards, []);
  assert.deepEqual(r.years.map(y => y.count), [0, 0]);
});

test('事業側: 契約ごとに同じ契約とみなせる落札を添え、年度・金額の順に並べる', async () => {
  const { buildProjectProcurement, isSameContract } = await import('../app/lib/procurement');
  const award = { year: 2024, caseNo: '0000000000000422452', name: '生計費等調査', date: '2024-04-02', yen: 17520880, vendorName: 'A社', ministry: '外務省', method: '一般競争入札・総合評価' };
  const twin = { ...award, caseNo: '0000000000000422453', date: '2024-05-01' };
  const taxed = withConsumptionTax(award.yen);
  assert.equal(isSameContract(award, { sheetYear: 2025, amount: taxed, ministry: '外務省' }), true);
  assert.equal(isSameContract(award, { sheetYear: 2025, amount: taxed }), false);
  assert.equal(isSameContract(award, { sheetYear: 2024, amount: taxed, ministry: '外務省' }), false);
  const contracts: RsContractForMatch[] = [
    { sheetYear: 2025, pid: '10', amount: taxed, ministry: '外務省', cn: CN, recipientName: 'A社', method: 'open-tendering-comprehensive-evaluation' },
    { sheetYear: 2026, pid: '10', amount: 999, ministry: '外務省', cn: CN },
    { sheetYear: 2025, pid: '10', amount: taxed, cn: CN },
    { sheetYear: 2025, pid: '10', amount: taxed, ministry: '外務省' },
  ];
  const r = buildProjectProcurement('10', contracts, new Map([[CN, [award]]]), 'credit');
  assert.equal(r.checked, 2);
  assert.equal(r.matches.length, 1);
  assert.deepEqual(r.matches[0]!.awards.map(a => a.caseNo), [award.caseNo]);
  const amb = buildProjectProcurement('10', contracts.slice(0, 1), new Map([[CN, [award, twin]]]), 'credit');
  assert.equal(amb.matches[0]!.awards.length, 2);
});
