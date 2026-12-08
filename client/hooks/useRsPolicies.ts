'use client';

/** /quality の「施策」表示のデータ取得（/api/rs-policies と /api/rs-policies/[policyId]） */
import { useEffect, useState } from 'react';
import type { RsPoliciesResponse } from '@/app/api/rs-policies/route';
import type { RsPolicyDetailResponse } from '@/app/api/rs-policies/[policyId]/route';

type Loadable<T> = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: T };

function useJson<T>(url: string | null): Loadable<T> | null {
  const [state, setState] = useState<{ url: string; value: Loadable<T> } | null>(null);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    setState({ url, value: { status: 'loading' } });
    fetch(url)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data: T) => { if (alive) setState({ url, value: { status: 'ready', data } }); })
      .catch(() => { if (alive) setState({ url, value: { status: 'error' } }); });
    return () => { alive = false; };
  }, [url]);
  if (!url) return null;
  return state?.url === url ? state.value : { status: 'loading' };
}

export function useRsPolicyTree(year: string) {
  return useJson<RsPoliciesResponse>(`/api/rs-policies?year=${year}`)!;
}

export function useRsPolicyDetail(year: string, policyId: string | null) {
  return useJson<RsPolicyDetailResponse>(policyId ? `/api/rs-policies/${encodeURIComponent(policyId)}?year=${year}` : null);
}
