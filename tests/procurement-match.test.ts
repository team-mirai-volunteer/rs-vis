import test from 'node:test';
import assert from 'node:assert/strict';
import { bigrams, matchContract, matchContracts, matchPriorYear, titleYears, type MatchableAward, type MatchableContract } from '../app/lib/procurement-match';
import { applyTopN, collapseColumns, restrictAwards } from '../app/lib/unified-budget/transform';
import { ancestorsByColumn, relatedNodeIds } from '../app/lib/unified-budget/focus';
import type { UnifiedAward } from '../types/unified-budget';
import type { UnifiedViewGraph, UnifiedViewNode } from '../types/unified-budget-view';

const award = (id: string, year: number, yen: number, name = '庁舎清掃業務'): MatchableAward => ({ id, year, yen, grams: bigrams(name), titleYears: titleYears(name) });
const contract = (amount: number, overview = '庁舎清掃業務'): MatchableContract => ({ amount, grams: bigrams(overview), titleYears: titleYears(overview) });

test('税込額が 1 円単位で一致すれば一致', () => {
  const m = matchContract(contract(1_100_000), [award('a', 2025, 1_000_000)], 2025);
  assert.deepEqual(m, { tier: 'exact', rule: 'tax', awards: [{ id: 'a', amount: 1_100_000 }] });
});

test('落札決定が執行年度の前年度でも一致を探す。2 年前は一致にしない', () => {
  assert.equal(matchContract(contract(1_100_000), [award('a', 2024, 1_000_000)], 2025)?.tier, 'exact');
  assert.equal(matchContract(contract(1_100_000), [award('a', 2023, 1_000_000)], 2025), null);
});

test('税込で 0.1% 以内は一致。ただし差が 1,000 円を超えるなら件名も似ていること', () => {
  assert.equal(matchContract(contract(1_100_500, '全く別の件名'), [award('a', 2025, 1_000_000)], 2025)?.rule, 'tax-near');
  // 約 11 億円で 50 万円の差: 件名が違えば一致にしない、似ていれば一致
  assert.equal(matchContract(contract(1_100_500_000, 'システム開発'), [award('a', 2025, 1_000_000_000, '庁舎の清掃')], 2025), null);
  assert.equal(matchContract(contract(1_100_500_000, '庁舎清掃業務'), [award('a', 2025, 1_000_000_000, '庁舎清掃業務')], 2025)?.rule, 'tax-near');
});

test('金額だけが同じ別件は候補にとどめる', () => {
  const a = award('2024-28236', 2024, 4_390_000, '執務室内装等変更作業');
  assert.equal(matchContract(contract(4_829_000, '執務室内装等変更作業'), [a], 2024)?.tier, 'exact');
  assert.equal(matchContract(contract(4_829_000, '執務室内装等変更作業'), [{ ...a, priorExact: true }], 2025)?.tier, 'estimated');
  assert.equal(matchContract(contract(4_829_000, 'レーザープリンター３台ほか５点買入'), [a], 2025)?.tier, 'estimated');
});

test('複数の落札の合計では一致にしない（件名の関係ない組み合わせを拾うため）', () => {
  assert.equal(matchContract(contract(3_300_000, '別件'), [award('a', 2025, 1_000_000), award('b', 2025, 2_000_000)], 2025), null);
});

test('同じ額の落札が複数あれば、件名の似ているものを選ぶ', () => {
  const m = matchContract(contract(1_100_000, '令和７年度ネットワーク機器保守'), [
    award('old', 2024, 1_000_000, '令和６年度複合機賃貸借'),
    award('hit', 2025, 1_000_000, '令和７年度ネットワーク機器保守'),
  ], 2025);
  assert.equal(m?.awards[0]?.id, 'hit');
});

test('1 件の落札に一致するのは RS の契約 1 行だけ。件名の似ている契約が取る', () => {
  const rs = matchContracts([contract(1_100_000, '複合機の保守'), contract(1_100_000, '庁舎清掃業務'), contract(1_100_000, '車両の購入')],
    [award('a', 2025, 1_000_000, '庁舎清掃業務')], 2025);
  assert.deepEqual(rs.map(r => r?.tier ?? null), [null, 'exact', null]);
});

test('推定は税込の落札価格を超えて割り当てない', () => {
  const rs = matchContracts([contract(600_000), contract(500_000), contract(400_000)], [award('a', 2023, 1_000_000)], 2025);
  // 税込 110 万円の枠: 60 万 + 50 万で埋まり、40 万は入らない
  assert.deepEqual(rs.map(r => r?.tier ?? null), ['estimated', 'estimated', null]);
});

test('件名が似ていて RS が小さい（複数年契約の当年度払い）は推定。3 年前まで', () => {
  const m = matchContract(contract(500_000, '庁舎清掃業務'), [award('a', 2022, 3_000_000, '04-0049-0001　令和４年度 庁舎清掃業務')], 2025);
  assert.deepEqual(m, { tier: 'estimated', rule: 'name-partial', awards: [{ id: 'a', amount: 500_000 }] });
  assert.equal(matchContract(contract(500_000), [award('a', 2021, 3_000_000)], 2025), null);
});

test('件名の頭の年度を読む（令和・R・西暦・元号なし・複数年度）', () => {
  assert.deepEqual(titleYears('08-0049-0002　令和８年度庁舎清掃業務'), { from: 2026, to: 2026 });
  assert.deepEqual(titleYears('Ｒ７年度庁舎清掃'), { from: 2025, to: 2025 });
  assert.deepEqual(titleYears('2025年度庁舎清掃'), { from: 2025, to: 2025 });
  assert.deepEqual(titleYears('７年度庁舎清掃'), { from: 2025, to: 2025 });
  assert.deepEqual(titleYears('令和6・7年度庁舎清掃'), { from: 2024, to: 2025 });
  assert.deepEqual(titleYears('令和6年度～令和8年度庁舎清掃'), { from: 2024, to: 2026 });
  assert.deepEqual(titleYears('令和元年度庁舎清掃'), { from: 2019, to: 2019 });
  assert.equal(titleYears('庁舎清掃（令和７年度）'), null);
  // 年度の前置きは件名の比較から外す
  assert.deepEqual([...bigrams('令和6・7年度庁舎')], ['庁舎']);
});

test('件名の頭の年度が重ならなければ、毎年の同名契約の別年度分なので推定にしない', () => {
  assert.equal(matchContract(contract(500_000, 'R7年度庁舎清掃業務'), [award('a', 2025, 3_000_000, '08-0049-0002　令和８年度庁舎清掃業務')], 2025), null);
  assert.equal(matchContract(contract(500_000, '令和７年度庁舎清掃業務'), [award('a', 2024, 3_000_000, '令和6～8年度 庁舎清掃業務')], 2025)?.tier, 'estimated');
});

test('件名が似ていても RS の方が大きければ推定にしない。件名が違えば推定にしない', () => {
  assert.equal(matchContract(contract(5_000_000), [award('a', 2025, 3_000_000)], 2025), null);
  assert.equal(matchContract(contract(500_000, 'システム運用保守'), [award('a', 2025, 3_000_000)], 2025), null);
});

// ---- 統合ビューの変換 ----

const node = (id: string, column: UnifiedViewNode['details']['column'], value: number, details: Partial<UnifiedViewNode['details']> = {}): UnifiedViewNode =>
  ({ id, name: id, value, type: column, details: { column, ...details } });
const awardInfo = (contracts: UnifiedAward['contracts']): UnifiedAward => ({
  caseNo: '1', date: '2025-06-01', yen: 1, ministry: '厚生労働省', method: '一般競争入札', vendor: 'r-1', corporateNumber: '1',
  tier: contracts.every(x => x.tier === 'exact') ? 'exact' : 'mixed', contracts,
});
const c = (projectId: number, amount: number, tier: 'exact' | 'estimated' = 'exact') =>
  ({ projectId, recipientName: 'r-1', overview: '', amount, tier, rule: tier === 'exact' ? 'tax' as const : 'name-partial' as const });

/** 事業 1（給付 900）と事業 2（システム 100、うち落札 A に 30 が一致）が同じ支出先 r-1 へ払う */
const sharedRecipient = (): UnifiedViewGraph => ({
  nodes: [
    node('min-a', 'ministry', 900), node('min-b', 'ministry', 100),
    node('project-spending-1', 'program-spending', 900, { projectId: 1, kind: 'rs' }),
    node('project-spending-2', 'program-spending', 100, { projectId: 2, kind: 'rs' }),
    node('r-1', 'recipient', 1000),
    node('aw-a', 'award', 30, { award: awardInfo([c(2, 30)]) }),
  ],
  links: [
    { source: 'min-a', target: 'project-spending-1', value: 900 },
    { source: 'min-b', target: 'project-spending-2', value: 100 },
    { source: 'project-spending-1', target: 'r-1', value: 900 },
    { source: 'project-spending-2', target: 'r-1', value: 100 },
    { source: 'r-1', target: 'aw-a', value: 30 },
  ],
});

test('支出先の列を畳むと、落札は照合した契約の事業へ直接つながる（同じ支出先の別事業へ按分しない）', () => {
  const collapsed = collapseColumns(sharedRecipient(), ['ministry', 'program-spending', 'award']);
  const toAward = collapsed.links.filter(l => l.target === 'aw-a');
  assert.deepEqual(toAward.map(l => [l.source, l.value]), [['project-spending-2', 30]]);
});

test('支出先の列を畳んでも、契約の事業が見えなければ max(流入, 流出) で按分し、落札を膨らませない', () => {
  const view: UnifiedViewGraph = {
    nodes: [node('ps-x', 'program-spending', 100), node('r-1', 'recipient', 100), node('aw-1', 'award', 30, { award: awardInfo([c(9, 30, 'estimated')]) })],
    links: [{ source: 'ps-x', target: 'r-1', value: 100 }, { source: 'r-1', target: 'aw-1', value: 30, inferred: 'procurement' }],
  };
  const link = collapseColumns(view, ['program-spending', 'award']).links.find(l => l.target === 'aw-1');
  assert.equal(link?.value, 30);
  assert.equal(link?.inferred, 'procurement');
});

test('絞り込みで契約の事業が外れたら、その分を落札への帯と落札の契約一覧から外す', () => {
  const base = sharedRecipient();
  const both: UnifiedViewGraph = {
    nodes: base.nodes.map(n => n.id === 'aw-a' ? { ...n, value: 80, details: { ...n.details, award: awardInfo([c(1, 50), c(2, 30, 'estimated')]) } } : n),
    links: base.links.map(l => l.target === 'aw-a' ? { ...l, value: 80, inferred: 'procurement' as const } : l),
  };
  // 事業 2 を外した状態（所管 min-b で絞ったのと同じ）
  const filtered: UnifiedViewGraph = {
    nodes: both.nodes.filter(n => n.id !== 'project-spending-2' && n.id !== 'min-b'),
    links: both.links.filter(l => l.source !== 'project-spending-2' && l.target !== 'project-spending-2'),
  };
  const out = restrictAwards(filtered);
  const link = out.links.find(l => l.target === 'aw-a');
  assert.equal(link?.value, 50);
  assert.equal(link?.inferred, undefined); // 残った契約はすべて一致
  const aw = out.nodes.find(n => n.id === 'aw-a')!;
  assert.deepEqual(aw.details.award?.contracts.map(x => x.projectId), [1]);
  assert.equal(aw.details.award?.tier, 'exact');
  // 支出先は流入（900）のまま膨らまない
  assert.equal(out.nodes.find(n => n.id === 'r-1')?.value, 900);
});

test('落札への帯は支出先への流入を超えない', () => {
  const view: UnifiedViewGraph = {
    nodes: [node('project-spending-2', 'program-spending', 10, { projectId: 2, kind: 'rs' }), node('r-1', 'recipient', 10), node('aw-a', 'award', 30, { award: awardInfo([c(2, 30)]) })],
    links: [{ source: 'project-spending-2', target: 'r-1', value: 10 }, { source: 'r-1', target: 'aw-a', value: 30 }],
  };
  assert.equal(restrictAwards(view).links.find(l => l.target === 'aw-a')?.value, 10);
});

test('一致と推定の帯が集約で合流しても、推定の印は残す', () => {
  const view: UnifiedViewGraph = {
    nodes: [node('r-1', 'recipient', 105), node('aw-a', 'award', 90), node('aw-b', 'award', 10), node('aw-c', 'award', 5)],
    links: [
      { source: 'r-1', target: 'aw-a', value: 90 },
      { source: 'r-1', target: 'aw-b', value: 10 },
      { source: 'r-1', target: 'aw-c', value: 5, inferred: 'procurement' },
    ],
  };
  // 落札は 1 件だけ表示 → aw-b（一致）と aw-c（推定）が「2件の落札」に合流する
  const merged = applyTopN(view, { award: 1 }, {}).links.find(l => l.target !== 'aw-a');
  assert.equal(merged?.value, 15);
  assert.equal(merged?.inferred, 'procurement');
});

test('落札を選んだときの関連は、照合した契約の事業とその上流だけ', () => {
  const view = sharedRecipient();
  const related = relatedNodeIds(view.links, 'aw-a', view.nodes);
  assert.deepEqual([...related].sort(), ['aw-a', 'min-b', 'project-spending-2', 'r-1']);
  const ancestors = ancestorsByColumn(view.nodes, view.links, 'aw-a');
  assert.deepEqual(ancestors.get('ministry')?.map(n => [n.id, n.value]), [['min-b', 30]]);
});

test('件名の頭の括弧・西暦の複数年度・元号なし 2 桁', () => {
  assert.deepEqual(titleYears('【再公告】令和7年度庁舎清掃業務'), { from: 2025, to: 2025 });
  assert.deepEqual(titleYears('(令和7年度)庁舎清掃業務'), { from: 2025, to: 2025 });
  assert.deepEqual([...bigrams('(R7年度)清掃業務')], [...bigrams('令和7年度清掃業務')]);
  assert.deepEqual(titleYears('2024～2026年度ネットワーク保守'), { from: 2024, to: 2026 });
  assert.equal(titleYears('25年度庁舎清掃'), null);
});

test('件名の頭の年度が重ならなければ、同額でも一致にしない（毎年同額の同名契約の前年度分）', () => {
  assert.equal(matchContract(contract(1_100_000, '令和7年度定期保守業務'), [award('a', 2024, 1_000_000, '令和6年度定期保守業務')], 2025), null);
});

test('推定は件名の似ている順に、落札の枠に収まるものを割り当てる', () => {
  const rs = matchContracts([contract(600_000, '庁舎清掃業務一式'), contract(600_000, '庁舎清掃業務（本館）'), contract(500_000, '庁舎清掃業務')],
    [award('a', 2023, 1_000_000, '庁舎清掃業務')], 2025);
  // 最も似ている 50 万（完全一致）→ 次の 60 万で 110 万の枠が埋まる
  assert.equal(rs[2]?.tier, 'estimated');
  assert.equal(rs.filter(Boolean).length, 2);
});

test('支出先名で絞ったら、外れた支出先の契約を落札から外す', () => {
  const view: UnifiedViewGraph = {
    nodes: [
      node('project-spending-1', 'program-spending', 10, { projectId: 1, kind: 'rs' }),
      node('r-1', 'recipient', 5),
      node('aw-a', 'award', 5, { award: awardInfo([c(1, 5), { ...c(1, 5, 'estimated'), recipientName: 'r-2' }]) }),
    ],
    links: [{ source: 'project-spending-1', target: 'r-1', value: 5 }, { source: 'r-1', target: 'aw-a', value: 5 }],
  };
  const aw = restrictAwards(view).nodes.find(n => n.id === 'aw-a')!;
  assert.deepEqual(aw.details.award?.contracts.map(x => x.recipientName), ['r-1']);
  assert.equal(aw.details.award?.tier, 'exact');
});

test('支出先を畳むとき、落札へ直接つないだ分は別の落札の按分から差し引く', () => {
  const base = sharedRecipient();
  const view: UnifiedViewGraph = {
    nodes: [...base.nodes, node('aw-x', 'award', 1000, { award: awardInfo([c(99, 1000, 'estimated')]) })],
    links: [...base.links, { source: 'r-1', target: 'aw-x', value: 1000, inferred: 'procurement' }],
  };
  const links = collapseColumns(view, ['ministry', 'program-spending', 'award']).links;
  const out2 = links.filter(l => l.source === 'project-spending-2').reduce((s, l) => s + l.value, 0);
  assert.ok(out2 <= 100 + 1e-9, `事業 2 から出る合計 ${out2} が流入 100 を超えない`);
});

test('前年度の契約から事業へつないだ落札: 件名の最も似ている前年度の契約を選ぶ（年度の違いは問わない）', () => {
  const awards = [award('a', 2026, 1_000_000, '令和８年度庁舎清掃業務'), award('b', 2026, 1_000_000, '全く別の調達')];
  const prior = [contract(900_000, 'システム保守'), contract(1_050_000, '令和７年度庁舎清掃業務')];
  assert.deepEqual(matchPriorYear(awards, prior), [1, null]);
});

test('事業 → 落札（前年度の契約から推定）を選んだとき、上流の金額を二重に数えない', () => {
  const view: UnifiedViewGraph = {
    nodes: [
      node('min-a', 'ministry', 500),
      node('project-budget-7', 'program', 500, { projectId: 7, kind: 'rs' }),
      node('aw-a', 'award', 300, { award: { ...awardInfo([{ ...c(7, 300, 'estimated'), rule: 'prior-year', priorAmount: 10 }]), basis: 'prior-year' } }),
    ],
    links: [{ source: 'min-a', target: 'project-budget-7', value: 500 }, { source: 'project-budget-7', target: 'aw-a', value: 300, inferred: 'procurement' }],
  };
  const ancestors = ancestorsByColumn(view.nodes, view.links, 'aw-a');
  assert.deepEqual(ancestors.get('program')?.map(n => n.value), [300]);
  assert.deepEqual(ancestors.get('ministry')?.map(n => n.value), [300]);
});

test('事業 → 落札（前年度の契約から推定）は、絞り込みで事業への流入が減っても事業の値までは残す', () => {
  // 事業の値（予算額 500）は流入が 100 に減っても変わらない。落札 300 は流入ではなく事業の値で抑える
  const view: UnifiedViewGraph = {
    nodes: [
      node('min-a', 'ministry', 100),
      node('project-budget-7', 'program', 500, { projectId: 7, kind: 'rs' }),
      node('aw-a', 'award', 300, { award: { ...awardInfo([{ ...c(7, 300, 'estimated'), rule: 'prior-year', priorAmount: 10 }]), basis: 'prior-year' } }),
    ],
    links: [{ source: 'min-a', target: 'project-budget-7', value: 100 }, { source: 'project-budget-7', target: 'aw-a', value: 300, inferred: 'procurement' }],
  };
  const out = restrictAwards(view);
  assert.equal(out.links.find(l => l.target === 'aw-a')?.value, 300);
  // 上流の辺が無い事業でも消えない
  const standalone = restrictAwards({ nodes: view.nodes.filter(n => n.id !== 'min-a'), links: view.links.filter(l => l.source !== 'min-a') });
  assert.equal(standalone.links.find(l => l.target === 'aw-a')?.value, 300);
});

test('前年度の契約から事業へつないだ落札: 似ている度合いが閾値未満なら null、同点なら金額の近い契約', () => {
  assert.deepEqual(matchPriorYear([award('a', 2026, 1_000_000, '庁舎清掃業務')], [contract(1_000_000, '庁舎警備業務の請負')]), [null]);
  const prior = [contract(10_000, '令和７年度庁舎清掃業務'), contract(1_100_000, '令和６年度庁舎清掃業務')];
  assert.deepEqual(matchPriorYear([award('a', 2026, 1_000_000, '令和８年度庁舎清掃業務')], prior), [1]);
});

test('金額が合い件名もある程度似ていれば一致（0.3 以上）。件名の似ていない金額だけの候補は、件名で選んだ推定に落札の枠を譲る', () => {
  // 件名の似かた 0.3〜0.6 の金額一致は一致のまま
  assert.equal(matchContract(contract(1_100_000, '孤立集落発生の可能性調査検討業務'), [award('a', 2025, 1_000_000, '令和７年度孤立可能性集落に関する調査業務')], 2025)?.tier, 'exact');
  // 落札 A（税込 1,100 万）に、金額だけ合う別件と、件名の似た分割払いが競合 → 件名の似た分割払いを先に割り当てる
  const a = award('A', 2025, 10_000_000, '基幹システム改修業務');
  const res = matchContracts([contract(11_000_000, '庁舎空調設備保守業務'), contract(5_500_000, '基幹システム改修業務（初年度分）')], [a], 2025);
  assert.equal(res[1]?.rule, 'name-partial');
  assert.equal(res[0], null, '枠の残りが足りない金額だけの候補は付けない');
});

test('件名全体が「」で囲まれた落札も、中身で件名を比べる', () => {
  assert.ok(bigrams('07-0049-0245　「ラジオ放送聴取等の実態に関する調査研究」').size > 10);
  assert.equal(titleYears('「令和８年度 庁舎清掃業務」')?.from, 2026);
  assert.equal(titleYears('【再公告】（令和7年度）庁舎清掃')?.from, 2025);
});
