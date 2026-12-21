'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  FIELD_LABELS, POLICY_TOPICS, TOPIC_KEYS, matchesTopicTerm, RENEWABLE_FILTER, RENEWABLE_TERMS,
  type TopicEvidence, type TopicFilter, type TopicKey, type Match,
} from '@/app/lib/search/birthrate';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import { cn } from '@/lib/utils';

type Editions = Record<string, TopicEvidence[]>;
const BirthrateContext = createContext<Editions>({});

export function BirthrateProvider({ editions, children }: { editions: Editions; children: ReactNode }) {
  return <BirthrateContext.Provider value={editions}>{children}</BirthrateContext.Provider>;
}

/** 少子化対策は従来の事前生成分を使い、追加テーマは選択時にその年版だけ取得する。 */
export function useTopicCandidates(sheet: string, key?: TopicKey) {
  const birthrate = useContext(BirthrateContext)[sheet];
  const [loaded, setLoaded] = useState<{ url: string; rows: TopicEvidence[] | null }>();
  const [attempt, setAttempt] = useState(0);
  const url = key && key !== 'birthrate' ? `/quality-topics/${key}-${sheet}.json` : '';
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    fetch(url, { signal: controller.signal })
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then(data => {
        if (data.key !== key || data.sheet !== sheet || !Array.isArray(data.rows)) throw Error('年版とテーマが一致しません');
        if (!controller.signal.aborted) setLoaded({ url, rows: data.rows });
      })
      .catch(() => { if (!controller.signal.aborted) setLoaded({ url, rows: null }); });
    return () => controller.abort();
  }, [url, key, sheet, attempt]);
  const candidates = !url ? birthrate : loaded?.url === url ? loaded.rows : undefined;
  return { candidates, retry: () => { setLoaded(undefined); setAttempt(n => n + 1); } };
}

export function TopicButtons({ active, onChange }: { active?: TopicKey; onChange: (next: TopicFilter | null) => void }) {
  return <div className="grid w-full grid-cols-3 items-center gap-1 sm:flex sm:w-auto sm:flex-wrap" role="group" aria-label="政策テーマの関連事業">
    {TOPIC_KEYS.map(key => <Button key={key} size="xs" variant="outline"
      aria-pressed={active === key} aria-label={POLICY_TOPICS[key].name + 'の関連事業'}
      className={cn('h-auto min-h-8 gap-1 whitespace-normal rounded-full px-1 text-xs sm:min-h-7 sm:px-2.5',
        active === key ? 'border-primary bg-mirai-surface-teal text-primary-accent' : 'border-mirai-border text-mirai-text-secondary')}
      onClick={() => onChange(active === key ? null : { key, match: 'all', term: '' })}>
      {POLICY_TOPICS[key].name}{active === key && <span aria-hidden>×</span>}
    </Button>)}
  </div>;
}

type ControlsProps = {
  filter: TopicFilter;
  counts: Record<TopicFilter['match'], number>;
  termCounts: Map<string, number>;
  onChange: (next: TopicFilter) => void;
};

export function TopicControls({ filter, counts, termCounts, onChange }: ControlsProps) {
  const { name, terms, exclude } = POLICY_TOPICS[filter.key];
  return <section aria-label={name + 'の絞り込み'} className="w-full space-y-1 text-xs lg:col-start-2 lg:self-start">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <div className="flex flex-wrap gap-1" role="group" aria-label="一致した言葉">
        {([['all', 'すべて'], ['direct', '明記'], ['related', '関連語のみ']] as const).map(([key, label]) =>
          <Button key={key} variant="outline" size="xs" aria-pressed={filter.match === key}
            onClick={() => onChange({ ...filter, match: key })} className={cn(
              'h-8 rounded-full px-2 text-xs sm:h-7',
              filter.match === key ? 'border-primary bg-mirai-surface-teal text-primary-accent' : 'border-mirai-border',
            )}>
            {key === 'direct' && <span className="sr-only sm:not-sr-only">「{name}」と</span>}{label} {counts[key]}件
          </Button>)}
      </div>
      <select aria-label="一致した関連語" value={filter.term} onChange={e => onChange({ ...filter, term: e.target.value })}
        className="h-8 min-w-0 max-w-full rounded-md border border-mirai-border bg-card px-2 text-xs text-mirai-text">
        <option value="">関連語を指定しない</option>
        {filter.key === 'decarbonization' && (
          <option value={RENEWABLE_FILTER}>再エネ関連（{termCounts.get(RENEWABLE_FILTER) ?? 0}件）</option>
        )}
        {terms.map(t => <option key={t} value={t}>{t}（{termCounts.get(t) ?? 0}件）</option>)}
      </select>
    </div>
    <p className="leading-relaxed text-mirai-text-secondary">
      {filter.key === 'decarbonization' && '再エネを含みます。'}
      言葉の一致による候補です。予算は事業全体の額です。<span className="max-sm:hidden">{name}に充てた分を特定できないため、合計は表示しません。</span>
    </p>
    <details className="leading-relaxed">
      <summary className="w-fit cursor-pointer py-0.5 font-medium text-primary-accent">検索した欄・関連語・除外語を見る</summary>
      <div className="space-y-1 rounded-lg border border-mirai-border bg-card p-2 text-mirai-text-secondary">
        <p>関連の薄い事業や漏れがあります。テーマごとの予算額は特定できません。</p>
        <p>{filter.key === 'birthrate'
          ? '「少子化対策」は事業名、目的、概要、現状と課題を検索します。関連語は事業名、目的、概要のみに絞りました。'
          : '事業名、目的、概要を検索します。「現状と課題」のみにある背景説明は含めません。'}
          空白や改行を詰め、各語の最初の一致箇所を示します。同じ年度の同じ事業IDは1件と数えます。</p>
        <p><strong>関連語（{terms.length}語）</strong>　{terms.join('、')}</p>
        {filter.key === 'decarbonization' && <p>「再エネ関連」は、{RENEWABLE_TERMS.join('、')}のどれかに一致した事業です。</p>}
        <p><strong>除外語</strong>　{exclude.join('、')}に含まれる語は数えません。別の箇所で一致した場合は候補に含めます。</p>
        {filter.key === 'birthrate' ? <p>関連語はこのサイトが試しに選んだものです。政策の範囲は<a className="text-primary-accent underline" href="https://www.cfa.go.jp/resources/strategy" target="_blank" rel="noopener noreferrer">こども家庭庁「こども未来戦略」</a>もご参照ください。</p>
          : <p>このサイト独自の検索条件です。政府の公式分類とは異なり、複数のテーマに該当する事業があります。</p>}
        <p>予算現額は各年版の「予算・執行」サマリの歳出予算現額合計です。当初予算に補正・繰越などを反映しています。</p>
      </div>
    </details>
  </section>;
}

const missingBudget = { 'no-row': '対象年度の行なし', blank: '原票の金額欄が空欄', unverified: '原票でご確認ください' };

function Evidence({ match }: { match: Match }) {
  const { field, term, excerpt, offset } = match;
  return <p className="break-words text-xs leading-relaxed text-mirai-text-secondary">
    <span className="mr-2 text-xs font-bold text-mirai-text-subtle">{FIELD_LABELS[field]}</span>
    {excerpt.slice(0, offset)}<mark className="rounded-sm bg-amber-100 text-mirai-text">{term}</mark>{excerpt.slice(offset + term.length)}
  </p>;
}

type ReasonProps = { row: TopicEvidence; term: string };
function firstMatch({ row, term }: ReasonProps) {
  return row.matches.find(m => matchesTopicTerm(m.term, term)) ?? row.matches[0];
}

export function TopicReasonButton({ row, term, expanded, onToggle }: ReasonProps & {
  expanded: boolean; onToggle: () => void;
}) {
  const first = firstMatch({ row, term });
  const Icon = expanded ? ChevronDown : ChevronRight;
  return <button type="button" aria-expanded={expanded} onClick={e => { e.stopPropagation(); onToggle(); }}
    className="mt-0.5 flex min-h-8 flex-wrap items-center gap-x-1.5 text-left text-xs text-primary-accent hover:underline sm:min-h-6">
    <span className="inline-flex items-center gap-0.5 font-medium">
      <Icon size={13} aria-hidden />
      {row.direct && term !== RENEWABLE_FILTER ? `「${row.matches[0].term}」と明記` : `関連語「${first.term}」`}
    </span>
    <span className="underline underline-offset-2">根拠・原票</span>
    <span className="hidden text-mirai-text-secondary sm:inline" title={typeof row.budget === 'number' ? row.budget.toLocaleString('ja-JP') + '円' : undefined}>
      {typeof row.budget === 'number' ? formatBudgetFromYen(row.budget) : missingBudget[row.budget]}
    </span>
  </button>;
}

export function TopicReason({ row, sheet, term }: ReasonProps & { sheet: string }) {
  const first = firstMatch({ row, term });
  const others = row.matches.filter(m => m !== first);
  return <div className="space-y-1.5 rounded-lg bg-mirai-surface p-2 text-xs">
    <Evidence match={first} />
    {others.map(match => <Evidence key={match.term} match={match} />)}
    <a className="inline-flex min-h-7 items-center gap-1 text-primary-accent underline underline-offset-2"
      href={row.sheetId ? `https://rssystem.go.jp/project/${row.sheetId}` : `https://rssystem.go.jp/download-csv/${sheet}`}
      target="_blank" rel="noopener noreferrer">
      {row.sheetId ? '原票を開く' : '原資料（CSV）'}<ExternalLink size={13} aria-hidden />
    </a>
  </div>;
}
