/**
 * 「自分で分析する」ページ（app/analyze/content.ts）が、実際のルート・データと食い違っていないか。
 * 依頼文の先頭の /ai、案内している MCP の URL、答えの例の数字が、どれも本物とずれると、ページの約束が守れなくなる。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { buildStats } from '../app/lib/api/stats-loader';
import type { StatsFiscalYearRow } from '../app/lib/stats';
import {
  AGENT_TABS,
  EXAMPLE_SERIES,
  MCP_ENDPOINT,
  PROMPT,
  PROMPT_TEXT,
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
import { MCP_INSTRUCTIONS, MCP_TOOLS } from '../app/lib/ai/mcp-tools';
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

test('AI に渡す依頼文は /ai を読むよう頼むが、全文は求めない（求めるとシェルやブラウザ操作の許可待ちで止まる）。?v= も付けない', () => {
  assert.equal(AI_GUIDE_URL, `${PUBLIC_ORIGIN}/ai`);
  assert.ok(PROMPT.before.startsWith(`${AI_GUIDE_URL} `));
  assert.doesNotMatch(PROMPT_TEXT, /全文|要約せず/);
  assert.ok(PROMPT_TEXT.split('\n')[0].includes(AI_GUIDE_URL));
  assert.doesNotMatch(PROMPT_TEXT, /\?v=/);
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

test('答えの例は終了した事業を含めて年度別APIと同じ年度・金額を表示する', {
  skip: !existsSync('public/data/rs2026-project-budget-history.json.gz'),
}, () => {
  const { rows } = buildStats({ by: 'fiscal_year', year: '2026', q: '花粉', scope: 'name' });
  const expected = (rows as StatsFiscalYearRow[]).map(({ fiscalYear, totalBudget }) => {
    assert.notEqual(totalBudget, null);
    const oku = Math.round(totalBudget! / 1e6) / 100;
    return { fiscalYear, oku, label: `${oku < 10 ? oku.toFixed(1) : Math.round(oku)}億` };
  });
  assert.deepEqual(EXAMPLE_SERIES, expected);
  assert.match(readFileSync('app/analyze/page.tsx', 'utf8'), /2024〜2026年版の行政事業レビューシート/);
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

test('API仕様と配布スキルの一覧が公開ツールと一致し、手元の分析ではスキルを明示する', async () => {
  const skill = readFileSync('skills/rs-vis-data/SKILL.md', 'utf8');
  const guide = readFileSync('docs/api-guide.md', 'utf8');
  const expected = MCP_TOOLS.map(t => t.name).sort();
  const toolNames = (doc: string, section: string, column: number) => doc.split(section)[1].split(/\n\s*\n(?=[^|])/)[0]
    .split('\n').filter(line => line.startsWith('|')).map(line => line.split('|')[column]?.trim().match(/^`(\w+)`$/)?.[1])
    .filter(Boolean).sort();
  assert.deepEqual(toolNames(guide, '### ツール一覧', 1), expected);
  assert.deepEqual(toolNames(skill, '## ツールの使い分け', 2), expected);
  for (const doc of [skill, guide, await (await aiGuide(new Request('https://example.test/ai'))).text()]) {
    for (const key of ['amountThousandYen', '千円', 'overallScore', 'totalScore', 'remainingPids', 'execAmountStatus']) {
      assert.ok(doc.includes(key), key);
    }
  }
  for (const agent of AGENT_TABS) assert.match(agent.code, /skills\/rs-vis-data\/SKILL\.md/);
});
