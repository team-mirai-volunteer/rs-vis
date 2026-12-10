import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPolicyTree, policyDisplayName, policyPath, projectsOfPolicy, type RsPolicyProjectMetric } from '../app/lib/rs-policy';
import { buildRsPolicies } from '../scripts/generate-rs-policies';
import type { RsPoliciesData } from '../types/rs-policies';

const stamp = { url: 'https://rssystem.go.jp/api/policies/', fetchedAt: '2026-12-08T00:00:00Z', sha256: 'x' };
const policy = (id: string, level: number, name: string, upper: string | null) =>
  ({ id, code: null, name, level, upper_id: upper, start_year: null, end_year: null });
// 府省A > 政策A1 > 施策a1・a2、府省A > 関連しないもの > なし、府省B > 政策B1 > 施策b1
const MASTER = [
  policy('A', 1, '府省A', null), policy('A1', 2, '１ 政策A1', 'A'), policy('a1', 3, '１－１ 施策a1', 'A1'), policy('a2', 3, '１－２ 施策a2', 'A1'),
  policy('AX', 2, '府省A いずれの政策・施策にも関連しないもの', 'A'), policy('ax', 3, 'なし', 'AX'),
  policy('B', 1, '府省B', null), policy('B1', 2, '１ 政策B1', 'B'), policy('b1', 3, 'ー', 'B1'),
];
const project = (n: string, ministry: string, ids: string[]) => ({ id: `u${n}`, fiscal_year: 2025, project_number: n.padStart(6, '0'), name: `事業${n}`,
  ministry_name: ministry, policies_for_project: ids.map(policy_id => ({ policy_id, policy_url: null })) });

function fixture(): RsPoliciesData {
  return buildRsPolicies(2025, MASTER, [
    project('1', '府省A', ['a1']),
    project('2', '府省A', ['a1', 'a2']), // 同じ政策の下の2施策
    project('3', '府省A', ['a1', 'b1']), // 他府省の施策にも
    project('4', '府省A', ['ax']),
    project('5', '府省A', []),
  ], 5, { policies: stamp, projects: stamp });
}
const metrics = new Map<string, RsPolicyProjectMetric>([
  ['1', { budget: 100, execution: 100, score: 80 }],
  ['2', { budget: 200, execution: 200, score: 50 }],
  ['3', { budget: 300, execution: 300, score: null }],
  ['4', { budget: 50, execution: 0, score: 70 }],
]);

test('生成: 件数を metadata に出し、施策なしの事業は空配列で残す', () => {
  const data = fixture();
  assert.deepEqual(data.byProject['5'], []);
  assert.equal(data.metadata.counts.withoutPolicy, 1);
  assert.equal(data.metadata.counts.multiPolicy, 2);
  assert.equal(data.metadata.counts.unaffiliated, 1);
  assert.equal(data.metadata.counts.crossMinistry, 1);
  assert.equal(data.nodes.ax.unaffiliated, true);
  assert.equal(data.nodes.AX.unaffiliated, true);
  assert.equal(data.nodes.a1.unaffiliated, undefined);
});

test('生成: マスタに無い施策・施策以外への紐づけ・事業番号の重複・一覧の欠けは止める', () => {
  const build = (projects: ReturnType<typeof project>[], count = projects.length) => () => buildRsPolicies(2025, MASTER, projects, count, { policies: stamp, projects: stamp });
  assert.throws(build([project('1', '府省A', ['zz'])]), /マスタに無い/);
  assert.throws(build([project('1', '府省A', ['A1'])]), /level 3/);
  assert.throws(build([project('1', '府省A', ['a1']), project('1', '府省A', ['a2'])]), /重複/);
  assert.throws(build([project('1', '府省A', ['a1'])], 2), /欠けて/);
});

test('集計: 施策には全額、政策・府省では重複して数えない', () => {
  const rows = new Map(buildPolicyTree(fixture(), metrics).map(r => [r.id, r]));
  assert.equal(rows.get('a1')!.execution, 600); // 1・2・3 の全額
  assert.equal(rows.get('a2')!.execution, 200);
  assert.equal(rows.get('A1')!.execution, 600); // 2 を二重に数えない
  assert.equal(rows.get('A1')!.projectCount, 3);
  assert.equal(rows.get('A')!.projectCount, 4); // 1・2・3・4（5 は施策なし）
  assert.equal(rows.get('B')!.execution, 300); // 他府省の事業 3 は施策の府省（B）に入る
  assert.equal(rows.get('B')!.otherMinistryProjects, 1);
});

test('集計: 他の施策と重なる事業の数・金額', () => {
  const rows = new Map(buildPolicyTree(fixture(), metrics).map(r => [r.id, r]));
  assert.equal(rows.get('a1')!.sharedProjects, 2); // 2（a2 にも）・3（b1 にも）
  assert.equal(rows.get('a1')!.sharedExecution, 500);
  assert.equal(rows.get('A1')!.sharedProjects, 1); // 政策 A1 の外にも属するのは 3 だけ
});

test('集計: AI 総合点は執行額（無ければ予算額）で加重し、未評価は重みから外す', () => {
  const rows = new Map(buildPolicyTree(fixture(), metrics).map(r => [r.id, r]));
  // a1: (80×100 + 50×200) / 300 = 60、評価のある重みは 300/600
  assert.equal(rows.get('a1')!.score, 60);
  assert.equal(rows.get('a1')!.scoreCoverage, 0.5);
  // ax: 執行額 0 なので予算額 50 を重みにする
  assert.equal(rows.get('ax')!.score, 70);
});

test('受け皿は並びの末尾、事業一覧とパンくず、表示名', () => {
  const data = fixture();
  const order = buildPolicyTree(data, metrics).filter(r => r.parentId === 'A').map(r => r.id);
  assert.deepEqual(order, ['A1', 'AX']);
  assert.deepEqual(projectsOfPolicy(data, 'A1', metrics)!.map(p => p.pid), ['3', '2', '1']);
  assert.equal(projectsOfPolicy(data, 'nope', metrics), null);
  assert.deepEqual(policyPath(data, 'a1').map(n => n.id), ['A', 'A1', 'a1']);
  assert.equal(policyDisplayName('ー'), '（施策の区分なし）');
  assert.equal(policyDisplayName('なし', true), '（いずれの施策にも属さない）');
});

test('AI ツールの整形: 検索は金額順・パンくず付き、詳細は配下の事業と他施策の件数', async () => {
  const { shapeRsPolicySearch, shapeRsPolicyDetail, shapeProjectRsPolicies } = await import('../app/lib/ai/tool-shaping-policy');
  const data = fixture();
  const rows = buildPolicyTree(data, metrics);
  const search = shapeRsPolicySearch(rows, '施策a', '');
  assert.deepEqual(search.items.map(i => i.policyId), ['a1', 'a2']);
  assert.equal(search.items[0].path, '府省A › １ 政策A1 › １－１ 施策a1');
  assert.deepEqual(shapeRsPolicySearch(rows, '', '府省B').items.map(i => i.path), ['府省B › １ 政策B1', '府省B › １ 政策B1 › （施策の区分なし）']);
  const row = rows.find(r => r.id === 'a1')!;
  const detail = shapeRsPolicyDetail({ year: 2025, path: policyPath(data, 'a1').map(n => n.name), row, projects: projectsOfPolicy(data, 'a1', metrics)!, notes: [] });
  assert.deepEqual(detail.projects.map(p => [p.pid, p.alsoInOtherPolicies ?? 0]), [['3', 1], ['2', 1], ['1', 0]]);
  assert.deepEqual(shapeProjectRsPolicies([{ policyId: 'ax', path: ['府省A', '府省A いずれの政策・施策にも関連しないもの', 'なし'], url: null, unaffiliated: true }]),
    ['府省A › 府省A いずれの政策・施策にも関連しないもの › （いずれの施策にも属さない）']);
  assert.equal(shapeProjectRsPolicies(null), null);
});
