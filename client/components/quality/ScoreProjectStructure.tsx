'use client';

import { useEffect, useRef } from 'react';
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
        className="h-6 min-w-6 shrink-0 rounded-full px-1.5 text-[11px] text-primary-accent hover:bg-primary/15">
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
  </>;
}

/**
 * 支出先一覧の上に並べるブロックの切り替え（すべて｜A｜B…）。ブロックのタブへ行き来せずに絞り込める。
 * 選んでいるブロックをもう一度押すか「すべて」で解除する
 */
export function ScoreBlockChips({ pid, year, counts, total, value, onChange }: {
  pid: string; year: string;
  /** 一覧に現れるブロックと、その支出先の件数（記号順） */
  counts: readonly (readonly [string, number])[];
  total: number;
  value: string | null;
  onChange: (blockId: string | null) => void;
}) {
  const graph = useProjectBlocks(Number(pid), Number(year));
  // ブロックのタブから支出先 0 件のブロックを選んだときも、選択中の札（解除つき）を出す
  const shownCounts = value !== null && !counts.some(([id]) => id === value) ? [...counts, [value, 0] as const] : counts;
  // 選んだ札が並びの外（横に流した先・折り返した先）にあれば見える位置まで送る。ダイアログ自体はスクロールさせない
  const groupRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const group = groupRef.current;
    const chipEl = group?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!group || !chipEl) return;
    const left = chipEl.offsetLeft; // 並びは relative なので札の位置は並びの左上から
    const top = chipEl.offsetTop;
    if (left < group.scrollLeft) group.scrollLeft = left;
    else if (left + chipEl.offsetWidth > group.scrollLeft + group.clientWidth) group.scrollLeft = left + chipEl.offsetWidth - group.clientWidth + 24;
    if (top < group.scrollTop) group.scrollTop = top;
    else if (top + chipEl.offsetHeight > group.scrollTop + group.clientHeight) group.scrollTop = top + chipEl.offsetHeight - group.clientHeight;
  }, [value]);
  const chip = (id: string | null, label: string, count: number, title?: string) => {
    const selected = value === id;
    return (
      <Button key={id ?? '*'} variant="ghost" size="xs" aria-pressed={selected} title={title}
        onClick={() => onChange(selected && id !== null ? null : id)}
        className={`h-auto min-h-7 max-w-[16rem] shrink-0 gap-1 rounded-full px-2.5 py-1 text-[11px] lg:min-h-0 lg:py-0.5 lg:text-xs ${selected
          ? 'bg-primary/10 font-bold text-primary-accent hover:bg-primary/15'
          : 'bg-mirai-surface font-normal text-mirai-text-muted hover:text-mirai-text'}`}>
        <span className="truncate">{label}</span>
        <span className="tabular-nums opacity-70">{count.toLocaleString()}</span>
        {selected && id !== null && <span aria-hidden="true">✕</span>}
      </Button>
    );
  };
  return (
    // 狭い画面では横に流し、右端を薄くして続きがあることを示す。広い画面では折り返して全部見せる（多いときは2行強で縦に送る）
    <div ref={groupRef} role="group" aria-label="ブロックで絞り込む"
      className="relative flex gap-1 overflow-x-auto pb-0.5 pr-6 [scrollbar-width:none] max-lg:[mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)] lg:max-h-[4.25rem] lg:flex-wrap lg:overflow-y-auto lg:overflow-x-hidden lg:pr-0 lg:[scrollbar-width:thin]">
      {chip(null, 'すべて', total)}
      {shownCounts.map(([id, n]) => {
        const name = graph?.blocks.find(b => b.blockId === id)?.blockName;
        return chip(id, name ? `${id} ${name}` : `ブロック ${id}`, n, name ? `ブロック ${id} ${name}` : undefined);
      })}
    </div>
  );
}
