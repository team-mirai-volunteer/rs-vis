'use client';

import { useEffect, useState } from 'react';
import { POLICY_TOPICS, TOPIC_KEYS, type TopicKey } from '@/app/lib/search/birthrate';
import { normalizeQuery } from '@/app/lib/search/project-search';

type Matches = { key: string; pids: Set<string> | null };

/** 説明文の検索は明示的に選んだ場合だけ。入力・年版が変わったら古い一致は即座に無効にする。 */
export function useQualityDescriptionMatches(sheet: string, query: string) {
  const [result, setResult] = useState<Matches>();
  const [attempt, setAttempt] = useState(0);
  const key = query ? JSON.stringify([sheet, query, attempt]) : '';
  useEffect(() => {
    if (!key) return;
    const abort = new AbortController();
    const timer = window.setTimeout(async () => {
      const params = new URLSearchParams({ year: sheet, q: query, scope: 'details', only: 'details', format: 'ids' });
      try {
        const response = await fetch('/api/search/projects?' + params, { signal: abort.signal });
        if (!response.ok) throw new Error('検索エラー');
        const data = await response.json();
        if (!Array.isArray(data.pids) || !data.pids.every((pid: unknown) => typeof pid === 'string')) {
          throw new Error('事業IDの形式が不正です');
        }
        if (!abort.signal.aborted) setResult({ key, pids: new Set(data.pids) });
      } catch {
        if (!abort.signal.aborted) setResult({ key, pids: null });
      }
    }, 250);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [sheet, query, key]);
  const pids = key && result?.key === key ? result.pids : undefined;
  return { pids, pending: !!key && pids === undefined, failed: pids === null, retry: () => setAttempt(n => n + 1) };
}

// 自動的な同義語展開はせず、利用者が選んだ語だけで再検索する。
function alternatives(query: string) {
  const children = ['子ども', 'こども', '子供'];
  const spelling = children.find(word => query.includes(word));
  if (spelling) return children.filter(word => word !== spelling).map(word => query.replaceAll(spelling, word));
  if (['学校の端末', '学校端末', '学校のタブレット', '一人一台端末', '1人1台端末'].includes(normalizeQuery(query))) {
    return ['GIGAスクール'];
  }
  return [];
}

export function QualitySearchOptions({ query, checked, description, showThemes, onCheck, onSearch, onTopic }: {
  query: string;
  checked: boolean;
  description: ReturnType<typeof useQualityDescriptionMatches>;
  showThemes: boolean;
  onCheck: (checked: boolean) => void;
  onSearch: (text: string) => void;
  onTopic: (key: TopicKey) => void;
}) {
  const topic = showThemes && TOPIC_KEYS.find(key => normalizeQuery(POLICY_TOPICS[key].name) === normalizeQuery(query));
  const suggestions = alternatives(query).filter(term => term.length <= 200);
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-mirai-text-secondary">
    <label className="flex min-h-7 cursor-pointer items-center gap-1.5">
      <input type="checkbox" checked={checked} onChange={e => onCheck(e.target.checked)} className="size-4 accent-primary-accent" />
      目的・概要・現状の課題も検索
    </label>
    {description.pending && <span role="status">説明文を検索中…</span>}
    {description.failed && <span role="alert">説明文を取得できず、通常の検索結果を表示中です。
      <button type="button" onClick={description.retry} className="text-primary-accent underline">再試行</button>
    </span>}
    {suggestions.length > 0 && <div className="flex flex-wrap items-center gap-x-2">
      別の検索語
      {suggestions.map(term => <button type="button" key={term} onClick={() => onSearch(term)}
        className="min-h-7 break-all text-primary-accent underline underline-offset-2">{term}</button>)}
    </div>}
    {topic && <button type="button" onClick={() => onTopic(topic)} className="min-h-7 text-primary-accent underline underline-offset-2">
      検索語を外して「{POLICY_TOPICS[topic].name}」の関連事業を見る
    </button>}
  </div>;
}
