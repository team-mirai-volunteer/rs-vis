'use client';

/**
 * 事業の内容（目的・概要・現状と課題）の全文検索。/api/search/projects?scope=details を引く。
 * 事業名の一致はクライアント側でノードから引けるので、ここでは内容だけに一致した事業を返す。
 */
import { useEffect, useState } from 'react';

export interface ProjectContentHit {
  pid: string;
  /** マッチ箇所の前後の抜粋 */
  excerpt: string;
}

export type ProjectContentSearchState =
  | { status: 'idle' }
  | { status: 'loading' }
  /** totalHits は内容だけに一致した事業の総数（hits は関連度の高い順の上位 LIMIT 件まで） */
  | { status: 'ready'; hits: ProjectContentHit[]; totalHits: number }
  | { status: 'error' };

const DEBOUNCE_MS = 300;
const LIMIT = 100;

/** query が空、または year が null（RS の内容データが無い年度）なら検索しない */
export function useProjectContentSearch(query: string, year: number | null): ProjectContentSearchState {
  const q = query.trim();
  const key = q && year !== null ? `${year}\u0000${q}` : null;
  const [state, setState] = useState<{ key: string; value: ProjectContentSearchState } | null>(null);

  useEffect(() => {
    if (!key || year === null) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      const url = `/api/search/projects?q=${encodeURIComponent(q)}&year=${year}&scope=details&only=details&sort=relevance&limit=${LIMIT}`;
      fetch(url, { signal: ctrl.signal })
        .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((body: { metadata?: { totalHits?: number }; items?: Array<{ pid: string; excerpt?: string }> }) => {
          const hits = (body.items ?? []).map(i => ({ pid: String(i.pid), excerpt: i.excerpt ?? '' }));
          setState({ key, value: { status: 'ready', hits, totalHits: body.metadata?.totalHits ?? hits.length } });
        })
        .catch(e => {
          if ((e as Error).name !== 'AbortError') setState({ key, value: { status: 'error' } });
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [key, q, year]);

  if (!key) return { status: 'idle' };
  return state?.key === key ? state.value : { status: 'loading' };
}
