/**
 * MCP サーバーのツールカタログと、チャットと共通のツール実行（executeToolCall）の検証。
 * サーバー実装（ローダ）は使わず、ChatToolExecutor のスタブで引数検証と委譲先だけを確かめる。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUDGET_HISTORY_TOOL_NAME, MCP_TOOLS, MCP_INSTRUCTIONS, STATS_TOOL_NAME, resolveToolYear } from '../app/lib/ai/mcp-tools';
import { shapeProjectIndicators } from '../app/lib/ai/tool-shaping';
import type { ProjectIndicator } from '../types/project-indicators';
import { DATA_TOOL_NAMES, TOOLS, executeToolCall, type ChatToolExecutor } from '../app/lib/ai/chat-core';

function stubExecutor(): { executor: ChatToolExecutor; calls: string[] } {
  const calls: string[] = [];
  const record = (name: string) => (...args: unknown[]) => { calls.push(`${name}:${JSON.stringify(args)}`); return { ok: name }; };
  const executor: ChatToolExecutor = {
    getMinistryNames: () => [],
    executeQuery: (input, year) => {
      calls.push(`executeQuery:${JSON.stringify([input, year])}`);
      return { result: { query: { year } as never, summary: { projects: { count: 2 } } as never } } as never;
    },
    searchProjects: record('searchProjects'),
    searchRecipients: record('searchRecipients'),
    searchSpending: record('searchSpending'),
    getProjectDetail: record('getProjectDetail'),
    getProjectIndicators: record('getProjectIndicators'),
    getQualityScores: record('getQualityScores'),
    getRecipientDetail: record('getRecipientDetail'),
    getSubcontractChain: record('getSubcontractChain'),
    getHighlights: record('getHighlights'),
    compareYears: record('compareYears'),
    getProjectRecipients: record('getProjectRecipients'),
    searchFunds: record('searchFunds'),
    getFund: record('getFund'),
    searchRsPolicies: record('searchRsPolicies'),
    getRsPolicy: record('getRsPolicy'),
    getVendor: record('getVendor'),
    getBudgetRequest: record('getBudgetRequest'),
    searchBudgetRequests: record('searchBudgetRequests'),
    searchTaxExpenditures: record('searchTaxExpenditures'),
    estimateTaxBurden: record('estimateTaxBurden'),
  };
  return { executor, calls };
}

test('MCP は集計・予算推移を追加し、固有の適用年度と RS のシート年度を区別する', () => {
  const names = MCP_TOOLS.map(t => t.name);
  assert.deepEqual(names, [...DATA_TOOL_NAMES, STATS_TOOL_NAME, BUDGET_HISTORY_TOOL_NAME]);
  assert.ok(!names.includes('submit_result'));
  assert.equal(names.length, TOOLS.length - 2 + 2, 'submit_result と navigate_page は MCP に出さない');
  assert.ok(!names.includes('navigate_page'));
  for (const tool of MCP_TOOLS) {
    const props = tool.inputSchema.properties as Record<string, { enum?: string[] }>;
    if (tool.name === BUDGET_HISTORY_TOOL_NAME) {
      assert.equal(tool.usesSheetYear, false);
      assert.deepEqual(Object.keys(props), ['pid']);
      assert.deepEqual(tool.inputSchema.required, ['pid']);
      assert.match(tool.description, /補正予算・前年度からの繰越し/);
      continue;
    }
    if (tool.name === 'search_tax_expenditures') {
      assert.equal(tool.usesSheetYear, false);
      assert.deepEqual(props.year.enum, ['2022', '2023', '2024']);
      continue;
    }
    if (['search_funds', 'get_fund', 'get_vendor', 'get_budget_request', 'search_budget_requests', 'estimate_tax_burden', 'compare_years'].includes(tool.name)) {
      assert.equal(tool.usesSheetYear, false);
      assert.ok(!('year' in props), tool.name);
      assert.equal(tool.inputSchema.additionalProperties, false);
      if (tool.name === 'compare_years') {
        assert.ok(!('year' in (props.query as { properties: object }).properties));
        assert.deepEqual(tool.inputSchema.required, ['baseYear', 'compareYear']);
      }
      continue;
    }
    assert.equal(tool.usesSheetYear, true);
    assert.deepEqual(props.year.enum, ['2024', '2025', '2026'], `${tool.name} に year が無い`);
    assert.ok(tool.description.length > 0);
  }
  // 元の定義を書き換えていない（チャット側には year が増えない）
  const original = TOOLS.find(t => t.function.name === 'search_projects')!;
  assert.ok(!('year' in (original.function.parameters.properties as Record<string, unknown>)));
});

test('MCP の絞り込みで矛盾する年版を黙って採用しない', async () => {
  const { executor, calls } = stubExecutor();
  const { payload } = await executeToolCall('run_sankey_query', { year: '2024', query: { year: '2026' } }, executor, '2024', 'mcp');
  assert.match((payload as { error: string }).error, /query\.year/);
  assert.deepEqual(calls, []);
});

test('単独で4,000字を超える指標の文章だけを短縮し、次の指標と年度別の値を保つ', () => {
  const text = '"\\\n𠮷'.repeat(1500);
  const item: ProjectIndicator = {
    no: '301', kind: 'アウトカム', period: '1.短期', goalType: '定量的', goal: text, indicator: '指標', unit: '件',
    direction: '', source: text, qualitativeResult: text, target: { 2024: '1' }, actual: { 2024: '0' }, rate: {},
  };
  const next = { ...item, no: '302', source: '', goal: '', qualitativeResult: '' };
  const data = { indicators: [item, next] };
  const first = shapeProjectIndicators('2026', '11', data, 0);
  assert.ok(JSON.stringify(first).length <= 4000);
  assert.ok('indicators' in first);
  assert.equal(first.nextOffset, 1);
  const short = first.indicators[0];
  assert.ok(short?.truncated);
  for (const value of [short.goal, short.source, short.qualitativeResult]) {
    assert.ok(value.endsWith('…') && text.startsWith(value.slice(0, -1)));
    assert.doesNotMatch(value, /[\uD800-\uDFFF]/u);
  }
  assert.equal(short.indicator, '指標');
  assert.deepEqual(short.actual, item.actual);
  assert.deepEqual(short.rate, {});
  assert.equal(item.goal, text);
  const second = shapeProjectIndicators('2026', '11', data, 1);
  assert.ok('indicators' in second);
  assert.deepEqual(second.indicators, [next]);
  const excess = shapeProjectIndicators('2026', '11', { indicators: [{ ...item, actual: { 2024: text } }, next] }, 0);
  assert.ok(JSON.stringify(excess).length <= 4000);
  assert.ok('nextOffset' in excess);
  assert.equal(excess.code, 'INDICATOR_TOO_LARGE');
  assert.equal(excess.nextOffset, 1);
});

test('国民負担の保険会計へ移動する期間の例は、年度込みで指定可能な値を使う', () => {
  const navigate = TOOLS.find(t => t.function.name === 'navigate_page')!;
  const props = navigate.function.parameters.properties as {
    params: { properties: { period: { enum: string[]; description: string } } };
  };
  const period = props.params.properties.period;
  for (const value of ['2024-settlement', '2026-initial']) {
    assert.ok(period.enum.includes(value) && period.description.includes(value));
  }
});

test('成果指標をシート年度・事業IDで取得し、不正なIDと開始位置を拒否する', async () => {
  const name = 'get_project_indicators';
  assert.deepEqual(MCP_TOOLS.find(t => t.name === name)?.inputSchema.required, ['pid']);
  const { executor, calls } = stubExecutor();
  await executeToolCall(name, { pid: ' 1503 ' }, executor, '2025');
  await executeToolCall(name, { pid: '7', offset: 4 }, executor, '2026');
  for (const args of [{}, { pid: 'abc' }, { pid: '123456789' }, { pid: '7', offset: -1 }, { pid: '7', offset: 1.5 }]) {
    const { payload } = await executeToolCall(name, args, executor, '2025');
    assert.ok(payload && typeof payload === 'object' && 'error' in payload);
  }
  assert.deepEqual(calls, ['getProjectIndicators:["2025","1503",0]', 'getProjectIndicators:["2026","7",4]']);
});

test('成果指標はアウトカムを先に返し、年度別のゼロや欠測を保って全件たどれる', () => {
  const item: ProjectIndicator = {
    no: '101', kind: 'アクティビティ', period: '', goalType: '', goal: '', indicator: '', unit: '件',
    direction: '', source: '', qualitativeResult: 'あ'.repeat(2100), target: { 2024: '1' }, actual: { 2024: '0' }, rate: {},
  };
  const outcome = { ...item, kind: 'アウトカム', no: '301', period: '1.短期' };
  const data = { indicators: [item, outcome] };
  const first = shapeProjectIndicators('2025', '7', data, 0);
  assert.deepEqual(first, { pid: '7', sheetYear: 2025, offset: 0, total: 2, nextOffset: 1, indicators: [outcome] });
  const last = shapeProjectIndicators('2025', '7', data, 1);
  assert.ok('indicators' in last);
  assert.deepEqual(last.indicators, [item]);
  assert.equal(last.nextOffset, null);
  assert.equal(data.indicators[0], item);
  assert.equal(shapeProjectIndicators('2025', '7', undefined, 0).code, 'DATA_NOT_AVAILABLE');
});

test('instructions にデータの約束事（1円単位・その他・シート年度・AI評価・出典）が入っている', () => {
  for (const must of ['1 円単位', 'その他の支出先', 'シート年度', '公式評価ではありません', '出典']) {
    assert.ok(MCP_INSTRUCTIONS.includes(must), `instructions に「${must}」が無い`);
  }
});

test('resolveToolYear: 省略は既定年度、対応年度はそのまま、それ以外はエラー', () => {
  assert.deepEqual(resolveToolYear({}), { year: '2024' });
  assert.deepEqual(resolveToolYear({ year: '' }), { year: '2024' });
  assert.deepEqual(resolveToolYear({ year: '2025' }), { year: '2025' });
  assert.ok('error' in resolveToolYear({ year: '2023' }));
  assert.ok('error' in resolveToolYear({ year: 2025 }));
});

test('executeToolCall: 必須引数の検証と委譲先', async () => {
  const { executor, calls } = stubExecutor();
  assert.deepEqual((await executeToolCall('search_projects', {}, executor, '2025')).payload, { error: 'q（検索キーワード）を指定してください' });
  assert.deepEqual((await executeToolCall('search_spending', { q: 'a' }, executor, '2025')).payload, { error: 'search_spending の q は2文字以上で指定してください' });
  assert.deepEqual((await executeToolCall('get_project_detail', { pid: ' ' }, executor, '2025')).payload, { error: 'pid（事業ID）を指定してください' });
  assert.ok('error' in ((await executeToolCall('compare_years', { baseYear: '2023', compareYear: '2025' }, executor, '2025')).payload as object));
  assert.deepEqual((await executeToolCall('no_such_tool', {}, executor, '2025')).payload, { error: '未知のツールです: no_such_tool' });
  assert.equal(calls.length, 0, '検証で弾いたときは実行層を呼ばない');

  await executeToolCall('search_projects', { q: ' 子育て ', scope: 'details' }, executor, '2025');
  await executeToolCall('get_subcontract_chain', { pid: '6498' }, executor, '2024');
  await executeToolCall('compare_years', { baseYear: '2024', compareYear: '2025' }, executor, '2025');
  assert.deepEqual(calls, [
    'searchProjects:["2025","子育て","details"]',
    'getSubcontractChain:["2024","6498"]',
    'compareYears:[null,"2024","2025"]',
  ]);
});

test('executeToolCall: 段階 C のツール（支出先・基金・事業者・概算要求）の引数検証と委譲先', async () => {
  const { executor, calls } = stubExecutor();
  assert.ok('error' in ((await executeToolCall('get_project_recipients', {}, executor, '2025')).payload as object));
  assert.ok('error' in ((await executeToolCall('search_funds', {}, executor, '2025')).payload as object), 'q も pid も無ければエラー');
  assert.ok('error' in ((await executeToolCall('get_fund', { key: '' }, executor, '2025')).payload as object));
  assert.ok('error' in ((await executeToolCall('get_vendor', {}, executor, '2025')).payload as object), 'q も key も無ければエラー');
  assert.ok('error' in ((await executeToolCall('get_budget_request', {}, executor, '2025')).payload as object));
  assert.equal(calls.length, 0);

  await executeToolCall('get_project_recipients', { pid: ' 6498 ' }, executor, '2025');
  await executeToolCall('search_funds', { pid: '100' }, executor, '2025');
  await executeToolCall('search_funds', { q: '蓄電池' }, executor, '2025');
  await executeToolCall('get_fund', { key: 'lineage-1' }, executor, '2025');
  await executeToolCall('get_vendor', { q: 'NTT' }, executor, '2025');
  await executeToolCall('get_vendor', { key: '1010001000001' }, executor, '2025');
  await executeToolCall('get_budget_request', { pid: '1' }, executor, '2025');
  assert.deepEqual(calls, [
    'getProjectRecipients:["2025","6498"]',
    'searchFunds:["","100"]',
    'searchFunds:["蓄電池",null]',
    'getFund:["lineage-1"]',
    'getVendor:["NTT",null]',
    'getVendor:["","1010001000001"]',
    'getBudgetRequest:["1"]',
  ]);
  // MCP のカタログにも載る（submit_result 以外）
  for (const name of ['get_project_recipients', 'search_funds', 'get_fund', 'get_vendor', 'get_budget_request']) {
    assert.ok(MCP_TOOLS.some(t => t.name === name), `${name} が MCP カタログに無い`);
  }
});

test('executeToolCall: 政策体系のツールの引数検証と委譲先', async () => {
  const { executor, calls } = stubExecutor();
  assert.ok('error' in ((await executeToolCall('search_rs_policies', {}, executor, '2025')).payload as object), 'q も ministry も無ければエラー');
  assert.ok('error' in ((await executeToolCall('get_rs_policy', { policyId: ' ' }, executor, '2025')).payload as object));
  assert.equal(calls.length, 0);
  await executeToolCall('search_rs_policies', { q: ' 子育て ' }, executor, '2025');
  await executeToolCall('search_rs_policies', { ministry: '厚生労働省' }, executor, '2024');
  await executeToolCall('get_rs_policy', { policyId: 'abc' }, executor, '2025');
  assert.deepEqual(calls, [
    'searchRsPolicies:["2025","子育て",""]',
    'searchRsPolicies:["2024","","厚生労働省"]',
    'getRsPolicy:["2025","abc"]',
  ]);
  for (const name of ['search_rs_policies', 'get_rs_policy']) {
    assert.ok(MCP_TOOLS.some(t => t.name === name), `${name} が MCP カタログに無い`);
  }
});

test('executeToolCall: run_sankey_query は 1 件以上マッチしたとき result（確定候補）を返す', async () => {
  const { executor, calls } = stubExecutor();
  const r = await executeToolCall('run_sankey_query', { query: { projectNameRegex: '子育て' } }, executor, '2025');
  assert.ok(r.result, 'result が無い');
  assert.equal(calls[0], 'executeQuery:[{"projectNameRegex":"子育て"},"2025"]');
  const payload = r.payload as { hint: string };
  assert.ok(payload.hint.includes('submit_result'));
});
