/** scripts/generate_npo_spending.py の公開データ。未確認の団体名・番号は配布しない。 */
export type NpoRoute = 'direct' | 'onward' | 'unknown';
export type NpoKind = 'contract' | 'grant' | 'other' | 'unspecified';
export type NpoExclusion = 'missing' | 'invalid' | 'unmatched' | 'duplicate' | 'identity' | 'period' | 'unreported' | 'amount';

export interface NpoOrganization {
  name: string;
  portalId: string;
  portalName: string;
  prefecture: string;
  /** 名簿上、年度を通して法人の状態を確認できた実績年度。支出の有無とは独立。 */
  activeFiscalYears: number[];
}

export interface NpoPayment {
  /** 5-1 の見出しを除いた CSV レコード番号。金額は円単位。 */
  row: number;
  kind: NpoKind;
  method: string;
  purpose: string;
  amount: number;
}

export interface NpoBlock {
  number: string;
  recipient: string;
  ministry: string;
  projectId: string;
  project: string;
  block: string;
  route: NpoRoute;
  details: NpoPayment[];
}

export interface NpoPeriod {
  fiscalYear: number;
  items: NpoBlock[];
  /** 事業・ブロック・記載名・番号ごとの組数。非公表等の額は足さない。 */
  excluded: Record<NpoRoute, Partial<Record<NpoExclusion, { count: number; amount: number; unreported: number }>>>;
  paymentsSha256: string;
  edgesSha256: string;
}

export interface NpoReport {
  schemaVersion: 1;
  portal: {
    asOf: string;
    retrievedAt: string;
    sha256: string;
    rows: number;
    missing: number;
    invalid: number;
    numbers: number;
    duplicateNumbers: number;
  };
  taxListAsOf: string;
  organizations: Record<string, NpoOrganization>;
  years: NpoPeriod[];
}
