'use client';

import { BudgetExecutionSection } from '@/client/components/BudgetExecutionSection';
import { Button } from '@/components/ui/button';
import { BlockBalance } from '@/client/components/subcontract/BlockBalance';
import { BlockSources } from '@/client/components/subcontract/BlockSources';
import { UnifiedProjectBlocks, useProjectBlocks } from '@/client/components/unified-budget/UnifiedProjectBlocks';

export type ScoreRecipientTab = 'recipients' | 'blocks' | 'budget';

/**
 * 評価モーダルの支出先一覧に並ぶ「ブロック・再委託」「予算内訳」タブの中身。サンキー図と同じ部品を使う。
 * ブロックを選ぶと支出先タブをそのブロックで絞り込む（onSelectBlock）。
 */
export function ScoreProjectStructure({ pid, year, tab, onSelectBlock }: {
  pid: string; year: string; tab: Exclude<ScoreRecipientTab, 'recipients'>; onSelectBlock: (blockId: string) => void;
}) {
  const graph = useProjectBlocks(Number(pid), Number(year));
  if (tab === 'blocks') return <UnifiedProjectBlocks graph={graph} year={Number(year)} onSelect={b => onSelectBlock(b.blockId)} />;
  if (graph === undefined) return <p role="status" className="py-2 text-xs">予算内訳を読み込み中…</p>;
  if (graph === null) return <p className="py-2 text-xs">予算内訳を取得できませんでした。</p>;
  return graph.budgetSummary || graph.budgetBreakdown?.length
    ? <BudgetExecutionSection budgetSummary={graph.budgetSummary} budgetBreakdown={graph.budgetBreakdown ?? []} scaleFont={px => px} presentation="tab" />
    : <p className="py-2 text-xs">予算内訳の記載はありません。</p>;
}

/**
 * 支出先タブをブロックで絞り込んでいるときの札（ブロック名と解除ボタンを隣に置く）。
 * 検索欄の横に置くので、絞り込みを外すのに行の反対端まで目を動かさなくてよい
 */
export function ScoreBlockFilterChip({ pid, year, blockId, onClear }: { pid: string; year: string; blockId: string; onClear: () => void }) {
  const graph = useProjectBlocks(Number(pid), Number(year));
  const block = graph?.blocks.find(b => b.blockId === blockId);
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full bg-primary/10 py-0.5 pl-2.5 pr-1 text-xs text-primary-accent">
      <span className="truncate">ブロック {blockId}{block ? ` ${block.blockName}` : ''}</span>
      <Button variant="ghost" size="xs" onClick={onClear} aria-label="ブロックの絞り込みを解除" title="絞り込みを解除"
        className="h-5 shrink-0 rounded-full px-1.5 text-[11px] text-primary-accent hover:bg-primary/15">
        ✕ 解除
      </Button>
    </span>
  );
}

/** 絞り込んだブロックの委託元と差額（札の下に出す補足） */
export function ScoreBlockFilterNotes({ pid, year, blockId }: { pid: string; year: string; blockId: string }) {
  const graph = useProjectBlocks(Number(pid), Number(year));
  const block = graph?.blocks.find(b => b.blockId === blockId);
  if (!graph || !block) return null;
  return <>
    <BlockSources graph={graph} blockId={block.blockId} />
    <BlockBalance graph={graph} block={block} />
    {block.recipients.length === 0 && <p className="py-2 text-xs text-mirai-text-muted">このブロックに支出先の記載はありません。</p>}
  </>;
}
