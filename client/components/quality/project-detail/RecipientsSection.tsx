'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import type { RecipientRow } from '@/app/lib/api/quality-recipients-loader';
import type { QualityScoreItem } from '@/app/lib/api/quality-scores-loader';
import { fiscalYear, fiscalYearLabel, rsViewUrl } from '@/app/lib/rs-fiscal-year';
import { Button } from '@/components/ui/button';
import { pct } from '@/client/components/quality/score-format';
import { ScoreBlockChips, ScoreBlockFilterChip, ScoreBlockFilterNotes, ScoreProjectStructure } from '../ScoreProjectStructure';
import { DetailSection } from './DetailSection';
import { RecipientsList, RecipientsStatus, type RecipientSort } from './RecipientsList';

type Tab = 'recipients' | 'blocks';

const normalizeName = (s: string) => s.normalize('NFKC').toLowerCase();

/**
 * 「支出先と委託構造」節。支出先一覧とブロック（再委託）をタブで切り替える。
 * ブロックを選ぶと支出先一覧をそのブロックで絞り込む。
 */
export function RecipientsSection({ id, item, recipients, recipientsError, recipientsAvailable, openList, year, sourceYear }: {
  id: string;
  item: QualityScoreItem;
  recipients: RecipientRow[] | null;
  recipientsError: boolean;
  recipientsAvailable: boolean;
  /** 支出先を指定したリンクからは、すぐに検索できるよう一覧を開く。 */
  openList: boolean;
  year: string;
  sourceYear: string;
}) {
  const blocksFirst = recipientsAvailable && !openList && (item.blockCount > 1 || item.hasRedelegation);
  const [tab, setTab] = useState<Tab>(blocksFirst ? 'blocks' : 'recipients');
  const [blockFilter, setBlockFilter] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<RecipientSort>('amount');
  const searchRef = useRef<HTMLInputElement>(null);

  // 検索は全角・半角や（株）/(株) の違いを吸収して照合する
  const names = useMemo(() => (recipients ?? []).map(r => normalizeName(r.n)), [recipients]);
  const ids = useMemo(() => new Map((recipients ?? []).map((r, i) => [r, i])), [recipients]);
  const filtered = useMemo(() => {
    if (!recipients) return [];
    const q = normalizeName(search.trim());
    return recipients.filter((r, i) => (!blockFilter || r.b === blockFilter) && (!q || names[i].includes(q)));
  }, [recipients, names, blockFilter, search]);
  // 一覧に現れるブロック（記号順）と件数。2つ以上あるときだけ切り替えを出す
  const blockCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of recipients ?? []) if (r.b) counts.set(r.b, (counts.get(r.b) ?? 0) + 1);
    return [...counts].sort(([a], [b]) => a.localeCompare(b, 'ja', { numeric: true }));
  }, [recipients]);

  // 構造の要点（数え方は一覧の列と同じ）
  const facts: string[] = [];
  if (recipientsAvailable && recipients) facts.push(`支出先 ${recipients.length.toLocaleString()}件`);
  facts.push(`ブロック ${item.blockCount.toLocaleString()}件`);
  if (item.hasRedelegation) facts.push(`再委託の深さ ${item.redelegationDepth}`);
  if (item.opaqueRatio !== null && item.opaqueRatio > 0) facts.push(`個別記載なし ${pct(item.opaqueRatio)}`);

  return (
    <DetailSection id={id} title="支出先と委託構造"
      lead={
        <Link href={rsViewUrl(`/subcontracts/${item.pid}`, sourceYear)} className="text-xs lg:text-sm text-primary-accent hover:underline">
          委託構造の図で見る{!recipientsAvailable && `（${fiscalYearLabel(sourceYear)}）`} ↗
        </Link>
      }>
      <p className="text-xs lg:text-sm text-mirai-text-secondary tabular-nums">{facts.join(' / ')}</p>

      <div role="tablist" aria-label="支出先と委託構造" className="mt-3 flex max-w-4xl items-end gap-1 border-b border-mirai-border">
        {([['blocks', 'ブロック・再委託'], ['recipients', '支出先一覧']] as const).map(([key, label]) => (
          <Button key={key} variant="ghost" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={`h-auto rounded-none border-b-2 px-2 py-1.5 lg:px-3 lg:py-2 text-xs lg:text-sm font-bold hover:bg-transparent ${tab === key ? 'border-primary text-primary-accent' : 'border-transparent text-mirai-text-muted hover:text-mirai-text-subtle'}`}>
            {label}
            {key === 'recipients' && recipients && (
              <span className="ml-1.5 font-normal tabular-nums text-mirai-text-muted">
                {filtered.length !== recipients.length ? `${filtered.length.toLocaleString()} / ${recipients.length.toLocaleString()}件` : `${recipients.length.toLocaleString()}件`}
              </span>
            )}
          </Button>
        ))}
      </div>

      {tab === 'blocks' && (
        <div className="max-w-4xl py-2">
          {!recipientsAvailable && <p className="my-2 text-xs text-mirai-text-muted">以下は{fiscalYearLabel(sourceYear)}の値です。{fiscalYearLabel(year)}の委託構造ではありません。</p>}
          <ScoreProjectStructure key={`${sourceYear}-${item.pid}`} pid={item.pid} year={sourceYear} tab="blocks"
            // 検索欄の見えないタブから来るので、残っていた検索語は消す（見えない条件で0件にならないように）
            onSelectBlock={blockId => { setBlockFilter(blockId); setSearch(''); setTab('recipients'); }} />
        </div>
      )}

      {tab === 'recipients' && (
        <div className="pt-2">
          {!recipientsAvailable ? (
            <p className="py-2 text-xs lg:text-sm text-mirai-text-muted">
              {fiscalYear(year)}年度の支出先・執行実績は未収録です。予算要求の段階のため、この年度の支出先一覧は表示できません。
            </p>
          ) : (
            <>
              <RecipientsStatus recipients={recipients} error={recipientsError} />
              {recipients && recipients.length > 0 && (
                <RecipientsList rows={filtered} rowId={r => ids.get(r) ?? -1} total={recipients.length} spendNetTotal={item.spendNetTotal}
                  showChain={!blockFilter && blockCounts.length >= 2} sort={sort} onSortChange={setSort}
                  emptyMessage={blockFilter && !search.trim() ? 'このブロックに支出先の記載はありません。' : undefined}
                  toolbar={<div className="space-y-1.5">
                    <div className="relative">
                      <input ref={searchRef} type="text" placeholder="支出先名で検索..." value={search} onChange={e => setSearch(e.target.value)} aria-label="支出先名で検索"
                        className="w-full px-3 py-1 pr-8 lg:py-1.5 text-xs lg:text-sm border border-mirai-border rounded-md bg-card text-mirai-text placeholder:text-mirai-text-placeholder outline-none transition-colors focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/40" />
                      {search && (
                        <Button variant="ghost" size="icon-sm" onClick={() => { setSearch(''); searchRef.current?.focus(); }} aria-label="検索語を消す"
                          className="absolute right-1 top-1/2 size-6 -translate-y-1/2 text-mirai-text-muted hover:text-mirai-text">✕</Button>
                      )}
                    </div>
                    {blockCounts.length >= 2
                      ? <ScoreBlockChips pid={item.pid} year={sourceYear} counts={blockCounts} total={recipients.length} value={blockFilter} onChange={setBlockFilter} />
                      : blockFilter && <ScoreBlockFilterChip pid={item.pid} year={sourceYear} blockId={blockFilter} onClear={() => setBlockFilter(null)} />}
                  </div>}
                  notes={blockFilter && <ScoreBlockFilterNotes pid={item.pid} year={sourceYear} blockId={blockFilter} />} />
              )}
            </>
          )}
        </div>
      )}
    </DetailSection>
  );
}
