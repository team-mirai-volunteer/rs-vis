import type { BudgetYear } from '@/app/lib/project-budget-comparison';
import { comparisonYen } from '@/client/lib/formatBudgetChange';

export const budgetAdjustments = [
  { key: 'supplementaryBudget', label: '補正予算' },
  { key: 'carryoverFromPrevious', label: '前年度からの繰越し' },
  { key: 'reserveFund', label: '予備費等' },
] as const;

const breakdown = [
  { key: 'initialBudget', label: '当初予算' },
  ...budgetAdjustments,
  { key: 'totalBudget', label: '予算現額' },
] as const;

function yen(value: number | null) {
  return value === null ? '記載なし' : value.toLocaleString('ja-JP') + '円';
}

/** 概算要求だけの年度には内訳を出さない。翌年度への繰越額は予算現額の内訳と分ける。 */
export function BudgetYearBreakdown({ point, sheetYear, hasCarryoverToNextColumn }: {
  point: BudgetYear; sheetYear: number; hasCarryoverToNextColumn: boolean;
}) {
  if (!breakdown.some(({ key }) => point[key] !== null) && point.carryoverToNext === null) return null;
  const outgoing = !hasCarryoverToNextColumn
    ? `${sheetYear}年版に項目なし`
    : point.fiscalYear >= sheetYear ? '未確定' : yen(point.carryoverToNext);
  return <details className="my-1 rounded-lg bg-mirai-surface px-2.5 py-1.5">
    <summary className="cursor-pointer text-primary-accent">
      <span className="font-bold">{point.fiscalYear}年度の予算内訳</span>
      {budgetAdjustments.map(({ key, label }) => {
        const amount = point[key];
        if (amount === null || amount === 0) return null;
        return <span key={key} className="ml-2 inline-block whitespace-nowrap text-mirai-text-secondary">
          {key === 'carryoverFromPrevious' ? '前年度繰越' : label} {comparisonYen(amount)}
        </span>;
      })}
    </summary>
    <dl className="mt-2" aria-label={`${point.fiscalYear}年度の予算内訳`}>
      {breakdown.map(({ key, label }) => <div key={key}
        className={`flex flex-wrap justify-between gap-x-2 py-0.5 ${key === 'totalBudget' ? 'mt-1 border-t border-mirai-border pt-1 font-bold' : ''}`}>
        <dt>{label}</dt><dd className="ml-auto">{yen(point[key])}</dd>
      </div>)}
    </dl>
    <div className="mt-2 flex flex-wrap justify-between gap-x-2 text-mirai-text-secondary">
      <span>翌年度への繰越し</span><span className="ml-auto">{outgoing}</span>
    </div>
    <p className="mt-1 text-[11px] leading-relaxed text-mirai-text-subtle">
      予算現額には前年度からの繰越額を含みます。翌年度への繰越額は加算しません。
    </p>
  </details>;
}
