'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { QualityScoreItem } from '@/app/lib/api/quality-scores-loader';
import { laterStartNote } from '@/app/lib/project-period';
import { OUTCOME_REVIEW_NOTE, type PolicyEvaluation } from '@/app/lib/policy-evaluation';
import { Button } from '@/components/ui/button';
import { PromptText } from '@/client/components/unified-budget/UnifiedHelp';
import { formatAmount, formatOverallRank, transparencyNote, spendingComparisonNote, formatScoreExecution, pct, scoreColor } from '@/client/components/quality/score-format';
import {
  AXIS_META, COL_DESC, RecommendationBadge, ActionBadge, fmtRaw, AI_EVALUATION_BADGE, AI_EVALUATION_NATURE,
  type PolicyMetric,
} from '@/client/components/quality/score-meta';
import { DetailSection } from './DetailSection';

type AxisKey = Exclude<PolicyMetric, 'overallScore'>;

/** 軸ごとの AI の生値（0-10）と所見。執行透明性は支出先データからの機械集計なので生値・所見の代わりに内訳を出す */
function axisDetail(key: AxisKey, p: PolicyEvaluation, item: QualityScoreItem): { raw: string | null; finding: string } {
  switch (key) {
    case 'designClarityScore': return { raw: `${fmtRaw(p.designClarity)}/10`, finding: p.findings.design };
    case 'evidenceScore': return { raw: p.evidenceReadiness != null ? `${fmtRaw(p.evidenceReadiness)}/10` : '未評価', finding: p.findings.evidence };
    case 'proportionalityScore': return { raw: p.budgetProportionality != null ? `${fmtRaw(p.budgetProportionality)}/10` : '未評価', finding: p.findings.proportionality };
    case 'necessityScore': return { raw: p.necessity != null ? `${fmtRaw(p.necessity)}/10` : '未評価', finding: p.findings.necessity };
    case 'executionTransparency': return {
      raw: null,
      finding: transparencyNote(item, p)
        ?? `支出先の明確さ ${p.identifiability ?? '—'}・使途の説明 ${p.purposeExplainability ?? '—'}（支出先データから算出）`,
    };
    default: return { raw: null, finding: '' };
  }
}

/**
 * 「AI 評価（参考）」節。点数 → 推奨 → 軸ごとの所見 → 計算根拠（折りたたみ）。
 * 以前は「政策評価」と「スコア計算根拠」で同じ所見・予算執行の数字を二度出していた。数字は「予算・執行」節に、所見はここの軸ごとに 1 回だけ。
 */
export function AiEvaluationSection({ id, item, policy, policyError, policyExpected, sourceYear, onShowOutcomes }: {
  id: string;
  item: QualityScoreItem;
  policy: PolicyEvaluation | undefined;
  policyError: string | null;
  /** この年度に評価があるはずか（予算要求の年度は評価なし） */
  policyExpected: boolean;
  sourceYear: string;
  onShowOutcomes: () => void;
}) {
  const [showBasis, setShowBasis] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);
  const isAi = !!item.aiSource && item.aiSource !== 'heuristic';
  const comparisonNote = spendingComparisonNote(item);
  const startNote = laterStartNote(item, sourceYear);

  return (
    <DetailSection id={id} title="AI 評価（参考）" className="bg-mirai-surface-teal/30"
      lead={<span className="text-[11px] lg:text-xs text-mirai-text-muted" title={AI_EVALUATION_NATURE}>{sourceYear}年版に基づく{AI_EVALUATION_BADGE}。政府の公式評価ではありません。</span>}>
      {!policy && policyError && <p className="text-xs lg:text-sm text-destructive">政策評価を読み込めませんでした（{policyError}）</p>}
      {!policy && !policyError && policyExpected && (
        <p className="flex items-center gap-2 text-xs lg:text-sm text-mirai-text-muted"><Loader2 className="size-3 animate-spin" aria-hidden="true" />読み込み中...</p>
      )}
      {!policy && !policyError && !policyExpected && <p className="text-xs lg:text-sm text-mirai-text-muted">この年度の AI 評価はありません。</p>}

      {policy && <>
        {startNote && <p className="mb-2 text-xs font-medium leading-relaxed text-mirai-text-secondary lg:text-sm">{startNote}</p>}
        {policy.outcomeReview && <p className="mb-2 text-xs font-medium leading-relaxed text-status-warn lg:text-sm">
          {policy.recommendationReason ?? OUTCOME_REVIEW_NOTE}
        </p>}
        {item.amountRevision && <p className="mb-2 text-xs leading-relaxed text-mirai-text-secondary">
          評価時の{sourceYear}年版と{item.amountRevision.comparison.sheetYear}年版で金額の記載が異なります。「予算・執行の推移」で両方の値を確認できます。
        </p>}
        {/* 点数と推奨。総合点と 5 軸は同じ大きさで並べる（総合点だけ大きいと見出しに見えて読みにくかった） */}
        {/* 6 つを同じ幅の列に割り付け、半分の幅でも 1 行に収める（狭い画面は 3 列 2 段）。総合点は右の区切り線で分ける */}
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-y-3 sm:grid-cols-6">
            <div className="text-center cursor-help sm:border-r sm:border-mirai-border" title={COL_DESC.総合点}>
              <div className={`text-xl lg:text-2xl xl:text-3xl font-bold tabular-nums leading-none ${scoreColor(policy.overallScore)}`}>{policy.overallScore ?? '—'}</div>
              <div className="mt-1 text-[11px] lg:text-xs text-mirai-text-muted">総合点</div>
            </div>
            {AXIS_META.map(a => (
              <div key={a.key} className="min-w-0 text-center cursor-help" title={`${a.label}（総合点への重み ${a.weight}）

${a.desc}`}>
                <div className={`text-xl lg:text-2xl xl:text-3xl font-bold tabular-nums leading-none ${scoreColor(policy[a.key])}`}>{policy[a.key] ?? '—'}</div>
                <div className="mt-1 text-[11px] lg:text-xs text-mirai-text-muted whitespace-nowrap">{a.label}</div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <RecommendationBadge policy={policy} />
            {policy.improvementAction && <ActionBadge action={policy.improvementAction} />}
            {policy.policyCategoryLabel && (
              <span className="text-[11px] lg:text-xs px-1.5 py-0.5 rounded-md bg-mirai-surface-light text-mirai-text-subtle">{policy.policyCategoryLabel}</span>
            )}
            {policy.overallRank && (
              <span className="text-xs tabular-nums text-mirai-text-secondary">{formatOverallRank(policy.overallRank)}</span>
            )}
            {item.aiSource && (
              <span className={`inline-block px-1.5 py-0.5 rounded-md text-[11px] font-bold ${isAi ? 'bg-mirai-surface-teal text-primary-accent' : 'bg-mirai-surface-light text-mirai-text-muted'}`} title={item.aiSource}>
                {isAi ? 'AI評価' : 'ヒューリスティック'}
              </span>
            )}
          </div>
        </div>

        {!policy.outcomeReview && policy.recommendationReason && (
          <p className="mt-3 text-sm lg:text-base text-mirai-text leading-relaxed">
            <span className="font-bold">推奨理由: </span>{policy.recommendationReason}
          </p>
        )}

        {/* 軸ごとの点数と所見。総合点だけでは「なぜ低いのか」が追えないため */}
        <dl className="m-0 mt-3 divide-y divide-mirai-border rounded-xl border border-mirai-border bg-card">
          {AXIS_META.map(a => {
            const { raw, finding } = axisDetail(a.key as AxisKey, policy, item);
            return (
              <div key={a.key} className="grid gap-x-4 gap-y-0.5 px-4 py-2.5 sm:grid-cols-[11rem_minmax(0,1fr)] lg:px-5">
                <dt className="flex items-baseline gap-2">
                  <span className="text-xs lg:text-sm font-bold text-mirai-text-secondary">{a.label}</span>
                  <span className={`text-sm lg:text-base font-bold tabular-nums ${scoreColor(policy[a.key])}`}>{policy[a.key] ?? '—'}</span>
                  {raw && <span className="text-[11px] lg:text-xs tabular-nums text-mirai-text-muted">{raw}</span>}
                </dt>
                <dd className="m-0 text-xs lg:text-sm text-mirai-text-subtle leading-relaxed">
                  {a.key === 'proportionalityScore' && item.amountRevision && finding &&
                    <span className="mr-1 font-medium text-mirai-text-secondary">{sourceYear}年版の所見</span>}
                  {finding || <span className="text-mirai-text-muted">所見なし</span>}
                  {/* 検証可能性の根拠はシートの成果指標そのもの。「成果目標・実績」節へ飛べるようにする */}
                  {a.key === 'evidenceScore' && (
                    <button type="button" onClick={onShowOutcomes}
                      className="ml-2 whitespace-nowrap text-[11px] lg:text-xs text-primary-accent underline-offset-4 hover:underline">
                      成果目標・実績を見る ↓
                    </button>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
        {policy.provisionalReason && <p className="mt-2 text-[11px] lg:text-xs leading-5 text-status-warn">{policy.provisionalReason}</p>}

        <Button variant="ghost" size="xs" aria-expanded={showBasis} aria-controls={`${id}-basis`} onClick={() => setShowBasis(v => !v)}
          className="mt-2 px-0 text-primary-accent lg:text-sm">
          {showBasis ? '▾' : '▸'} 計算根拠（軸の定義・重み・内部指標）
        </Button>

        {showBasis && (
          <div id={`${id}-basis`} className="mt-2 rounded-xl border border-mirai-border bg-card divide-y divide-border text-xs lg:text-[13px] text-mirai-text-muted [&>div]:px-5 [&>div]:py-2.5 lg:[&>div]:px-6 lg:[&>div]:py-3">
            <div className="bg-mirai-surface-teal/60 text-[11px] lg:text-xs">未評価の指標を除き、残りの指標の重みで平均を計算します。0点の指標は含めます。</div>

            <div className="space-y-2">
              <div className="font-bold text-mirai-text-secondary">
                軸の定義と重み
                {!isAi && <span className="ml-2 font-normal text-status-warn">この事業はヒューリスティック判定です</span>}
              </div>
              {AXIS_META.map(a => (
                <div key={a.key}>
                  <span className="font-medium text-mirai-text-subtle">{a.label}</span>
                  <span className="ml-1">重み{a.weight}</span>
                  <p className="m-0 mt-0.5 whitespace-pre-line leading-relaxed">{a.desc}</p>
                </div>
              ))}
            </div>

            <div className="space-y-1">
              <div className="font-bold text-mirai-text-secondary">執行透明性の内部指標</div>
              <div className="flex gap-3 flex-wrap tabular-nums">
                <span>支出先の明確さ{isAi ? '（AI判定）' : '（ヒューリスティック）'}</span>
                {item.identifyLevelAvg != null && <span>平均Lv {item.identifyLevelAvg.toFixed(2)}/3</span>}
                <span className="text-status-good">valid {item.validCount}</span>
                {item.govAgencyCount > 0 && <span className="text-status-good">行政機関 {item.govAgencyCount}</span>}
                {item.suppValidCount > 0 && <span className="text-primary">補助 {item.suppValidCount}</span>}
                <span className="text-status-bad">invalid {item.invalidCount}</span>
                <span>法人番号 {item.cnFilled}/{item.cnFilled + item.cnEmpty}</span>
                <span>= {item.axisIdentify != null ? item.axisIdentify.toFixed(0) : '—'}点</span>
              </div>
              <div className="flex gap-3 flex-wrap tabular-nums">
                <span>使途の説明</span>
                {item.purposeLevelAvg != null && <span>平均Lv {item.purposeLevelAvg.toFixed(2)}/3</span>}
                <span>= {item.axisPurpose != null ? item.axisPurpose.toFixed(0) : '—'}点</span>
              </div>
              {comparisonNote ? <div>収支の一致は判定保留（執行透明性には不算入）　{comparisonNote}</div> : (
                <div className="tabular-nums">
                  収支の一致（機械計算・執行透明性には不算入）　執行 {formatScoreExecution(item)} ／ 再委託を除く支出 {formatAmount(item.spendNetTotal)}
                  ／乖離 {pct(item.gapRatio)}（10%まで満点）= {item.axisBudget != null ? item.axisBudget.toFixed(0) : '—'}点
                  {item.axisBudget != null && item.axisBudget < 60 && <span className="ml-2 text-status-bad">収支不一致</span>}
                </div>
              )}
            </div>

            <div className="bg-mirai-surface-gray">
              <div className="font-bold text-mirai-text-secondary mb-1">総合点 = {AXIS_META.map(a => `${a.label}×${a.weight}`).join(' + ')}</div>
              <div className="tabular-nums">
                {AXIS_META.map((a, i) => {
                  const v = policy[a.key];
                  return (
                    <span key={a.key} className={v == null ? 'text-status-warn' : undefined}>
                      {v == null ? `（${a.label}は未評価のため除外）` : `${v}×${a.weight}`}{i < AXIS_META.length - 1 ? ' + ' : ''}
                    </span>
                  );
                })}
                {' '}= <span className={`font-bold ${scoreColor(policy.overallScore)}`}>{policy.overallScore ?? '—'}</span>点
                {policy.overallRank && <span className="ml-2">／{formatOverallRank(policy.overallRank)}（絞り込み前の同じ年版で、総合点がある事業が対象）</span>}
              </div>
              <p className="m-0 mt-1 text-[11px] lg:text-xs leading-5">
                費用対内容と代替困難性を厚くしているのは、この2軸が事業概要の記述だけでなく、支出先・金額・再委託の記録
                （支出先の実績・予算執行）でも裏付けを確かめられるためです。よく書けた事業計画だけで上位に来ないようにしています。
              </p>
            </div>

            <div>
              <div className="font-bold text-mirai-text-secondary mb-1">予算と執行の扱い（総合点に不算入・縮小判定にのみ使用）</div>
              不用額の返納は適切な行動のため減点しません。見直すのは事業ではなく翌年度の計上額です。
              単年度の不用は入札差金でも発生するため、「縮小」は2年連続で不用率が上位帯にある場合に限っています。
              前年度の実績が無い事業は判定不能として扱い、欠測を不利には扱いません。（金額は「予算・執行」節）
            </div>

            <div>
              <div className="font-bold text-mirai-text-secondary mb-1">ブロック構造（参考・スコアに不算入）</div>
              <div className="flex gap-3 flex-wrap tabular-nums">
                <span>ブロック数 {item.blockCount}</span>
                {item.orphanBlockCount > 0 && <span className="text-status-caution">孤立 {item.orphanBlockCount}</span>}
                {item.hasRedelegation && <span>再委託深度 {item.redelegationDepth}</span>}
                <span>整合スコア {item.axisStructure != null ? item.axisStructure.toFixed(0) : '—'}</span>
              </div>
            </div>

            {/* AI が採点したときのプロンプト全文と採点モデル（サンキー図・評価一覧の「説明」と同じもの） */}
            <div>
              <Button variant="ghost" size="xs" aria-expanded={showPrompt} aria-controls={`${id}-prompt`} onClick={() => setShowPrompt(v => !v)} className="px-0 text-primary-accent">
                {showPrompt ? '▾' : '▸'} AI 評価に使ったプロンプト（全文）と採点モデル
              </Button>
              <div id={`${id}-prompt`}>{showPrompt && <PromptText sheetYear={Number(sourceYear)} />}</div>
            </div>
          </div>
        )}
      </>}
    </DetailSection>
  );
}
