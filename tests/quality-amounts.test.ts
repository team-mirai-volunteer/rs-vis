import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NextRequest } from 'next/server';
import { GET as getScores } from '../app/api/quality-scores/route';
import { GET as getOneScore } from '../app/api/quality-scores/[pid]/route';
import { getQualityScore, loadQualityScores, toQualityScoreProjection } from '../app/lib/api/quality-scores-loader';
import { loadPolicyEvaluations } from '../app/lib/api/policy-evaluations-loader';
import { reviewAmountFinding } from '../app/lib/api/review-amount-finding';
import { matchesAmountStatus, reportedAmount, reportedAmounts } from '../app/lib/quality-amounts';
import { formatOverallRank, transparencyNote, formatScoreBudget, formatScoreExecution, formatNetSpending, spendingComparisonNote } from '../client/components/quality/score-format';
import { buildPolicyEvaluations } from '../app/lib/policy-evaluation';
import { computeHighlights } from '../app/lib/highlights';
import { serverToolExecutor } from '../app/lib/ai/tool-executor-server';
import { createClientToolExecutor } from '../client/lib/ai/client-tool-executor';

test('見直し候補の根拠に年版ごとの境界点と事業の実際の点数を示し、同点を含める', () => {
  const sample = loadPolicyEvaluations('2026').get('554')!;
  assert.equal(sample.recommendation, '見直し候補');
  assert.equal(sample.designClarity, 6);
  assert.match(sample.recommendationReason!, /成果設計は6点（基準6点以下）/);
  assert.ok(sample.recommendationReason!.includes(`代替困難性は${sample.necessity}点`));
  assert.match(sample.recommendationReason!, /同点を含め/);
});

test('同点は同順位とし未評価を除く。推奨用の順位帯は維持する', () => {
  const rows = buildPolicyEvaluations([10, 10, 7, 3, 3, null].map((necessity, i) => ({
    pid: String(i), budgetAmount: 0, execAmount: 0, necessity,
  })));
  assert.deepEqual(rows.map(r => r.overallRank?.rank ?? null), [1, 1, 3, 4, 4, null]);
  assert.deepEqual(rows.map(r => r.overallPercentile), [75, 75, 50, 0, 0, null]);
  assert.equal(formatOverallRank(rows[0].overallRank!), '5事業中1位（同点2事業）');
  assert.equal(formatOverallRank(rows[2].overallRank!), '5事業中3位');
  const sample = loadPolicyEvaluations('2025').get('1158')!;
  assert.equal(formatOverallRank(sample.overallRank!), '5,794事業中5,720位（同点19事業）');
  assert.match(sample.recommendationReason!, /点数は総合点に含まれ/);
  assert.equal(sample.recommendation, '見直し候補');
});

test('支出先の両指標なしを0点と未評価に分け、間接経費を別記する', () => {
  for (const [year, zero, missing, matches, scored] of [
    ['2024', 44, 451, 0, 19], ['2025', 32, 630, 1, 11], ['2026', 37, 789, 15, 24],
  ] as const) {
    const policies = loadPolicyEvaluations(year);
    const items = loadQualityScores(year).items.filter(i => i.axisIdentify == null && i.axisPurpose == null);
    assert.equal(items.filter(i => policies.get(i.pid)?.executionTransparency === 0).length, zero);
    assert.equal(items.filter(i => policies.get(i.pid)?.executionTransparency === null).length, missing);
    assert.equal(items.filter(i => i.indirectExpenses === i.execAmount).length, matches);
    assert.equal([...policies.values()].filter(p => p.scoredFindingWithheld).length, scored);
    for (const i of items) {
      const note = transparencyNote(i, policies.get(i.pid)!)!;
      const execution = reportedAmount(i, 'execAmount');
      if (execution === 0) assert.match(note, /執行額が0円のため未評価/);
      else if (execution == null) assert.match(note, /執行額を確認できないため未評価/);
      else assert.match(note, /支出先明細.*0点/);
    }
  }
  const sample = getQualityScore('2026', '425')!;
  assert.equal(reportedAmount(sample, 'spendTotal'), null);
  assert.match(transparencyNote(sample, loadPolicyEvaluations('2026').get('425')!)!, /18,195,000円で、執行額と一致/);
  assert.match(transparencyNote(getQualityScore('2026', '2209')!, loadPolicyEvaluations('2026').get('2209')!)!, /74,000円で、執行額とは400円の差/);
});

test('要求年度の点数と順位は参照年版に一致し、執行実績は要求年度に転記しない', () => {
  const actual = loadPolicyEvaluations('2026');
  for (const year of ['r2026', 'r2027'] as const) {
    const projected = loadPolicyEvaluations(year);
    for (const [pid, p] of projected) {
      assert.equal(p.overallScore, actual.get(pid)?.overallScore, pid);
      assert.deepEqual(p.overallRank, actual.get(pid)?.overallRank, pid);
      assert.equal(p.executionRate, null);
      assert.equal(p.unusedRatio, null);
    }
    const item = getQualityScore(year, '425')!;
    assert.equal(item.execAmount, null);
    assert.match(transparencyNote(item, projected.get('425')!)!, /参照元の実績年度の執行額は18,195,000円/);
  }
});

test('実績の記載状況を原票の合計欄ごとに保持し、金額条件に0補完を使わない', () => {
  for (const [year, zeroBudget, zeroExec, blankBudget, blankExec, missing] of [
    ['2024', 346, 483, 0, 0, 661],
    ['2025', 526, 594, 0, 0, 554],
    ['2026', 91, 99, 487, 527, 506],
  ] as const) {
    const { items } = loadQualityScores(year);
    assert.equal(items.filter(i => reportedAmount(i, 'budgetAmount') === 0).length, zeroBudget);
    assert.equal(items.filter(i => reportedAmount(i, 'execAmount') === 0).length, zeroExec);
    assert.equal(items.filter(i => matchesAmountStatus(i, 'budgetBlank')).length, blankBudget);
    assert.equal(items.filter(i => matchesAmountStatus(i, 'executionBlank')).length, blankExec);
    assert.equal(items.filter(i => matchesAmountStatus(i, 'noRow')).length, missing);
    assert.ok(items.every(i => i.budgetAmountStatus !== 'unverified' && i.execAmountStatus !== 'unverified'));
  }
  const partial = getQualityScore('2026', '160')!;
  assert.equal(formatScoreExecution(partial), '合計欄が空欄');
  assert.deepEqual(reportedAmounts(partial), { budgetAmount: 37789000, execAmount: null });
  assert.equal(formatScoreBudget(getQualityScore('2026', '6104')!), '合計欄が空欄');
  const noRow = loadQualityScores('2026').items.find(i => i.execAmountStatus === 'no-row')!;
  assert.equal(formatScoreExecution(noRow), '年度行なし');
  assert.equal(formatScoreBudget(noRow), '年度行なし');
  assert.equal(formatScoreExecution({ execAmount: 0, execAmountStatus: 'reported' }), '0円');
});

test('支出先合計と実質支出額は、金額が確認できるものだけを0円に含める', () => {
  for (const [year, total, net] of [['2024', 427, 417], ['2025', 183, 184], ['2026', 85, 80]] as const) {
    const { items } = loadQualityScores(year);
    assert.equal(items.filter(i => reportedAmount(i, 'spendTotal') === 0).length, total);
    assert.equal(items.filter(i => reportedAmount(i, 'spendNetTotal') === 0).length, net);
    assert.ok(items.every(i => i.spendTotalStatus !== 'unverified' && i.spendNetTotalStatus !== 'unverified'));
    for (const row of items) {
      const projection = toQualityScoreProjection(row);
      assert.equal(reportedAmount(projection, 'spendTotal'), reportedAmount(row, 'spendTotal'));
      assert.equal(reportedAmount(projection, 'spendNetTotal'), reportedAmount(row, 'spendNetTotal'));
    }
  }
  assert.equal(formatNetSpending(getQualityScore('2026', '160')!), '0円');
});

test('要求額の有無が軽量版にも残り、採点元の実績の記載状況を引き継がない', () => {
  for (const [year, missing, zero] of [['r2026', 1556, 108], ['r2027', 1316, 92]] as const) {
    const items = loadQualityScores(year).items.map(toQualityScoreProjection);
    assert.equal(items.filter(i => matchesAmountStatus(i, 'requestBlank')).length, missing);
    assert.equal(items.filter(i => reportedAmount(i, 'budgetAmount') === 0).length, zero);
    assert.ok(items.every(i => i.budgetAmountStatus === undefined && i.execAmountStatus === undefined && i.execAmount === null));
  }
});

test('取込修正後の執行額に矛盾する所見を保留し、一致する説明と評価点を維持する', () => {
  const changed = loadQualityScores('2026').items.filter(i => i.budgetAmountStatus === 'blank' && (i.execAmount ?? 0) > 0);
  assert.equal(changed.length, 191);
  assert.equal(changed.filter(i => i.amountFindingWithheld).length, 187);
  for (const pid of ['11', '6557', '6561', '20079', '21269', '5546', '20219']) {
    const item = getQualityScore('2026', pid)!;
    assert.equal(item.amountFindingWithheld, true);
    assert.match(item.policyFindings!.proportionality!, /所見は表示を保留/);
    assert.equal(item.policyFindings!.proportionality, getQualityScore('r2027', pid)!.policyFindings!.proportionality);
  }
  assert.equal(loadPolicyEvaluations('2026').get('20190')?.proportionalityScore, 50);
  assert.match(getQualityScore('2026', '5552')!.policyFindings!.proportionality!, /執行4\.51億円/);
  const amended = { ...getQualityScore('2026', '11')!, amountFindingWithheld: undefined,
    policyFindings: { proportionality: '執行2.46億円。対象の数量が未提示' } };
  reviewAmountFinding(amended, 'blank', 'reported');
  assert.equal(amended.amountFindingWithheld, undefined);
  const actualZero = { ...amended, execAmount: 0, policyFindings: { proportionality: '執行0円' } };
  reviewAmountFinding(actualZero, 'reported', 'reported');
  assert.equal(actualZero.amountFindingWithheld, undefined);
});

test('所見の0円・未提示だけを検査し、執行額以外の数量や別の年度と混同しない', () => {
  const original = getQualityScore('2026', '5552')!;
  const withheld = (text: string, execAmount: number | null) => {
    const item = { ...original, budgetAmount: 10_000_000, execAmount, policyFindings: { proportionality: text } };
    reviewAmountFinding(item, 'reported', execAmount === null ? 'no-row' : 'reported');
    return !!item.amountFindingWithheld;
  };
  for (const text of ['予算・執行額がともに０円', '執行ゼロ', '単価換算せず：予算・執行額とも0',
    '執行額未提示', '予算・執行額とも0円表示', '予算0円、執行額は記載あり']) {
    assert.equal(withheld(text, 990_000), true, text);
  }
  assert.equal(withheld('執行額が未提示', 0), true);
  assert.equal(withheld('執行なし', 0), false);
  assert.equal(withheld('予算・執行額なし、執行0円', null), true);
  assert.equal(withheld('執行額が未提示', null), false);
  for (const text of ['執行0.1億円、支援件数が未提示', '執行額と件数の対応不明', '執行額は0円ではない',
    '前年度執行0円', '対象作物数ゼロ', '単価換算せず：分母ゼロ', '執行0件の事業は集計外']) {
    assert.equal(withheld(text, 10_000_000), false, text);
  }
});

test('同じ年度の公表版による金額差を前年欄へ引き継ぎ、判定用の値を変更しない', () => {
  const revision = getQualityScore('2025', '719')!.amountRevision!;
  assert.deepEqual(revision, { fiscalYear: 2024,
    original: { sheetYear: 2025, budget: 500000000, execution: 429298327000 },
    comparison: { sheetYear: 2026, budget: 500000000, execution: 429298000 },
  });
  const next = loadPolicyEvaluations('2026').get('719')!;
  assert.deepEqual(next.priorAmountRevision, revision);
  assert.equal(next.priorExecutionRate, 429298327000 / 500000000);
  assert.equal(getQualityScore('2026', '719')!.amountRevision, undefined);
  assert.equal(getQualityScore('r2027', '719')!.amountRevision, undefined);
  for (const [year, expected] of [['2024', 40], ['2025', 42]] as const) {
    const changes = loadQualityScores(year).items.filter(({ amountRevision: rev }) =>
      rev?.comparison.sheetYear === 2026 && rev.original.execution != null &&
      rev.comparison.execution != null && rev.original.execution !== rev.comparison.execution);
    assert.equal(changes.length, expected);
  }
});

test('予算と執行の差が大きい事業の抽出では、明記された0円だけを比較に使う', () => {
  const missing = getQualityScore('2026', '160')!;
  const zero = { ...missing, pid: 'test-zero', execAmountStatus: 'reported' as const };
  const result = computeHighlights({
    year: '2026', currentGraph: { nodes: [], edges: [] }, qualityItems: [missing, zero],
  });
  assert.deepEqual(result.metrics.execBudgetGap.map(r => [r.pid, r.execAmount, r.gapRatio]), [['test-zero', 0, 1]]);
});

test('直接支出を確認できないときは金額と改善提案を区別し、機械採点の元値を保持する', () => {
  const checks = [
    ['20094', 'no-direct-amount', 22_000_000, 0],
    ['20105', 'no-direct-amount', 2_441_986_000, 0],
    ['20133', 'no-direct-amount', 16_087_060, 0],
    ['20361', 'matches-next-level', 55_440_000, 660_319_000],
    ['20940', 'no-direct-amount', 120_967_000, 0],
    ['21269', 'no-direct-route', 70_400_000, 0],
  ] as const;
  for (const [pid, check, execution, direct] of checks) {
    const row = getQualityScore('2026', pid)!;
    assert.deepEqual([row.execAmount, row.spendNetTotal, row.axisBudget], [execution, direct, 0]);
    assert.equal(row.spendingCheck, check);
    assert.equal(toQualityScoreProjection(row).spendingCheck, check);
    assert.match(spendingComparisonNote(row)!, /比較を保留/);
    assert.equal(loadPolicyEvaluations('2026').get(pid)?.improvementAction, '支出経路確認');
    if (direct === 0) assert.match(formatNetSpending(row), /経路未確認|金額未記載/);
  }
  for (const year of ['2024', '2025', '2026', 'r2026', 'r2027'] as const) {
    const policies = loadPolicyEvaluations(year);
    const rows = loadQualityScores(year).items.filter(i => i.spendingCheck);
    assert.equal(rows.length, year === '2024' ? 66 : year === '2025' ? 71 : 63);
    assert.ok(rows.every(i => policies.get(i.pid)?.improvementAction === '支出経路確認'));
    assert.ok([...policies.values()].some(p => p.improvementAction === '収支是正'));
  }
  assert.equal(getQualityScore('2026', '11')!.spendingCheck, undefined);
  // 収支の軸は0のまま。成果設計7→8による加重総合点の変化だけを反映する。
  const digital = getQualityScore('2026', '20105')!;
  assert.equal(digital.axisBudget, 0);
  assert.equal(digital.axisEffective, 80);
  assert.equal(digital.totalScore, 76.5);
});

test('AIの単一事業と複数事業の照会では、執行が正でも直接支出未記載を0円としない', async t => {
  const row = getQualityScore('2026', '20105')!;
  const score = toQualityScoreProjection(row);
  const client = createClientToolExecutor(async () => { throw new Error('unexpected graph'); });
  t.mock.method(globalThis, 'fetch', async (path: string) => Response.json(
    path.includes('/api/quality-scores/20105') ? { score } : path.includes('pids=') ? { items: [score] } : {}
  ));
  for (const executor of [client, serverToolExecutor]) {
    const detail = await executor.getProjectDetail('2026', '20105');
    const list = await executor.getQualityScores('2026', ['20105']) as { items: unknown[] };
    for (const value of [detail, list.items[0]]) {
      const r = value as Record<string, unknown>;
      assert.deepEqual([r.budgetAmount, r.execAmount, r.spendTotal, r.spendNetTotal, r.spendingCheck],
        [null, 2441986000, row.spendTotal, null, 'no-direct-amount']);
    }
  }
});

test('サイト提供AI・利用者キーのどちらにも未記載を0円として渡さない', async t => {
  const row = getQualityScore('2026', '160')!;
  const score = toQualityScoreProjection(row);
  const client = createClientToolExecutor(async () => { throw new Error('unexpected graph'); });
  t.mock.method(globalThis, 'fetch', async (path: string) => Response.json(
    path.includes('/api/quality-scores/160') ? { score } : path.includes('pids=') ? { items: [score] } : {}
  ));
  for (const executor of [client, serverToolExecutor]) {
    const detail = await executor.getProjectDetail('2026', '160') as { execAmount: number | null; budgetAmount: number };
    assert.equal(detail.execAmount, null);
    assert.equal(detail.budgetAmount, 37789000);
    const list = await executor.getQualityScores('2026', ['160']) as { items: { execAmount: number | null }[] };
    assert.equal(list.items[0].execAmount, null);
  }
});

test('実績年度のAI照会で評価一覧の総合点を同じ事業に付け、指定したIDを順に取得できる', async t => {
  const year = '2026';
  const rows = loadPolicyEvaluations(year);
  const held = [...rows.values()].find(r => r.scoredFindingWithheld)!;
  assert.ok(held);
  const pids = [held.pid, ...[...rows.keys()].filter(pid => pid !== held.pid).slice(0, 8), '99999999'];
  const client = createClientToolExecutor(async () => { throw new Error('unexpected graph'); });
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    const req = new NextRequest(new URL(path, 'http://localhost'));
    if (req.nextUrl.pathname === '/api/quality-scores') return getScores(req);
    if (req.nextUrl.pathname.startsWith('/api/quality-scores/')) {
      return getOneScore(req, { params: Promise.resolve({ pid: req.nextUrl.pathname.split('/').at(-1)! }) });
    }
    return Response.json({});
  });
  for (const executor of [client, serverToolExecutor]) {
    const detail = await executor.getProjectDetail(year, held.pid) as Record<string, unknown>;
    assert.equal(detail.overallScore, held.overallScore);
    assert.equal(detail.scoredFindingWithheld, true);
    const result: string[] = [];
    let next = pids;
    while (next.length) {
      const page = await executor.getQualityScores(year, next) as {
        items: { pid: string; overallScore?: number; totalScore?: number; recommendation?: string; error?: string }[];
        remainingPids?: string[];
      };
      assert.ok(JSON.stringify(page).length <= 4000);
      assert.ok(page.items.length > 0 && page.items.length <= next.length);
      for (const item of page.items) {
        result.push(item.pid);
        const row = rows.get(item.pid);
        if (!row) assert.ok(item.error);
        else {
          assert.equal(item.overallScore, row.overallScore);
          assert.equal(item.recommendation, row.recommendation);
          assert.equal(item.totalScore, getQualityScore(year, item.pid)?.totalScore);
        }
      }
      assert.deepEqual(page.remainingPids ?? [], next.slice(page.items.length));
      next = page.remainingPids ?? [];
    }
    assert.deepEqual(result, pids);
  }
});
