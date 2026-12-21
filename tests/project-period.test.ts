import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { endDescription, hasBothEndEntries, laterStartNote, periodForTool, yearsRunning } from '../app/lib/project-period';

test('開始年度の注記は採点元シートの実績年度から判断する', () => {
  assert.equal(laterStartNote({ startYear: 2025 }, '2026'), null);
  assert.equal(laterStartNote({ startYear: null }, 2026), null);
  assert.match(laterStartNote({ startYear: 2026 }, '2026')!, /2026年度.*2025年度/);
  assert.match(laterStartNote({ startYear: 2027 }, 2026)!, /2027年度.*2025年度/);
});

test('継続年数は開始年度を含む。シート年度と要求年度を取り違えず、開始前を1年扱いしない', () => {
  const future = { startYear: 2027, endYear: 2027, noEndDate: false };
  assert.equal(yearsRunning(future, '2026'), null);
  assert.equal(yearsRunning(future, 'r2026'), null);
  assert.equal(yearsRunning(future, 'r2027'), 1);
  assert.equal(yearsRunning({ startYear: 2021, endYear: 2025 }, 2026), 5);
  assert.equal(yearsRunning({ startYear: 2021, endYear: 2025 }, 2024), 4);
  assert.equal(yearsRunning({ startYear: 2019, noEndDate: true }, '2026'), 8);
  assert.equal(yearsRunning({ startYear: null }, '2026'), null);
  assert.equal(yearsRunning({ startYear: 2026, endYear: 2024 }, '2026'), null);
  assert.equal(yearsRunning({ startYear: 2024 }, undefined), null);
  assert.equal(yearsRunning({ startYear: 2024 }, '2026年度'), null);
});

test('終了欄の併記によって継続年数が変わるときだけ算出を見送る', () => {
  const period = { startYear: 2024, endYear: 2025, noEndDate: true };
  assert.ok(hasBothEndEntries(period));
  assert.equal(yearsRunning(period, 2024), 1);
  assert.equal(yearsRunning(period, 2025), 2);
  assert.equal(yearsRunning(period, 2026), null);
  assert.equal(yearsRunning(period, 'r2027'), null);
  assert.equal(endDescription(period), '終了欄に2025年度と「終了予定なし」を併記');
  assert.equal(endDescription({ noEndDate: true }), '終了予定なし');
  assert.equal(endDescription({ endYear: 2025 }), '終了（予定）年度は2025年度');
  assert.equal(endDescription({}), '終了年度の記載なし');
});

test('AIに渡す期間は終了欄の両方を残し、詳細取得失敗とフラグなしを区別する', () => {
  const period = { startYear: 2024, endYear: 2025, noEndDate: true };
  assert.deepEqual(periodForTool(period), { ...period, endYearNote: '終了欄に2025年度と「終了予定なし」を併記。終了や継続を断定できません。' });
  assert.deepEqual(periodForTool({ endYear: 2025, noEndDate: false }), { startYear: null, endYear: 2025, noEndDate: false });
  assert.deepEqual(periodForTool(undefined), { startYear: null, endYear: null, noEndDate: null });
});
