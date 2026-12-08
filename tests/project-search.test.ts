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

test('relevance ranks word-aligned, frequent, overview matches above incidental ones', () => {
  const d = {
    big: { currentIssues: '東京都の事例を参考にする。' },             // 単語の途中（東京都）・重みの軽い欄
    kyoto: { overview: '京都府の文化財を保存する。京都の観光と連携。' }, // 概要で 2 回・単語どおり
    once: { purpose: '京都で会議を開く。' },                          // 目的で 1 回・単語どおり
  } as unknown as ProjectDetailsData;
  const its = [item('big', 'A', 1000), item('kyoto', 'B', 1), item('once', 'C', 10)];
  const opts = { limit: 10, offset: 0, scope: 'details' as const, projectDetails: d, detailsOnly: true };
  const byRelevance = searchProjects(its, '京都', { ...opts, sortBy: 'relevance' }).items;
  assert.deepEqual(byRelevance.map(h => h.item.pid), ['kyoto', 'once', 'big']);
  assert.ok((byRelevance[0].score ?? 0) > (byRelevance[2].score ?? 0));
  // 予算順は従来どおり
  assert.deepEqual(searchProjects(its, '京都', { ...opts, sortBy: 'budget' }).items.map(h => h.item.pid), ['big', 'once', 'kyoto']);
});

test('excerpt prefers a word-aligned match over an earlier mid-word one', () => {
  const d = { x: { overview: `東京都の${'あ'.repeat(80)}京都府の取組。` } } as unknown as ProjectDetailsData;
  const [hit] = searchProjects([item('x', 'X', 1)], '京都', { limit: 1, offset: 0, sortBy: 'relevance', scope: 'details', projectDetails: d }).items;
  assert.match(hit.excerpt ?? '', /京都府/);
  assert.doesNotMatch(hit.excerpt ?? '', /東京都/);
});
