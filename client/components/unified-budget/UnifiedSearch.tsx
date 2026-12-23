'use client';

/**
 * ノード検索とフィルタの入り口。`/mof-sankey` の SankeyChartSearch を統合ビューの型に合わせたもの。
 * ノード名（全列・正規化した部分一致・空白区切りは AND・数字は事業IDも）・落札者名・法人番号に加え、
 * contentYear があれば事業の内容（目的・概要・現状と課題）もサーバで全文検索し、別の見出しの下に抜粋つきで並べる。
 */

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { UNIFIED_COLUMN_LABELS, type UnifiedAward } from '@/types/unified-budget';
import { indexAwards, normalizeText, queryTerms, searchAwards } from '@/app/lib/unified-budget/node-search';
import type { UnifiedSearchSnapshot, UnifiedViewFilter, UnifiedViewNode } from '@/types/unified-budget-view';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import { Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { isImeKey } from '@/client/lib/ime';
import { cn } from '@/lib/utils';
import { useProjectContentSearch } from '@/client/hooks/useProjectContentSearch';
import { AwardResult } from './UnifiedAwardList';

const MAX_RESULTS = 30;
const MAX_CONTENT_RESULTS = 30;
const MIN_QUERY_LENGTH = 2;

type ResultRow = { node: UnifiedViewNode; excerpt?: string; subcontractor?: string; award?: UnifiedAward };

export function UnifiedSearch({
  nodes,
  filteredNodes,
  budgetYear,
  restore,
  scope,
  filterQuery,
  onSelect,
  filterFields,
  filterOpen,
  onToggleFilter,
  onApplyQuery,
  trailing,
  filterActive = false,
  onClearFilter,
  contentYear = null,
  isRequest = false,
}: {
  nodes: UnifiedViewNode[];
  /** 絞り込み後、非表示の列を畳む前のノード。落札列を隠したままでも探せるようにする。 */
  filteredNodes: UnifiedViewNode[];
  budgetYear: number;
  restore?: UnifiedSearchSnapshot;
  scope: UnifiedViewFilter['awardScope'];
  filterQuery: string;
  onSelect: (node: UnifiedViewNode, results: UnifiedSearchSnapshot, subcontractor?: string) => void;
  filterFields: ReactNode;
  filterOpen: boolean;
  onToggleFilter: () => void;
  onApplyQuery: (query: string, scope: UnifiedViewFilter['awardScope']) => void;
  /** 「絞込」の右、解除 × の左に並べる同体裁のボタン（AI絞り込みなど）。並びは 絞込 → AI → × */
  trailing?: ReactNode;
  /** 絞り込み条件が有効か。有効なら「絞込」を強調し、隣に解除 × を出す（独立アイコンをピルの外に置かない） */
  filterActive?: boolean;
  onClearFilter?: () => void;
  /** 事業の内容（目的・概要・現状と課題）を検索する RS シート年度。null なら事業名・ノード名だけを検索する */
  contentYear?: number | null;
  isRequest?: boolean;
}) {
  const [query, setQuery] = useState(restore?.query ?? '');
  const [open, setOpen] = useState(!!restore);
  const [cursor, setCursor] = useState(restore?.cursor ?? -1);
  const [resultScope, setResultScope] = useState(restore?.scope ?? scope);
  const onlyAwards = resultScope !== 'all';
  const searchHintId = useId();
  const [awardLimit, setAwardLimit] = useState(restore?.limit ?? MAX_RESULTS);
  const listRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);

  useLayoutEffect(() => {
    if (!restore) return;
    if (listRef.current) listRef.current.scrollTop = restore.scrollTop;
    if (!window.matchMedia('(pointer: coarse)').matches) rootRef.current?.querySelector('input')?.focus({ preventScroll: true });
  }, [restore]);
  // 「絞込」に移した検索語をパネル側で編集したとき、開き直しても古い語で上書きしない。
  const lastFilter = useRef({ scope, filterQuery });
  useEffect(() => {
    const previous = lastFilter.current;
    if (previous.scope === scope && previous.filterQuery === filterQuery) return;
    lastFilter.current = { scope, filterQuery };
    if (previous.filterQuery !== filterQuery) {
      setQuery(current => current && current.trim() === previous.filterQuery ? filterQuery : current);
    }
    setResultScope(scope);
    setCursor(-1);
    setAwardLimit(MAX_RESULTS);
  }, [scope, filterQuery]);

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

  // 落札は列の表示状態にかかわらず別枠で検索し、件名と落札者の両方に当たっても重複させない。
  const names = useMemo(() => nodes.filter(n => !n.details.aggregated && !n.details.award)
    .map(n => ({ n, norm: normalizeText(n.name) })), [nodes]);
  const awards = useMemo(() => indexAwards(filteredNodes), [filteredNodes]);
  const terms = useMemo(() => queryTerms(query), [query]);
  const searchable = terms.join('').length >= MIN_QUERY_LENGTH;
  const searchOthers = searchable && !onlyAwards;

  const awardResults = useMemo(() => {
    if (!searchable) return [];
    const hits = searchAwards(awards, terms);
    return resultScope === 'exact' ? hits.filter(h => h.award.tier === 'exact') : hits;
  }, [awards, terms, searchable, resultScope]);
  const nameResults = useMemo(() => {
    if (!searchOthers) return [];
    const joined = terms.join('');
    // 数字だけなら事業ID（pid）としても引く
    const pid = /^\d+$/.test(joined) ? Number(joined) : null;
    const rank = (n: UnifiedViewNode, norm: string) =>
      norm === joined ? 0 : pid !== null && n.details.projectId === pid ? 1 : norm.startsWith(terms[0]) ? 2 : 3;
    return names
      .filter(({ n, norm }) => terms.every(t => norm.includes(t)) || (pid !== null && n.details.projectId === pid))
      .sort((a, b) => rank(a.n, a.norm) - rank(b.n, b.norm) || b.n.value - a.n.value)
      .slice(0, MAX_RESULTS)
      .map(({ n }) => n);
  }, [names, terms, searchOthers]);

  const subcontractors = useMemo(() => nodes.flatMap(node =>
    node.details.aggregated || node.details.column !== 'program' ? [] :
      (node.details.subcontractRecipients ?? []).map(name => ({ node, name, norm: normalizeText(name) }))
  ), [nodes]);
  const subcontractResults = useMemo((): ResultRow[] => {
    if (!searchOthers) return [];
    const joined = terms.join('');
    const rank = (norm: string) => norm === joined ? 0 : norm.startsWith(terms[0]) ? 1 : 2;
    return subcontractors.filter(({ norm }) => terms.every(t => norm.includes(t)))
      .sort((a, b) => rank(a.norm) - rank(b.norm) || b.node.value - a.node.value)
      .slice(0, MAX_RESULTS)
      .map(({ node, name }) => ({ node, subcontractor: name }));
  }, [subcontractors, searchOthers, terms]);

  const content = useProjectContentSearch(searchOthers ? query : '', contentYear);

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

  // 一覧では他の候補を埋もれさせず、落札に絞ったときは30件ずつ追加で表示する。
  const contentPending = searchOthers && content.status === 'loading';
  const previewAwards = nameResults.length + subcontractResults.length + contentResults.length > 0 || contentPending;
  const awardRows = awardResults.slice(0, previewAwards ? 3 : awardLimit);
  const results: ResultRow[] = [...nameResults.map(node => ({ node })), ...subcontractResults, ...awardRows, ...contentResults];
  /** 内容だけに一致した事業の総数（図に無い事業も含む） */
  const contentTotal = content.status === 'ready' ? content.totalHits : 0;

  useEffect(() => {
    if (cursor >= 0) listRef.current?.querySelector('[data-cursor="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  const resetResults = (next: UnifiedViewFilter['awardScope']) => {
    setResultScope(next);
    setAwardLimit(MAX_RESULTS);
    setCursor(-1);
    if (listRef.current) listRef.current.scrollTop = 0;
  };

  const choose = ({ node, subcontractor }: ResultRow) => {
    onSelect(node, { source: 'header', query, scope: resultScope, limit: awardLimit, cursor,
      scrollTop: listRef.current?.scrollTop ?? 0 }, subcontractor);
    if (filterOpen) onToggleFilter();
    if (window.matchMedia('(pointer: coarse)').matches) rootRef.current?.querySelector('input')?.blur();
    setOpen(false);
    setQuery('');
    resetResults(scope);
  };

  return (
    // スマホは左右の余白と右端の表示設定ボタンを避け、解除ボタンまで押せる幅にする。
    <div ref={rootRef} className="relative max-sm:max-w-[calc(100vw-4.25rem)]" data-pan-disabled="true" data-search-panel
      onFocus={() => window.clearTimeout(closeTimer.current)}
      onBlur={e => {
        // 候補や「落札」ボタンへTabで移った場合は閉じない。
        if (!e.currentTarget.contains(e.relatedTarget)) closeTimer.current = window.setTimeout(() => setOpen(false), 120);
      }}
      onKeyDown={e => {
        if (e.key === 'Escape' && open && searchable && !isImeKey(e.nativeEvent)) {
          e.preventDefault();
          e.stopPropagation();
          rootRef.current?.querySelector('input')?.focus();
          setOpen(false);
        }
      }}
    >
      <div className="flex items-center gap-1 rounded-full border border-mirai-border bg-card px-2.5 shadow-xs">
        <Search className="size-3.5 shrink-0 text-mirai-text-muted" aria-hidden="true" />
        {awards.length > 0 && <span id={searchHintId} className="sr-only">{isRequest
          ? '落札者名、法人番号、調達案件番号、件名でも検索できます'
          : '事業の内容や、落札者名・法人番号（13桁）・落札の件名でも検索できます'}</span>}
        <input
          type="search"
          value={query}
          placeholder={onlyAwards ? '落札者名・法人番号・件名' : isRequest ? '所管・事業・落札者を検索' : awards.length ? '事業・支出先・落札者を検索' : '事業・支出先・内容を検索'}
          aria-label="事業や支出先を検索"
          aria-describedby={awards.length ? searchHintId : undefined}
          onChange={e => {
            setQuery(e.target.value);
            setOpen(true);
            resetResults(e.target.value.trim() ? resultScope : scope);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={e => {
            if (isImeKey(e.nativeEvent)) return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setCursor(c => Math.min(results.length - 1, c + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setCursor(c => Math.max(-1, c - 1));
            } else if (e.key === 'Enter' && open && results.length > 0) {
              // 未選択の Enter は先頭の候補を選ぶ
              choose(results[cursor] ?? results[0]);
            }
          }}
          enterKeyHint="search"
          className="h-8 w-44 min-w-0 bg-transparent xl:w-40 2xl:w-44 text-base sm:text-xs placeholder:text-xs text-mirai-text placeholder:text-mirai-text-placeholder outline-none"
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
            // パネルを開いたまま検索欄に入力したときも「絞込」で適用する。
            const apply = value && (open || !filterOpen);
            if (apply) onApplyQuery(value, isRequest && awardResults.length && !nameResults.length ? 'awards' : resultScope);
            resetResults(apply ? resultScope : scope);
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
            resetResults('all');
            onClearFilter();
          }}
            className="size-5 text-mirai-text-muted hover:bg-mirai-surface-teal hover:text-mirai-text">
            <X className="size-3" aria-hidden="true" />
          </Button>
        )}
      </div>
      {open && searchable && (
        <div
          className="absolute left-0 top-9 z-40 flex max-h-[min(24rem,calc(var(--visible-bottom,100dvh)-var(--app-header-h)-60px))] w-96 max-w-[calc(100vw-1.5rem)] flex-col rounded-xl border border-mirai-border bg-card p-1 shadow-soft sm:left-auto sm:right-0"
          onMouseDown={e => e.preventDefault()}
        >
          {(onlyAwards || awardResults.length > 0) && (
            <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-mirai-border pb-1">
              <Button variant="ghost" size="xs" aria-pressed={!onlyAwards} onClick={() => resetResults('all')}
                className={cn('text-xs', !onlyAwards && 'bg-mirai-surface-teal text-primary-accent')}>すべて</Button>
              <Button variant="ghost" size="xs" aria-pressed={onlyAwards} onClick={() => resetResults(onlyAwards ? resultScope : 'awards')}
                className={cn('text-xs', onlyAwards && 'bg-mirai-surface-teal text-primary-accent')}>
                落札（{awardResults.length.toLocaleString()}件）
              </Button>
              {isRequest ? null : onlyAwards && scope === 'exact' ? (
                <Button variant="ghost" size="xs" className="ml-auto text-xs text-primary-accent"
                  onClick={() => { setOpen(false); if (!filterOpen) onToggleFilter(); }}>図の条件で一致のみ</Button>
              ) : onlyAwards && (
                <label className="ml-auto flex cursor-pointer items-center gap-1 px-1 text-xs text-mirai-text">
                  <input type="checkbox" className="size-3.5 accent-primary" checked={resultScope === 'exact'}
                    onChange={e => resetResults(e.target.checked ? 'exact' : 'awards')} />
                  一致のみ
                </label>
              )}
            </div>
          )}
          <div ref={listRef} className="min-h-0 overflow-y-auto overscroll-contain">
            {results.map(({ node: n, excerpt, subcontractor, award }, i) => (
              <div key={JSON.stringify([n.id, subcontractor])}>
                {subcontractor && i === nameResults.length && (
                  <div className="px-2 pb-0.5 pt-1.5 text-[10px] font-medium text-mirai-text-muted">再委託先（再々委託以降を含む）</div>
                )}
                {excerpt !== undefined && i === results.length - contentResults.length && (
                  <div className="px-2 pb-0.5 pt-1.5 text-[10px] font-medium text-mirai-text-muted">
                    事業の内容に一致（{contentTotal.toLocaleString()}件{contentTotal > contentResults.length && `・予算の大きい順に${contentResults.length}件`}）
                  </div>
                )}
                <Button
                  variant="ghost"
                  data-cursor={i === cursor}
                  onClick={() => choose(results[i])}
                  className={cn('flex h-auto w-full flex-col items-stretch gap-0.5 rounded-md px-2 py-1 text-left text-xs font-normal hover:bg-mirai-surface', i === cursor && 'bg-mirai-surface-teal')}
                >
                  {award ? <AwardResult budgetYear={budgetYear} title={n.name} award={award} /> : (
                    <>
                      {subcontractor && <span className="whitespace-normal break-all font-medium">{subcontractor}</span>}
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="min-w-0 truncate text-mirai-text-secondary">
                          <span className="mr-1 text-[10px] text-mirai-text-muted">{UNIFIED_COLUMN_LABELS[n.details.column]}</span>
                          {n.name}
                        </span>
                        {!subcontractor && <span className="shrink-0 tabular-nums text-mirai-text-muted">{formatBudgetFromYen(n.value)}</span>}
                      </span>
                      {excerpt && <span className="line-clamp-2 whitespace-normal text-[10px] leading-snug text-mirai-text-muted">{excerpt}</span>}
                    </>
                  )}
                </Button>
                {award && awardRows.at(-1)?.node === n && awardResults.length > awardRows.length && (
                  <Button variant="ghost" size="xs" className="w-full text-xs text-primary-accent"
                    onClick={() => previewAwards ? resetResults('awards') : setAwardLimit(limit => limit + MAX_RESULTS)}>
                    落札をさらに表示（残り{(awardResults.length - awardRows.length).toLocaleString()}件）
                  </Button>
                )}
              </div>
            ))}
            {contentPending && <div className="px-2 py-1.5 text-[11px] text-mirai-text-muted">事業の内容を検索中…</div>}
            {!contentPending && results.length === 0 && (
              <div className="px-2 py-1.5 text-[11px] text-mirai-text-muted">
                {onlyAwards ? '一致する落札はありません' : '一致する候補はありません'}
                {onlyAwards && (scope === 'exact' ? '。図の「一致のみ」を変更すると推定も表示します。'
                  : resultScope === 'exact' && '。「一致のみ」を外すと推定も表示します。')}
              </div>
            )}
          </div>
        </div>
      )}
      {filterOpen && !(open && searchable) && (
        <div className="absolute left-0 top-9 z-40 max-h-[calc(var(--visible-bottom,100dvh)-var(--app-header-h)-60px)] w-[26rem] max-w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain sm:left-auto sm:right-0 rounded-xl border border-mirai-border bg-card p-1 shadow-soft" data-pan-disabled="true">
          {filterFields}
        </div>
      )}
    </div>
  );
}
