/**
 * 開発者向けページ（app/developers/content.ts）が、実際に公開している MCP ツールと食い違っていないか。
 * ツールを増減したのにページの案内を直し忘れると、存在しないツールを案内したり、使えるツールが載らなかったりする。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { MCP_TOOLS } from '../app/lib/ai/mcp-tools';
import { MCP_ENDPOINT, MCP_TOOL_GUIDE, REPORT_HREF, REST_ENDPOINTS } from '../app/developers/content';

test('ページの MCP ツール案内は MCP_TOOLS と同じ集合', () => {
  const guided = MCP_TOOL_GUIDE.flatMap(g => Object.keys(g.tools)).sort();
  const served = MCP_TOOLS.map(t => t.name).sort();
  assert.deepEqual(guided, served);
});

test('MCP のエンドポイントは app/api/mcp のルート', () => {
  assert.ok(MCP_ENDPOINT.endsWith('/api/mcp'));
  assert.ok(existsSync('app/api/mcp/route.ts'));
});

test('作例の静的 HTML が置かれている', () => {
  assert.ok(existsSync(`public${REPORT_HREF}/index.html`));
});

test('案内している REST API のルートが存在する', () => {
  for (const e of REST_ENDPOINTS) {
    const segments = e.example.split('?')[0].split('/').filter(Boolean);
    // 例の URL の各段を、固定のディレクトリか動的セグメント（[xxx]）に当てていく
    let dir = 'app';
    for (const seg of segments) {
      if (existsSync(`${dir}/${seg}`)) {
        dir = `${dir}/${seg}`;
        continue;
      }
      const dynamic = readdirSync(dir).find(name => name.startsWith('[') && name.endsWith(']'));
      assert.ok(dynamic, `${e.example}: ${dir} に ${seg} も動的セグメントも無い`);
      dir = `${dir}/${dynamic}`;
    }
    assert.ok(existsSync(`${dir}/route.ts`), `${e.example}: ${dir}/route.ts が無い`);
  }
});
