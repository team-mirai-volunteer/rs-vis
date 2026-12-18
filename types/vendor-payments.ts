import type { ContractMethodCode } from '@/app/lib/contract-method';
import type { VendorRow, VendorSignal } from '@/app/lib/vendors';
import type { Vendor, VendorYear } from './vendors';
import type { NpoOrganization, NpoPeriod, NpoReport } from './npo-spending';

export type PaymentRoute = 'direct' | 'onward' | 'unknown';
export type PaymentKind = 'contract' | 'grant' | 'other' | 'unspecified';

/** scripts/vendor_grants.py が出力する年度別の明細。金額は円、行は見出しを除く通番。 */
export interface VendorPaymentFile {
  schemaVersion: 1;
  sheetYear: number;
  paymentsSha256: string;
  edgesSha256: string;
  projects: Record<string, [name: string, ministry: string]>;
  rows: [
    projectId: string, block: string, number: string, recipient: string, corporateKind: string,
    route: PaymentRoute, row: number, method: string, amount: number, purpose: string,
    applicants: number | null, bidRate: number | null, checked: boolean,
  ][];
}

export interface VendorPayment {
  fiscalYear: number;
  projectId: string;
  project: string;
  ministry: string;
  block: string;
  recipient: string;
  route: PaymentRoute;
  row: number;
  method: string;
  kind: PaymentKind;
  amount: number;
  purpose: string;
  checked: boolean;
}

export interface IndexedPayment extends VendorPayment {
  code: ContractMethodCode | null;
  applicants: number | null;
  bidRate: number | null;
}

export interface PaymentSummary {
  vendors: number;
  count: number;
  contracts: number;
  contract: number;
  grants: number;
  grant: number;
  single: number;
  sole: number;
  /** 国から直接に絞った場合だけ。その他・方式未記載も含む。 */
  direct: number | null;
}

export interface VendorResults {
  rows: (VendorRow & { npo: boolean; prefecture?: string; kinds: PaymentKind[] })[];
  page: number;
  ministries: string[];
  summary: PaymentSummary;
  signals: Record<VendorSignal, { count: number; single: number }>;
  beforeSignal: number;
  grantGroups: { contract: boolean; count: number; amount: number }[];
  selected: {
    vendor: Vendor;
    index: number;
    prev?: string;
    next?: string;
    sameName: VendorRow[];
    npo?: NpoOrganization;
    namesakes: { number: string; prefecture: string }[];
    payments: VendorPayment[];
    paymentPage: number;
    /** 選択事業者のみ。件数0の年度は該当明細なし。 */
    annualHistory?: VendorYear[];
    directHistory?: { fiscalYear: number; amount: number | null }[];
  } | null;
  verification?: {
    portal: NpoReport['portal'];
    taxListAsOf: string;
    excluded: NpoPeriod['excluded']['direct'];
  };
}
