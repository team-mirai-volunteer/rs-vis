import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { amountChange, budgetYears, compareBudgetYear, comparisonEdition } from '../app/lib/project-budget-comparison';
import { loadBudgetHistory, projectBudgetHistory } from '../app/lib/api/budget-history-loader';
import { comparisonRate, comparisonYen, comparisonYenPair } from '../client/lib/formatBudgetChange';
import { formatScoreBudget } from '../client/components/quality/score-format';
import { loadQualityScores } from '../app/lib/api/quality-scores-loader';
import { RS_SHEET_YEARS } from '../app/lib/rs-fiscal-year';
import type { ProjectBudgetHistoryData, ProjectBudgetHistoryPoint, ProjectBudgetHistoryResponse } from '../types/project-budget-history';

const oku = 100_000_000;
const point = (fiscalYear: number, initialBudget: number | null, executedAmount: number | null, nextYearRequest?: number | null): ProjectBudgetHistoryPoint =>
  ({ fiscalYear, initialBudget, supplementaryBudget: null, carryoverFromPrevious: null, reserveFund: null,
    totalBudget: 999 * oku, executedAmount, carryoverToNext: null, nextYearRequest });
const sheet = (...points: ProjectBudgetHistoryPoint[]): ProjectBudgetHistoryResponse =>
  ({ projectId: 1, projectName: '事業', sheetYear: 2026, hasCarryoverToNextColumn: false, sourceUrl: '', retrievedAt: '', sourceSha256: '', points });

test('全収録事業の予算推移を記録が残る最も新しい1版だけから返す', () => {
  const editions = RS_SHEET_YEARS.map(year => loadBudgetHistory(year));
  const pids = new Set(editions.flatMap(edition => Object.keys(edition.projects)));
  for (const pid of pids) {
    const expected = editions.find(edition => edition.projects[pid]?.length);
    if (!expected) continue;
    const current = projectBudgetHistory(pid);
    assert.equal(current.sheetYear, editions[0].sheetYear, pid);
    if (expected === editions[0]) assert.equal(current.previousEdition, undefined, pid);
    else assert.deepEqual(current.points, [], pid);
    const actual = current.previousEdition ?? current;
    assert.equal(actual.sheetYear, expected.sheetYear, pid);
    assert.equal(actual.projectName, expected.projectNames[pid] ?? null, pid);
    assert.equal(actual.sourceSha256, expected.sourceSha256, pid);
    assert.deepEqual(actual.points, expected.projects[pid], pid);
  }
  const absent = projectBudgetHistory('99999999');
  assert.deepEqual(absent.points, []);
  assert.equal(absent.previousEdition, undefined);
});

test('2024年版だけに残る事業42は2021・2022年度も出典付きで読める', () => {
  const history = projectBudgetHistory('42');
  const edition = comparisonEdition(history, 2023);
  assert.equal(edition.sheetYear, 2024);
  assert.equal(edition.projectId, 42);
  assert.deepEqual(edition.points.slice(0, 2).map(p => [p.fiscalYear, p.totalBudget]),
    [[2021, 1_275_000_000], [2022, 1_073_000_000]]);
  assert.equal(comparisonEdition(history, 2024), history);
});

test('最新版に事業がなく、旧版で同一ID・同一指標の2年分を比較できるときだけ旧版を使う', () => {
  const data = projectBudgetHistory('18');
  assert.deepEqual(data.points, []);
  const edition = comparisonEdition(data, 2024);
  assert.equal(edition.sheetYear, 2025);
  const pair = compareBudgetYear(budgetYears(edition, 2024), 2024).executedAmount;
  assert.deepEqual([pair.before, pair.after], [2801123152, 209192000]);
  assert.equal(comparisonEdition(data, 2025), data);
  assert.equal(comparisonEdition(data), data);
  const previous = { ...sheet(point(2023, 0, null), point(2024, 10, null)), sheetYear: 2025 };
  const current = { ...sheet(), previousEdition: previous };
  assert.equal(comparisonEdition(current, 2024), previous);
  assert.equal(comparisonEdition({ ...current, projectId: 2 }, 2024).sheetYear, 2026);
  assert.equal(comparisonEdition({ ...current, points: [point(2024, null, 5)] }, 2024).sheetYear, 2026);
  previous.points[0] = point(2023, null, 1);
  assert.equal(comparisonEdition(current, 2024), current);
});

test('年版ごとの原票の0円と空欄を区別し、翌年度繰越しを他年度の記載から補完しない', () => {
  const prior = loadBudgetHistory(2025);
  const old = prior.projects['20868'].find(p => p.fiscalYear === 2024)!;
  assert.equal(old.initialBudget, 0);
  assert.equal(old.carryoverToNext, 5_504_931_911);
  const years = budgetYears(projectBudgetHistory('20868'));
  const current = years.find(p => p.fiscalYear === 2024)!;
  assert.equal(current.initialBudget, null);
  assert.equal(current.carryoverToNext, null);
  assert.equal(current.supplementaryBudget, old.supplementaryBudget);
  assert.equal(current.carryoverFromPrevious, old.carryoverFromPrevious);
  assert.equal(current.reserveFund, 0);
  assert.equal(years.find(p => p.fiscalYear === 2025)!.carryoverFromPrevious, old.carryoverToNext);
});

test('2年版の予算現額を内訳の記載額と照合する。執行・翌年度への繰越し・要求は加算しない', () => {
  for (const sheetYear of [2025, 2026]) {
    const data = loadBudgetHistory(sheetYear);
    for (const [pid, points] of Object.entries(data.projects)) {
      assert.ok(data.projectNames[pid]);
      for (const p of points) {
        const parts = [p.initialBudget, p.supplementaryBudget, p.carryoverFromPrevious, p.reserveFund];
        if (p.totalBudget !== null) {
          const sum = parts.reduce<number>((total, part) => part === null ? total : total + part, 0);
          assert.equal(p.totalBudget, sum, `${sheetYear}年版 PID ${pid} ${p.fiscalYear}年度`);
        }
        if (!data.hasCarryoverToNextColumn || p.fiscalYear >= sheetYear) assert.equal(p.carryoverToNext, null);
      }
    }
  }
});

test('100億円 → 130億円は+30億円、+30%。予算現額は混ぜず、執行額は別に比較する', () => {
  const years = budgetYears(sheet(point(2024, 100 * oku, 80 * oku, 150 * oku), point(2025, 130 * oku, 60 * oku, 90 * oku)));
  const result = compareBudgetYear(years, 2025);
  assert.equal(comparisonYen(result.initialBudget.difference!, true), '+30億円');
  assert.equal(comparisonRate(result.initialBudget.rate!), '+30%');
  assert.equal(comparisonYen(result.executedAmount.difference!, true), '-20億円');
  assert.equal(comparisonRate(result.executedAmount.rate!), '-25%');
  assert.deepEqual(result.request, { execution: 80 * oku, request: 150 * oku, difference: 70 * oku });
  assert.equal(compareBudgetYear(years, 2026).request.difference, 30 * oku);
});

test('0円、未記載、執行未確定を区別し、実績と要求の差だけに率を付けない', () => {
  const years = budgetYears(sheet(point(2024, 0, null, 0), point(2025, 12, 0, 0), point(2026, 12, 0, 50)));
  assert.deepEqual(amountChange(0, 12), { difference: 12, rate: null });
  assert.deepEqual(amountChange(0, 0), { difference: 0, rate: null });
  assert.deepEqual(amountChange(12, 0), { difference: -12, rate: -1 });
  assert.deepEqual(amountChange(12, 12), { difference: 0, rate: 0 });
  assert.equal(comparisonRate(0), '0%');
  assert.equal(comparisonYen(0, true), '0円');
  assert.equal(comparisonRate(-1), '-100%');
  for (const invalid of [null, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(amountChange(invalid, 12), { difference: null, rate: null });
    assert.deepEqual(amountChange(12, invalid), { difference: null, rate: null });
  }
  assert.equal(compareBudgetYear(years, 2025).executedAmount.difference, null);
  assert.equal(compareBudgetYear(years, 2025).request.request, 0);
  assert.equal(compareBudgetYear(years, 2026).executedAmount.after, null);
  assert.deepEqual(compareBudgetYear(years, 2027).request, { execution: null, request: 50, difference: null });
});

test('年度の抜けや前年度の欠損があれば比較を省略。古いシートや別年度の値を埋めない', () => {
  assert.deepEqual(budgetYears(sheet()), []);
  const years = budgetYears(sheet(point(2025, 10, 7), point(2023, 8, 5, 12)), 2026);
  assert.deepEqual(years.map(y => y.fiscalYear), [2023, 2024, 2025, 2026]);
  assert.equal(years[1].request, 12);
  assert.equal(years[1].initialBudget, null);
  assert.equal(years[3].request, null);
  const result = compareBudgetYear(years, 2025);
  assert.deepEqual(result.initialBudget, { before: null, after: 10, difference: null, rate: null });
  assert.equal(result.executedAmount.rate, null);
  assert.equal(result.request.difference, null);
  assert.equal(compareBudgetYear(years, 2023).initialBudget.difference, null);
});

test('丸める前に差を取る。ごく小さい変化を0%や全減と表示しない', () => {
  const delta = amountChange(100 * oku, 100 * oku + 1);
  assert.equal(comparisonYen(delta.difference!, true), '+1円');
  assert.equal(comparisonRate(delta.rate!), '0.01%未満の増加');
  assert.equal(comparisonRate(-delta.rate!), '0.01%未満の減少');
  assert.equal(comparisonRate(-0.999999), '99.99%超の減少');
  assert.equal(comparisonRate(0.0001), '+0.01%');
  assert.equal(comparisonYen(-805834, true), '-80.58万円');
});

test('丸めた両端が同じでも、異なる金額は共通の小さな単位で読み取れる', () => {
  assert.deepEqual(comparisonYenPair(100 * oku, 130 * oku), ['100億円', '130億円']);
  assert.deepEqual(comparisonYenPair(null, 0), [null, '0円']);
  assert.deepEqual(comparisonYenPair(100 * oku, 100 * oku), ['100億円', '100億円']);
  assert.deepEqual(comparisonYenPair(2_790_100_431_000, 2_792_731_650_000), ['27,901億円', '27,927.32億円']);
  assert.deepEqual(comparisonYenPair(100 * oku, 100 * oku + 1_000), ['1,000,000万円', '1,000,000.1万円']);
  assert.deepEqual(comparisonYenPair(100 * oku, 100 * oku - 1), ['10,000,000,000円', '9,999,999,999円']);
});

test('2026年版で児童手当の当初予算・執行額の増減と、翌年度要求のずらし方を再現する', () => {
  const data: ProjectBudgetHistoryData = JSON.parse(gunzipSync(readFileSync('public/data/rs2026-project-budget-history.json.gz')).toString());
  const years = budgetYears({ ...data, projectId: 6494, projectName: data.projectNames['6494'], points: data.projects['6494'] });
  const result = compareBudgetYear(years, 2025);
  assert.equal(result.initialBudget.difference, 642_027_974_000);
  assert.equal(comparisonRate(result.initialBudget.rate!), '+42.11%');
  assert.equal(result.executedAmount.difference, 601_025_375_587);
  assert.equal(comparisonRate(result.executedAmount.rate!), '+42.89%');
  assert.equal(result.request.request, 1_454_130_611_000);
  assert.equal(compareBudgetYear(years, 2026).executedAmount.difference, null);
});

test('要求年度の一覧で0円と未記載を分ける。既存の集計用の値はどちらも0', () => {
  const items = loadQualityScores('r2027').items;
  const missing = items.find(i => i.pid === '11')!;
  const zero = items.find(i => i.pid === '773')!;
  assert.equal(missing.budgetAmount, 0);
  assert.equal(zero.budgetAmount, 0);
  assert.equal(formatScoreBudget(missing), '記載なし');
  assert.equal(formatScoreBudget(zero), '0円');
});
