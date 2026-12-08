'use client';

/**
 * ノード検索とフィルタの入り口。`/mof-sankey` の SankeyChartSearch を統合ビューの型に合わせたもの。
 * ノード名（全列・正規化した部分一致・空白区切りは AND・数字は事業IDも）に加え、
 * contentYear があれば事業の内容（目的・概要・現状と課題）もサーバで全文検索し、別の見出しの下に抜粋つきで並べる。
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { UNIFIED_COLUMN_LABELS } from '@/types/unified-budget';
import type { UnifiedViewNode } from '@/types/unified-budget-view';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import { Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useProjectContentSearch } from '@/client/hooks/useProjectContentSearch';

const MAX_RESULTS = 30;
const MAX_CONTENT_RESULTS = 30;
const MIN_QUERY_LENGTH = 2;

/** 照合用の正規化。サーバ側の normalizeQuery と同じ規則（NFKC + 小文字化 + 空白除去）で、全角/半角・大小文字の違いを吸収する */
function normalizeText(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

/** 空白（全角含む）区切りの語。すべてを含むノードだけを残す（AND） */
function queryTerms(query: string): string[] {
  return query.normalize('NFKC').split(/\s+/).map(normalizeText).filter(Boolean);
}

type ResultRow = { node: UnifiedViewNode; excerpt?: string };

export function UnifiedSearch({
  nodes,
  onSelect,
  filterFields,
  filterOpen,
  onToggleFilter,
  onApplyQuery,
  trailing,
  filterActive = false,
  onClearFilter,
  contentYear = null,
}: {
  nodes: UnifiedViewNode[];
  onSelect: (id: string) => void;
  filterFields: ReactNode;
  filterOpen: boolean;
  onToggleFilter: () => void;
  onApplyQuery: (query: string) => void;
  /** 「絞込」の右、解除 × の左に並べる同体裁のボタン（AI絞り込みなど）。並びは 絞込 → AI → × */
  trailing?: ReactNode;
  /** 絞り込み条件が有効か。有効なら「絞込」を強調し、隣に解除 × を出す（独立アイコンをピルの外に置かない） */
  filterActive?: boolean;
  onClearFilter?: () => void;
  /** 事業の内容（目的・概要・現状と課題）を検索する RS シート年度。null なら事業名・ノード名だけを検索する */
  contentYear?: number | null;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(-1);
  const listRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // 絞り込みパネルは、外（図のノードや他のコントロール）を押したら閉じる。
  // 開いたまま残ると図の左上を塞ぎ続けて邪魔になるため。中の入力操作では閉じない
  useEffect(() => {
    if (!filterOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current?.contains(e.target as Node)) return;
      // 所管のドロップダウンは body 直下（portal）に描かれるので contains では拾えない。中を押しても閉じない
      if ((e.target as Element).closest?.('[data-keep-open="true"]')) return;
      onToggleFilter();
    };
    // capture 段階で拾う。図のノードは mousedown の伝播を止めるので、バブリングでは document に届かない
    document.addEventListener('mousedown', onPointerDown, true);
    return () => document.removeEventListener('mousedown', onPointerDown, true);
  }, [filterOpen, onToggleFilter]);

  const normalizedNames = useMemo(() => nodes.map(n => normalizeText(n.name)), [nodes]);
  const terms = useMemo(() => queryTerms(query), [query]);
  const searchable = terms.join('').length >= MIN_QUERY_LENGTH;

  const nameResults = useMemo(() => {
    if (!searchable) return [];
    const joined = terms.join('');
    // 数字だけなら事業ID（pid）としても引く
    const pid = /^\d+$/.test(joined) ? Number(joined) : null;
    const rank = (n: UnifiedViewNode, norm: string) =>
      norm === joined ? 0 : pid !== null && n.details.projectId === pid ? 1 : norm.startsWith(terms[0]) ? 2 : 3;
    return nodes
      .map((n, i) => ({ n, norm: normalizedNames[i] }))
      .filter(({ n, norm }) => !n.details.aggregated && (terms.every(t => norm.includes(t)) || (pid !== null && n.details.projectId === pid)))
      .sort((a, b) => rank(a.n, a.norm) - rank(b.n, b.norm) || b.n.value - a.n.value)
      .slice(0, MAX_RESULTS)
      .map(({ n }) => n);
  }, [nodes, normalizedNames, terms, searchable]);

  const content = useProjectContentSearch(searchable ? query : '', contentYear);

  // 内容だけに一致した事業を、図の事業ノード（無ければ事業(支出)ノード）に引き当てる。名前で既に出たものは除く
  const contentResults = useMemo((): ResultRow[] => {
    if (content.status !== 'ready' || content.hits.length === 0) return [];
    const byPid = new Map<number, UnifiedViewNode>();
    for (const n of nodes) {
      const pid = n.details.projectId;
      if (pid === undefined || n.details.aggregated) continue;
      if (n.details.column === 'program' || (n.details.column === 'program-spending' && !byPid.has(pid))) byPid.set(pid, n);
    }
    const shown = new Set(nameResults.map(n => n.details.projectId).filter(p => p !== undefined));
    const rows: ResultRow[] = [];
    for (const hit of content.hits) {
      const pid = Number(hit.pid);
      const node = byPid.get(pid);
      if (!node || shown.has(pid)) continue;
      shown.add(pid);
      rows.push({ node, excerpt: hit.excerpt });
      if (rows.length >= MAX_CONTENT_RESULTS) break;
    }
    return rows;
  }, [content, nodes, nameResults]);

  const results: ResultRow[] = useMemo(() => [...nameResults.map(node => ({ node })), ...contentResults], [nameResults, contentResults]);
  const contentPending = searchable && content.status === 'loading';
  /** 内容だけに一致した事業の総数（図に無い事業も含む） */
  const contentTotal = content.status === 'ready' ? content.totalHits : 0;

  const choose = (id: string) => {
    onSelect(id);
    setOpen(false);
    setQuery('');
    setCursor(-1);
  };

  return (
    <div ref={rootRef} className="relative" data-pan-disabled="true">
      <div className="flex items-center gap-1 rounded-full border border-mirai-border bg-card px-2.5 shadow-xs">
        <Search className="size-3.5 shrink-0 text-mirai-text-muted" aria-hidden="true" />
        <input
          type="search"
          value={query}
          placeholder="事業・支出先・内容を検索"
          aria-label="事業や支出先を検索"
          onChange={e => {
            setQuery(e.target.value);
            setOpen(true);
            setCursor(-1);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setCursor(c => Math.min(results.length - 1, c + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setCursor(c => Math.max(-1, c - 1));
            } else if (e.key === 'Enter' && results.length > 0) {
              // 未選択の Enter は先頭の候補を選ぶ
              choose(results[Math.max(0, cursor)].node.id);
            } else if (e.key === 'Escape') {
              e.stopPropagation();
              setOpen(false);
            }
          }}
          className="h-8 w-44 bg-transparent xl:w-40 2xl:w-44 text-xs text-mirai-text placeholder:text-mirai-text-placeholder outline-none"
        />
        <Button
          variant="ghost"
          size="xs"
          title={filterOpen ? '絞り込みを閉じる' : '絞り込みを開く'}
          aria-label={filterOpen ? '絞り込みを閉じる' : '絞り込みを開く'}
          aria-expanded={filterOpen}
          onClick={() => {
            const value = query.trim();
            setOpen(false);
            setCursor(-1);
            if (value) onApplyQuery(value);
            onToggleFilter();
          }}
          className={cn('h-6 px-1.5 text-[11px]', filterOpen || filterActive ? 'bg-mirai-surface-teal text-primary-accent' : 'text-mirai-text-muted')}
        >
          絞込{filterActive && <span aria-hidden="true" className="ml-0.5 inline-block size-1.5 rounded-full bg-primary-accent align-middle" />}
        </Button>
        {trailing}
        {filterActive && onClearFilter && (
          <Button variant="ghost" size="icon-sm" title="絞り込みを解除" aria-label="絞り込みを解除" onClick={() => {
            setQuery('');
            setOpen(false);
            setCursor(-1);
            onClearFilter();
          }}
            className="size-5 text-mirai-text-muted hover:bg-mirai-surface-teal hover:text-mirai-text">
            <X className="size-3" aria-hidden="true" />
          </Button>
        )}
      </div>
      {open && searchable && (
        <div ref={listRef} className="absolute left-0 top-9 z-40 max-h-96 w-96 max-w-[calc(100vw-1.5rem)] overflow-y-auto sm:left-auto sm:right-0 rounded-xl border border-mirai-border bg-card p-1 shadow-soft">
          {results.map(({ node: n, excerpt }, i) => (
            <div key={n.id}>
              {i === nameResults.length && (
                <div className="px-2 pb-0.5 pt-1.5 text-[10px] font-medium text-mirai-text-muted">
                  事業の内容に一致（{contentTotal.toLocaleString()}件{contentTotal > contentResults.length && `・予算の大きい順に${contentResults.length}件`}）
                </div>
              )}
              <Button
                variant="ghost"
                onMouseDown={e => e.preventDefault()}
                onClick={() => choose(n.id)}
                className={cn('flex h-auto w-full flex-col items-stretch gap-0.5 rounded-md px-2 py-1 text-left text-xs font-normal hover:bg-mirai-surface', i === cursor && 'bg-mirai-surface-teal')}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate text-mirai-text-secondary">
                    <span className="mr-1 text-[10px] text-mirai-text-muted">{UNIFIED_COLUMN_LABELS[n.details.column]}</span>
                    {n.name}
                  </span>
                  <span className="shrink-0 tabular-nums text-mirai-text-muted">{formatBudgetFromYen(n.value)}</span>
                </span>
                {excerpt && <span className="line-clamp-2 whitespace-normal text-[10px] leading-snug text-mirai-text-muted">{excerpt}</span>}
              </Button>
            </div>
          ))}
          {contentPending && <div className="px-2 py-1.5 text-[11px] text-mirai-text-muted">事業の内容を検索中…</div>}
          {!contentPending && results.length === 0 && (
            <div className="px-2 py-1.5 text-[11px] text-mirai-text-muted">一致する事業・支出先はありません</div>
          )}
        </div>
      )}
      {filterOpen && (
        <div className="absolute left-0 top-9 z-40 max-h-[calc(100dvh-var(--app-header-h)-1.5rem)] w-[26rem] overflow-y-auto sm:left-auto sm:right-0 rounded-xl border border-mirai-border bg-card p-1 shadow-soft" data-pan-disabled="true">
          {filterFields}
        </div>
      )}
    </div>
  );
}
