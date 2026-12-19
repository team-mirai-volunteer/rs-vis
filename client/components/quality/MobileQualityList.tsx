import type { ReactNode } from 'react';
import type { QualityScoreItem } from '@/app/lib/api/quality-scores-loader';
import type { PolicyEvaluation } from '@/app/lib/policy-evaluation';
import { endDescription, hasBothEndEntries } from '@/app/lib/project-period';
import { fiscalYearLabel } from '@/app/lib/rs-fiscal-year';
import { Button } from '@/components/ui/button';
import { formatGrossSpending, formatNetSpending, formatScoreBudget, formatScoreExecution, scoreColor } from './score-format';
import { RecommendationBadge, PersistentUnusedMark } from './score-meta';

export function MobileQualityList({ items, policies, requestYear, sourceYear, onOpen, reasonFor }: {
  reasonFor?: (pid: string) => ReactNode;
  items: QualityScoreItem[]; policies: Map<string, PolicyEvaluation> | null; requestYear: boolean; sourceYear: string; onOpen: (pid: string) => void;
}) {
  return <ul aria-label="事業の評価" className="divide-y divide-mirai-border md:hidden">
    {items.map(item => {
      const policy = policies?.get(item.pid);
      return <li key={item.pid} className="space-y-3 p-4">
        <div><p className="text-xs text-mirai-text-muted">{item.ministry} · PID {item.pid}</p>
          <h2 className="mt-1 break-words text-sm font-bold leading-relaxed">{item.name}</h2>
          {hasBothEndEntries(item) && <p className="mt-1 text-xs text-mirai-text-secondary">{endDescription(item)}</p>}
          {reasonFor?.(item.pid)}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-xs">総合点 <strong className={`text-lg tabular-nums ${scoreColor(policy?.overallScore ?? null)}`}>{policy?.overallScore ?? '未評価'}</strong></p>
          {policy && <><RecommendationBadge policy={policy} startYear={item.startYear} sourceYear={sourceYear} /><PersistentUnusedMark policy={policy} /></>}
        </div>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs tabular-nums">
          <div><dt className="text-mirai-text-muted">{requestYear ? '予算額（要求）' : '予算額'}</dt>
            <dd className="mt-0.5 font-bold">{formatScoreBudget(item)}</dd></div>
          <div><dt className="text-mirai-text-muted">執行額</dt>
            <dd className="mt-0.5 font-bold">{requestYear ? '未収録' : formatScoreExecution(item)}</dd></div>
          {requestYear && <div className="col-span-2 border-t border-border pt-2 text-mirai-text-muted">
            <dt className="sr-only">支出の対象年度</dt><dd>{fiscalYearLabel(sourceYear)}の支出</dd>
          </div>}
          <div><dt className="text-mirai-text-muted">実質支出額</dt>
            <dd className="mt-0.5 font-bold">{formatNetSpending(item)}</dd></div>
          <div><dt className="text-mirai-text-muted">支出先合計（重複注意）</dt>
            <dd className="mt-0.5">{formatGrossSpending(item)}</dd></div>
        </dl>
        <Button variant="outline" size="sm" className="w-full" onClick={() => onOpen(item.pid)}>評価・支出先の詳細</Button>
      </li>;
    })}
  </ul>;
}
