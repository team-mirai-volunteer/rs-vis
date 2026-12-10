import test from 'node:test';
import assert from 'node:assert/strict';
import { searchProjects } from '../app/lib/search/project-search';
import { buildExcerpt } from '../app/lib/search/excerpt';
import type { QualityScoreItem } from '../app/lib/api/quality-scores-loader';
import type { ProjectDetailsData } from '../types/project-details';

const item = (pid: string, name: string, budgetAmount: number) =>
  ({ pid, name, budgetAmount, spendTotal: 0 }) as unknown as QualityScoreItem;

const details = {
  '1': { overview: '農林水産省共通申請サービス（ｅＭＡＦＦ）の運用・保守を行う。' },
  '2': { purpose: 'eMAFF 地図と連携する。' },
  '3': { purpose: '関係ない事業。' },
} as unknown as ProjectDetailsData;

const items = [item('1', '共通申請サービス', 10), item('2', '地理情報システム', 20), item('3', 'eMAFF 推進', 5)];

test('details scope finds projects by content, ignoring width and case, with an excerpt', () => {
  const { items: hits } = searchProjects(items, 'EMAFF', { limit: 10, offset: 0, sortBy: 'budget', scope: 'details', projectDetails: details });
  assert.deepEqual(hits.map(h => [h.item.pid, h.matchedIn]), [['2', 'details'], ['1', 'details'], ['3', 'name']]);
  assert.match(hits[1].excerpt ?? '', /ｅＭＡＦＦ/);
  assert.equal(hits[2].excerpt, undefined);
});

test('name scope does not look at content', () => {
  const { items: hits } = searchProjects(items, 'emaff', { limit: 10, offset: 0, sortBy: 'budget', scope: 'name', projectDetails: details });
  assert.deepEqual(hits.map(h => h.item.pid), ['3']);
});

test('buildExcerpt centers on the match and marks cut ends', () => {
  const text = `${'あ'.repeat(50)}ｅＭＡＦＦ${'い'.repeat(50)}`;
  const ex = buildExcerpt(text, 'emaff', 10);
  assert.equal(ex, `…${'あ'.repeat(10)}ｅＭＡＦＦ${'い'.repeat(10)}…`);
});

test('detailsOnly drops name matches and counts only content matches', () => {
  const { totalHits, items: hits } = searchProjects(items, 'emaff', { limit: 10, offset: 0, sortBy: 'budget', scope: 'details', projectDetails: details, detailsOnly: true });
  assert.equal(totalHits, 2);
  assert.deepEqual(hits.map(h => h.item.pid), ['2', '1']);
});

test('short alphanumeric terms match content only at word boundaries', () => {
  const d = {
    '1': { purpose: 'FIT制度とITER計画、Habitatへの拠出。' },
    '2': { overview: '中小企業のIT化を支援する。' },
    '3': { overview: 'IT 人材を育てる。' },
  } as unknown as ProjectDetailsData;
  const its = [item('1', '再エネ', 30), item('2', '中小企業', 20), item('3', '人材', 10)];
  const { items: hits } = searchProjects(its, 'it', { limit: 10, offset: 0, sortBy: 'budget', scope: 'details', projectDetails: d });
  assert.deepEqual(hits.map(h => h.item.pid), ['2', '3']);
  assert.match(hits[0].excerpt ?? '', /IT化/);
  // 4 文字以上は従来どおり部分一致
  const { items: long } = searchProjects(its, 'iter', { limit: 10, offset: 0, sortBy: 'budget', scope: 'details', projectDetails: d });
  assert.deepEqual(long.map(h => h.item.pid), ['1']);
});
