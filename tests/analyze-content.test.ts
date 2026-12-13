/**
 * 「自分で分析する」ページ（app/analyze/content.ts）が、実際のルート・データと食い違っていないか。
 * 依頼文の先頭の /ai、案内している MCP の URL、答えの例の数字が、どれも本物とずれると、ページの約束が守れなくなる。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import {
  EXAMPLE_PROJECT_IDS,
  EXAMPLE_SERIES,
  MCP_ENDPOINT,
  PROMPT,
  PROMPT_TEXT,
  PUBLIC_ORIGIN,
  REPORT_HREF,
} from '../app/analyze/content';
import { ATTRIBUTION_SHORT, SOURCES_URL } from '../app/lib/data-sources';
import { MCP_INSTRUCTIONS } from '../app/lib/ai/mcp-tools';
import { GET as aiGuide } from '../app/ai/route';
import sitemap from '../app/sitemap';

test('依頼文は3行で、2行目の書き換える部分を含む', () => {
  const lines = PROMPT_TEXT.split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[1], `${PROMPT.label}${PROMPT.question}`);
});

test('依頼文の先頭の /ai が app/ai/route.ts にある', () => {
  assert.ok(PROMPT.before.startsWith(`${PUBLIC_ORIGIN}/ai `));
  assert.ok(existsSync('app/ai/route.ts'));
});

test('MCP の公開 URL /mcp は /api/mcp に書き換えられる', () => {
  assert.equal(MCP_ENDPOINT, `${PUBLIC_ORIGIN}/mcp`);
  assert.ok(existsSync('app/api/mcp/route.ts'));
  assert.match(readFileSync('next.config.ts', 'utf8'), /source: '\/mcp', destination: '\/api\/mcp'/);
});

test('作例の静的 HTML が置かれている', () => {
  assert.ok(existsSync(`public${REPORT_HREF}/index.html`));
});

test('答えの例の数字は、予算の推移データの合計と一致する', () => {
  const gz = 'public/data/rs2025-project-budget-history.json.gz';
  const json = existsSync('public/data/rs2025-project-budget-history.json')
    ? readFileSync('public/data/rs2025-project-budget-history.json', 'utf8')
    : existsSync(gz) ? gunzipSync(readFileSync(gz)).toString('utf8') : null;
  if (!json) return; // データが無い環境（typecheck だけの CI など）では確かめない
  const { projects } = JSON.parse(json) as { projects: Record<string, { fiscalYear: number; totalBudget: number | null }[]> };
  for (const s of EXAMPLE_SERIES) {
    const sum = EXAMPLE_PROJECT_IDS.reduce((n, pid) => n + (projects[pid]?.find(p => p.fiscalYear === s.fiscalYear)?.totalBudget ?? 0), 0);
    assert.equal(Math.round(sum / 1e6) / 100, s.oku, `${s.fiscalYear}年度`);
  }
});

test('旧 URL /developers は /analyze へ転送される', () => {
  assert.match(readFileSync('next.config.ts', 'utf8'), /source: '\/developers', destination: '\/analyze', permanent: true/);
});

test('/llms.txt は /ai と同じ案内を返す', () => {
  assert.match(readFileSync('app/llms.txt/route.ts', 'utf8'), /export \{ GET \} from '\.\.\/ai\/route'/);
});

test('出典の案内は、短い形「出典：https://rs-vis.team-mir.ai/sources」1本にそろっている', async () => {
  assert.equal(ATTRIBUTION_SHORT, '出典：https://rs-vis.team-mir.ai/sources');
  assert.equal(SOURCES_URL, `${PUBLIC_ORIGIN}/sources`);
  assert.ok(existsSync('app/sources/page.tsx'));
  // /analyze・/ai（/llms.txt も同じ）・MCP の instructions・スキルが同じ文を案内する
  assert.match(readFileSync('app/analyze/page.tsx', 'utf8'), /\{ATTRIBUTION_SHORT\}/);
  const guide = await (await aiGuide(new Request('http://localhost:3000/ai'))).text();
  assert.ok(guide.includes(`「${ATTRIBUTION_SHORT}」`));
  assert.ok(MCP_INSTRUCTIONS.includes(`「${ATTRIBUTION_SHORT}」`));
  assert.ok(readFileSync('skills/rs-vis-data/SKILL.md', 'utf8').includes(`「${ATTRIBUTION_SHORT}」`));
  // 長い出典文を案内している箇所が残っていない
  for (const text of [guide, MCP_INSTRUCTIONS, readFileSync('skills/rs-vis-data/SKILL.md', 'utf8'), readFileSync('app/analyze/page.tsx', 'utf8')]) {
    assert.doesNotMatch(text, /が編集・加工」|による編集・加工」/);
  }
});

test('出典ページ /sources は sitemap とフッターに載っている', () => {
  assert.ok(sitemap().some(entry => entry.url.endsWith('/sources')));
  assert.match(readFileSync('components/legal/LegalLinks.tsx', 'utf8'), /href="\/sources"/);
});
