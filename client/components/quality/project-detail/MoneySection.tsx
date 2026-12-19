'use client';

import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import type { QualityScoreItem } from '@/app/lib/api/quality-scores-loader';
import type { PolicyEvaluation } from '@/app/lib/policy-evaluation';
import { reportedAmount } from '@/app/lib/quality-amounts';
import { fiscalYear, fiscalYearLabel } from '@/app/lib/rs-fiscal-year';
import { ProjectBudgetHistory } from '@/client/components/unified-budget/ProjectBudgetHistory';
import { ProjectBudgetRequest } from '@/client/components/unified-budget/ProjectBudgetRequest';
import { formatAmount, formatScoreBudget, formatNetSpending, spendingComparisonNote, formatScoreExecution, pct } from '@/client/components/quality/score-format';
import { AmountRevisionNotice } from './AmountRevisionNotice';
import { UNUSED_TREND_META } from '@/client/components/quality/score-meta';
import { ScoreProjectStructure } from '../ScoreProjectStructure';
import { DetailSection } from './DetailSection';

/** 数字 1 項目。狭い画面ではラベルと注記が枠内で折り返す。 */
function Fact({ label, children, note, noteClassName, title, missing }: {
  label: string; children: ReactNode; note?: ReactNode; noteClassName?: string; title?: string; missing?: boolean;
}) {
  return (
    <div className="min-w-0" title={title}>
      <dt className="flex flex-wrap items-baseline gap-x-1 text-[11px] text-mirai-text-muted">
        {label}
        {note && <span className={noteClassName ?? 'text-mirai-text-subtle'}>{note}</span>}
      </dt>
      <dd className={`m-0 break-words font-bold tabular-nums text-mirai-text ${missing ? 'text-[13px]' : 'text-sm lg:text-[15px]'}`}>{children}</dd>
    </div>
  );
}

/**
 * 予算・執行の節（見出しは推移グラフの「予算・執行額の推移」が兼ねる）。予算・執行の数字はダイアログの中でここにだけ出す（以前は点数の行・政策評価・計算根拠に重複していた）。
 * 推移 → 数字 → 前年度｜概算要求（1 行）→ 予算内訳（閉じた状態）の順。数字の 5 項目は幅に応じて 2・3・5 列にする。
 */
export function MoneySection({ id, item, policy, recipientsAvailable, year, sourceYear, scaleFont, className }: {
  id: string;
  item: QualityScoreItem;
  policy: PolicyEvaluation | undefined;
  recipientsAvailable: boolean;
  year: string;
  sourceYear: string;
  scaleFont: (px: number) => number;
  className?: string;
}) {
  const [showBreakdown, setShowBreakdown] = useState(false);
  const unsettled = '未収録';
  const hasExec = policy?.executionRate != null;
  const comparisonNote = recipientsAvailable ? spendingComparisonNote(item) : undefined;
  const budgetMismatch = recipientsAvailable && !comparisonNote && item.axisBudget != null && item.axisBudget < 60;

  return (
    <DetailSection id={id} label="予算・執行" className={className}>
      {/* 推移を先頭に。開いた瞬間に金額の動きが見えるようにする */}
      {/* 見出しの大きさを他の節（16px）とそろえるため、狭い画面でも large で描く */}
      <ProjectBudgetHistory key={`${item.pid}-${year}`} pid={Number(item.pid)} size="large" comparisonYear={fiscalYear(year)} />

      {recipientsAvailable && item.amountRevision && <AmountRevisionNotice revision={item.amountRevision} />}
      <h4 className="mb-1 mt-3 flex flex-wrap items-baseline gap-x-2 text-xs font-bold text-mirai-text-subtle">
        <span>{fiscalYearLabel(year)}の内訳</span>
        <span className="font-normal">{sourceYear}年版レビューシート</span>
      </h4>
      <dl className="m-0 grid grid-cols-2 gap-x-3 gap-y-2.5 rounded-xl bg-mirai-surface px-3 py-2.5 min-[390px]:grid-cols-3 max-sm:[&>div:last-child]:col-span-2 sm:grid-cols-5 lg:grid-cols-3 xl:grid-cols-5">
        <Fact label={recipientsAvailable ? '予算現額' : '要求額'} missing={reportedAmount(item, 'budgetAmount') === null}>
          {formatScoreBudget(item)}
        </Fact>
        <Fact label="執行" missing={reportedAmount(item, 'execAmount') === null}
          note={hasExec && !item.amountRevision ? `${Math.round(policy!.executionRate! * 100)}%` : undefined}
          title={hasExec && !item.amountRevision ? '執行率（執行額 ÷ 予算現額）' : undefined}>
          {recipientsAvailable ? formatScoreExecution(item) : unsettled}
        </Fact>
        <Fact label="不用額" note={policy?.unusedRatio != null ? `${Math.round(policy.unusedRatio * 100)}%` : undefined}
          title={`繰越を除く不用額${policy?.unusedRatio != null ? '。割合は予算に対する比' : ''}`}>
          {!hasExec ? '—' : policy!.unusedAmount == null ? '判定不能' : formatAmount(policy!.unusedAmount)}
        </Fact>
        <Fact label="翌年度繰越">{item.carryoverToNext == null ? '未確認' : formatAmount(item.carryoverToNext)}</Fact>
        <Fact label="再委託を除く支出" title={comparisonNote ?? (recipientsAvailable ? `執行との差 ${pct(item.gapRatio)}（10%までは一致とみなす）` : undefined)}
          note={budgetMismatch ? '収支不一致' : undefined} noteClassName="text-status-bad">
          {recipientsAvailable ? formatNetSpending(item) : unsettled}
        </Fact>
      </dl>
      {comparisonNote && <p className="mt-1 text-xs leading-relaxed text-mirai-text-subtle">
        {comparisonNote}{item.spendingCheck && '（レビューシート5-1・5-2）'}
      </p>}

      {/* 評価年度に対する前年度実績と、概算要求の明細表で一致した目の額 */}
      {recipientsAvailable && policy?.priorAmountRevision && <AmountRevisionNotice revision={policy.priorAmountRevision} />}
      <div className="mt-2 flex flex-wrap items-baseline gap-x-6 gap-y-1 text-xs lg:text-sm text-mirai-text-subtle">
        {policy && recipientsAvailable && (
          <p className="m-0">
            {fiscalYear(year) - 1}年度 {policy.priorExecutionRate != null
              ? <>{!policy.priorAmountRevision && `執行率 ${Math.round(policy.priorExecutionRate * 100)}%・`}
                不用率 {policy.priorUnusedRatio == null ? '判定不能' : `${Math.round(policy.priorUnusedRatio * 100)}%`}（{Number(sourceYear) - 1}年版）</>
              : '執行率を算出できません'}
            {policy.unusedTrend !== 'unknown' && (
              <span className={`ml-2 ${UNUSED_TREND_META[policy.unusedTrend].cls}`}>{UNUSED_TREND_META[policy.unusedTrend].label}</span>
            )}
          </p>
        )}
        <ProjectBudgetRequest pid={Number(item.pid)} scaleFont={scaleFont} padding="" inline />
      </div>
      {recipientsAvailable && policy && !hasExec && <p className="m-0 mt-1 text-xs lg:text-sm text-mirai-text-muted">この年度の執行率は判定できません。</p>}
      {policy?.spendDownRisk && <p className="m-0 mt-1 text-xs lg:text-sm text-status-warn">ほぼ消化済だが支出先の個別記載が少ない</p>}

      {/* 予算内訳は行が多く、横の AI 評価より列が長くなるので最初は閉じる */}
      <div className="mt-3 border-t border-mirai-border pt-2">
        <Button variant="ghost" size="xs" aria-expanded={showBreakdown} aria-controls={`${id}-breakdown`} onClick={() => setShowBreakdown(v => !v)}
          className="px-0 text-primary-accent lg:text-sm">
          {showBreakdown ? '▾' : '▸'} 予算内訳（会計・補正・繰越ごと）
        </Button>
        {showBreakdown && (
          <div id={`${id}-breakdown`} className="mt-1">
            {!recipientsAvailable && <p className="my-1 text-xs text-mirai-text-muted">以下は{fiscalYearLabel(sourceYear)}の値です。{fiscalYearLabel(year)}額ではありません。</p>}
            <ScoreProjectStructure key={`${sourceYear}-${item.pid}`} pid={item.pid} year={sourceYear} tab="budget" onSelectBlock={() => {}} />
          </div>
        )}
      </div>
    </DetailSection>
  );
}
