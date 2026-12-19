import { UNIFIED_BASIS_LABELS, unifiedColumnLabels, UNIFIED_PROGRAM_KIND_LABELS, type UnifiedBasis, type UnifiedColumn } from '@/types/unified-budget';
import type { UnifiedViewNode } from '@/types/unified-budget-view';
import { insuranceForNode, insuranceContext } from '@/app/lib/tax-burden/insurance';
import { formatMinistryShare, type MinistryShares } from '@/app/lib/unified-budget/ministry-shares';

type PanelNode = Pick<UnifiedViewNode, 'name' | 'value' | 'details'>;
type Tab = { column: UnifiedColumn; items: PanelNode[] };

const label = (s?: string) => s?.replace(/\s+/g, ' ').slice(0, 120);
const publicCategory = (column: UnifiedColumn) => column !== 'recipient' && column !== 'award';

/** 支出先・落札者は、名称以外にも表示額と関連事業の組み合わせから推定できる。 */
export function sankeyPageState(
  node: PanelNode | null, budgetYear: number, measure: string | undefined,
  filtered: boolean, tab?: Tab, share?: MinistryShares, basis?: UnifiedBasis,
): string | null {
  if (!node) return null;
  const d = node.details;
  const columns = unifiedColumnLabels(basis);
  const view = {
    予算年度: budgetYear,
    表示基準: basis === 'ministry' ? '府省庁基準' : basis && UNIFIED_BASIS_LABELS[basis],
    列: columns[d.column],
  };
  if (!publicCategory(d.column)) {
    return JSON.stringify({ ...view, 注記: 'この列では選択項目の詳細と関連項目を共有しません。' });
  }
  const revenue = d.column === 'revenue';
  const insurance = insuranceForNode(node, budgetYear);
  const breakdown = d.column === 'ministry' && share && share.column === tab?.column ? share : undefined;
  const related = tab && publicCategory(tab.column) ? {
    列: columns[tab.column],
    件数: tab.items.length,
    構成比の基準: breakdown ? { [`${columns.ministry}の表示対象額`]: breakdown.total, 範囲: breakdown.scope } : undefined,
    先頭の関連項目: tab.items.slice(0, 3).map(item => ({
      名称: label(item.name), 関連額: Math.round(item.value),
      構成比: breakdown ? formatMinistryShare(item.value, breakdown.total) : undefined,
    })),
  } : undefined;
  const state = {
    ...view,
    選択項目: label(node.name),
    表示額: Math.round(node.value), 単位: '円', 金額の基準: measure,
    絞り込み中: filtered,
    会計区分: d.accountType === 'general' ? '一般会計' : d.accountType === 'special' ? '特別会計' : undefined,
    特別会計名: d.accountType === 'special' ? label(d.organization) : undefined,
    勘定: label(d.subAccount),
    区分: d.kind ? UNIFIED_PROGRAM_KIND_LABELS[d.kind] : undefined,
    事業ID: d.projectId,
    歳入区分: label(d.revenueCategory),
    歳入全額: revenue ? d.revenueAmount : undefined,
    特別会計の内訳: insurance ? insuranceContext(insurance) : undefined,
    会計から先は按分: revenue || tab?.column === 'revenue' || undefined,
    他会計からの受入: d.revenueKind === 'internal-transfer' || undefined,
    未突合: d.kind === 'unmatched' || undefined,
    集約件数: d.aggregatedCount,
    集約内訳の上位: d.aggregatedTop?.slice(0, 3).map(r => ({
      名称: label(r.name), 金額: Math.round(r.amount),
    })),
  };
  // 特殊文字のエスケープ後も送信上限でJSONが途切れないようにする。
  const summary = JSON.stringify({ ...state, 関連タブ: related });
  return summary.length <= 4000 ? summary : JSON.stringify({ ...state, 集約内訳の上位: undefined });
}
