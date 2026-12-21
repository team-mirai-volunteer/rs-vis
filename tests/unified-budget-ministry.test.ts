import test from 'node:test';
import assert from 'node:assert/strict';
import { RS_MINISTRY_UNKNOWN, applyFilter, toRsMinistryGraph } from '../app/lib/unified-budget/transform';
import { RS_TOTAL_ID } from '../types/unified-budget';
import { UNIFIED_FILTER_DEFAULT, type UnifiedViewGraph, type UnifiedViewNode } from '../types/unified-budget-view';

const node = (id: string, column: UnifiedViewNode['details']['column'], value: number, details: Partial<UnifiedViewNode['details']> = {}): UnifiedViewNode => ({
  id,
  name: id,
  value,
  type: column,
  details: { column, ...details },
});
const link = (source: string, target: string, value: number) => ({ source, target, value });

test('図の0円検索で空欄を除外する。支出先の受領額と事業の支出額は別の条件', () => {
  const view = sample();
  for (const n of view.nodes) if (n.details.column === 'program') n.details.rsCurrentBudget = 0;
  view.nodes.find(n => n.id === 'r-X')!.details.recipientTotal = 200;
  const g = toRsMinistryGraph(view, { budget: { '1': 'blank', '2': 'reported', '3': 'no-row' }, execution: {} });
  const ids = (filter: Partial<typeof UNIFIED_FILTER_DEFAULT>) => applyFilter(g, { ...UNIFIED_FILTER_DEFAULT, ...filter })
    .nodes.filter(n => n.details.column === 'program').map(n => n.details.projectId);
  assert.deepEqual(ids({ budgetMin: '0', budgetMax: '0' }), [2]);
  assert.deepEqual(ids({ recipientMin: '150' }), [1]);
  assert.deepEqual(ids({ spendingMin: '150' }), []);
});

/**
 * MOF 所管「内閣府及び厚生労働省」の目から、RS 府省庁が「厚生労働省」「内閣府」の事業へ流れる小さな統合グラフ。
 * 事業3 は目に対応せず outside からだけ流入。国債費（非事業）も混ぜる
 */
function sample(): UnifiedViewGraph {
  const nodes = [
    node('acc-general', 'account', 1450, { accountType: 'general' }),
    node('min-内閣府及び厚生労働省', 'ministry', 1450, { ministry: '内閣府及び厚生労働省' }),
    node('sec-A', 'section', 1450, { ministry: '内閣府及び厚生労働省', accountType: 'general' }),
    node('kou-A', 'koumoku', 1450, { ministry: '内閣府及び厚生労働省', accountType: 'general' }),
    node('outside', 'koumoku', 50, { kind: 'outside', standalone: true }),
    node('project-budget-1', 'program', 100, { kind: 'rs', projectId: 1, rsMinistry: '厚生労働省' }),
    node('project-budget-2', 'program', 300, { kind: 'rs', projectId: 2, rsMinistry: '内閣府' }),
    node('project-budget-3', 'program', 50, { kind: 'rs', projectId: 3, rsMinistry: '厚生労働省' }),
    node('project-budget-4', 'program', 20, { kind: 'rs', projectId: 4 }),
    node('np-debt', 'program', 1000, { kind: 'debt' }),
    node('project-spending-1', 'program-spending', 80, { kind: 'rs', projectId: 1 }),
    node('r-X', 'recipient', 80),
  ];
  const links = [
    link('acc-general', 'min-内閣府及び厚生労働省', 1450),
    link('min-内閣府及び厚生労働省', 'sec-A', 1450),
    link('sec-A', 'kou-A', 1450),
    link('kou-A', 'project-budget-1', 100),
    link('kou-A', 'project-budget-2', 300),
    link('kou-A', 'project-budget-4', 20),
    link('kou-A', 'np-debt', 1000),
    link('outside', 'project-budget-3', 50),
    link('project-budget-1', 'project-spending-1', 80),
    link('project-spending-1', 'r-X', 80),
  ];
  return { nodes, links };
}

test('府省庁基準: MOF 側を捨てて RS府省庁 → 事業 に組み替える', () => {
  const g = toRsMinistryGraph(sample());
  const cols = new Set(g.nodes.map(n => n.details.column));
  assert.deepEqual([...cols].sort(), ['account', 'ministry', 'program', 'program-spending', 'recipient']);
  assert.ok(!g.nodes.some(n => n.id === 'min-内閣府及び厚生労働省' || n.id === 'acc-general'));
  assert.ok(!g.nodes.some(n => n.id === 'np-debt' || n.id === 'outside'));

  const byId = new Map(g.nodes.map(n => [n.id, n]));
  // 府省庁の値は配下事業の合計。outside からしか流入の無い事業3 も RS 値で入る
  assert.equal(byId.get('min-rs-厚生労働省')?.value, 150);
  assert.equal(byId.get('min-rs-内閣府')?.value, 300);
  assert.equal(byId.get(`min-rs-${RS_MINISTRY_UNKNOWN}`)?.value, 20);
  assert.equal(byId.get('min-rs-厚生労働省')?.details.ministry, '厚生労働省');
  // 予算総計（旧サンキー図の total）は会計列に置き、府省庁の合計
  assert.equal(byId.get(RS_TOTAL_ID)?.value, 470);
  assert.equal(byId.get(RS_TOTAL_ID)?.details.column, 'account');
  assert.ok(g.links.some(l => l.source === RS_TOTAL_ID && l.target === 'min-rs-内閣府' && l.value === 300));
  // 事業 → 支出 → 支出先は残る
  assert.ok(g.links.some(l => l.source === 'project-budget-1' && l.target === 'project-spending-1' && l.value === 80));
  assert.equal(byId.get('r-X')?.value, 80);
  assert.ok(g.links.some(l => l.source === 'min-rs-厚生労働省' && l.target === 'project-budget-1' && l.value === 100));
});

test('府省庁基準でも所管の絞り込みは RS の府省庁名で効く', () => {
  const g = applyFilter(toRsMinistryGraph(sample()), { ...UNIFIED_FILTER_DEFAULT, ministries: ['厚生労働省'] });
  const ids = new Set(g.nodes.map(n => n.id));
  assert.ok(ids.has('project-budget-1') && ids.has('project-budget-3') && ids.has('r-X'));
  assert.ok(!ids.has('project-budget-2') && !ids.has('min-rs-内閣府'));
  assert.equal(g.nodes.find(n => n.id === RS_TOTAL_ID)?.value, 150); // 総計も絞り込み後の合計に縮む
});

test('府省庁基準の事業の値は歳出予算現額（当初予算 0 円の事業も出る）', () => {
  // 当初予算 0 円（補正・繰越のみ）の事業。生成物には value 0 + rsCurrentBudget 付きで入っている
  const g = toRsMinistryGraph({
    nodes: [
      node('project-budget-9', 'program', 0, { kind: 'rs', projectId: 9, rsMinistry: '経済産業省', rsCurrentBudget: 500 }),
      node('project-budget-1', 'program', 100, { kind: 'rs', projectId: 1, rsMinistry: '経済産業省', rsCurrentBudget: 120 }),
      node('project-spending-9', 'program-spending', 400, { kind: 'rs', projectId: 9 }),
      node('r-X', 'recipient', 400),
    ],
    links: [link('project-budget-9', 'project-spending-9', 400), link('project-spending-9', 'r-X', 400)],
  });
  const byId = new Map(g.nodes.map(n => [n.id, n]));
  // 当初予算 0 円でも歳出予算現額 500 で出る。事業1 も当初 100 ではなく現額 120
  assert.equal(byId.get('min-rs-経済産業省')?.value, 620);
  assert.ok(g.links.some(l => l.source === 'min-rs-経済産業省' && l.target === 'project-budget-9' && l.value === 500));
  assert.equal(byId.get(RS_TOTAL_ID)?.value, 620);
  assert.equal(byId.get('r-X')?.value, 400); // 支出先も残る（当初予算基準では孤立して消えていた）
});
