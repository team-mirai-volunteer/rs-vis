import type { SankeyLink } from '@/types/sankey';
import type { UnifiedColumn } from '@/types/unified-budget';
import type { UnifiedViewNode } from '@/types/unified-budget-view';

type PanelNode = Pick<UnifiedViewNode, 'id' | 'value' | 'details'>;
type RelatedTab = { column: UnifiedColumn; items: PanelNode[] };

export interface MinistryShares {
  column: UnifiedColumn;
  total: number;
  scope: '一般会計' | '特別会計' | '一般・特別会計（繰入を含む総額）' | 'RS事業（0円超のみ）';
}

/** 列の畳み込みの乗除算で生じる浮動小数点誤差だけを許容する。 */
const sameYen = (value: number, exact: number) =>
  Math.round(value) === exact && Math.abs(value - exact) <= Number.EPSILON * exact * 4;

/**
 * 所管のすぐ隣の内訳だけを検算する。列を畳むと残った項目に金額が再配分される
 * 場合があるため、表の全行と帯、畳む前の金額が円単位で一致することを確認する。
 * 会計側は「当該所管への額」を使う。会計全体の歳出や歳入別の按分額は使わない。
 */
export function ministryShares(
  selected: PanelNode | null,
  beforeCollapse: UnifiedViewNode[],
  links: SankeyLink[],
  columns: UnifiedColumn[],
  tabs: RelatedTab[],
): MinistryShares[] {
  if (!selected || selected.details.column !== 'ministry' || selected.details.aggregated || selected.details.standalone
    || !columns.includes('ministry')) return [];
  const parent = beforeCollapse.find(n => n.id === selected.id);
  if (!parent || parent.details.column !== 'ministry' || !parent.details.ministry
    || !Number.isSafeInteger(parent.value) || parent.value <= 0 || !sameYen(selected.value, parent.value)) return [];

  const { id, value } = parent;
  const rs = !!parent.details.rsMinistry;
  const next = columns[columns.indexOf('ministry') + 1];
  const downstream = rs ? next === 'program' : next === 'organization' || next === 'section' || next === 'koumoku';
  const result: MinistryShares[] = [];
  if (downstream) {
    const originals = new Map<string, number>();
    for (const node of beforeCollapse) {
      const d = node.details;
      if (d.column !== next || d.standalone || d.aggregated || node.value === 0) continue;
      // toRsMinistryGraph は支出実績のある負額の事業も残すが、府省庁の合計・帯は正の額のみ。
      if (rs && node.value < 0) continue;
      if (rs ? d.kind === 'rs' && d.rsMinistry === parent.details.rsMinistry : d.ministry === parent.details.ministry) {
        if (originals.has(node.id)) return [];
        originals.set(node.id, node.value);
      }
    }
    check(next, originals);
  }
  if (!rs && columns.includes('account')) check('account');
  return result;

  function check(column: UnifiedColumn, originals?: Map<string, number>) {
    const rows = tabs.find(t => t.column === column)?.items;
    if (!rows?.length || (originals && originals.size !== rows.length)) return;
    const amounts = new Map<string, number>();
    const incoming = column === 'account';
    for (const link of links) {
      if (link.inferred === 'award-office' || (incoming ? link.target : link.source) !== id) continue;
      const peer = incoming ? link.source : link.target;
      if (link.inferred || amounts.has(peer)) return;
      amounts.set(peer, link.value);
    }
    if (amounts.size !== rows.length) return;
    let total = 0;
    const types = new Set<string>();
    for (const row of rows) {
      const d = row.details;
      const edge = amounts.get(row.id);
      const amount = originals ? originals.get(row.id) : edge;
      if (d.column !== column || d.aggregated || d.standalone || edge === undefined
        || amount === undefined || !Number.isSafeInteger(amount) || amount <= 0
        || !sameYen(row.value, amount) || !sameYen(edge, amount)) return;
      if (!rs && !d.accountType) return;
      if (d.accountType) types.add(d.accountType);
      amounts.delete(row.id);
      total += amount;
    }
    if (total !== value) return;
    const scope = rs ? 'RS事業（0円超のみ）' : types.size > 1 ? '一般・特別会計（繰入を含む総額）'
      : types.has('general') ? '一般会計' : '特別会計';
    result.push({ column, total, scope });
  }
}

const percent = new Intl.NumberFormat('ja-JP', { style: 'percent', maximumFractionDigits: 2 });

/** 少額の行や、ほぼ全額を占める行も 0%・100% と誤読させない。 */
export function formatMinistryShare(amount: number, total: number): string | null {
  if (!Number.isSafeInteger(total) || total <= 0 || !Number.isFinite(amount) || amount < 0 || Math.round(amount) > total) return null;
  const fraction = Math.round(amount) / total;
  if (fraction > 0 && fraction < 0.0001) return '0.01%未満';
  if (fraction < 1 && fraction > 0.9999) return '99.99%超';
  return percent.format(fraction);
}
