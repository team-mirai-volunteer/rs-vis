import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fixture from './fixtures/funds/cool-japan-2026.json';
import { fundDisclosureName, readFundDisclosure, withFundDisclosure } from '../app/lib/fund-disclosure';
import { fundSignals } from '../app/lib/funds';
import { FundDisclosure } from '../app/funds/fund-disclosure';
import type { Fund, FundYear } from '../types/funds';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { shapeFund, shapeFundSearch } from '../app/lib/ai/tool-shaping-extra';

const original: FundYear = { sheetYear: 2026, projectId: fixture.id, balance: 0, nationalBalance: null, granted: null,
  income: null, expense: 0, businessExpense: null, adminExpense: null, adminRate: null, returned: null, divergence: null, ownership: null };

test('クールジャパンの出資状況表：1,406億円・107億円と訂正注記を保持し、基金のゼロ支出と区別する', () => {
  const y = withFundDisclosure(original, fixture);
  assert.equal(y.investments?.governmentTotal, 140_600_000_000);
  assert.equal(y.investments?.privateTotal, 10_700_000_000);
  assert.deepEqual(y.investments?.annualGovernmentAmounts, [9_000_000_000, 8_000_000_000, 0]);
  assert.equal(y.remark, fixture.remark);
  assert.match(y.remark!, /誤って1桁多い額/);
  assert.equal(y.balance, null);
  assert.equal(y.expense, null);
  assert.deepEqual(fundDisclosureName(fixture.name, '株式会社海外需要開拓支援機構', y.sheetType!), {
    name: '株式会社海外需要開拓支援機構', sheetTitle: '無し',
  });
  const inspection = readFundDisclosure(fixture).inspection;
  assert.ok(Object.values(inspection).every(v => v === null));
  assert.deepEqual(fundSignals({ years: [y], inspection } as Fund), ['investment', 'inspectionUnreported']);
});

test('点検のtrue・false・未記載を分離し、通常の基金の0円を維持する', () => {
  const detail = { inspection_evaluation: { low_used_fund_investigation: { has_no_result_recent: false, has_ceased_operations: true } } };
  const flags = readFundDisclosure(detail).inspection;
  assert.equal(flags.noRecentResult, false);
  assert.equal(flags.ceasedOperations, true);
  assert.equal(flags.lostPurpose, null);
  const y = withFundDisclosure(original, detail);
  assert.equal(y.balance, 0);
  assert.equal(y.expense, 0);
  assert.equal(y.investments, null);
  assert.deepEqual(fundDisclosureName('無し', '法人', null), { name: '無し', sheetTitle: null });
});

test('政府出資は会計別を合計するが、欠損のある内訳や空配列を0で補完しない', () => {
  const read = (rows: unknown[]) => readFundDisclosure({ fund_additional_attributes: { investments: {
    accumulated_investments_from_the_government: rows, accumulated_investment_from_private_sectors: 0,
  } } }).investments!;
  assert.equal(read([{ amount: 10 }, { amount: 20 }]).governmentTotal, 30);
  assert.equal(read([{ amount: 10 }, { amount: null }]).governmentTotal, null);
  assert.equal(read([]).governmentTotal, null);
  assert.equal(read([{ amount: 0 }]).governmentTotal, 0);
  assert.equal(read([]).privateTotal, 0);
});

test('表示は出資累計と年版を明示し、年度別の訂正と出典リンクを残す', () => {
  const y = withFundDisclosure(original, fixture);
  const html = renderToStaticMarkup(React.createElement(FundDisclosure, { fund: { years: [y] } as Fund }));
  assert.match(html, /政府出資累計/);
  assert.match(html, /民間出資累計/);
  assert.match(html, /2026年版の注記・訂正/);
  assert.match(html, /誤って1桁多い額/);
  assert.ok(html.includes(`https://rssystem.go.jp/api/projects/${fixture.id}/`));
  assert.match(html, /年度間の合算はできません/);
  const unknown = renderToStaticMarkup(React.createElement(FundDisclosure, { fund: { years: [{ ...y, investments: null, remark: null }] } as Fund }));
  assert.match(unknown, /未記載/);
});

test('配布データとAI/MCPにも政府出資累計・訂正・未記載の点検が届く', () => {
  const data = JSON.parse(gunzipSync(readFileSync(new URL('../public/data/funds.json.gz', import.meta.url))).toString('utf8'));
  const fund: Fund = data.funds.find((f: Fund) => f.key === '037671e9-ca3d-4ced-beb8-dbcab57bbbde');
  assert.ok(fund);
  const result = shapeFund(fund);
  assert.equal(result.governmentInvestmentTotal, 140_600_000_000);
  assert.equal(result.privateInvestmentTotal, 10_700_000_000);
  assert.equal(result.balance, null);
  assert.equal(result.expense, null);
  assert.equal(result.inspection.noRecentResult, null);
  assert.match(result.years.at(-1)!.remark!, /誤って1桁多い額/);
  const found = shapeFundSearch(data.funds, '海外需要開拓支援機構', null);
  assert.equal(found.totalHits, 1);
  assert.equal(found.items[0].governmentInvestmentTotal, result.governmentInvestmentTotal);
});
