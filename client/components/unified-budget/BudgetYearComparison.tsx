import { compareBudgetYear, type BudgetYear } from '@/app/lib/project-budget-comparison';
import { comparisonRate, comparisonYen, comparisonYenPair } from '@/client/lib/formatBudgetChange';
import { cn } from '@/lib/utils';
import { BudgetYearBreakdown } from './BudgetYearBreakdown';

function Amount({ value, label, pending = false }: { value: number | null; label: string | null; pending?: boolean }) {
  if (value === null) return <span className="text-mirai-text-muted">{pending ? '未確定' : '記載なし'}</span>;
  return <span className="whitespace-nowrap" title={value.toLocaleString('ja-JP') + '円'}>{label}</span>;
}

function AmountPair({ before, after, year, beforePending, afterPending }: {
  before: number | null; after: number | null; year: number; beforePending?: boolean; afterPending?: boolean;
}) {
  const [left, right] = comparisonYenPair(before, after);
  return <span className="flex flex-wrap items-baseline gap-x-1">
    <span><span className="sr-only">{year - 1}年度 </span><Amount value={before} label={left} pending={beforePending} /></span>
    <span className="whitespace-nowrap"><span aria-hidden>→ </span><span className="sr-only">{year}年度 </span><Amount value={after} label={right} pending={afterPending} /></span>
  </span>;
}

export function BudgetYearComparison({ years, year, sheetYear, hasCarryoverToNextColumn, narrow, onYearChange }: {
  years: BudgetYear[];
  year: number;
  sheetYear: number;
  hasCarryoverToNextColumn: boolean;
  narrow: boolean;
  onYearChange: (year: number) => void;
}) {
  const result = compareBudgetYear(years, year);
  const current = years.find(p => p.fiscalYear === year);
  const prior = year - 1;
  const { execution, request, difference } = result.request;
  return <section aria-label="年度比較" className="mt-2 text-xs text-mirai-text tabular-nums">
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
      <label className="inline-flex items-center gap-2 font-bold">
        年度比較
        <select aria-label="比較する年度" className="min-h-8 rounded-lg border border-mirai-border bg-card px-2 text-primary-accent"
          value={year} onChange={e => onYearChange(Number(e.target.value))}>
          {years.map(p => <option key={p.fiscalYear} value={p.fiscalYear}>{p.fiscalYear - 1} → {p.fiscalYear}年度</option>)}
        </select>
      </label>
      <span className="text-[11px] text-mirai-text-subtle">{sheetYear}年版レビューシート</span>
    </div>
    <div aria-live="polite" aria-atomic="true">
      <ul aria-label="同じ区分での前年比" className="mt-1 divide-y divide-mirai-border">
        {(['initialBudget', 'executedAmount'] as const).map(key => {
          const { before, after, difference: delta, rate } = result[key];
          const actual = key === 'executedAmount';
          return <li key={key} className={cn('grid items-baseline gap-x-2 gap-y-0.5 py-2',
            narrow ? 'grid-cols-[auto_1fr]' : 'grid-cols-[4.5em_minmax(0,1fr)_minmax(0,0.93fr)]')}>
            <span className="font-bold">{actual ? '執行額' : '当初予算'}</span>
            <span className={cn('text-mirai-text-secondary', narrow && 'col-span-2 row-start-2')}>
              <AmountPair before={before} after={after} year={year} beforePending={actual && prior >= sheetYear} afterPending={actual && year >= sheetYear} />
            </span>
            <span className="flex flex-wrap items-baseline justify-end gap-x-1.5 text-right">
              {delta === null ? <span className="text-mirai-text-muted">比較できません</span> : <>
                <strong><span className="sr-only">増減額 </span><Amount value={delta} label={comparisonYen(delta, true)} /></strong>
                <span className="text-primary-accent">
                  <span className="sr-only">増減率 </span>{rate === null ? (before === 0 ? '率なし（前年0円）' : '率なし') : comparisonRate(rate)}
                </span>
              </>}
            </span>
          </li>;
        })}
      </ul>
      {current && <BudgetYearBreakdown point={current} sheetYear={sheetYear} hasCarryoverToNextColumn={hasCarryoverToNextColumn} />}
      <div className="mt-1 border-t border-mirai-border pt-2 text-[11px] text-mirai-text-secondary">
        <p className="font-medium"><span className="mr-1.5 rounded bg-muted px-1 py-0.5">参考</span>{prior}年度執行額 → {year}年度概算要求</p>
        <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <AmountPair before={execution} after={request} year={year} beforePending={prior >= sheetYear} />
          {difference !== null && <span>差額 <Amount value={difference} label={comparisonYen(difference, true)} /></span>}
        </div>
        {difference !== null && <p className="mt-1">実際に使った額と翌年度に求めた額の差です。予算の増減は当初予算同士で比べます。</p>}
      </div>
    </div>
    {(result.initialBudget.difference !== null || result.executedAmount.difference !== null || difference !== null) &&
      <p className="mt-1.5 text-[11px] text-mirai-text-subtle">差額・増減率は丸める前の金額（円）で計算しています。</p>}
  </section>;
}
