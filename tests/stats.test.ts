/**
 * 集計 API（/api/stats・MCP の get_stats）の検証。
 * - 各 by の合計が全事業の合計と一致する（事業単位で足しているので取りこぼし・重複が無い）
 * - q の一致は年版ごとに /api/search/projects（searchProjects）と同じ。年度別では各年度に1つの版だけを使う
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aggregateByFiscalYear, aggregateByGroup, parseStatsParams, STATS_BY, sumGroupRows } from '../app/lib/stats';
import { buildStats } from '../app/lib/api/stats-loader';
import { BUDGET_AMOUNT_KEYS } from '../app/lib/project-budget-fields';
import { loadQualityScores, type QualityScoreItem } from '../app/lib/api/quality-scores-loader';
import { loadProjectDetails } from '../app/lib/api/project-details-loader';
import { loadBudgetHistory } from '../app/lib/api/budget-history-loader';
import { LATEST_SHEET_YEAR } from '../app/lib/rs-fiscal-year';
import { SUPPORTED_YEARS } from '../types/rs-year';
import { searchProjects } from '../app/lib/search/project-search';
import { tryReadDataJson } from '../app/lib/api/data-file';
import { MCP_INSTRUCTIONS, MCP_TOOLS, resolveToolYear, STATS_TOOL_NAME } from '../app/lib/ai/mcp-tools';
import { COMMON_NOTES, parseYear } from '../app/lib/api/api-notes';
import type { StatsFiscalYearRow, StatsGroupRow } from '../app/lib/stats';

const hasData = tryReadDataJson<unknown[]>('project-quality-scores-2025.json') !== null;

test('説明文で100件を超えても事業ID一覧に漏れがなく、通常の検索ではページ上限を守る', { skip: !hasData }, async () => {
  const { GET } = await import('../app/api/search/projects/route');
  const search = 'https://example.test/api/search/projects?q=支援&scope=details&only=details&year=2026&limit=101';
  const ids = await (await GET(new Request(search + '&format=ids'))).json();
  const page = await (await GET(new Request(search))).json();
  assert.equal(page.items.length, 100);
  assert.ok(ids.pids.length > 100);
  assert.equal(new Set(ids.pids).size, page.metadata.totalHits);
  assert.equal(ids.pids.length, page.metadata.totalHits);
  assert.ok(page.items.every((row: { pid: string }) => ids.pids.includes(row.pid)));
  assert.equal(ids.items, undefined);
  assert.equal(page.pids, undefined);
});

test('事業検索・集計・MCPの既定年版を揃え、最新実績の指定方法を案内する', async () => {
  const parsed = parseStatsParams({ by: 'ministry' });
  assert.ok('params' in parsed);
  assert.equal(parsed.params.year, '2024');
  assert.equal(parseYear(null), parsed.params.year);
  assert.deepEqual(resolveToolYear({}), { year: parsed.params.year });
  const { GET } = await import('../app/ai/route');
  const guide = await GET(new Request('https://example.test/ai')).text();
  assert.match(guide, /省略すると .*year=2024.*2023年度実績/);
  assert.match(guide, /最新の実績には .*year=2026/);
  assert.match(MCP_INSTRUCTIONS, /最新の実績には year="2026"/);
  const tool = MCP_TOOLS.find(t => t.name === STATS_TOOL_NAME)!;
  for (const text of [guide, COMMON_NOTES.join(' '), MCP_INSTRUCTIONS, tool.description]) {
    assert.match(text, /基礎年金給付/);
    assert.doesNotMatch(text, /約27[%％]|年金の給付などは含みません/);
  }
});

test('基礎年金給付を集計に含む全3年版で、実データと範囲の注記が矛盾しない', { skip: !hasData }, () => {
  for (const year of SUPPORTED_YEARS) {
    const row = loadQualityScores(year).items.find(item => item.pid === '2826')!;
    assert.match(row.name, /基礎年金給付/);
    const res = buildStats({ year, by: 'ministry', q: '基礎年金給付', scope: 'name' });
    assert.equal(res.meta.matchedProjects, 1);
    assert.equal(res.total?.execAmount, row.execAmount);
    assert.match(String(res.meta.coverage), /基礎年金給付/);
    assert.doesNotMatch(JSON.stringify(res.meta), /約27[%％]/);
  }
});

function item(pid: string, ministry: string, policyCategory: string | null, budgetAmount: number, execAmount: number | null): QualityScoreItem {
  return { pid, name: pid, ministry, policyCategory, budgetAmount, execAmount } as QualityScoreItem;
}

test('parseStatsParams: by は必須、year・scope は検証し、省略時は既定値', () => {
  assert.ok('error' in parseStatsParams({}));
  assert.ok('error' in parseStatsParams({ by: 'recipient' }));
  assert.ok('error' in parseStatsParams({ by: 'ministry', year: '2023' }));
  assert.ok('error' in parseStatsParams({ by: 'ministry', scope: 'all' }));
  assert.ok('error' in parseStatsParams({ by: 'ministry', q: 'あ'.repeat(101) }));
  assert.deepEqual(parseStatsParams({ by: 'ministry', year: null, q: null, scope: null }), {
    params: { by: 'ministry', year: '2024', q: '', scope: 'name' },
  });
  assert.deepEqual(parseStatsParams({ by: 'fiscal_year', year: '2025', q: ' 花粉 ', scope: 'details' }), {
    params: { by: 'fiscal_year', year: '2025', q: '花粉', scope: 'details' },
  });
});

test('aggregateByGroup: 府省・分野ごとに足し、予算額の大きい順。未分類と執行額 null を扱う', () => {
  const items = [
    item('1', 'A省', 'defense', 100, 80),
    item('2', 'B省', 'defense', 300, null),
    item('3', 'A省', null, 50, 50),
  ];
  assert.deepEqual(aggregateByGroup(items, 'ministry'), [
    { key: 'B省', label: 'B省', budgetAmount: 300, execAmount: null, projectCount: 1 },
    { key: 'A省', label: 'A省', budgetAmount: 150, execAmount: 130, projectCount: 2 },
  ]);
  const byCategory = aggregateByGroup(items, 'category');
  assert.deepEqual(byCategory.map(r => [r.key, r.budgetAmount, r.projectCount]), [['defense', 400, 2], ['uncategorized', 50, 1]]);
  assert.equal(byCategory[1].label, '未分類');
  assert.notEqual(byCategory[0].label, 'defense', 'id ではなく表示名を返す');
});

test('府省別の集計で予算の未記載と0円を区別し、全件が未記載なら合計も null', () => {
  const missing = { ...item('1', 'A省', null, 0, 200), budgetAmountStatus: 'blank' as const };
  const zero = { ...item('2', 'B省', null, 0, 0), budgetAmountStatus: 'reported' as const };
  const rows = aggregateByGroup([missing, zero], 'ministry');
  assert.deepEqual(rows.map(row => [row.key, row.budgetAmount]), [['B省', 0], ['A省', null]]);
  assert.deepEqual(sumGroupRows(rows), { budgetAmount: 0, execAmount: 200, projectCount: 2 });
  assert.deepEqual(sumGroupRows(rows.slice(1)), { budgetAmount: null, execAmount: 200, projectCount: 1 });
});

test('aggregateByFiscalYear: 年度ごとに足し、値の無い列は null のまま', () => {
  const blank = { supplementaryBudget: null, carryoverFromPrevious: null, reserveFund: null, carryoverToNext: null };
  const history = {
    '1': [
      { ...blank, fiscalYear: 2024, initialBudget: 10, supplementaryBudget: -1, carryoverFromPrevious: 3, reserveFund: 0, carryoverToNext: 1, totalBudget: 12, executedAmount: 11 },
      { ...blank, fiscalYear: 2025, initialBudget: 20, totalBudget: 20, executedAmount: null },
    ],
    '2': [{ ...blank, fiscalYear: 2025, initialBudget: 5, totalBudget: null, executedAmount: null }],
    '3': [{ ...blank, fiscalYear: 2023, initialBudget: 99, totalBudget: 99, executedAmount: 99 }],
  };
  const result = aggregateByFiscalYear([{ sheetYear: 2025, pids: ['1', '2', 'missing'], projects: history }]);
  assert.deepEqual(result.rows, [
    { ...blank, key: '2024', label: '2024年度', fiscalYear: 2024, sheetYear: 2025, initialBudget: 10, supplementaryBudget: -1, carryoverFromPrevious: 3, reserveFund: 0, carryoverToNext: 1, totalBudget: 12, executedAmount: 11, projectCount: 1 },
    { ...blank, key: '2025', label: '2025年度', fiscalYear: 2025, sheetYear: 2025, initialBudget: 25, totalBudget: 20, executedAmount: null, projectCount: 2 },
  ]);
  assert.equal(result.matchedProjects, 3);
  assert.equal(result.projectsWithHistory, 2);
});

test('年度別集計は補正だけの行も含め、翌年度要求額だけの行は含めない', () => {
  const point = { fiscalYear: 2025, initialBudget: null, supplementaryBudget: null, carryoverFromPrevious: null,
    reserveFund: null, totalBudget: null, executedAmount: null, carryoverToNext: null };
  const { rows, projectsWithHistory } = aggregateByFiscalYear([{ sheetYear: 2026, pids: ['1', '2', '3'], projects: {
    '1': [{ ...point, supplementaryBudget: 8 }],
    '2': [{ ...point, supplementaryBudget: -8, carryoverFromPrevious: 5 }],
    '3': [{ ...point, nextYearRequest: 100 }],
  } }]);
  assert.equal(projectsWithHistory, 2);
  assert.equal(rows[0].projectCount, 2);
  assert.equal(rows[0].supplementaryBudget, 0);
  assert.equal(rows[0].carryoverFromPrevious, 5);
  assert.equal(rows[0].totalBudget, null);
  assert.equal(rows[0].carryoverToNext, null);
});

test('年度ごとに採用する版を先に固定し、終了事業を残して改称前後や後年の修正を重複させない', () => {
  const point = (fiscalYear: number, totalBudget: number | null) => ({
    fiscalYear, totalBudget, executedAmount: null, initialBudget: null, supplementaryBudget: null,
    reserveFund: null, carryoverToNext: null, carryoverFromPrevious: null,
  });
  const old = {
    sheetYear: 2025, pids: ['end', 'same', 'renamed', 'same'],
    projects: {
      end: [point(2021, 30), point(2024, 20)],
      same: [point(2024, 10), point(2025, 300)],
      renamed: [point(2024, 5), point(2025, 400)],
    },
  };
  const recent = {
    sheetYear: 2026, pids: ['same', 'new'],
    projects: {
      same: [point(2024, 100), point(2025, 0), point(2026, 11)],
      new: [point(2024, 200), point(2025, null)],
    },
  };
  const res = aggregateByFiscalYear([recent, old]);
  assert.deepEqual(res.rows.map(r => [r.fiscalYear, r.sheetYear, r.projectCount, r.totalBudget]), [
    [2021, 2025, 1, 30], [2024, 2025, 3, 35], [2025, 2026, 1, 0], [2026, 2026, 1, 11],
  ]);
  assert.equal(res.matchedProjects, 4);
  assert.equal(res.projectsWithHistory, 3);
  // その版に検索結果がない年度は別の版から補わず、0円の行も作らない。
  assert.deepEqual(aggregateByFiscalYear([{ ...old, pids: [] }, recent]).rows.map(r => r.fiscalYear), [2025, 2026]);
});

test('MCP に get_stats が by 必須・year 付きで載る', () => {
  const tool = MCP_TOOLS.find(t => t.name === STATS_TOOL_NAME);
  assert.ok(tool);
  const props = tool.inputSchema.properties as Record<string, { enum?: string[] }>;
  assert.deepEqual(props.by.enum, [...STATS_BY]);
  assert.deepEqual(props.year.enum, [...SUPPORTED_YEARS]);
  assert.deepEqual(tool.inputSchema.required, ['by']);
});

const sum = (xs: readonly (number | null | undefined)[]) => xs.reduce<number>((n, x) => n + (x ?? 0), 0);

for (const year of SUPPORTED_YEARS) {
  for (const by of ['ministry', 'category'] as const) {
    test(`by=${by}（year=${year}）: 行の合計が全事業の合計と一致する`, { skip: !hasData }, () => {
      const { items } = loadQualityScores(year);
      const res = buildStats({ by, year, q: '', scope: 'name' });
      const rows = res.rows as StatsGroupRow[];
      assert.equal(sum(rows.map(r => r.budgetAmount)), sum(items.map(i => i.budgetAmount)));
      assert.equal(sum(rows.map(r => r.execAmount)), sum(items.map(i => i.execAmount)));
      assert.equal(sum(rows.map(r => r.projectCount)), items.length);
      assert.deepEqual(res.total, {
        budgetAmount: sum(items.map(i => i.budgetAmount)),
        execAmount: sum(items.map(i => i.execAmount)),
        projectCount: items.length,
      });
      assert.equal(new Set(rows.map(r => r.key)).size, rows.length, 'key が重複している');
      if (by === 'category') assert.ok(rows.length <= 33, '32分類＋未分類に収まる');
      assert.ok(JSON.stringify(res).length < 20_000, '応答は数KBに収まる');
    });
  }
}

test('by=fiscal_year: 全年度の金額が採用した年版の原票と一致し、出典を確認できる', { skip: !hasData }, () => {
  const res = buildStats({ by: 'fiscal_year', year: '2024', q: '', scope: 'name' });
  assert.equal(res.meta.year, LATEST_SHEET_YEAR);
  assert.equal(res.meta.unit, 'JPY');
  const rows = res.rows as StatsFiscalYearRow[];
  assert.deepEqual(rows.map(r => [r.fiscalYear, r.sheetYear]), [
    [2021, 2024], [2022, 2024], [2023, 2024], [2024, 2025], [2025, 2026], [2026, 2026],
  ]);
  const matched = new Set<string>();
  const reported = new Set<string>();
  for (const year of SUPPORTED_YEARS) {
    const { items } = loadQualityScores(year);
    for (const item of items) matched.add(item.pid);
    const { projects, sheetYear, sourceUrl, retrievedAt, sourceSha256, hasCarryoverToNextColumn } = loadBudgetHistory(Number(year));
    const sources = res.meta.sources as { sheetYear: number }[];
    assert.deepEqual(sources.find(s => s.sheetYear === sheetYear), {
      sheetYear, sourceUrl, retrievedAt, sourceSha256, hasCarryoverToNextColumn, matchedProjects: items.length,
    });
    for (const row of rows.filter(r => r.sheetYear === sheetYear)) {
      const points = items.flatMap(({ pid }) => {
        const p = projects[pid]?.find(x => x.fiscalYear === row.fiscalYear);
        if (!p || !BUDGET_AMOUNT_KEYS.some(key => p[key] != null)) return [];
        reported.add(pid);
        return [p];
      });
      assert.equal(row.projectCount, points.length);
      for (const key of BUDGET_AMOUNT_KEYS) {
        const amounts = points.flatMap(p => p[key] == null ? [] : [p[key]]);
        assert.equal(row[key], amounts.length ? sum(amounts) : null, `${row.label} ${key}`);
      }
    }
  }
  assert.equal(res.meta.matchedProjects, matched.size);
  assert.equal(res.meta.projectsWithHistory, reported.size);
  assert.ok(JSON.stringify(res).length < 20_000);
});

test('花粉の年度別RESTは終了事業を含め、年版指定や省略で推移が欠けない', { skip: !hasData }, async () => {
  const { GET } = await import('../app/api/stats/route');
  for (const year of ['', ...SUPPORTED_YEARS]) {
    const url = 'https://example.test/api/stats?by=fiscal_year&q=花粉' + (year ? '&year=' + year : '');
    const res = await GET(new Request(url));
    assert.equal(res.status, 200);
    const { rows, meta } = await res.json();
    assert.equal(meta.matchedProjects, 6);
    assert.equal(meta.projectsWithHistory, 4);
    assert.deepEqual(rows.map((r: StatsFiscalYearRow) => [r.fiscalYear, r.totalBudget, r.projectCount]), [
      [2021, 107_000_000, 1], [2022, 109_000_000, 1], [2023, 105_000_000, 2],
      [2024, 11_711_642_580, 4], [2025, 11_184_511_911, 3], [2026, 5_895_995_000, 3],
    ]);
    assert.equal(rows[5].executedAmount, null);
  }
  const closed = buildStats({ by: 'fiscal_year', year: '2026', q: '花粉発生源対策推進事業', scope: 'name' });
  assert.equal(closed.meta.matchedProjects, 1);
  assert.deepEqual(closed.rows.map(row => row.key), ['2021', '2022', '2023', '2024']);
});

for (const scope of ['name', 'details'] as const) {
  test(`各実績年度の検索結果が事業検索・府省別・分野別・年度別で一致する（scope=${scope}）`, { skip: !hasData }, () => {
    for (const q of ['花粉', '子育て', 'ＤＸ', '']) {
      const series = buildStats({ by: 'fiscal_year', year: '2026', q, scope });
      for (const year of SUPPORTED_YEARS) {
        const { items } = loadQualityScores(year);
        const projectDetails = scope === 'details' ? loadProjectDetails(year) : undefined;
        const totalHits = q ? searchProjects(items, q, { limit: 1, offset: 0, sortBy: 'budget', scope, projectDetails }).totalHits : items.length;
        const sources = series.meta.sources as { sheetYear: number; matchedProjects: number }[];
        assert.equal(sources.find(s => s.sheetYear === Number(year))?.matchedProjects, totalHits);
        const row = (series.rows as StatsFiscalYearRow[]).find(r => r.fiscalYear === Number(year) - 1);
        for (const by of ['ministry', 'category'] as const) {
          const res = buildStats({ by, year, q, scope });
          assert.equal(res.meta.matchedProjects, totalHits);
          assert.equal(res.total!.projectCount, totalHits);
          assert.equal(row?.totalBudget ?? null, res.total!.budgetAmount, `${year} ${q} 予算`);
          assert.equal(row?.executedAmount ?? null, res.total!.execAmount, `${year} ${q} 執行`);
        }
      }
    }
  });
}

test('q に一致する事業が無ければ行は空', { skip: !hasData }, () => {
  const res = buildStats({ by: 'ministry', year: '2025', q: 'zzzz存在しない事業名zzzz', scope: 'name' });
  assert.deepEqual(res.rows, []);
  assert.equal(res.total!.projectCount, 0);
});

test('/ai（/llms.txt も同じ）が府省別・分野別・花粉で絞った年度別の例 URL を載せ、どれも正しいパラメータになっている', async () => {
  const { GET } = await import('../app/ai/route');
  const text = await GET(new Request('https://example.test/ai')).text();
  const urls = [...text.matchAll(/https:\/\/example\.test\/api\/stats\?[^\s)]+/g)].map(m => new URL(m[0]));
  const examples = urls.filter(u => !(u.searchParams.get('by') ?? '').includes('{')); // 書式の行（{ministry|...}）は除く
  const bys = examples.map(u => parseStatsParams(Object.fromEntries(u.searchParams)));
  for (const p of bys) assert.ok('params' in p, JSON.stringify(p));
  const params = bys.flatMap(p => ('params' in p ? [p.params] : []));
  assert.ok(params.some(p => p.by === 'ministry' && !p.q));
  assert.ok(params.some(p => p.by === 'category' && !p.q));
  assert.ok(params.some(p => p.by === 'fiscal_year' && p.q === '花粉'));
  assert.ok(!text.includes('大量に集計したいとき'), '古い見出しが残っている');
});
