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
  DISPLAY_PROMPT_TEXT,
  PUBLIC_ORIGIN,
  REPORT_HREF,
  CAVEATS,
  VERIFIED_MODELS,
  TRY_SERVICES,
  tryUrl,
  buildPromptText,
  AI_GUIDE_URL,
} from '../app/analyze/content';
import { AI_GUIDE_VERSION, ATTRIBUTION_TEXT } from '../app/lib/product';
import { MCP_INSTRUCTIONS } from '../app/lib/ai/mcp-tools';
import { GET as aiGuide } from '../app/ai/route';

test('依頼文は3行で、2行目の書き換える部分を含む', () => {
  const lines = PROMPT_TEXT.split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[1], `${PROMPT.label}${PROMPT.question}`);
});

test('書き換えた質問で依頼文を組み立てる。3行の形は崩れず、空なら例の質問に戻る', () => {
  assert.equal(buildPromptText(), PROMPT_TEXT);
  assert.equal(buildPromptText(PROMPT.question), PROMPT_TEXT);
  const edited = buildPromptText('  防衛費の推移を教えて  ');
  assert.deepEqual(edited.split('\n'), [PROMPT.before, `${PROMPT.label}防衛費の推移を教えて`, PROMPT.after]);
  // 入力欄で改行されても3行のまま
  assert.equal(buildPromptText('防衛費は\r\n  いくら？\n推移も').split('\n')[1], `${PROMPT.label}防衛費は いくら？ 推移も`);
  assert.equal(buildPromptText('   \n '), PROMPT_TEXT);
});

test('「〇〇で試す」は ?q= で依頼文を入れた新しいチャットを開く', () => {
  assert.deepEqual(TRY_SERVICES.map(s => [s.id, s.label, s.url]), [
    ['chatgpt', 'ChatGPT', 'https://chatgpt.com/'],
    ['claude', 'Claude', 'https://claude.ai/new'],
  ]);
  for (const s of TRY_SERVICES) {
    const url = new URL(tryUrl(s, PROMPT_TEXT));
    assert.equal(`${url.origin}${url.pathname}`, s.url, s.id);
    // 3行の依頼文（改行・日本語・/ai の URL）がそのまま戻る
    assert.equal(url.searchParams.get('q'), PROMPT_TEXT, s.id);
  }
});

test('AI に渡す依頼文は /ai を要約せず全文読むよう求め、画面の文はその一言と ?v= を見せない（Issue #99）', () => {
  assert.equal(AI_GUIDE_URL, `${PUBLIC_ORIGIN}/ai`);
  assert.ok(PROMPT.before.startsWith(`${AI_GUIDE_URL} `));
  assert.match(PROMPT.before, /要約せず全文/);
  assert.ok(PROMPT_TEXT.split('\n')[0].includes(AI_GUIDE_URL));
  assert.ok(PROMPT.displayBefore.startsWith(`${AI_GUIDE_URL} `));
  assert.doesNotMatch(DISPLAY_PROMPT_TEXT, /要約|\?v=/);
  assert.doesNotMatch(PROMPT_TEXT, /\?v=/);
  // 1行目以外は同じ
  assert.deepEqual(DISPLAY_PROMPT_TEXT.split('\n').slice(1), PROMPT_TEXT.split('\n').slice(1));
  assert.ok(existsSync('app/ai/route.ts'));
});

test('?v= 付きでも /ai と /llms.txt は同じ内容を返す', async () => {
  const { GET: llms } = await import('../app/llms.txt/route');
  const plain = await (await aiGuide(new Request('https://example.test/ai'))).text();
  for (const [get, path] of [[aiGuide, '/ai'], [llms, '/llms.txt']] as const) {
    const res = await get(new Request(`https://example.test${path}?v=${AI_GUIDE_VERSION}`));
    assert.equal(res.status, 200);
    assert.equal(await res.text(), plain, path);
  }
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

test('出典の案内は、利用規約 第6条4項の条件を満たす1つの形にそろっている', async () => {
  assert.equal(ATTRIBUTION_TEXT, '出典：チームみらい 政府予算ビュー（https://rs-vis.team-mir.ai）行政事業レビュー見える化サイト等を加工');
  // 第6条4項：「チームみらい 政府予算ビュー」・本サービスの URL・元データの公開元・編集・加工した旨
  const terms = readFileSync('app/terms/page.tsx', 'utf8');
  assert.match(terms, /出典として「チームみらい \{PRODUCT_NAME\}」と本サービスの URL、および元データの公開元を明記し、当団体が編集・加工したデータである旨を示す/);
  for (const part of ['チームみらい 政府予算ビュー', PUBLIC_ORIGIN, '行政事業レビュー見える化サイト', '加工']) assert.ok(ATTRIBUTION_TEXT.includes(part), part);
  const page = readFileSync('app/analyze/page.tsx', 'utf8');
  const guide = await (await aiGuide(new Request('http://localhost:3000/ai'))).text();
  const skill = readFileSync('skills/rs-vis-data/SKILL.md', 'utf8');
  assert.match(page, /\{ATTRIBUTION_TEXT\}/);
  assert.ok(guide.includes(`「${ATTRIBUTION_TEXT}」`));
  assert.ok(MCP_INSTRUCTIONS.includes(`「${ATTRIBUTION_TEXT}」`));
  assert.ok(skill.includes(`「${ATTRIBUTION_TEXT}」`));
  // 以前の長い出典文（「…ほか。…が編集・加工」）を案内している箇所が残っていない
  for (const text of [page, guide, MCP_INSTRUCTIONS, skill]) assert.doesNotMatch(text, /が編集・加工|による編集・加工/);
});

test('データの断り書きを持つフッターは、国が作成したものではないことを示す', () => {
  for (const file of ['app/page.tsx', 'app/analyze/page.tsx', 'app/lp/page.tsx']) {
    assert.match(readFileSync(file, 'utf8'), /国が作成したものではありません/, file);
  }
});

test('留保の注記：手順の時点は検証済みのモデルと同じ時点から出し、3か所に置いている', () => {
  assert.ok(CAVEATS.mcpSteps.includes(`${VERIFIED_MODELS.asOf}時点`));
  const page = readFileSync('app/analyze/page.tsx', 'utf8');
  assert.match(page, /\{CAVEATS\.aiAnswer\}/);
  assert.match(page, /caveat=\{CAVEATS\.mcpSteps\}/);
  assert.match(page, /caveat=\{CAVEATS\.agent\}/);
});

test('/ai の冒頭（タイトル直後）で、要約せず全文を読むよう求め、直接取得し直す URL を示す', async () => {
  const guide = await (await aiGuide(new Request('https://example.test/ai'))).text();
  const [title, , first] = guide.split('\n');
  assert.equal(title, '# 政府予算ビュー：AI 向けの案内');
  assert.match(first, /^この案内は要約せずに全文を読んでください。/);
  assert.ok(first.includes('https://example.test/ai') && first.includes('https://example.test/llms.txt'));
});
