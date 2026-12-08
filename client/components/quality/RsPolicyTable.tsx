'use client';

/**
 * /quality の「施策」表示（試作）。府省 > 政策 > 施策 の木に、配下の事業数・予算額・執行額・AI 総合点（加重平均）を並べる。
 * 行を選ぶと右（狭い画面では下）にその施策の事業一覧を出し、事業名から事業の詳細ダイアログを開く。
 *
 * 金額は按分していない（複数の施策に紐づく事業はそれぞれに全額）。数え方は app/lib/rs-policy.ts。
 */
import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import LoadingSpinner from '@/client/components/LoadingSpinner';
import { formatAmount, scoreColor } from '@/client/components/quality/score-format';
import { policyDisplayName, type RsPolicyTreeRow } from '@/app/lib/rs-policy';
import { useRsPolicyDetail, useRsPolicyTree } from '@/client/hooks/useRsPolicies';

type SortKey = 'order' | 'execution' | 'budget' | 'projectCount' | 'score';

const LEVEL_LABEL = { 1: '府省', 2: '政策', 3: '施策' } as const;
const normalize = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase();

export function RsPolicyTable({ year, isRequestYear, onOpenProject }: {
  year: string;
  /** 2026（要求額ベース）: 予算額は要求額、執行額は無い */
  isRequestYear: boolean;
  onOpenProject: (pid: string) => void;
}) {
  const tree = useRsPolicyTree(year);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>(isRequestYear ? 'budget' : 'execution');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const rows = useMemo(() => (tree.status === 'ready' ? tree.data.rows : []), [tree]);
  const byId = useMemo(() => new Map(rows.map(r => [r.id, r])), [rows]);

  // 検索: 名前が一致したノードと、その祖先を出す（祖先は自動で開く）
  const matched = useMemo(() => {
    const q = normalize(query);
    if (!q) return null;
    const show = new Set<string>();
    for (const r of rows) {
      if (!normalize(r.name).includes(q)) continue;
      for (let x: RsPolicyTreeRow | undefined = r; x; x = x.parentId ? byId.get(x.parentId) : undefined) show.add(x.id);
    }
    return show;
  }, [rows, byId, query]);

  const visible = useMemo(() => {
    const value = (r: RsPolicyTreeRow) => (sort === 'execution' ? r.execution : sort === 'budget' ? r.budget : sort === 'projectCount' ? r.projectCount : sort === 'score' ? r.score ?? -1 : 0);
    const sortIds = (ids: string[]) => {
      const list = ids.map(id => byId.get(id)!).filter(Boolean);
      if (sort === 'order') return list;
      // 受け皿（関連しないもの）は並べ替えても末尾
      return [...list].sort((a, b) => Number(a.unaffiliated) - Number(b.unaffiliated) || value(b) - value(a));
    };
    const out: RsPolicyTreeRow[] = [];
    const walk = (r: RsPolicyTreeRow) => {
      if (matched && !matched.has(r.id)) return;
      out.push(r);
      if (matched || expanded.has(r.id)) sortIds(r.childIds).forEach(walk);
    };
    sortIds(rows.filter(r => r.level === 1).map(r => r.id)).forEach(walk);
    return out;
  }, [rows, byId, expanded, matched, sort]);

  const toggle = (id: string) => setExpanded(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  if (tree.status === 'loading') return <div className="flex flex-1 items-center justify-center"><LoadingSpinner /></div>;
  if (tree.status === 'error') return <p className="p-4 text-sm text-destructive">政策体系のデータを読み込めませんでした。</p>;

  const { metadata } = tree.data;
  const amountLabel = isRequestYear ? '要求額' : '予算額';
  const sortButtons: Array<[SortKey, string]> = [['order', '体系順'], ...(isRequestYear ? [] : [['execution', '執行額'] as [SortKey, string]]),
    ['budget', amountLabel], ['projectCount', '事業数'], ['score', 'AI総合点']];

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-mirai-border bg-card px-3 py-2">
          <label className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-mirai-text-muted" />
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="政策・施策名で探す"
              className="h-8 w-56 rounded-md border border-mirai-border bg-background pl-7 pr-7 text-xs" />
            {query && <button type="button" aria-label="検索を消す" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-mirai-text-muted"><X className="h-3.5 w-3.5" /></button>}
          </label>
          <div role="group" aria-label="並べ替え" className="flex items-center gap-1 text-xs">
            <span className="text-mirai-text-muted">並び</span>
            {sortButtons.map(([key, label]) => (
              <Button key={key} size="sm" variant="ghost" aria-pressed={sort === key} onClick={() => setSort(key)}
                className={cn('h-7 px-2 text-xs', sort === key ? 'bg-mirai-surface-teal text-primary-accent' : 'text-mirai-text-subtle')}>{label}</Button>
            ))}
          </div>
          {!matched && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-mirai-text-subtle"
            onClick={() => setExpanded(expanded.size ? new Set() : new Set(rows.filter(r => r.level === 1).map(r => r.id)))}>
            {expanded.size ? 'すべて閉じる' : '政策まで開く'}
          </Button>}
          <span className="ml-auto text-[11px] text-mirai-text-muted">
            {metadata.counts.projects.toLocaleString()}事業・施策{metadata.counts.policiesUsed.toLocaleString()}／
            複数の施策に属する事業 {metadata.counts.multiPolicy.toLocaleString()}（各施策に全額を計上）
          </span>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full min-w-[760px] table-fixed border-collapse text-xs">
            <colgroup>
              <col />
              <col style={{ width: 64 }} />
              <col style={{ width: 96 }} />
              {!isRequestYear && <col style={{ width: 96 }} />}
              <col style={{ width: 92 }} />
              <col style={{ width: 104 }} />
            </colgroup>
            <thead className="sticky top-0 z-10 bg-mirai-surface text-mirai-text-subtle">
              <tr>
                <th className="px-2 py-2 text-left">府省 › 政策 › 施策</th>
                <th className="px-2 py-2 text-right">事業数</th>
                <th className="px-2 py-2 text-right">{amountLabel}</th>
                {!isRequestYear && <th className="px-2 py-2 text-right">執行額</th>}
                <th className="px-2 py-2 text-right" title="配下の事業の AI 総合点（試行）を執行額で加重平均">AI総合点</th>
                <th className="px-2 py-2 text-right" title="この行の外の施策にも紐づく事業の数（金額が他の施策と重なっている）">他の施策と重複</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(r => {
                const open = !!matched || expanded.has(r.id);
                const hasChildren = r.childIds.length > 0;
                return (
                  <tr key={r.id} className={cn('border-b border-mirai-border/60 hover:bg-mirai-surface', selectedId === r.id && 'bg-mirai-surface-teal/60', r.level === 1 && 'font-bold')}>
                    <td className="px-2 py-1.5">
                      <div className="flex min-w-0 items-start gap-1" style={{ paddingLeft: (r.level - 1) * 18 }}>
                        {hasChildren
                          ? <button type="button" aria-label={open ? '閉じる' : '開く'} aria-expanded={open} onClick={() => toggle(r.id)} disabled={!!matched}
                              className="mt-0.5 shrink-0 text-mirai-text-muted hover:text-primary">{open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}</button>
                          : <span className="w-3.5 shrink-0" />}
                        {r.level === 1
                          ? <button type="button" onClick={() => toggle(r.id)} className="min-w-0 text-left">{r.name}</button>
                          : <button type="button" onClick={() => setSelectedId(r.id)} title={r.name}
                              className={cn('min-w-0 text-left underline-offset-2 hover:underline', r.unaffiliated ? 'text-mirai-text-muted' : 'text-primary')}>
                              <span className="mr-1 rounded bg-mirai-surface px-1 text-[10px] font-normal text-mirai-text-muted">{LEVEL_LABEL[r.level]}</span>
                              {policyDisplayName(r.name, r.unaffiliated)}
                            </button>}
                      </div>
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{r.projectCount.toLocaleString()}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-mirai-text-subtle">{formatAmount(r.budget)}</td>
                    {!isRequestYear && <td className="px-2 py-1.5 text-right tabular-nums">{formatAmount(r.execution)}</td>}
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      <span className={cn('font-bold', scoreColor(r.score))}>{r.score ?? '—'}</span>
                      {r.scoreCoverage !== null && r.scoreCoverage < 0.995 && <span className="ml-1 text-[10px] text-mirai-text-muted" title="金額のうち AI 評価のある事業の割合">{Math.round(r.scoreCoverage * 100)}%</span>}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-mirai-text-muted">{r.sharedProjects ? `${r.sharedProjects}事業` : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {matched && visible.length === 0 && <p className="p-4 text-sm text-mirai-text-muted">「{query}」に一致する政策・施策はありません。</p>}
        </div>
      </div>
      {selectedId && <PolicyDetailPane year={year} policyId={selectedId} isRequestYear={isRequestYear}
        onClose={() => setSelectedId(null)} onOpenProject={onOpenProject} />}
    </div>
  );
}

function PolicyDetailPane({ year, policyId, isRequestYear, onClose, onOpenProject }: {
  year: string; policyId: string; isRequestYear: boolean; onClose: () => void; onOpenProject: (pid: string) => void;
}) {
  const detail = useRsPolicyDetail(year, policyId);
  return (
    <aside className="flex max-h-[50vh] min-h-0 shrink-0 flex-col border-t border-mirai-border bg-card lg:max-h-none lg:w-[440px] lg:border-l lg:border-t-0">
      <div className="flex items-start gap-2 border-b border-mirai-border px-3 py-2">
        <div className="min-w-0 flex-1">
          {detail?.status === 'ready' && <>
            <p className="text-[11px] text-mirai-text-muted">{detail.data.path.slice(0, -1).map(n => policyDisplayName(n)).join(' › ')}</p>
            <h2 className="text-sm font-bold text-mirai-text">{policyDisplayName(detail.data.path.at(-1) ?? '', detail.data.row.unaffiliated)}</h2>
          </>}
        </div>
        <Button size="sm" variant="ghost" aria-label="閉じる" onClick={onClose} className="h-7 w-7 p-0"><X className="h-4 w-4" /></Button>
      </div>
      {detail?.status === 'loading' && <div className="flex flex-1 items-center justify-center p-6"><LoadingSpinner /></div>}
      {detail?.status === 'error' && <p className="p-3 text-sm text-destructive">事業一覧を読み込めませんでした。</p>}
      {detail?.status === 'ready' && (() => {
        const { row, projects } = detail.data;
        return <>
          <div className="grid grid-cols-3 gap-2 border-b border-mirai-border px-3 py-2 text-xs">
            <div><div className="text-mirai-text-muted">事業</div><div className="font-bold tabular-nums">{row.projectCount.toLocaleString()}</div></div>
            <div><div className="text-mirai-text-muted">{isRequestYear ? '要求額' : '執行額'}</div><div className="font-bold tabular-nums">{formatAmount(isRequestYear ? row.budget : row.execution)}</div></div>
            <div><div className="text-mirai-text-muted">AI総合点（試行）</div><div className={cn('font-bold tabular-nums', scoreColor(row.score))}>{row.score ?? '—'}</div></div>
          </div>
          {row.sharedProjects > 0 && <p className="border-b border-mirai-border px-3 py-2 text-[11px] leading-relaxed text-mirai-text-muted">
            このうち {row.sharedProjects}事業{isRequestYear ? '' : `（執行額 ${formatAmount(row.sharedExecution)}）`}は他の施策にも属し、そちらにも全額を数えています。下の一覧では「他の施策にも」と表示しています。
          </p>}
          <ul className="min-h-0 flex-1 overflow-auto">
            {projects.map(p => (
              <li key={p.pid} className="flex items-baseline gap-2 border-b border-mirai-border/60 px-3 py-1.5 text-xs">
                <button type="button" onClick={() => onOpenProject(p.pid)} className="min-w-0 flex-1 text-left text-primary underline-offset-2 hover:underline" title={p.name}>
                  <span className="line-clamp-2">{p.name}</span>
                </button>
                <span className="shrink-0 text-[10px] text-mirai-text-muted">
                  {p.otherMinistry && <span className="mr-1" title="事業の府省">{p.ministry}</span>}
                  {p.policyCount > 1 && <span className="mr-1 rounded bg-mirai-surface px-1" title={`${p.policyCount}つの施策に属する`}>他の施策にも</span>}
                </span>
                <span className="w-16 shrink-0 text-right tabular-nums">{formatAmount(isRequestYear ? p.budget : p.execution)}</span>
                <span className={cn('w-7 shrink-0 text-right font-bold tabular-nums', scoreColor(p.score))}>{p.score ?? '—'}</span>
              </li>
            ))}
          </ul>
        </>;
      })()}
      <p className="flex items-center gap-1 border-t border-mirai-border px-3 py-1.5 text-[10px] text-mirai-text-muted">
        出典: 行政事業レビュー見える化サイト（内閣官房）の政策・施策の記載。<ExternalLink className="h-3 w-3" />各事業の詳細から府省の政策評価ページへ
      </p>
    </aside>
  );
}
