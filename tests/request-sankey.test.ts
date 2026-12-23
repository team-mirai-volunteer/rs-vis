import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBudgetRequestLinks } from '../app/lib/api/budget-request-links-loader';
import { loadBudgetRequests } from '../app/lib/api/budget-requests-loader';
import { projectRequestFor } from '../app/lib/api/budget-history-loader';
import { loadProjectLabels } from '../app/lib/api/contract-methods-loader';
import { buildRequestGraph, type RequestProject } from '../app/lib/unified-budget/build-request-graph';
import {
  GENERAL_REQUEST, REQUEST_INCLUDED, REQUEST_OFFICES, REQUEST_PARTS, requestAmount,
} from '../app/lib/unified-budget/request-2027';
import { SPECIAL_ACCOUNTS, SPECIAL_GROSS } from '../app/lib/unified-budget/special-request-2027';
import { applyFilter, applyTopN, collapseColumns, toRsMinistryGraph, toViewGraph } from '../app/lib/unified-budget/transform';
import { matchBudgetLine } from '../app/lib/unified-budget/selection';
import { UNIFIED_COLUMNS, unifiedGraphFileName } from '../types/unified-budget';
import { DEFAULT_UNIFIED_TOP_N, UNIFIED_FILTER_DEFAULT } from '../types/unified-budget-view';

const oku = 100_000_000;
const total = (values: number[]) => values.reduce((a, b) => a + b, 0);

test('特別会計は19総表の独立した内訳を一度ずつ集計し、一般会計を含めない', () => {
  assert.deepEqual(SPECIAL_GROSS, {
    initial: 441_726_012_445_000, total: 443_969_778_721_000, change: 2_243_766_276_000,
  });
  assert.equal(SPECIAL_ACCOUNTS.length, 14);
  assert.equal(new Set(SPECIAL_ACCOUNTS.map(row => row.id)).size, 14);
  const entries = SPECIAL_ACCOUNTS.flatMap(row => row.rows);
  assert.equal(entries.length, 54);
  const pdfs = new Set(entries.map(row => row.source.split('#')[0]));
  assert.equal(pdfs.size, 19);
  assert.equal([...pdfs].filter(pdf => pdf.includes('www.meti.go.jp/')).length, 5);
  for (const entry of entries) {
    assert.match(entry.source, /^https:\/\/www\.[a-z]+\.go\.jp\/.+\.pdf#page=[1-9]\d*$/);
    assert.ok(Number.isSafeInteger(entry.total) && entry.total >= 0 && entry.total % 1000 === 0);
    assert.ok(Number.isSafeInteger(entry.initial) && entry.initial >= 0 && entry.initial % 1000 === 0);
  }
  // 復興は復興庁の全所管集計。総務省の前年度分を落とさず、他の所管掲載分を重ねない。
  const recovery = SPECIAL_ACCOUNTS.find(row => row.id === 'recovery')!;
  assert.equal(recovery.total, 709_794_281_000);
  assert.equal(recovery.initial, 633_368_369_000);
  assert.deepEqual(recovery.rows.map(row => row.total), [0, 160_166_419_000, 549_627_862_000]);
  assert.deepEqual(SPECIAL_ACCOUNTS.filter(a => a.unit === '勘定').map(a => a.rows.length).sort(), [2, 3, 3, 3, 4, 5, 7]);
  assert.equal(SPECIAL_ACCOUNTS.find(a => a.id === 'pension')?.total, 104_410_659_352_000);
});

test('財務省の一般会計の計と二つの比較基準をそのまま使い、重複と丸め差を再計上しない', () => {
  assert.equal(GENERAL_REQUEST.total, 143_065_600_000_000);
  assert.deepEqual(REQUEST_PARTS.map(p => GENERAL_REQUEST[p.id]), [1_280_967 * oku, 27_959 * oku, 121_730 * oku]);
  assert.equal(GENERAL_REQUEST.initial, 1_223_092 * oku);
  assert.equal(GENERAL_REQUEST.change, 207_564 * oku);
  assert.equal(GENERAL_REQUEST.combined, 1_406_126 * oku);
  assert.equal(GENERAL_REQUEST.total - GENERAL_REQUEST.combined, 24_530 * oku);
  assert.equal(REQUEST_OFFICES.length, 20);
  assert.equal(new Set(REQUEST_OFFICES.map(r => r.id)).size, 20);
  assert.equal(total(REQUEST_OFFICES.map(r => r.total)), GENERAL_REQUEST.total - 2 * oku);
  assert.deepEqual(REQUEST_PARTS.map(p => total(REQUEST_OFFICES.map(r => r[p.id] ?? 0)) / oku),
    [1_280_965, 27_960, 121_729]);
  assert.equal(REQUEST_INCLUDED.soumu?.[0].total, 209_974 * oku);
  assert.equal(REQUEST_INCLUDED.cao?.length, 3);
  for (const row of [...REQUEST_OFFICES, ...Object.values(REQUEST_INCLUDED).flat()]) {
    assert.ok(row);
    assert.ok(Math.abs(row.total - row.initial - row.change) <= oku, row.label);
    assert.ok(Math.abs(row.total - row.request - (row.demand ?? 0) - (row.investment ?? 0)) <= oku, row.label);
    for (const value of Object.values(row)) {
      if (typeof value === 'number') assert.ok(Number.isSafeInteger(value) && value % oku === 0);
    }
  }
});

test('表示額では原表の横線、増減の符号、兆円未満の桁を保つ', () => {
  assert.equal(requestAmount(GENERAL_REQUEST.total), '143兆656億円');
  assert.equal(requestAmount(REQUEST_OFFICES.find(r => r.id === 'finance')!.change), '−2,797億円');
  assert.equal(requestAmount(REQUEST_OFFICES.find(r => r.id === 'debt')!.demand), '—');
  assert.equal(requestAmount(10_000 * oku), '1兆円');
  assert.equal(requestAmount(75 * oku), '75億円');
});

test('2027年度の概算要求を予算書と同じ統合グラフに変換し、会計・項・事業の公表額を保つ', () => {
  const requests = loadBudgetRequests()!;
  const links = loadBudgetRequestLinks()!;
  const projects: RequestProject[] = [];
  for (const [pid, label] of loadProjectLabels('2026')!) {
    const { amountYen } = projectRequestFor(pid, 2027, 2026);
    if (amountYen && amountYen > 0) projects.push({ pid, ...label, amountYen });
  }
  assert.throws(() => buildRequestGraph(requests, { ...links, sheetYear: 2025 }, projects), /版が一致/);
  assert.equal(unifiedGraphFileName(2027, 'ministry'), unifiedGraphFileName(2027, 'request'));
  assert.equal(unifiedGraphFileName(2026, 'ministry'), unifiedGraphFileName(2026, 'initial'));
  const graph = buildRequestGraph(requests, links, projects);
  const { metadata, edges } = graph;
  const nodes = new Map(graph.nodes.map(n => [n.id, n]));
  assert.equal(nodes.size, graph.nodes.length);
  assert.equal(metadata.budgetYear, 2027);
  assert.equal(metadata.basis, 'request');
  assert.equal(metadata.rsSheetYear, 2026);
  assert.equal(metadata.totals.net, null);
  assert.equal(metadata.totals.transfer, null);
  assert.equal(metadata.counts.account, 15);
  assert.equal(metadata.counts.revenue + metadata.counts.recipient, 0);
  // 円単位のグラフに単価契約や未確定の支出を足さず、案件単位の明細を同じ年版に収める。
  assert.equal(metadata.counts.award, 34);
  assert.equal(graph.nodes.filter(n => n.col === 'award').length, 34);
  assert.equal(metadata.hasSpending, false);
  assert.equal(nodes.get('acct-general')?.value, GENERAL_REQUEST.total);
  for (const a of SPECIAL_ACCOUNTS) assert.equal(nodes.get('acct-sp-' + a.label)?.value, a.total);
  assert.equal(nodes.get('request-demand')?.value, GENERAL_REQUEST.demand);
  assert.equal(nodes.get('request-investment')?.value, GENERAL_REQUEST.investment);
  assert.equal(nodes.get('sec-general|財務省|財務本省||080|国債費')?.value, 36_638_618_509_000);
  const recovery = graph.nodes.filter(n => n.col === 'section' && n.organization === '東日本大震災復興');
  assert.equal(total(recovery.map(n => n.value)), 709_794_281_000);
  assert.equal(recovery.find(n => n.sectionCode === '187')?.value, 225_610_000);
  assert.equal(recovery.find(n => n.sectionCode === '438')?.value, 279_480_000);
  assert.equal(recovery.find(n => n.sectionCode === '005')?.value, 51_829_000);

  const input = new Map<string, number>(), output = new Map<string, number>();
  const connected = new Set<string>();
  for (const e of edges) {
    assert.ok(Number.isSafeInteger(e.value) && e.value > 0);
    assert.ok(UNIFIED_COLUMNS.indexOf(nodes.get(e.source)!.col) < UNIFIED_COLUMNS.indexOf(nodes.get(e.target)!.col));
    assert.ok(!e.source.startsWith('request-'), '所管別の要望・投資枠を事業へ按分しない');
    if (e.isScaled) assert.ok(e.rawValue! > e.value);
    if (e.source !== 'np-outside' && nodes.get(e.target)?.kind === 'rs') connected.add(e.target);
    input.set(e.target, (input.get(e.target) ?? 0) + e.value);
    output.set(e.source, (output.get(e.source) ?? 0) + e.value);
  }
  assert.equal(edges.filter(e => e.isScaled).length, metadata.counts.scaledEdges);
  assert.ok(connected.size > 3900);
  for (const n of graph.nodes) {
    if (n.col === 'ministry' || n.col === 'organization' || n.kind === 'rs') assert.equal(input.get(n.id), n.value, n.id);
    if (n.col === 'account') assert.equal(output.get(n.id), n.requestTotal?.itemized ?? n.value);
    if (n.col === 'koumoku' || n.col === 'organization' || n.id.startsWith('sec-')) assert.equal(output.get(n.id), n.value, n.id);
  }
  assert.equal(metadata.totals.rsProgram, total(projects.map(p => p.amountYen)));
  assert.equal(metadata.totals.rsProgram, metadata.totals.rsLinked + metadata.totals.outside);
  assert.equal(nodes.get('project-budget-1586')?.value, 1_251_230_487_000);
  assert.ok(edges.some(e => e.target === 'project-budget-1586' && e.isScaled));
  const view = toViewGraph(graph);
  const initial = applyFilter(view, UNIFIED_FILTER_DEFAULT);
  assert.equal(initial.nodes.filter(n => n.type === 'account').length, 13);
  const columns = collapseColumns(initial, ['account', 'ministry', 'section', 'program']);
  const display = applyTopN(columns, DEFAULT_UNIFIED_TOP_N, {});
  assert.equal(display.nodes.find(n => n.id === 'acct-general')?.value, GENERAL_REQUEST.total);
  assert.equal(display.nodes.find(n => n.id === 'min-防災庁')?.value, 638 * oku);
  assert.ok(columns.links.some(e => e.target === 'project-budget-1586' && e.inferred === 'request-scale'));
  const filtered = applyFilter(view, { ...UNIFIED_FILTER_DEFAULT, ministries: ['防衛省'] });
  assert.equal(filtered.nodes.find(n => n.id === 'acct-general')?.value, 88_432 * oku);
  const byAgency = toRsMinistryGraph(view);
  assert.equal(byAgency.nodes.find(n => n.id === 'total-rs')?.value, metadata.totals.rsProgram);
  for (const includeCollapsedAccounts of [false, true]) {
    const filtered = applyFilter(byAgency, { ...UNIFIED_FILTER_DEFAULT, includeCollapsedAccounts });
    assert.equal(filtered.nodes.filter(n => n.details.column === 'award').length, 34);
    const court = filtered.nodes.find(n => n.details.award?.ministry === '最高裁判所');
    assert.ok(court && !filtered.links.some(l => l.target === court.id), 'RSにない裁判所を別の府省庁につながない');
  }
});

test('予算書と要求書で番号の違う項・目は、上流と名称が両方の年度で一意な場合に限り引き継ぐ', () => {
  const common = { accountType: 'special', ministry: '厚生労働省', organization: '年金',
    subAccount: '基礎年金勘定', sectionName: '基礎年金給付費' } as const;
  const prev = { id: 'prev', details: { ...common, column: 'section', sectionCode: '01' } as const };
  const next = { id: 'next', details: { ...common, column: 'section', sectionCode: '010', sectionName: '基礎年金　給付費' } as const };
  const other = { id: 'other', details: { ...next.details, subAccount: '厚生年金勘定' } };
  assert.equal(matchBudgetLine('prev', [prev], [other, next]), 'next');
  assert.equal(matchBudgetLine('next', [next, other], [prev]), 'prev');
  assert.equal(matchBudgetLine('prev', [prev], [other]), null);
  assert.equal(matchBudgetLine('prev', [prev], [next, { ...next, id: 'dup' }]), null);
  assert.equal(matchBudgetLine('prev', [prev, { ...prev, id: 'dup' }], [next]), null);
  assert.equal(matchBudgetLine('prev', [prev], [{ ...next, details: { ...next.details, organization: '労働保険' } }]), null);
  const moku = { id: 'm1', details: { ...prev.details, column: 'koumoku', subItemCode: '21', subItemName: '基礎年金給付費' } as const };
  const moku2 = { id: 'm2', details: { ...moku.details, sectionCode: '010' } };
  assert.equal(matchBudgetLine('m1', [prev, moku], [next, moku2]), 'm2');
  assert.equal(matchBudgetLine('m1', [moku], [{ ...moku2, details: { ...moku2.details, subItemName: '異なる目' } }]), null);
  assert.equal(matchBudgetLine('m1', [moku], [{ ...moku2, details: { ...moku2.details, subItemCode: '' } }]), null);
});
