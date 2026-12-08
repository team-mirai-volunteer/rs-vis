'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import type { RecipientRow } from '@/app/lib/api/quality-recipients-loader';
import type { QualityScoreItem } from '@/app/lib/api/quality-scores-loader';
import { fiscalYear, fiscalYearLabel, rsViewUrl } from '@/app/lib/rs-fiscal-year';
import { Button } from '@/components/ui/button';
import { pct } from '@/client/components/quality/score-format';
import { ScoreBlockFilterChip, ScoreBlockFilterNotes, ScoreProjectStructure } from '../ScoreProjectStructure';
import { DetailSection } from './DetailSection';
import { RecipientsList, RecipientsStatus } from './RecipientsList';

type Tab = 'recipients' | 'blocks';

/**
 * 「支出先と委託構造」節。支出先一覧とブロック（再委託）をタブで切り替える。
 * ブロックを選ぶと支出先一覧をそのブロックで絞り込む。
 */
export function RecipientsSection({ id, item, recipients, recipientsError, recipientsAvailable, year, sourceYear }: {
  id: string;
  item: QualityScoreItem;
  recipients: RecipientRow[] | null;
  recipientsError: boolean;
  recipientsAvailable: boolean;
  year: string;
  sourceYear: string;
}) {
  const [tab, setTab] = useState<Tab>('recipients');
  const [blockFilter, setBlockFilter] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    if (!recipients) return [];
    const q = search.trim().toLowerCase();
    return recipients.filter(r => (!blockFilter || r.b === blockFilter) && (!q || r.n.toLowerCase().includes(q)));
  }, [recipients, blockFilter, search]);
  const byBlock = useMemo(() => (recipients && blockFilter ? recipients.filter(r => r.b === blockFilter) : recipients ?? []), [recipients, blockFilter]);

  // 構造の要点（数え方は一覧の列と同じ）
  const facts: string[] = [];
  if (recipientsAvailable && recipients) facts.push(`支出先 ${recipients.length}件`);
  facts.push(`ブロック ${item.blockCount}件`);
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

      <div role="tablist" aria-label="支出先と委託構造" className="mt-3 flex items-end gap-1 border-b border-mirai-border">
        {([['recipients', '支出先一覧'], ['blocks', 'ブロック・再委託']] as const).map(([key, label]) => (
          <Button key={key} variant="ghost" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={`h-auto rounded-none border-b-2 px-2 py-1.5 lg:px-3 lg:py-2 text-xs lg:text-sm font-bold hover:bg-transparent ${tab === key ? 'border-primary text-primary-accent' : 'border-transparent text-mirai-text-muted hover:text-mirai-text-subtle'}`}>
            {label}
            {key === 'recipients' && recipients && (
              <span className="ml-1.5 font-normal tabular-nums text-mirai-text-muted">
                {filtered.length !== recipients.length ? `${filtered.length} / ${recipients.length}件` : `${recipients.length}件`}
              </span>
            )}
          </Button>
        ))}
      </div>

      {tab === 'blocks' && (
        <div className="py-2">
          {!recipientsAvailable && <p className="my-2 text-xs text-mirai-text-muted">以下は{fiscalYearLabel(sourceYear)}の値です。{fiscalYearLabel(year)}の委託構造ではありません。</p>}
          <ScoreProjectStructure key={`${sourceYear}-${item.pid}`} pid={item.pid} year={sourceYear} tab="blocks"
            onSelectBlock={blockId => { setBlockFilter(blockId); setTab('recipients'); }} />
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
              {recipients && recipients.length > 0 && (
                // 検索欄と絞り込みの札は、一覧を下へ読み進めても上に残す（狭い画面は目次バー 41px の下）
                <div className="sticky top-[41px] z-10 -mx-1 mb-1 flex max-w-4xl flex-wrap items-center gap-x-2 gap-y-1.5 bg-card px-1 py-1.5 lg:top-0">
                  <input type="text" placeholder="支出先名で検索..." value={search} onChange={e => setSearch(e.target.value)} aria-label="支出先名で検索"
                    className="min-w-[12rem] flex-1 px-3 py-1 lg:py-1.5 text-xs lg:text-sm border border-mirai-border rounded-md bg-card text-mirai-text placeholder:text-mirai-text-placeholder outline-none transition-colors focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/40" />
                  {blockFilter && <ScoreBlockFilterChip pid={item.pid} year={sourceYear} blockId={blockFilter} onClear={() => setBlockFilter(null)} />}
                </div>
              )}
              {blockFilter && <div className="max-w-4xl"><ScoreBlockFilterNotes pid={item.pid} year={sourceYear} blockId={blockFilter} /></div>}
              <RecipientsStatus recipients={recipients} error={recipientsError} />
              {recipients && recipients.length > 0 && <RecipientsList key={blockFilter ?? 'all'} recipients={byBlock} spendNetTotal={item.spendNetTotal} search={search} />}
            </>
          )}
        </div>
      )}
    </DetailSection>
  );
}
