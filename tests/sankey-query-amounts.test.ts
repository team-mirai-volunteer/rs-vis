import assert from 'node:assert/strict';
import { test } from 'node:test';
import { executeCompareYearsWithGraph, executeQueryWithGraph } from '../app/lib/ai/tool-shaping';
import { loadSankeyGraph } from '../app/lib/api/sankey-graph-loader';
import { loadSubcontracts } from '../app/lib/api/subcontracts-loader';
import { loadRsAmountStatus } from '../app/lib/api/rs-amount-status-loader';
import { browserAmountStatus, sourceAmountStatus, subcontractAmount, subcontractAmountStatus, withSankeyAmountStatus } from '../app/lib/rs-amount-status';
import { createClientToolExecutor } from '../client/lib/ai/client-tool-executor';
import type { GraphData } from '../types/sankey-svg';
import type { SankeyCompareYearsResult } from '../app/lib/sankey-query';

const zero = { min: 0, max: 0 };

test('推移のない事業では当初予算と当初＋補正の年度行なしと全欄空欄を区別する', () => {
  const amounts = browserAmountStatus({
    budget: { '1': 'blank', '2': 'no-row' }, execution: { '1': 'blank', '2': 'no-row' },
  }, {
    sheetYear: 2026, projectNames: { '1': '合計欄なし', '3': '要確認' }, projects: {},
    sourceUrl: '', retrievedAt: '', sourceSha256: '', hasCarryoverToNextColumn: false,
  });
  for (const map of [amounts.initial, amounts.supplementary]) {
    assert.deepEqual(map, { '1': 'blank', '2': 'no-row', '3': 'unverified' });
  }
});

test('2026年版の予算0円は91件。支出先があるのは13件。100億円以上は621件', async () => {
  const { result } = await executeQueryWithGraph(loadSankeyGraph, { filter: { budget: zero } }, '2026');
  assert.equal(result!.summary.projects.count, 91);
  assert.equal(result!.summary.projects.budgetTotal, 0);
  assert.equal(result!.summary.projects.budgetMissingCount, 0);
  const direct = await executeQueryWithGraph(loadSankeyGraph, { filter: { budget: zero, spending: { min: 0 } } }, '2026');
  assert.equal(direct.result!.summary.projects.count, 13);
  const large = await executeQueryWithGraph(loadSankeyGraph, { filter: { budget: { min: 10_000_000_000 } } }, '2026');
  assert.equal(large.result!.summary.projects.count, 621);
});

test('全3年版で委託構造と図の予算記載状態が一致し、原票未照合の0は件数に含めない', () => {
  assert.equal(sourceAmountStatus(0, '11', {}), 'unverified');
  for (const year of ['2024', '2025', '2026'] as const) {
    const status = loadRsAmountStatus(year);
    const index = loadSubcontracts(year)!;
    const budgets = loadSankeyGraph(year).nodes.filter(n => n.type === 'project-budget' && n.projectId != null);
    assert.equal(budgets.length, Object.keys(index).length);
    for (const n of budgets) {
      const item = index[n.projectId!];
      const flags = subcontractAmountStatus(item, status);
      assert.equal(flags.budgetAmountStatus, n.budgetAmountStatus);
      assert.notEqual(flags.budgetAmountStatus, 'unverified');
      assert.notEqual(flags.execAmountStatus, 'unverified');
      if (year === '2026' && n.projectId === 11) {
        assert.deepEqual(flags, { budgetAmountStatus: 'blank', execAmountStatus: 'reported' });
        assert.equal(subcontractAmount({ ...item, ...flags }, 'budget'), null);
        assert.equal(subcontractAmount({ ...item, ...flags }, 'execution'), 246336727);
      }
    }
  }
});

test('予算だけが空欄の事業は単独集計で null、範囲指定時は対象外。全体集計には欠損件数を返す', async () => {
  const projectIds = ['11'];
  const one = await executeQueryWithGraph(loadSankeyGraph, { filter: { projectIds } }, '2026');
  const projects = one.result!.summary.projects;
  assert.equal(projects.count, 1);
  assert.equal(projects.budgetTotal, null);
  assert.equal(projects.top[0].budget, null);
  assert.equal(projects.budgetMissingCount, 1);
  const none = await executeQueryWithGraph(loadSankeyGraph, { filter: { budget: zero, projectIds } }, '2026');
  assert.equal(none.result!.summary.projects.count, 0);
  const all = await executeQueryWithGraph(loadSankeyGraph, {}, '2026');
  assert.equal(all.result!.summary.projects.budgetMissingCount, 487 + 506);
  assert.equal(all.result!.summary.projects.count, 5826);
});

function graph(year: string): GraphData {
  const current = year === '2026';
  const value = current ? 30 : 10;
  return withSankeyAmountStatus({
    metadata: { totalBudget: 0, totalSpending: value, directSpending: value, indirectSpending: 0, ministryCount: 1, projectCount: 1, recipientCount: 1 },
    nodes: [
      { type: 'project-budget', id: 'project-budget-1', projectId: 1, value: 0, name: '事業' },
      { type: 'project-spending', id: 'project-spending-1', projectId: 1, value, name: '事業' },
      { type: 'recipient', id: 'r-1', value, name: '支出先' },
    ],
    edges: [{ source: 'project-spending-1', target: 'r-1', value }],
  }, { budget: { '1': current ? 'blank' : 'reported' }, execution: {} });
}

test('比較で片方だけ予算が未記載なら差額を算出しない。支出の比較は維持する', async () => {
  const result = await executeCompareYearsWithGraph(graph, {}, '2025', '2026') as SankeyCompareYearsResult;
  const diff = result.diff.projects.increased[0];
  assert.equal(diff.budgetBase, 0);
  assert.equal(diff.budgetCompare, null);
  assert.equal(diff.budgetDiff, null);
  assert.equal(diff.budgetDiffRate, null);
  assert.equal(diff.spendingDiff, 20);
});

test('年度比較は各年版の評価・継続年数・成果指標を適用。データを取得できない場合はエラー', async () => {
  const query = { filter: { scores: { overall: { max: 50 } }, yearsRunning: { min: 1 }, outcomeIndicators: 'hasActual' as const } };
  assert.ok('errors' in (await executeCompareYearsWithGraph(graph, query, '2025', '2026') as object));
  const result = await executeCompareYearsWithGraph(graph, query, '2025', '2026', year =>
    new Map([['1', { overall: year === '2025' ? 40 : 70, years: 3, outcome: 1, outcomeActual: 1 }]]),
  ) as SankeyCompareYearsResult;
  assert.equal(result.base.projects.count, 1);
  assert.equal(result.compare.projects.count, 0);
  assert.equal(result.diff.projects.removed[0].projectId, 1);
});

test('ブラウザ内の集計でも成果指標の実績件数を参照し、読込失敗後に再試行できる', async t => {
  let tries = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (++tries === 1) return new Response('{}', { status: 503 });
    return Response.json({ items: { '1': { oi: 1, oa: 1 } } });
  });
  const client = createClientToolExecutor(async y => graph(y));
  const query = { filter: { outcomeIndicators: 'hasActual' as const } };
  await assert.rejects(async () => client.executeQuery(query, '2026'), /評価データ/);
  const retry = await client.executeQuery(query, '2026');
  assert.equal(retry.result!.summary.projects.count, 1);
  assert.equal(tries, 2);
});
