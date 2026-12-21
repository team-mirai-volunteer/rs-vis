/** 財務省の原表とサンキー図の両方を照合した年度・基準だけを公開する。 */
export const INSURANCE_PERIODS = {
  '2024-settlement': '2024年度 決算',
  '2023-settlement': '2023年度 決算',
  '2026-initial': '2026年度 当初予算',
  '2025-initial': '2025年度 当初予算',
  '2024-initial': '2024年度 当初予算',
  '2023-initial': '2023年度 当初予算',
} as const;
export const INSURANCE_ACCOUNTS = { pension: '年金', labor: '労働保険' } as const;
export type InsurancePeriod = keyof typeof INSURANCE_PERIODS;
export type InsuranceAccount = keyof typeof INSURANCE_ACCOUNTS;
export type InsuranceSelection = { period: InsurancePeriod; account: InsuranceAccount };

export function insuranceQuery({ period, account }: InsuranceSelection) {
  return new URLSearchParams({ view: 'insurance', period, account }).toString();
}

export function isInsurancePeriod(value: unknown): value is InsurancePeriod {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(INSURANCE_PERIODS, value);
}

export interface InsuranceLine {
  sub: string;
  item: string;
  amount: number;
}

export interface InsuranceBreakdown {
  /** 図の「保険収入」に含まれる歳入の目。項名も残して受入元を区別する。 */
  insurance: (InsuranceLine & { category: string })[];
  benefits: InsuranceLine[];
  transfers: { from: string; to: string; amount: number }[];
  accounts: {
    name: string;
    income: number;
    spending: number;
    /** 上の給付と勘定間繰入を除いた歳出。largest はそのうち最大の目。 */
    other: number;
    largest?: { item: string; amount: number };
  }[];
}
export type InsuranceDataset = Record<InsurancePeriod, {
  url: string;
  sha256: string;
} & Record<InsuranceAccount, InsuranceBreakdown>>;

export function insuranceNodeId(account: InsuranceAccount) {
  return `revenue-acct-sp-${INSURANCE_ACCOUNTS[account]}|insurance|保険収入`;
}

export function amountTotal(rows: { amount: number }[]) {
  return rows.reduce((sum, row) => sum + row.amount, 0);
}
