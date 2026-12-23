import type { UnifiedViewNode } from '@/types/unified-budget-view';

/** Keep the same project when the destination year has budgets but no spending column. */
export function resolveSelection(selectedId: string | null, nodes: readonly { id: string }[]): string | null {
  if (!selectedId) return null;
  if (nodes.some(node => node.id === selectedId)) return selectedId;
  if (selectedId.startsWith('project-spending-')) {
    const budgetId = selectedId.replace('project-spending-', 'project-budget-');
    if (nodes.some(node => node.id === budgetId)) return budgetId;
  }
  return null;
}

type Line = Pick<UnifiedViewNode, 'id' | 'details'>;
const normalized = (value?: string) => (value ?? '').normalize('NFKC').replace(/\s+/g, '');

/**
 * 概算要求書と予算書では同じ項でもコードが異なる。金額順やコードの近さでは選ばず、
 * 会計から項（目を選んだ場合は目）までの名前が両年度で一意なときだけ選択を移す。
 */
export function matchBudgetLine(id: string | null, before: readonly Line[], after: readonly Line[]): string | null {
  if (!id) return null;
  const d = before.find(n => n.id === id)?.details;
  if (!d?.sectionName || (d.column !== 'section' && d.column !== 'koumoku')) return null;
  if (d.column === 'koumoku' && (!d.subItemName || !d.subItemCode)) return null;

  const matches = ({ details: n }: Line) =>
    n.column === d.column && n.accountType === d.accountType &&
    normalized(n.ministry) === normalized(d.ministry) &&
    normalized(n.organization) === normalized(d.organization) &&
    normalized(n.subAccount) === normalized(d.subAccount) &&
    normalized(n.sectionName) === normalized(d.sectionName) &&
    (d.column !== 'koumoku' || (!!n.subItemCode && normalized(n.subItemName) === normalized(d.subItemName)));
  if (before.some(n => n.id !== id && matches(n))) return null;
  const candidates = after.filter(matches);
  return candidates.length === 1 ? candidates[0].id : null;
}
