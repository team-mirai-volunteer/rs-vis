import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import robots from '../app/robots';
import { POST } from '../app/api/mcp/route';
import { MCP_TOOLS } from '../app/lib/ai/mcp-tools';
import { dataFileExists } from '../app/lib/api/data-file';

test('OAI-SearchBot は公開データの検索だけを追加で許可し、通常のクローラーの制限を保つ', () => {
  const { rules } = robots();
  assert.ok(Array.isArray(rules));
  const search = rules.find(r => r.userAgent === 'OAI-SearchBot');
  const fallback = rules.find(r => r.userAgent === '*');
  const user = rules.find(r => Array.isArray(r.userAgent) && r.userAgent.includes('ChatGPT-User'));
  assert.deepEqual(fallback?.disallow, ['/data/*.json', '/api/']);
  assert.equal(fallback?.allow, '/');
  assert.deepEqual(search?.disallow, fallback?.disallow);
  assert.deepEqual(search?.allow, [
    '/api/stats?', '/api/search/projects?', '/api/search/recipients?', '/api/search/spending?',
    '/api/project-budget-history/', '/api/project-details/', '/api/subcontracts/',
    '/api/recipients/', '/api/budget-request-links/',
  ]);
  assert.equal(user?.allow, '/');
  assert.deepEqual(user?.disallow, ['/data/*.json']);
});

// カタログの定義だけでなく、実際の Streamable HTTP 応答でクライアントに届く情報を確認する。
async function rpc(method: string, params: Record<string, unknown> = {}) {
  const response = await POST(new Request('http://localhost/api/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-11-25',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }));
  assert.equal(response.status, 200);
  const body = await response.text();
  const data = response.headers.get('content-type')?.includes('text/event-stream')
    ? body.match(/^data: *(.*)$/m)?.[1] : body;
  assert.ok(data, 'JSON-RPC の応答がない');
  const reply = JSON.parse(data);
  assert.equal(reply.id, 1);
  assert.equal(reply.error, undefined);
  return reply.result;
}

test('MCP はツールの読み取り専用属性を返し、チャット限定の操作を指示しない', async () => {
  const init = await rpc('initialize', {
    protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'rs-vis-test', version: '1' },
  });
  assert.match(init.instructions, /"year":"2025"/);
  assert.match(init.instructions, /amountThousandYen は千円単位/);
  const { tools } = await rpc('tools/list');
  assert.equal(tools.length, MCP_TOOLS.length);
  assert.doesNotMatch(JSON.stringify([init.instructions, tools]), /submit_result|navigate_page|現在表示中の年度/);
  for (const tool of tools) {
    assert.equal(tool.annotations.readOnlyHint, true, tool.name);
    assert.equal(tool.annotations.destructiveHint, false, tool.name);
    assert.equal(tool.annotations.openWorldHint, false, tool.name);
  }
});

test('MCP の事業要求額は事業の合計。科目の照合年版と翌年度も明示する', async () => {
  const result = await rpc('tools/call', { name: 'get_budget_request', arguments: { pid: '5516' } });
  assert.ok(!result.isError);
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.projectRequest?.amountYen, 297_977_000);
  assert.equal(payload.projectRequest.requestedFY, 2027);
  assert.equal(payload.rsNextRequestFY, payload.sheetYear + 1);
  assert.match(payload.notes.join(' '), /目全体/);
});

test('MCP の租税特別措置は指定した適用年度を使い、未対応の年度を最新版に置き換えない', async () => {
  const search = (year?: string) => rpc('tools/call', {
    name: 'search_tax_expenditures', arguments: { q: '研究開発', year },
  });
  for (const year of ['2022', '2023', '2024', undefined]) {
    const result = await search(year);
    assert.ok(!result.isError);
    assert.equal(JSON.parse(result.content[0].text).year, year ?? '2024');
  }
  assert.equal((await search('2025')).isError, true);
});

test('MCP で事業を検索し、結果を使って絞り込める', {
  skip: !dataFileExists('project-quality-scores-2025.json') || !dataFileExists('sankey-svg-2025-graph.json'),
}, async () => {
  const search = await rpc('tools/call', { name: 'search_projects', arguments: { year: '2025', q: '花粉' } });
  assert.ok(!search.isError);
  const { items } = JSON.parse(search.content[0].text);
  assert.ok(items.length > 0);
  const result = await rpc('tools/call', {
    name: 'run_sankey_query',
    arguments: { year: '2025', query: { filter: { projectIds: [items[0].pid] } } },
  });
  assert.ok(!result.isError);
  assert.doesNotMatch(result.content[0].text, /submit_result|navigate_page/);
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.appliedQuery.year, '2025');
  assert.equal(payload.summary.projects.count, 1);
});

test('MCP で法人番号のない支出先も検索結果の key から詳細を取得できる', {
  skip: !dataFileExists('recipient-index-2025.json'),
}, async () => {
  const search = await rpc('tools/call', { name: 'search_recipients', arguments: { year: '2025', q: '協議会' } });
  assert.ok(!search.isError);
  const { items } = JSON.parse(search.content[0].text);
  const row = items.find((item: { corporateNumber: string | null }) => !item.corporateNumber);
  assert.ok(row?.key);
  const detail = await rpc('tools/call', { name: 'get_recipient_detail', arguments: { year: '2025', key: row.key } });
  assert.ok(!detail.isError);
  const recipient = JSON.parse(detail.content[0].text);
  assert.equal(recipient.key, row.key);
  assert.equal(recipient.name, row.name);
});

test('MCP は未対応の年版指定と外側・内側の年版の矛盾を拒否する', async () => {
  const inputs = {
    search_funds: { q: '基金' }, get_fund: { key: '1' }, get_vendor: { q: '大学' },
    get_budget_request: { pid: '1' }, search_budget_requests: { q: '教育' },
    estimate_tax_burden: { income: 5000000 }, get_project_budget_history: { pid: '1' },
    compare_years: { baseYear: '2024', compareYear: '2025' },
    run_sankey_query: { query: { year: '2025' } },
  };
  for (const [name, args] of Object.entries(inputs)) {
    const result = await rpc('tools/call', { name, arguments: { ...args, year: '2026' } });
    assert.equal(result.isError, true, name);
  }
  const result = await rpc('tools/call', {
    name: 'compare_years', arguments: { ...inputs.compare_years, query: { year: '2025' } },
  });
  assert.equal(result.isError, true);
});

test('配布スキルとAPI仕様の条件例をそのまま MCP に渡せる', {
  skip: !dataFileExists('sankey-svg-2025-graph.json') || !dataFileExists('sankey-svg-2026-graph.json'),
}, async () => {
  for (const file of ['skills/rs-vis-data/SKILL.md', 'docs/api-guide.md']) {
    const sample = readFileSync(file, 'utf8').match(/```json\r?\n([^`]*"query"[^`]*)```/);
    assert.ok(sample, file);
    const args = JSON.parse(sample[1]);
    const response = await rpc('tools/call', { name: 'run_sankey_query', arguments: args });
    assert.ok(!response.isError, response.content[0].text.slice(0, 120));
    const { appliedQuery, summary } = JSON.parse(response.content[0].text);
    assert.equal(appliedQuery.year, args.year);
    assert.ok(summary.projects.count > 0, file);
    if (args.query.filter.budget) {
      assert.equal(summary.projects.budgetTotal, 0);
      assert.equal(summary.projects.budgetMissingCount, 0);
    }
  }
});

test('支出先の全半角が年版で変わっても通常検索は直接支出と再委託を同じ基準で数える', async () => {
  for (const [year, direct, any] of [['2024', 56, 106], ['2025', 69, 122], ['2026', 140, 220]] as const) {
    for (const query of ['NTTデータ', 'ＮＴＴデータ', 'ntt ﾃﾞｰﾀ']) {
      for (const includeSubcontract of [false, true]) {
        const reply = await rpc('tools/call', {
          name: 'run_sankey_query',
          arguments: { year, query: { filter: { recipientName: { query, includeSubcontract } } } },
        });
        assert.ok(!reply.isError);
        const { summary } = JSON.parse(reply.content[0].text);
        assert.equal(summary.projects.count, includeSubcontract ? any : direct, `${year} ${query}${includeSubcontract ? ' 再委託込み' : ''}`);
      }
    }
  }
});
