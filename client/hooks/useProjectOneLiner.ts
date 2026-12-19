'use client';

import { useEffect, useState } from 'react';

/** 事業の1行要約（AI生成）。事業IDごとに結果を覚えておく（null = 要約なし） */
const cache = new Map<string, string | null>();
/** 取得中の要求（一覧の先読みと詳細の単独取得が重ならないように共有する） */
const pending = new Map<string, Promise<void>>();

function remember(items: Record<string, string | null>) {
  for (const [pid, text] of Object.entries(items)) cache.set(pid, text ?? null);
}

/**
 * 一覧に出ている事業の要約をまとめて先に取る。事業詳細を開いた瞬間に見出しへ出せるようにするため。
 * 失敗しても詳細を開いたときに1件ずつ取り直すので、エラーは無視する。
 */
export function prefetchProjectOneLiners(pids: readonly string[]): void {
  const want = [...new Set(pids)].filter(pid => !cache.has(pid) && !pending.has(pid)).slice(0, 200);
  if (want.length === 0) return;
  const req = fetch(`/api/project-oneliner?pids=${want.join(',')}`)
    .then(res => (res.ok ? res.json() : null))
    .then((body: { items?: Record<string, string | null> } | null) => { if (body?.items) remember(body.items); })
    .catch(() => {})
    .finally(() => { for (const pid of want) pending.delete(pid); });
  for (const pid of want) pending.set(pid, req);
}

/** 取得中・失敗・要約なしはいずれも null（見出しに出さないだけなので区別しない） */
export function useProjectOneLiner(pid: string | null | undefined): string | null {
  const [text, setText] = useState<string | null>(() => (pid ? cache.get(pid) ?? null : null));
  useEffect(() => {
    if (!pid) { setText(null); return; }
    if (cache.has(pid)) { setText(cache.get(pid) ?? null); return; }
    setText(null);
    let cancelled = false;
    // 先読みが走っていればその完了を待ち、無ければ（または先読みで取れなければ）1件だけ取る
    const single = () => fetch(`/api/project-oneliner/${encodeURIComponent(pid)}`)
      .then(res => (res.ok ? res.json() : null))
      .then((body: { oneLiner?: string | null } | null) => { if (body) cache.set(pid, body.oneLiner ?? null); });
    (pending.get(pid) ?? Promise.resolve())
      .then(() => (cache.has(pid) ? undefined : single()))
      .then(() => { if (!cancelled) setText(cache.get(pid) ?? null); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [pid]);
  return text;
}
