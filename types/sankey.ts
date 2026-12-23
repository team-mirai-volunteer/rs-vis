/**
 * Sankey図データ構造の型定義
 * @nivo/sankeyライブラリで使用
 */

export interface SankeyNode {
  /** Drawing capacity only; value remains the amount used for display and filtering. */
  layoutValue?: number;
  id: string;
  nodeColor?: string;
  name?: string;
  value?: number;
  type?: string;
}

export interface SankeyLink {
  source: string;
  target: string;
  value: number;
  /**
   * 推定の対応を含む帯（統合サンキー）。
   * note / amount+name / reviewed: 予算書の目→RS事業で、項・目の空欄を補足情報などで補った
   * request-scale: 概算要求書の目の金額に収めるため、事業への帯を比例縮小した
   * award-office: 所管と落札案件の関係。支払額の配分には使わない
   * procurement: 支出先→落札で、件名が似ていて RS の金額が落札価格より小さい（複数年契約の当年度払いなど）
   */
  inferred?: 'note' | 'amount+name' | 'reviewed' | 'procurement' | 'request-scale' | 'award-office';
}

export interface SankeyData {
  nodes: SankeyNode[];
  links: SankeyLink[];
}

/**
 * TopN設定値の型
 */
export type TopNValue = 5 | 10 | 20 | 50;

/**
 * TopN設定のキー
 */
export type TopNSettingsKey = 'budget-drilldown' | 'spending-bottomup' | 'subcontract-recipients';
