import {
  amountTotal, INSURANCE_ACCOUNTS, INSURANCE_PERIODS, insuranceNodeId, isInsurancePeriod,
  type InsuranceDataset, type InsuranceSelection,
} from '@/types/insurance-accounts';
import type { UnifiedViewNode } from '@/types/unified-budget-view';
import data from './insurance-accounts.json';

const sources: InsuranceDataset = data;

export function insuranceSummary(selection: InsuranceSelection) {
  const { period, account } = selection;
  const [year, basis] = period.split('-');
  const source = sources[period];
  const rows = source[account];
  // 「項」保険料収入には健康保険等も含まれる。選ぶのは「目」保険料収入。
  const premiums = rows.insurance.filter(row => row.item === '保険料収入');
  const graphUrl = '/budget-sankey?' + new URLSearchParams({ year, b: basis, sel: insuranceNodeId(account) });
  return {
    ...selection, ...rows, url: source.url, graphUrl,
    periodLabel: INSURANCE_PERIODS[period],
    accountLabel: INSURANCE_ACCOUNTS[account] + '特別会計',
    premiums, premiumTotal: amountTotal(premiums), insuranceTotal: amountTotal(rows.insurance),
    benefitTotal: amountTotal(rows.benefits), transferTotal: amountTotal(rows.transfers),
    income: rows.accounts.reduce((sum, row) => sum + row.income, 0),
    spending: rows.accounts.reduce((sum, row) => sum + row.spending, 0),
    other: rows.accounts.reduce((sum, row) => sum + row.other, 0),
  };
}

export type InsuranceSummary = ReturnType<typeof insuranceSummary>;

/** 別の基準・絞り込み後の部分額に会計全体の内訳を結び付けない。 */
export function insuranceForNode(node: Pick<UnifiedViewNode, 'name' | 'value' | 'details'>, year: number) {
  const d = node.details;
  if (d.accountType !== 'special' || d.aggregated) return null;
  const revenue = d.column === 'revenue' && d.revenueKind === 'insurance' && d.revenueCategory === '保険収入';
  if (!revenue && d.column !== 'account') return null;
  const name = revenue ? d.organization : node.name;
  const account = name === '年金' ? 'pension' : name === '労働保険' ? 'labor' : null;
  const period = year + '-' + d.revenueBasis;
  if (!account || !isInsurancePeriod(period)) return null;
  const summary = insuranceSummary({ period, account });
  const value = revenue ? summary.insuranceTotal : summary.spending;
  const income = revenue ? summary.insuranceTotal : summary.income;
  return node.value === value && d.revenueAmount === income ? summary : null;
}

export function insuranceContext(s: InsuranceSummary) {
  return {
    年度と基準: s.periodLabel, 会計: s.accountLabel, 単位: '円',
    歳入総額: s.income, 図の保険収入: s.insuranceTotal,
    保険料収入: s.premiumTotal,
    保険料収入の内訳: Object.fromEntries(s.premiums.map(r => [r.sub, r.amount])),
    図の保険収入に含む他の項目: s.insurance.filter(r => r.item !== '保険料収入')
      .map(r => [r.sub, r.category, r.item, r.amount]),
    歳出総額: s.spending, 勘定間繰入: s.transferTotal, 主な給付: s.benefitTotal,
    給付の対象: s.benefits.map(r => [r.sub, r.item, r.amount]), その他の歳出: s.other,
    範囲: '保険料収入は原表の目が「保険料収入」の行のみ。勘定間繰入は会計内の移動。主な給付は列挙した目に限る。全国の保険料・給付総額や個人の納付先は示さない。',
    歳入と歳出の差の内訳: s.income !== s.spending ? '未確認' : undefined,
    原表: s.url,
  };
}
