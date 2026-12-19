/** RSの出資状況表と通常の基金シートを区別して取り込む。欠損を0/falseで補わない。 */
import type { Fund, FundInspectionFlags, FundInvestments, FundYear } from '@/types/funds';

type Raw = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const number = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null;
const text = (v: unknown): string | null => typeof v === 'string' && v.trim() ? v : null;
const boolean = (v: unknown): boolean | null => typeof v === 'boolean' ? v : null;

export function readFundDisclosure(detail: Raw) {
  const attributes = detail.fund_additional_attributes ?? {};
  const low = detail.inspection_evaluation?.low_used_fund_investigation ?? {};
  const raw = attributes.investments;
  let investments: FundInvestments | null = null;
  if (raw && typeof raw === 'object') {
    const contributions = Array.isArray(raw.accumulated_investments_from_the_government)
      ? raw.accumulated_investments_from_the_government.map((row: Raw) => ({
        amount: number(row?.amount), accountTitleId: text(row?.account_title_id), accountingTypeId: text(row?.accounting_type_id),
      })) : [];
    investments = {
      governmentTotal: contributions.length > 0 && contributions.every((r: { amount: number | null }) => r.amount !== null)
        ? contributions.reduce((s: number, r: { amount: number }) => s + r.amount, 0) : null,
      privateTotal: number(raw.accumulated_investment_from_private_sectors),
      governmentContributions: contributions,
      annualGovernmentAmounts: Array.isArray(raw.annual_investments_from_the_government) ? raw.annual_investments_from_the_government.map(number) : [],
    };
  }
  const inspection: FundInspectionFlags = {
    noRecentResult: boolean(low.has_no_result_recent), ceasedOperations: boolean(low.has_ceased_operations),
    lostPurpose: boolean(low.has_fund_that_lost_purpose), ownershipFarAboveOne: boolean(low.has_exceed_one_significantly),
    unlikelyToBeUsed: boolean(low.has_deemed_unlikely_to_be_used),
  };
  return { sheetType: text(attributes.fund_sheet_type), remark: text(detail.remark), investments, inspection };
}

export function withFundDisclosure(year: FundYear, detail: Raw): FundYear {
  const { sheetType, remark, investments } = readFundDisclosure(detail);
  const disclosure = { sheetType, remark, investments };
  // 出資状況表の未使用の基金欄に入る0を、支出・残高0円と解釈しない。
  const ordinary = disclosure.sheetType === 'investment' ? {
    balance: null, nationalBalance: null, granted: null, income: null, expense: null,
    businessExpense: null, adminExpense: null, adminRate: null, returned: null, divergence: null, ownership: null,
  } : {};
  return { ...year, ...ordinary, ...disclosure };
}

/** 出典上の名称はsheetTitleに残し、名称のない出資状況表は法人名で表示する。 */
export function fundDisclosureName(name: string, owner: string, sheetType: string | null): Pick<Fund, 'name' | 'sheetTitle'> {
  return sheetType === 'investment' && ['無し', 'なし', '', 'ー', '-'].includes(name.trim()) && owner
    ? { name: owner, sheetTitle: name || null } : { name, sheetTitle: null };
}
