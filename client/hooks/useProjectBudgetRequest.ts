'use client';

import { useEffect, useState } from 'react';
import { fetchProjectBudgetRequest } from '@/client/lib/project-budget-request';
import type { BudgetRequestProjectReport } from '@/types/budget-request-links';

const cache = new Map<string, BudgetRequestProjectReport>();

export function useProjectBudgetRequest(pid: string) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ pid: string; data: BudgetRequestProjectReport | null }>();
  useEffect(() => {
    if (cache.has(pid)) return;
    const controller = new AbortController();
    // AbortSignal.any が使えないブラウザでも、タイムアウトと事業の切り替えを区別する。
    let active = true;
    const timer = window.setTimeout(() => controller.abort(), 30_000);
    fetchProjectBudgetRequest(pid, controller.signal).then(data => {
      if (!active) return;
      cache.set(pid, data);
      setResult({ pid, data });
    }).catch(() => {
      if (active) setResult({ pid, data: null });
    }).finally(() => window.clearTimeout(timer));
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [pid, attempt]);
  const data = cache.get(pid) ?? (result?.pid === pid ? result.data : undefined);
  return { data, retry: () => { setResult(undefined); setAttempt(n => n + 1); } };
}
