import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GET } from '../app/api/budget-request-links/[pid]/route';
import { serverToolExecutor } from '../app/lib/ai/tool-executor-server';
import { createClientToolExecutor } from '../client/lib/ai/client-tool-executor';
import { loadQualityScores, toQualityScoreProjection } from '../app/lib/api/quality-scores-loader';
import { loadBudgetHistory, projectBudgetHistoryReport } from '../app/lib/api/budget-history-loader';
import { reportedAmount } from '../app/lib/quality-amounts';
import { budgetRequestReport, loadBudgetRequestLinks } from '../app/lib/api/budget-request-links-loader';
import { shapeBudgetRequest } from '../app/lib/ai/tool-shaping-extra';

async function get(pid: string) {
  const response = await GET(new Request('http://localhost/api/budget-request-links/' + pid), { params: Promise.resolve({ pid }) });
  assert.equal(response.status, 200);
  return response.json();
}

test('5516の事業額は2026年版2-1から取得し、照合元2-2の年版と明細表の要求年度を独立して返す', async () => {
  const report = await get('5516');
  assert.equal(report.requestedFY, 2027);
  assert.equal(report.rsNextRequestFY, report.sheetYear + 1);
  const { sourceUrl, sourceSha256, retrievedAt } = loadBudgetHistory(2026);
  assert.deepEqual(report.projectRequest, {
    sheetYear: 2026, fiscalYear: 2026, requestedFY: 2027,
    amountYen: 297_977_000, status: 'reported', sourceUrl, sourceSha256, retrievedAt,
  });
  const item = report.items.find((i: { moku: string }) => i.moku === '地方創生支援委託費');
  assert.equal(item.requestYen, 261_865_000);
  assert.equal(item.previousYen, 573_055_000);
  assert.equal(item.missingRequestRows, 1);
  assert.equal(report.sheetYear, 2026);
  assert.equal(item.rsNextRequestYen, 295_194_000);
  assert.equal(item.rsBudgetYen, null);
});

test('旧対応表の科目別要求額は2026年度分と明示し、表がなくても2027年度の事業合計が残る', () => {
  const data = loadBudgetRequestLinks()!;
  const item = data.byPid['5516'].items.find(i => i.moku === '地方創生支援委託費')!;
  const old = budgetRequestReport('5516', {
    ...data, sheetYear: 2025, byPid: { '5516': {
      coverage: 'linked', items: [{ ...item, rsNextRequestYen: 1_000_000 }], unmatched: [],
    } },
  });
  const ai = shapeBudgetRequest(old);
  assert.equal(ai.sheetYear, 2025);
  assert.equal(ai.rsNextRequestFY, 2026);
  assert.equal(ai.items[0].rsNextRequestYen, 1_000_000);
  assert.equal(ai.items[0].requestYen, 261_865_000);
  assert.equal(ai.projectRequest.amountYen, 297_977_000);
  assert.match(ai.notes.join(' '), /2026年度要求/);
  const missing = budgetRequestReport('5516', null);
  assert.deepEqual(missing.projectRequest, ai.projectRequest);
  assert.equal(missing.coverage, 'unavailable');
  assert.equal(missing.rsNextRequestFY, null);
  assert.deepEqual(missing.items, []);
});

test('サーバーとブラウザのAIでも2-1の事業額と年版を保持し、科目未照合時も要求額を失わない', async t => {
  const client = createClientToolExecutor(async () => { throw new Error('graph not required'); });
  t.mock.method(globalThis, 'fetch', async (url: string) => GET(
    new Request('http://localhost' + url), { params: Promise.resolve({ pid: url.split('/').at(-1)! }) },
  ));
  for (const [pid, amount, status] of [
    ['5516', 297_977_000, 'reported'], ['715', 75_220_560_000, 'reported'], ['5510', 41_815_000, 'reported'],
    ['773', 0, 'reported'], ['97', null, 'blank'], ['4347', null, 'blank'], ['3954', null, 'no-row'],
    ['99999999', null, 'unverified'],
  ] as const) {
    const api = await get(pid);
    const server = await serverToolExecutor.getBudgetRequest(pid) as ReturnType<typeof shapeBudgetRequest>;
    const browser = await client.getBudgetRequest(pid);
    assert.deepEqual(browser, server, pid);
    assert.ok(api.projectRequest, pid);
    assert.equal(api.projectRequest.amountYen, amount, pid);
    assert.equal(api.projectRequest.status, status, pid);
    assert.deepEqual(server.projectRequest, api.projectRequest);
    assert.equal(server.sheetYear, api.sheetYear);
    assert.equal(server.requestedFY, 2027);
    assert.equal(server.rsNextRequestFY, api.sheetYear + 1);
    if (pid === '715' || pid === '5510') assert.equal(api.items.length, 0);
  }
});

test('評価一覧と軽量版は要求額の正額・0円・空欄・年度行なしを区別し、実績の記載状態を混ぜない', () => {
  const counts = { positive: 0, zero: 0, blank: 0, 'no-row': 0 };
  const { items } = loadQualityScores('r2027');
  assert.equal(items.length, 5826);
  for (const item of items) {
    const projection = toQualityScoreProjection(item);
    assert.equal(item.requestAmountStatus, projection.requestAmountStatus);
    const amount = reportedAmount(projection, 'budgetAmount');
    if (amount === null) {
      const status = projection.requestAmountStatus;
      assert.ok(status === 'blank' || status === 'no-row', item.pid);
      counts[status]++;
    } else {
      assert.equal(projection.requestAmountStatus, 'reported');
      counts[amount > 0 ? 'positive' : 'zero']++;
    }
  }
  assert.deepEqual(counts, { positive: 4418, zero: 92, blank: 1266, 'no-row': 50 });
  const history = projectBudgetHistoryReport('4347');
  assert.equal(history.points.some(p => p.fiscalYear === 2026), false);
  assert.ok(!('omittedFiscalYears' in history));
  assert.ok(!('omittedFiscalYears' in projectBudgetHistoryReport('3352').previousEdition!));
});
