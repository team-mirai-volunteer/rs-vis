'use client';

import type { ReactNode } from 'react';
import type { QualityScoreItem } from '@/app/lib/api/quality-scores-loader';
import type { PolicyEvaluation } from '@/app/lib/policy-evaluation';
import { fiscalYearLabel } from '@/app/lib/rs-fiscal-year';
import { ProjectBudgetHistory } from '@/client/components/unified-budget/ProjectBudgetHistory';
import { ProjectBudgetRequest } from '@/client/components/unified-budget/ProjectBudgetRequest';
import { formatAmount, pct } from '@/client/components/quality/score-format';
import { UNUSED_TREND_META } from '@/client/components/quality/score-meta';
import { ScoreProjectStructure } from '../ScoreProjectStructure';
import { DetailSection } from './DetailSection';

function Fact({ label, children, note }: { label: string; children: ReactNode; note?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] lg:text-xs text-mirai-text-muted">{label}</dt>
      <dd className="m-0 text-sm lg:text-base font-bold tabular-nums text-mirai-text">{children}</dd>
      {note && <dd className="m-0 text-[11px] lg:text-xs text-mirai-text-muted">{note}</dd>}
    </div>
  );
}

/**
 * 「お金」節。予算・執行の数字はダイアログの中でここにだけ出す（以前は点数の行・政策評価・計算根拠に重複していた）。
 * 数字 → 推移 → 予算内訳 → 概算要求 の順。
 */
export function MoneySection({ id, item, policy, recipientsAvailable, year, sourceYear, desktop, scaleFont }: {
  id: string;
  item: QualityScoreItem;
  policy: PolicyEvaluation | undefined;
  recipientsAvailable: boolean;
  year: string;
  sourceYear: string;
  desktop: boolean;
  scaleFont: (px: number) => number;
}) {
  const unsettled = '未収録';
  const hasExec = policy?.executionRate != null;
  const budgetMismatch = item.axisBudget != null && item.axisBudget < 60;

  return (
    <DetailSection id={id} title="お金">
      <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 xl:grid-cols-5">
        <Fact label="予算">{formatAmount(item.budgetAmount)}</Fact>
        <Fact label="執行" note={hasExec ? `執行率 ${Math.round(policy!.executionRate! * 100)}%` : undefined}>
          {recipientsAvailable ? formatAmount(item.execAmount ?? 0) : unsettled}
        </Fact>
        <Fact label="不用額（繰越を除く）"
          note={policy?.unusedRatio != null ? `予算の ${Math.round(policy.unusedRatio * 100)}%` : undefined}>
          {!hasExec ? '—' : policy!.unusedAmount == null ? '判定不能' : formatAmount(policy!.unusedAmount)}
        </Fact>
        <Fact label="翌年度繰越">{item.carryoverToNext == null ? '未確認' : formatAmount(item.carryoverToNext)}</Fact>
        <Fact label="再委託を除く支出" note={`執行との差 ${pct(item.gapRatio)}${budgetMismatch ? '（収支不一致）' : ''}`}>
          {recipientsAvailable ? formatAmount(item.spendNetTotal) : unsettled}
        </Fact>
      </dl>

      {policy && (
        <div className="mt-3 space-y-0.5 text-xs lg:text-sm text-mirai-text-subtle">
          {!hasExec && <p className="m-0 text-mirai-text-muted">執行実績なし（予備的経費・未着手のため評価対象外）</p>}
          <p className="m-0">
            前年度: {policy.priorExecutionRate != null
              ? `執行率 ${Math.round(policy.priorExecutionRate * 100)}%・不用率 ${policy.priorUnusedRatio == null ? '判定不能' : `${Math.round(policy.priorUnusedRatio * 100)}%`}`
              : '実績なし（傾向は判定不能）'}
            <span className={`ml-2 ${UNUSED_TREND_META[policy.unusedTrend].cls}`}>{UNUSED_TREND_META[policy.unusedTrend].label}</span>
          </p>
          {policy.spendDownRisk && <p className="m-0 text-status-warn">ほぼ消化済だが支出先の個別記載が少ない</p>}
        </div>
      )}

      <div className="mt-4">
        <ProjectBudgetHistory key={`${item.pid}-${desktop ? 'large' : 'default'}`} pid={Number(item.pid)} size={desktop ? 'large' : 'default'} />
      </div>

      <div className="mt-4">
        <h3 className="m-0 mb-1 text-sm lg:text-base font-bold text-mirai-text">予算内訳</h3>
        {!recipientsAvailable && <p className="my-1 text-xs text-mirai-text-muted">以下は{fiscalYearLabel(sourceYear)}の値です。{fiscalYearLabel(year)}額ではありません。</p>}
        <ScoreProjectStructure key={`${sourceYear}-${item.pid}`} pid={item.pid} year={sourceYear} tab="budget" onSelectBlock={() => {}} />
      </div>

      <ProjectBudgetRequest pid={Number(item.pid)} scaleFont={scaleFont} padding="mt-4" />
    </DetailSection>
  );
}
