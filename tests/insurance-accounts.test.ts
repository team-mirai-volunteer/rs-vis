import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { insuranceForNode, insuranceSummary } from '../app/lib/tax-burden/insurance';
import { initialTaxState } from '../app/lib/tax-burden/households';
import { decodeTaxState, encodeTaxState } from '../app/lib/tax-burden/reform-url';
import data from '../app/lib/tax-burden/insurance-accounts.json';
import { sankeyPageState } from '../client/lib/ai/sankey-page-state';
import { INSURANCE_PERIODS, insuranceQuery, type InsurancePeriod } from '../types/insurance-accounts';
import type { UnifiedGraph } from '../types/unified-budget';

test('2024年度決算の年金保険料は目で抽出し、健康勘定や共済等の受入とは分ける', () => {
  const s = insuranceSummary({ period: '2024-settlement', account: 'pension' });
  assert.deepEqual(s.premiums.map(p => [p.sub, p.amount]), [
    ['国民年金勘定', 1_398_850_302_179], ['厚生年金勘定', 36_354_511_594_095],
  ]);
  assert.equal(s.premiumTotal, 37_753_361_896_274);
  assert.equal(s.insuranceTotal, 54_355_248_850_632);
  assert.equal(s.spending, 93_661_652_935_165);
  assert.equal(s.benefitTotal, 49_881_316_555_629);
  assert.equal(s.transferTotal, 21_628_135_115_434);
  assert.equal(s.other, 22_152_201_264_102);
  assert.equal(s.transfers.find(t => t.from === '業務勘定' && t.to === '健康勘定')?.amount, 51_218_000 + 13_400_000);
  assert.equal(s.accounts.find(a => a.name === '健康勘定')?.largest?.item, '保険料等交付金');
  assert.equal(s.accounts.find(a => a.name === '厚生年金勘定')?.largest?.item, '国家公務員共済組合連合会等交付金');
});

test('労働保険の保険料は徴収勘定の一度だけ。給付と他の特別会計への繰入を区別する', () => {
  const s = insuranceSummary({ period: '2024-settlement', account: 'labor' });
  assert.equal(s.insuranceTotal, 8_698_816_413_762);
  assert.equal(s.premiumTotal, 4_189_229_929_962);
  assert.equal(s.transferTotal, 4_267_169_701_000);
  assert.equal(s.benefitTotal, 2_729_058_318_483);
  assert.ok(s.benefits.some(b => b.item === '育児休業給付金'));
  assert.ok(s.insurance.some(r => r.category === '一般会計より受入' && r.item === '求職者給付費等財源受入'));
  const next = insuranceSummary({ period: '2025-initial', account: 'labor' });
  assert.deepEqual(next.benefits.map(b => b.item), ['保険給付費', '失業等給付金']);
  assert.ok(next.transfers.every(t => !t.to.includes('育児休業')));
  assert.match(next.accounts.find(a => a.name === '徴収勘定')!.largest!.item, /子ども・子育て支援特別会計/);
});

test('各原表のハッシュと総額・勘定別の和・歳入ノード・会計ノード・AIの内訳が一致する', () => {
  for (const period of Object.keys(INSURANCE_PERIODS) as InsurancePeriod[]) {
    const [year, basis] = period.split('-');
    const graph: UnifiedGraph = JSON.parse(gunzipSync(readFileSync('public/data/unified-budget-' + period + '-graph.json.gz')).toString());
    assert.equal(graph.metadata.revenueSources?.find(r => r.url === data[period].url)?.sha256, data[period].sha256);
    for (const account of ['pension', 'labor'] as const) {
      const s = insuranceSummary({ period, account });
      assert.equal(s.spending, s.benefitTotal + s.other + s.transferTotal);
      for (const a of s.accounts) {
        const outgoing = s.transfers.filter(r => r.from === a.name).reduce((sum, r) => sum + r.amount, 0);
        const direct = s.benefits.filter(r => r.sub === a.name).reduce((sum, r) => sum + r.amount, 0);
        assert.equal(a.spending, a.other + outgoing + direct);
        if (a.largest) assert.ok(a.other >= a.largest.amount);
      }
      const url = new URL(s.graphUrl, 'http://localhost');
      assert.equal(url.pathname, '/budget-sankey');
      assert.equal(url.searchParams.get('year'), year);
      assert.equal(url.searchParams.get('b'), basis);
      const revenue = graph.nodes.find(n => n.id === url.searchParams.get('sel'))!;
      const target = graph.nodes.find(n => n.id === 'acct-sp-' + revenue.organization)!;
      assert.equal(revenue.value, s.insuranceTotal);
      assert.equal(target.value, s.spending);
      assert.equal(target.revenueAmount, s.income);
      for (const node of [revenue, target]) {
        const view = { ...node, details: { ...node, column: node.col } };
        assert.deepEqual(insuranceForNode(view, Number(year)), s);
        const text = sankeyPageState(view, Number(year), s.periodLabel, false)!;
        assert.ok(text.length < 4000);
        const context = JSON.parse(text).特別会計の内訳;
        assert.equal(context.保険料収入, s.premiumTotal);
        assert.equal(context.歳入と歳出の差の内訳, s.income === s.spending ? undefined : '未確認');
        assert.equal(context.原表, s.url);
        assert.equal(insuranceForNode({ ...view, value: node.value - 1 }, Number(year)), null);
        assert.equal(insuranceForNode({ ...view, details: { ...view.details, revenueBasis: 'supplementary' } }, Number(year)), null);
        assert.equal(insuranceForNode(view, 2022), null);
      }
    }
  }
});

test('特別会計の共有は年収や試算条件を含めず、無効な年度・会計は警告する', () => {
  const state = initialTaxState();
  state.view = 'insurance';
  state.insurance = { account: 'labor', period: '2025-initial' };
  state.income = 9_500_000;
  assert.equal(encodeTaxState(state), 'view=insurance&period=2025-initial&account=labor');
  const restored = decodeTaxState(insuranceQuery(state.insurance));
  assert.equal(restored.warning, null);
  assert.deepEqual(restored.state.insurance, state.insurance);
  assert.equal(restored.state.view, 'insurance');
  assert.equal(restored.state.income, initialTaxState().income);
  for (const period of ['2026-settlement', 'constructor', '2024-supplementary']) {
    const invalid = decodeTaxState('view=insurance&account=unknown&period=' + period);
    assert.match(invalid.warning!, /未収録/);
    assert.deepEqual(invalid.state.insurance, initialTaxState().insurance);
  }
  assert.equal(decodeTaxState('view=insurance').warning, null);
  assert.ok(decodeTaxState('view=curve').warning);
});
