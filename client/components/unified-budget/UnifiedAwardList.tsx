'use client';

import { useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { awardFiscalYear, filterAwards, indexAwards, queryTerms } from '@/app/lib/unified-budget/node-search';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import { EVIDENCE_LABELS } from '@/app/lib/unified-budget/request-awards';
import { Button } from '@/components/ui/button';
import { isImeKey } from '@/client/lib/ime';
import type { UnifiedAward } from '@/types/unified-budget';
import type { UnifiedSearchSnapshot, UnifiedViewNode } from '@/types/unified-budget-view';

const PAGE_SIZE = 30;

export function AwardResult({ title, award, related, budgetYear }: { title: string; award: UnifiedAward; related?: number; budgetYear: number }) {
  const fiscalYear = awardFiscalYear(award.date);
  const match = award.fiscalEvidence ? EVIDENCE_LABELS[award.fiscalEvidence.kind]
    : award.basis === 'prior-year' ? '前年度から推定'
    : award.tier === 'estimated' ? '事業は推定' : award.tier === 'mixed' ? '一致と推定が混在' : '事業と一致';
  return (
    <>
      <span className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate font-medium" title={award.vendor}>
          <span className="mr-1 text-[10px] text-mirai-text-muted">落札者</span>{award.vendor}
        </span>
        <span className="shrink-0 text-[11px] text-mirai-text-subtle">{match}</span>
      </span>
      <span className="line-clamp-2 whitespace-normal break-all text-mirai-text-secondary" title={title}>{title}</span>
      <span className="flex flex-wrap justify-between gap-x-2 text-[11px] tabular-nums text-mirai-text-muted">
        <span>{fiscalYear && fiscalYear !== budgetYear && <span className="mr-1 font-medium text-mirai-text-secondary">{fiscalYear}年度落札</span>}{award.date}</span>
        {award.fiscalEvidence
          ? <span>{award.fiscalEvidence.unitContract ? '単価契約' : '落札価格'} {formatBudgetFromYen(award.yen)}</span>
          : <span>{related === undefined ? '落札価格（税抜）' : '関連額 '}{formatBudgetFromYen(related ?? award.yen)}</span>}
      </span>
    </>
  );
}

/** 詳細の「落札」タブ。検索は関連する全件にかけ、ほかのタブや図の絞り込みには影響させない。 */
export function UnifiedAwardList({ items, onSelect, budgetYear, restore }: {
  items: UnifiedViewNode[];
  onSelect: (node: UnifiedViewNode, results: UnifiedSearchSnapshot) => void;
  budgetYear: number;
  restore?: UnifiedSearchSnapshot;
}) {
  const [query, setQuery] = useState(restore?.query ?? '');
  const [limit, setLimit] = useState(restore?.limit ?? PAGE_SIZE);
  const [exact, setExact] = useState(restore?.scope === 'exact');
  const toolbar = useRef<HTMLDivElement>(null);
  const entries = useMemo(() => indexAwards(items), [items]);
  const matches = useMemo(() => {
    const hits = query.trim() ? filterAwards(entries, queryTerms(query)) : entries;
    return exact ? hits.filter(e => e.award.tier === 'exact') : hits;
  }, [entries, query, exact]);
  const select = (node: UnifiedViewNode) => onSelect(node, {
    source: 'related', query, limit, scope: exact ? 'exact' : 'awards', cursor: -1,
    scrollTop: toolbar.current?.parentElement?.scrollTop ?? 0,
  });
  const updateQuery = (value: string) => {
    setQuery(value);
    setLimit(PAGE_SIZE);
    if (toolbar.current?.parentElement) toolbar.current.parentElement.scrollTop = 0;
  };
  return (
    <>
      <div ref={toolbar} className="sticky -top-1 z-10 flex flex-wrap items-center gap-2 bg-card py-1.5">
        <label className="flex min-w-0 flex-[1_1_11rem] items-center gap-1.5 rounded-full border border-mirai-border px-2 focus-within:border-primary">
          <Search aria-hidden="true" className="size-3.5 shrink-0 text-mirai-text-muted" />
          <input type="search" aria-label="この一覧の落札者名・法人番号・件名で絞り込み" placeholder="落札者名・法人番号・件名"
            className="h-8 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-xs sm:text-xs"
            value={query} onChange={e => updateQuery(e.target.value)}
            onKeyDown={e => {
              if (isImeKey(e.nativeEvent)) return;
              if (e.key === 'Escape' && query) {
                e.preventDefault();
                e.stopPropagation();
                updateQuery('');
              } else if (e.key === 'Enter' && query.trim() && matches.length) {
                select(matches[0].node);
              }
            }} />
        </label>
        {!entries[0]?.award.fiscalEvidence && <label className="flex cursor-pointer items-center gap-1 text-xs">
          <input type="checkbox" className="size-3.5 accent-primary" checked={exact}
            onChange={e => { setExact(e.target.checked); updateQuery(query); }} />
          一致のみ
        </label>}
        <span role="status" className="shrink-0 text-xs tabular-nums text-mirai-text-subtle">{matches.length.toLocaleString()}件</span>
      </div>
      {matches.slice(0, limit).map(({ node, award }) => (
        <Button key={node.id} variant="ghost" onClick={() => select(node)}
          className="flex h-auto w-full flex-col items-stretch gap-0.5 rounded-none border-b border-border px-1 py-1.5 text-left text-xs font-normal hover:bg-mirai-surface">
          <AwardResult budgetYear={budgetYear} title={node.name} award={award} related={node.value} />
        </Button>
      ))}
      {!matches.length && <p className="py-2 text-xs text-mirai-text-muted">一致する落札はありません</p>}
      {matches.length > limit && (
        <Button variant="ghost" size="xs" className="w-full text-xs text-primary-accent" onClick={() => setLimit(limit + PAGE_SIZE)}>
          落札をさらに表示（残り{(matches.length - limit).toLocaleString()}件）
        </Button>
      )}
    </>
  );
}
