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

/** 数字 1 項目。5 項目を 1 行に並べるため、注記（執行率など）は改行せずラベルの横に小さく置く */
function Fact({ label, children, note, noteClassName, title }: { label: string; children: ReactNode; note?: ReactNode; noteClassName?: string; title?: string }) {
  return (
    <div className="min-w-0" title={title}>
      <dt className="flex flex-wrap items-baseline gap-x-1 text-[11px] text-mirai-text-muted whitespace-nowrap">
        {label}
        {note && <span className={noteClassName ?? 'text-mirai-text-subtle'}>{note}</span>}
      </dt>
      <dd className="m-0 text-sm lg:text-[15px] font-bold tabular-nums text-mirai-text whitespace-nowrap">{children}</dd>
    </div>
  );
}

/**
 * 予算・執行の節（見出しは推移グラフの「予算・執行額の推移」が兼ねる）。予算・執行の数字はダイアログの中でここにだけ出す（以前は点数の行・政策評価・計算根拠に重複していた）。
 * 推移 → 数字 → 前年度｜概算要求（1 行）→ 予算内訳（閉じた状態）の順。数字の 5 項目は 1 行（狭い画面は 3 列）。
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

      <dl className="m-0 mt-3 grid grid-cols-3 gap-x-3 gap-y-2.5 rounded-xl bg-mirai-surface px-3 py-2.5 sm:grid-cols-5">
        <Fact label="予算">{formatAmount(item.budgetAmount)}</Fact>
        <Fact label="執行" note={hasExec ? `${Math.round(policy!.executionRate! * 100)}%` : undefined} title={hasExec ? '執行率（執行額 ÷ 予算現額）' : undefined}>
          {recipientsAvailable ? formatAmount(item.execAmount ?? 0) : unsettled}
        </Fact>
        <Fact label="不用額" note={policy?.unusedRatio != null ? `${Math.round(policy.unusedRatio * 100)}%` : undefined}
          title={`繰越を除く不用額${policy?.unusedRatio != null ? '。割合は予算に対する比' : ''}`}>
          {!hasExec ? '—' : policy!.unusedAmount == null ? '判定不能' : formatAmount(policy!.unusedAmount)}
        </Fact>
        <Fact label="翌年度繰越">{item.carryoverToNext == null ? '未確認' : formatAmount(item.carryoverToNext)}</Fact>
        <Fact label="再委託を除く支出" title={`執行との差 ${pct(item.gapRatio)}（10%までは一致とみなす）`}
          note={budgetMismatch ? '収支不一致' : undefined} noteClassName="text-status-bad">
          {recipientsAvailable ? formatAmount(item.spendNetTotal) : unsettled}
        </Fact>
      </dl>

      {/* 前年度の実績と翌年度の概算要求を 1 行に並べる（狭いときは折り返す）。傾向が判定不能のときは何も書かない */}
      <div className="mt-2 flex flex-wrap items-baseline gap-x-6 gap-y-1 text-xs lg:text-sm text-mirai-text-subtle">
        {policy && (
          <p className="m-0">
            前年度: {policy.priorExecutionRate != null
              ? `執行率 ${Math.round(policy.priorExecutionRate * 100)}%・不用率 ${policy.priorUnusedRatio == null ? '判定不能' : `${Math.round(policy.priorUnusedRatio * 100)}%`}`
              : '実績なし'}
            {policy.unusedTrend !== 'unknown' && (
              <span className={`ml-2 ${UNUSED_TREND_META[policy.unusedTrend].cls}`}>{UNUSED_TREND_META[policy.unusedTrend].label}</span>
            )}
          </p>
        )}
        <ProjectBudgetRequest pid={Number(item.pid)} scaleFont={scaleFont} padding="" inline />
      </div>
      {policy && !hasExec && <p className="m-0 mt-1 text-xs lg:text-sm text-mirai-text-muted">執行実績なし（予備的経費・未着手のため評価対象外）</p>}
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
