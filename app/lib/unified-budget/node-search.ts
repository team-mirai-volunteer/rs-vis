import type { UnifiedAward, UnifiedColumn } from '@/types/unified-budget';
import type { UnifiedViewNode } from '@/types/unified-budget-view';
import missingVendorYears from './award-vendor-missing.json';

/** 会計年度は4月始まり。落札決定日は支出の年度より前になることがある。 */
export function awardFiscalYear(date: string): number | null {
  const parts = /^(\d{4})-(0[1-9]|1[0-2])-(\d{2})$/.exec(date);
  if (!parts) return null;
  const year = Number(parts[1]), month = Number(parts[2]), day = Number(parts[3]);
  if (day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
  return year - (month < 4 ? 1 : 0);
}

/** 支出の年度を引き継ぐ。前年度の契約に基づく推定では、その参考年度を明示して開く。 */
export function awardVendorLink(award: UnifiedAward, graphYear: number) {
  if (award.fiscalEvidence) return null;
  if (!/^\d{13}$/.test(award.corporateNumber)) return null;
  const year = award.basis === 'prior-year' ? graphYear - 1 : graphYear;
  // 同名だけで同一法人とみなさない。番号を確認できない年度は一覧の名前検索にとどめる。
  const matched = !missingVendorYears.includes(year + '/' + award.corporateNumber);
  const params = new URLSearchParams({ fiscalYear: String(year), search: 'all',
    q: matched ? award.corporateNumber : award.vendor });
  if (matched) params.set('vendor', award.corporateNumber);
  return { year, matched, url: '/vendors?' + params };
}

/** 照合用の正規化。サーバ側の normalizeQuery と同じ規則（NFKC + 小文字化 + 空白除去）で、全角/半角・大小文字の違いを吸収する */
export function normalizeText(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

/** 空白（全角含む）区切りの語。すべてを含むノードだけを残す（AND） */
export function queryTerms(query: string): string[] {
  return query.normalize('NFKC').split(/\s+/).map(normalizeText).filter(Boolean);
}

/** 落札列の表示や上位件数に依存せず、絞り込み後の案件を1件ずつ検索する。 */
export function indexAwards(nodes: UnifiedViewNode[]) {
  return nodes.flatMap(node => {
    const { column, aggregated, award } = node.details;
    if (column !== 'award' || aggregated || !award) return [];
    return [{ node, award, title: normalizeText(node.name), vendor: normalizeText(award.vendor) }];
  });
}

type AwardEntry = ReturnType<typeof indexAwards>[number];

/** 絞り込みでは元の並び順（関連額順など）を保つ。 */
export function filterAwards(entries: AwardEntry[], terms: string[]) {
  if (!terms.length) return [];
  const joined = terms.join('');
  // 事業IDなどの短い数字を法人番号の部分一致で拾わない。
  if (/^\d{13}$/.test(joined)) return entries.filter(e => e.award.corporateNumber === joined);
  return entries.filter(({ title, vendor, award }) =>
    terms.every(t => title.includes(t) || vendor.includes(t) || (t.length === 13 && t === award.corporateNumber)
      || (award.fiscalEvidence && (normalizeText(award.ministry).includes(t) || t === award.caseNo || t === award.caseNo.replace(/^0+/, '')))));
}

/** 図全体の候補は完全一致、前方一致、部分一致の順。同順位なら、帯の額と区別して税抜の落札価格順にする。 */
export function searchAwards(entries: AwardEntry[], terms: string[]) {
  const joined = terms.join('');
  const rank = ({ title, vendor }: AwardEntry) => vendor === joined || title === joined ? 0
    : vendor.startsWith(terms[0]) || title.startsWith(terms[0]) ? 1 : 2;
  return filterAwards(entries, terms).sort((a, b) => rank(a) - rank(b) || b.award.yen - a.award.yen);
}

/** 事業から支出への帯が無いと、事業(支出)を畳んだ図では照合先をたどれない。決算では予算側に金額があっても帯が無い場合がある。 */
export function awardColumnsToReveal(node: UnifiedViewNode, visible: UnifiedColumn[], filtered: UnifiedViewNode[], hasSpending: boolean): UnifiedColumn[] {
  if (node.details.award?.fiscalEvidence) return ['ministry', 'award'];
  if (visible.includes('program-spending')) return ['award'];
  if (!visible.includes('program')) return [hasSpending ? 'program-spending' : 'program', 'award'];
  if (hasSpending) {
    const pids = new Set(node.details.award?.contracts.map(c => c.projectId));
    if (filtered.some(n => n.details.column === 'program' && (n.details.spendingFlow ?? n.value) === 0
      && n.details.projectId !== undefined && pids.has(n.details.projectId))) return ['program-spending', 'award'];
  }
  return ['award'];
}
