import { onwardShare } from '../subcontract-onward-share';
import { subcontractAmountStatus, type RsAmountStatus } from '../rs-amount-status';
import type { SubcontractGraph, SubcontractIndex } from '@/types/subcontract';

/** 一覧の表示・検索・並べ替えに必要な列。フローと個別の金額明細は詳細画面で読む。 */
export type SubcontractListItem = Omit<SubcontractGraph, 'blocks' | 'flows' | 'indirectCosts'> & {
  indirectCostCount: number;
  onward: ReturnType<typeof onwardShare>;
  searchNames: string[];
};

export function buildSubcontractList(index: SubcontractIndex, status?: RsAmountStatus): SubcontractListItem[] {
  return Object.values(index).map(graph => {
    const { blocks, flows, indirectCosts, ...fields } = graph;
    // 文字列を連結すると別の支出先との境界をまたいで誤一致するので、名称単位で保持。
    const names = new Set<string>();
    for (const block of blocks) {
      names.add(block.blockName);
      for (const recipient of block.recipients) names.add(recipient.name);
    }
    return {
      ...fields,
      ...(status && subcontractAmountStatus(graph, status)),
      indirectCostCount: indirectCosts.length,
      onward: onwardShare({ blocks, flows, directExpenseTotal: fields.directExpenseTotal }),
      searchNames: Array.from(names),
    };
  });
}
