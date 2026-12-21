import test from 'node:test';
import assert from 'node:assert/strict';
import { applySankeyQueryToUnifiedFilter, clearAiFilter } from '../client/lib/unified-ai-filter';
import { UNIFIED_FILTER_DEFAULT } from '../types/unified-budget-view';
import type { ResolvedSankeyQuery } from '../types/sankey-query';
import { parseFilter } from '../app/lib/unified-budget/filter-url';
import { sankeyUrlForQuery } from '../client/lib/ai/result-links';
import { parseAmountToYen } from '../app/lib/format/yen';

const query = (filter: Partial<ResolvedSankeyQuery['filter']>): ResolvedSankeyQuery => ({
  year: '2025',
  filter: { projectName: null, recipientName: null, ministries: [], budget: { min: null, max: null }, spending: { min: null, max: null },
    accountCategories: [], subcontract: { hasRedelegation: false, minDepth: null }, projectIds: [],
    scores: { overall: { min: null, max: null }, design: { min: null, max: null }, evidence: { min: null, max: null }, transparency: { min: null, max: null }, proportionality: { min: null, max: null }, necessity: { min: null, max: null } }, yearsRunning: { min: null, max: null }, outcomeIndicators: null, ...filter },
  view: {} as ResolvedSankeyQuery['view'],
});

test('AI query maps to unified filter fields with 億-text amounts and a readable summary', () => {
  const current = { ...UNIFIED_FILTER_DEFAULT, nameQuery: '手動の条件', showNonRs: false };
  const { filter, summary } = applySankeyQueryToUnifiedFilter(current, query({
    projectName: { query: '再エネ|再生可能', regex: true }, ministries: ['環境省', '経済産業省'],
    budget: { min: 100e8, max: null }, recipientName: { query: 'NTT', includeSubcontract: true },
    subcontract: { hasRedelegation: true, minDepth: 3 }, accountCategories: ['general'],
  }));
  assert.equal(filter.projectQuery, '再エネ|再生可能'); assert.equal(filter.projectRegex, true);
  assert.deepEqual(filter.ministries, ['環境省', '経済産業省']);
  assert.equal(filter.budgetMin, '100億'); assert.equal(filter.budgetMax, '');
  assert.equal(filter.recipientQuery, 'NTT'); assert.equal(filter.recipientIncludeSub, true);
  assert.equal(filter.subcontract, 'has'); assert.equal(filter.subcontractMinDepth, 3);
  assert.deepEqual(filter.accountTypes, ['general']);
  // Manual, non-AI fields survive.
  assert.equal(filter.nameQuery, '手動の条件'); assert.equal(filter.showNonRs, false);
  assert.match(summary, /環境省・経済産業省/); assert.match(summary, /予算 100億〜/); assert.match(summary, /再々委託/);
});

test('fractional amounts, "both" accounts and clearing behave', () => {
  const { filter, summary } = applySankeyQueryToUnifiedFilter(UNIFIED_FILTER_DEFAULT, query({ budget: { min: 2.5e8, max: 1e12 }, accountCategories: ['general', 'both'] }));
  assert.equal(filter.budgetMin, '2.5億'); assert.equal(filter.budgetMax, '10000億');
  assert.deepEqual(filter.accountTypes, []);
  assert.match(summary, /予算 2.5億〜10000億/);
  const cleared = clearAiFilter({ ...filter, nameQuery: 'keep' });
  assert.equal(cleared.budgetMin, ''); assert.equal(cleared.nameQuery, 'keep');
  assert.equal(applySankeyQueryToUnifiedFilter(UNIFIED_FILTER_DEFAULT, query({})).summary, '条件なし');
});

test('AI の図へのリンクは年版・予算現額・支出先の受領額・再委託の深さを正確に復元する', () => {
  const q = query({
    budget: { min: 1, max: 10_000_000_001 },
    spending: { min: 350_000, max: 9_900_001 },
    subcontract: { hasRedelegation: false, minDepth: 3 },
  });
  const params = new URL(sankeyUrlForQuery(q, '2026'), 'http://localhost').searchParams;
  assert.equal(params.get('year'), '2024');
  assert.equal(params.get('b'), 'ministry');
  const filter = parseFilter(params);
  assert.equal(parseAmountToYen(filter.budgetMin), 1);
  assert.equal(parseAmountToYen(filter.budgetMax), 10_000_000_001);
  assert.equal(parseAmountToYen(filter.recipientMin), 350_000);
  assert.equal(parseAmountToYen(filter.recipientMax), 9_900_001);
  assert.equal(filter.spendingMin, '');
  assert.equal(filter.subcontractMinDepth, 3);
  assert.equal(clearAiFilter(filter).recipientMin, '');
});
