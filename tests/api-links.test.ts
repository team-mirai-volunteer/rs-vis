/**
 * API 応答のリンクと案内（Issue #100）。
 * 応答を要約して読む AI が相対パスを組み立て損ねないよう、リンクはリクエスト元の絶対 URL で返し、
 * metadata に /ai の絶対 URL（docs）と版（docsVersion）を入れる。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { absoluteUrl, aiGuideMeta, projectLinks, recipientLinks, sankeyProjectViewLink } from '../app/lib/api/links';
import { buildMetadata, COMMON_NOTES } from '../app/lib/api/api-notes';
import { AI_GUIDE_VERSION } from '../app/lib/product';
import { tryReadDataJson } from '../app/lib/api/data-file';

const ORIGIN = 'https://example.test';
const hasBudgetHistory = tryReadDataJson<unknown>('rs2026-project-budget-history.json') !== null;
const hasQuality = tryReadDataJson<unknown>('project-quality-scores-2025.json') !== null;

test('origin を渡すとリンクは絶対 URL、省略すると従来どおり相対 URL', () => {
  assert.deepEqual(projectLinks(20868, '2025', ORIGIN), {
    detail: `${ORIGIN}/api/project-details/20868?year=2025`,
    subcontracts: `${ORIGIN}/api/subcontracts/20868?year=2025`,
    qualityRecipients: `${ORIGIN}/api/quality-scores/recipients?pid=20868&year=2025`,
    web: `${ORIGIN}/subcontracts/20868?year=2025`,
  });
  assert.equal(projectLinks(20868, '2025').web, '/subcontracts/20868?year=2025');
  assert.equal(recipientLinks('名前|1234', '2025', ORIGIN).recipient, `${ORIGIN}/api/recipients/${encodeURIComponent('名前|1234')}?year=2025`);
  assert.ok(sankeyProjectViewLink('花粉', '2025', ORIGIN).startsWith(`${ORIGIN}/budget-sankey?`));
  assert.equal(absoluteUrl('/a?b=1', ORIGIN), `${ORIGIN}/a?b=1`);
});

test('metadata に案内のありか・版・予算の年度が入り、注記はシートの年と年度を取り違えない書き方', () => {
  assert.deepEqual(aiGuideMeta(ORIGIN), { docs: `${ORIGIN}/ai?v=${AI_GUIDE_VERSION}`, docsVersion: AI_GUIDE_VERSION });
  const meta = buildMetadata('2025', aiGuideMeta(ORIGIN));
  assert.equal(meta.year, 2025);
  assert.equal(meta.fiscalYear, 2024);
  assert.equal(meta.docs, `${ORIGIN}/ai?v=${AI_GUIDE_VERSION}`);
  assert.ok(COMMON_NOTES.some(n => n.includes('year=2025 は2024年度')));
  assert.ok(COMMON_NOTES.some(n => n.includes('null は未確定')));
  assert.ok(!COMMON_NOTES.some(n => n.includes('事業年度YEAR')), '紛らわしい旧注記が残っている');
});

test('予算推移 API：リンク先の案内を返し、最新シートに推移のない ID は空の理由を注記する', { skip: !hasBudgetHistory }, async () => {
  const { GET } = await import('../app/api/project-budget-history/[projectId]/route');
  const call = async (pid: string) =>
    (await GET(new Request(`${ORIGIN}/api/project-budget-history/${pid}`), { params: Promise.resolve({ projectId: pid }) })).json();
  const found = await call('20868');
  assert.ok(found.points.length > 0);
  assert.equal(found.projectName, '花粉の少ない森林への転換促進緊急総合対策');
  assert.equal(found.unit, 'JPY');
  assert.equal(found.hasCarryoverToNextColumn, false);
  assert.match(found.fields.totalBudget, /当初予算＋補正予算＋前年度からの繰越し＋予備費等/);
  assert.match(found.notes.join(' '), /2026年版には翌年度への繰越しの列がない/);
  const point = found.points.find((p: { fiscalYear: number }) => p.fiscalYear === 2024);
  assert.equal(point.initialBudget, null);
  assert.equal(point.supplementaryBudget, 5_634_710_000);
  assert.equal(point.carryoverFromPrevious, 5_996_829_580);
  assert.equal(point.reserveFund, 0);
  assert.equal(point.carryoverToNext, null);
  assert.equal(point.totalBudget, 11_631_539_580);
  assert.equal(point.totalBudget, point.supplementaryBudget + point.carryoverFromPrevious + point.reserveFund);
  assert.deepEqual(Object.keys(found.fields).sort(), Object.keys(point).sort());
  assert.ok(!('projectNames' in found) && !('projects' in found));
  assert.equal(found.docs, `${ORIGIN}/ai?v=${AI_GUIDE_VERSION}`);
  assert.equal(found.sheetYear, 2026);
  assert.ok(!found.notes[0].includes('推移を返せません'));
  const missing = await call('20124');
  assert.deepEqual(missing.points, []);
  assert.match(missing.notes[0], /20124 は2026年版シートに推移の記載がありません/);
  const previous = await call('3352');
  assert.deepEqual(previous.points, []);
  assert.equal(previous.projectName, null);
  assert.ok(previous.previousEdition.projectName);
  assert.ok(!('projectNames' in previous.previousEdition));
  assert.equal(previous.previousEdition.hasCarryoverToNextColumn, true);
  assert.equal(previous.previousEdition.sheetYear, 2025);
  assert.ok(previous.previousEdition.points.length > 0);
  assert.match(previous.notes[0], /previousEdition/);
});

test('検索・詳細・支出先の API は絶対 URL のリンクと docs を返す', { skip: !hasQuality }, async () => {
  const search = await import('../app/api/search/projects/route');
  const res = await (await search.GET(new Request(`${ORIGIN}/api/search/projects?q=${encodeURIComponent('花粉')}&year=2025`))).json();
  assert.equal(res.metadata.docs, `${ORIGIN}/ai?v=${AI_GUIDE_VERSION}`);
  assert.equal(res.metadata.fiscalYear, 2024);
  assert.ok(res.items.length > 0);
  for (const item of res.items) {
    for (const href of Object.values(item.links) as string[]) assert.ok(href.startsWith(`${ORIGIN}/`), href);
  }

  const details = await import('../app/api/project-details/[projectId]/route');
  const d = await (await details.GET(new NextRequest(`${ORIGIN}/api/project-details/20868?year=2025`), { params: Promise.resolve({ projectId: '20868' }) })).json();
  assert.equal(d.metadata.docs, `${ORIGIN}/ai?v=${AI_GUIDE_VERSION}`);
  assert.equal(d.links.web, `${ORIGIN}/subcontracts/20868?year=2025`);
  assert.ok('rsPolicies' in d, '事業詳細に政策体系を残す');

  const sub = await import('../app/api/subcontracts/[projectId]/route');
  const s = await (await sub.GET(new NextRequest(`${ORIGIN}/api/subcontracts/20868?year=2025`), { params: Promise.resolve({ projectId: '20868' }) })).json();
  assert.equal(s.metadata.docs, `${ORIGIN}/ai?v=${AI_GUIDE_VERSION}`);
  assert.equal(s.links.web, `${ORIGIN}/subcontracts/20868?year=2025`);
});

test('/ai の冒頭10行に要点（1円単位・year=2025 は2024年度・/api/stats・null・答え方・対応年度）がある', async () => {
  const { GET } = await import('../app/ai/route');
  const head = (await GET(new Request(`${ORIGIN}/ai`)).text()).split('\n').slice(0, 11).join('\n');
  for (const s of ['1円単位', 'year=2025` は2024年度', 'year=2026` は2025年度', '2024・2025・2026', `${ORIGIN}/api/stats`, 'null は未確定', '出典', '分からないこと']) {
    assert.ok(head.includes(s), s);
  }
});
