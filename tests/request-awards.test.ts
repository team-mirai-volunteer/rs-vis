import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBudgetRequests } from '../app/lib/api/budget-requests-loader';
import { buildRequestGraph } from '../app/lib/unified-budget/build-request-graph';
import { awardOffice } from '../app/lib/unified-budget/request-awards';
import { REQUEST_AWARDS_2027 } from '../app/lib/unified-budget/request-awards-2027';
import { awardColumnsToReveal, awardFiscalYear, awardVendorLink, indexAwards, queryTerms, searchAwards } from '../app/lib/unified-budget/node-search';
import { ancestorsByColumn, descendantsByColumn, relatedNodeIds } from '../app/lib/unified-budget/focus';
import { applyFilter, applyTopN, collapseColumns, offsetToReveal, sortForDisplay, toViewGraph } from '../app/lib/unified-budget/transform';
import { UNIFIED_FILTER_DEFAULT, type UnifiedViewFilter, type UnifiedViewGraph } from '../types/unified-budget-view';

const { records } = REQUEST_AWARDS_2027;
const graph = toViewGraph(buildRequestGraph(loadBudgetRequests()!, null, []));
const entries = indexAwards(graph.nodes);
const filter = (f: Partial<UnifiedViewFilter>) => applyFilter(graph, { ...UNIFIED_FILTER_DEFAULT, awardScope: 'awards', ...f });
const count = (view: UnifiedViewGraph) => indexAwards(view.nodes).length;

test('2027年度向けの34件は2026年度の落札日と出典を保ち、支出額やRSの契約を補完しない', () => {
  assert.equal(entries.length, 34);
  assert.equal(new Set(records.map(r => r.caseNo)).size, 34);
  for (const { award } of entries) {
    assert.match(award.caseNo, /^\d{19}$/);
    assert.match(award.corporateNumber, /^\d{13}$/);
    assert.equal(awardFiscalYear(award.date), 2026);
    assert.equal(award.tier, 'estimated');
    assert.deepEqual(award.contracts, []);
    assert.equal(awardVendorLink(award, 2027), null);
    assert.ok(award.yen > 0);
    const e = award.fiscalEvidence!;
    assert.ok(e.note && e.period && e.source.label);
    assert.equal(new URL(e.source.url).protocol, 'https:');
    assert.match(e.recordUrl, /^https:\/\/api\.p-portal\.go\.jp\/.+successful_bid_record_info_.+\.zip$/);
  }
  assert.deepEqual(records.filter(r => r.fiscalEvidence.kind === 'budget').map(r => Number(r.caseNo)), [628157, 636695, 635432, 634817]);
  assert.deepEqual(records.filter(r => r.fiscalEvidence.kind === 'archive').map(r => Number(r.caseNo)), [626273, 631078, 633835]);
  assert.equal(REQUEST_AWARDS_2027.reviewedOn, '2026-12-23');
  assert.deepEqual(awardColumnsToReveal(entries[0].node, ['program'], graph.nodes, false), ['ministry', 'award']);
});

test('既存の所管から落札列に1件ずつ対応付け、会計・事業や他の落札先まで推定しない', () => {
  const offices = new Map<string, number>();
  for (const { node, award } of entries) {
    const office = 'min-' + awardOffice(award.ministry);
    const refs = graph.links.filter(l => l.target === node.id);
    assert.deepEqual(refs, [{ source: office, target: node.id, value: award.yen, inferred: 'award-office' }]);
    offices.set(office, (offices.get(office) ?? 0) + 1);
    assert.equal(node.value, award.yen);
  }
  assert.equal(offices.size, 6);
  assert.equal(offices.get('min-法務省'), 5);
  assert.equal(offices.get('min-裁判所'), 1);
  assert.equal(offices.get('min-厚生労働省'), 20);
  const { node } = entries.find(a => a.award.ministry === '検察庁')!;
  const parents = ancestorsByColumn(graph.nodes, graph.links, node.id);
  assert.deepEqual([...parents.keys()], ['ministry']);
  assert.equal(parents.get('ministry')?.[0].id, 'min-法務省');
  assert.deepEqual(relatedNodeIds(graph.links, node.id, graph.nodes), new Set(['min-法務省', node.id]));
  assert.equal(descendantsByColumn(graph.nodes, graph.links, 'min-法務省').get('award')?.length, 5);
  assert.equal(descendantsByColumn(graph.nodes, graph.links, 'acct-general').has('award'), false);
  assert.equal(relatedNodeIds(graph.links, 'acct-general', graph.nodes).has(node.id), false);
});

test('落札の列を追加・非表示にしても他の列の値・順序・帯を変えず、所管非表示時に会計に按分しない', () => {
  const base = applyFilter(graph, UNIFIED_FILTER_DEFAULT);
  const columns = ['account', 'ministry', 'section', 'program'] as const;
  const withAwards = sortForDisplay(applyTopN(collapseColumns(base, [...columns, 'award']), {}, {}));
  const without = sortForDisplay(applyTopN(collapseColumns(base, [...columns]), {}, {}));
  assert.equal(count(withAwards), 34);
  assert.equal(count(without), 0);
  assert.deepEqual(withAwards.nodes.filter(n => n.details.column !== 'award'), without.nodes);
  assert.deepEqual(withAwards.links.filter(l => l.inferred !== 'award-office'), without.links);
  const hidden = collapseColumns(base, ['account', 'section', 'program', 'award']);
  assert.equal(count(hidden), 34);
  assert.ok(!hidden.links.some(l => l.target.startsWith('aw-')));
});

test('所管・根拠・件名・法人番号・案件番号を既存の検索と落札の絞り込みで組み合わせる', () => {
  assert.equal(count(filter({})), 34);
  assert.equal(count(filter({ evidence: 'budget' })), 4);
  assert.equal(count(filter({ evidence: 'period' })), 27);
  assert.equal(count(filter({ evidence: 'archive' })), 3);
  assert.equal(count(filter({ evidence: 'archive', nameQuery: '近藤商会' })), 1);
  assert.equal(count(filter({ evidence: 'budget', nameQuery: 'TKP' })), 1);
  assert.equal(count(filter({ nameQuery: '1040001089656' })), 8);
  assert.equal(count(filter({ ministries: ['国土交通省'], nameQuery: 'ゼロワット' })), 5);
  assert.equal(count(filter({ ministries: ['厚生労働省'], nameQuery: 'ゼロワット' })), 2);
  assert.equal(count(filter({ ministries: ['防衛省'], nameQuery: 'ゼロワット' })), 0);
  assert.equal(count(filter({ awardScope: 'exact' })), 0);
  assert.equal(count(filter({ accountTypes: ['general'], awardScope: 'all' })), 0);
  assert.equal(count(filter({ accountTypes: ['special'] })), 0);
  assert.equal(count(filter({ accountTypes: ['general', 'special'] })), 34);
  assert.equal(count(filter({ projectIds: ['2476'] })), 0);
  assert.equal(count(filter({ projectQuery: '労働保険' })), 0);
  assert.equal(count(filter({ nameQuery: '一般会計', awardScope: 'all' })), 0);
  const result = filter({ awardScope: 'all', nameQuery: '近藤商会' });
  assert.equal(count(result), 2);
  assert.ok(result.nodes.some(n => n.id === 'min-法務省'));
  assert.ok(result.nodes.some(n => n.details.column === 'section'));
  assert.ok(!result.nodes.some(n => n.id === 'min-厚生労働省'));
  for (const q of ['近藤商会　Ａ４', '法務省 a4', '633835', '0000000000000633835']) {
    const hits = searchAwards(entries, queryTerms(q));
    assert.equal(hits.length, 1);
    assert.equal(hits[0].award.yen, 1900);
    assert.equal(hits[0].award.fiscalEvidence?.unitContract, true);
  }
  assert.equal(searchAwards(entries, queryTerms('6338')).length, 0);
});

test('落札の表示位置を変えても、残りの案件の価格を支出総額として出さない', () => {
  const top = { award: 4 };
  const limited = applyTopN(graph, top, {});
  assert.equal(count(limited), 4);
  assert.equal(limited.nodes.find(n => n.details.individualPrices)?.details.aggregatedCount, 30);
  const target = entries.find(e => e.award.yen === 1900)!.node.id;
  const offset = offsetToReveal(graph, top, {}, target)!;
  assert.ok(offset.award);
  const after = applyTopN(graph, top, offset);
  assert.ok(after.nodes.some(n => n.id === target));
  assert.equal(after.nodes.find(n => n.id === 'min-法務省')?.value, limited.nodes.find(n => n.id === 'min-法務省')?.value);
});
