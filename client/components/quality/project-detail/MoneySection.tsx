'use client';

import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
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
      {/* 注記（執行率など）は改行せず数字の横に置き、段を低く保つ */}
      <dd className="m-0 flex flex-wrap items-baseline gap-x-1.5">
        <span className="text-sm lg:text-[15px] font-bold tabular-nums text-mirai-text">{children}</span>
        {note && <span className="text-[11px] lg:text-xs text-mirai-text-muted">{note}</span>}
      </dd>
    </div>
  );
}

/**
 * 予算・執行の節（見出しは推移グラフの「予算・執行額の推移」が兼ねる）。予算・執行の数字はダイアログの中でここにだけ出す（以前は点数の行・政策評価・計算根拠に重複していた）。
 * 推移 → 数字 → 前年度 → 概算要求 → 予算内訳（閉じた状態）の順。デスクトップでは AI 評価の右に並ぶ（半分の幅）ので数字は 3 列まで。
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
  const budgetMismatch = item.axisBudget != null && item.axisBudget < 60;

  return (
    <DetailSection id={id} label="予算・執行" className={className}>
      {/* 推移を先頭に。開いた瞬間に金額の動きが見えるようにする */}
      {/* 見出しの大きさを他の節（16px）とそろえるため、狭い画面でも large で描く */}
      <ProjectBudgetHistory key={item.pid} pid={Number(item.pid)} size="large" />

      <dl className="m-0 mt-3 grid grid-cols-2 gap-x-6 gap-y-2.5 rounded-xl bg-mirai-surface px-4 py-3 sm:grid-cols-3">
        <Fact label="予算">{formatAmount(item.budgetAmount)}</Fact>
        <Fact label="執行" note={hasExec ? `執行率 ${Math.round(policy!.executionRate! * 100)}%` : undefined}>
          {recipientsAvailable ? formatAmount(item.execAmount ?? 0) : unsettled}
        </Fact>
        <Fact label="不用額（繰越を除く）"
          note={policy?.unusedRatio != null ? `予算の ${Math.round(policy.unusedRatio * 100)}%` : undefined}>
          {!hasExec ? '—' : policy!.unusedAmount == null ? '判定不能' : formatAmount(policy!.unusedAmount)}
        </Fact>
        <Fact label="翌年度繰越">{item.carryoverToNext == null ? '未確認' : formatAmount(item.carryoverToNext)}</Fact>
        <Fact label="再委託を除く支出" note={`差 ${pct(item.gapRatio)}${budgetMismatch ? '（収支不一致）' : ''}`}>
          {recipientsAvailable ? formatAmount(item.spendNetTotal) : unsettled}
        </Fact>
      </dl>

      {policy && (
        <div className="mt-2 space-y-0.5 text-xs lg:text-sm text-mirai-text-subtle">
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

      <ProjectBudgetRequest pid={Number(item.pid)} scaleFont={scaleFont} padding="mt-3" />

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
