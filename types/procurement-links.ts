import type { ProcurementMatchTier, ProcurementMatchRule } from '@/app/lib/procurement-match';

/**
 * RS の契約と調達ポータルの落札の照合結果（procurement-links-{シート年度}.json.gz）。
 * 生成: scripts/generate-procurement-links.ts。統合ビューの「落札」列（scripts/generate-unified-budget-graph.ts）が読む。
 */
export interface ProcurementLinkAward {
  id: string;
  /** 調達案件番号（19 桁） */
  caseNo: string;
  name: string;
  /** 落札決定日（YYYY-MM-DD） */
  date: string;
  /** 落札決定日の会計年度 */
  year: number;
  /** 落札価格（円。税抜。小数 2 桁まで） */
  yen: number;
  /** 府省（調達ポータルの府省コードの名前） */
  ministry: string;
  /** 入札方式（調達ポータルの入札方式コードの名前） */
  method: string;
  vendor: string;
  corporateNumber: string;
}

export interface ProcurementLinkMatch {
  projectId: number;
  /** 照合に使った法人番号（RS に記載が無い場合は名寄せの補完で埋めたもの） */
  corporateNumber: string;
  recipientName: string;
  /** RS の契約概要 */
  overview: string;
  /** RS の契約金額（円）。basis が prior-year のときは、つないだ額（税込の落札価格） */
  amount: number;
  /** basis が prior-year のときの、手がかりにした前年度の RS の契約金額（円） */
  priorAmount?: number;
  tier: ProcurementMatchTier;
  rule: ProcurementMatchRule;
  awards: { id: string; amount: number }[];
}

export interface ProcurementLinksFile {
  metadata: {
    sheetYear: number;
    execYear: number;
    /** 照合に使った落札決定年度 */
    awardYears: number[];
    generatedAt: string;
    /** 国から直接出すブロックの、補助金・交付金を除く契約の行数（照合の分母） */
    contracts: number;
    matched: { exact: number; estimated: number };
    /** 名寄せの補完で法人番号を埋めて照合した行 */
    supplementedCorporateNumbers: number;
    /**
     * paid: RS の支払い（執行）と照合した。prior-year: 執行が未公開の年度の落札を、前年度の契約から事業へ仮につないだ
     * （procurement-links-next-{N}.json。すべて推定）
     */
    basis: 'paid' | 'prior-year';
  };
  awards: Record<string, ProcurementLinkAward>;
  matches: ProcurementLinkMatch[];
}
