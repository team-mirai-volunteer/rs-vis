import { reportedAmount, SPENDING_CHECK_NOTES, type AmountStatus, type QualityAmounts } from '@/app/lib/quality-amounts';
import type { PolicyEvaluation } from '@/app/lib/policy-evaluation';

/**
 * 品質スコア表示の共通フォーマッタ。
 * /quality ページと /sankey-svg のスコア詳細ダイアログで共用する（重複定義を置かないこと）。
 */

/**
 * スコア帯の定義（閾値と意味色）。一覧の数値色（scoreColor）と /quality のヒストグラムが
 * どちらもここを参照するため、閾値や色を変えるときはこの配列だけを直す。
 * 90 以上は status-good、70-89 はデザインシステムのプライマリ（ティール）、
 * 50-69 は status-warn（白地で 4.5:1 以上）、50 未満は destructive / status-bad。
 * 上から順に評価し、最初に `score >= min` を満たした帯を使う。
 */
export const SCORE_BANDS = [
  { min: 90, text: 'text-status-good-fg', badge: 'bg-status-good-bg text-status-good-fg', bar: 'bg-status-good-bar' },
  { min: 70, text: 'text-primary', badge: 'bg-primary/10 text-primary-accent', bar: 'bg-primary/60' },
  { min: 50, text: 'text-status-warn', badge: 'bg-status-warn-bg text-status-warn-fg', bar: 'bg-status-warn-bar' },
  { min: -Infinity, text: 'text-destructive', badge: 'bg-status-bad-bg text-status-bad-fg', bar: 'bg-status-bad-bar' },
] as const;

export type ScoreBand = (typeof SCORE_BANDS)[number];

export function scoreBand(score: number): ScoreBand {
  return SCORE_BANDS.find(band => score >= band.min) ?? SCORE_BANDS[SCORE_BANDS.length - 1];
}

export function scoreColor(score: number | null): string {
  if (score === null) return 'text-mirai-text-muted';
  return scoreBand(score).text;
}

export function formatAmount(yen: number | null): string {
  if (yen === null) return '-';
  if (yen >= 1e12) return `${(yen / 1e12).toFixed(2)}兆`;
  if (yen >= 1e8)  return `${(yen / 1e8).toFixed(1)}億`;
  if (yen >= 1e4)  return `${(yen / 1e4).toFixed(0)}万`;
  return yen.toLocaleString();
}

export function pct(v: number | null): string {
  if (v === null) return '-';
  return `${(v * 100).toFixed(1)}%`;
}

function formatReportedAmount(amount: number | null, status?: AmountStatus): string {
  if (status === 'blank') return '合計欄が空欄';
  if (status === 'no-row') return '年度行なし';
  if (status === 'unverified') return '未確認';
  if (amount === null) return '未収録';
  return amount === 0 ? '0円' : formatAmount(amount);
}

export function formatScoreBudget(item: Pick<QualityAmounts, 'budgetAmount' | 'requestAmountMissing' | 'requestAmountStatus' | 'budgetAmountStatus'>): string {
  if (item.requestAmountStatus === 'no-row') return '前年度の行なし';
  if (item.requestAmountStatus === 'unverified') return '未確認';
  if (item.requestAmountMissing) return '記載なし';
  return formatReportedAmount(item.budgetAmount, item.budgetAmountStatus);
}

export function formatScoreExecution(item: Pick<QualityAmounts, 'execAmount' | 'execAmountStatus'>): string {
  return formatReportedAmount(item.execAmount, item.execAmountStatus);
}

export function formatGrossSpending(item: Pick<QualityAmounts, 'spendTotalStatus'> & { spendTotal: number }) {
  if (item.spendTotalStatus === 'blank') return '金額未記載';
  return formatReportedAmount(item.spendTotal, item.spendTotalStatus);
}

export function formatNetSpending(item: Pick<QualityAmounts, 'spendNetTotalStatus'> & { spendNetTotal: number }) {
  if (item.spendNetTotalStatus === 'no-route') return '経路未確認';
  if (item.spendNetTotalStatus === 'blank') return '金額未記載';
  return formatReportedAmount(item.spendNetTotal, item.spendNetTotalStatus);
}

export function spendingComparisonNote(item: Pick<QualityAmounts, 'spendingCheck' | 'execAmountStatus' | 'spendNetTotalStatus'>) {
  if (item.spendingCheck) return SPENDING_CHECK_NOTES[item.spendingCheck];
  if (item.execAmountStatus && item.execAmountStatus !== 'reported') return '執行額を確認できないため、直接支出との比較を保留しています。';
  if (item.spendNetTotalStatus && item.spendNetTotalStatus !== 'reported') return '直接支出額を確認できないため、執行額との比較を保留しています。';
  return undefined;
}

export function formatOverallRank({ rank, ties, total }: NonNullable<PolicyEvaluation['overallRank']>) {
  return `${total.toLocaleString('ja-JP')}事業中${rank.toLocaleString('ja-JP')}位`
    + (ties > 1 ? `（同点${ties.toLocaleString('ja-JP')}事業）` : '');
}

/** 0点と未評価を分け、5-2の金額を支出先の記載と混同しない。 */
export function transparencyNote(item: QualityAmounts, p: PolicyEvaluation): string | null {
  if (p.identifiability != null || p.purposeExplainability != null) return null;
  const fromSource = item.transparencyExecution !== undefined;
  const amount = fromSource ? item.transparencyExecution : reportedAmount(item, 'execAmount');
  const label = fromSource ? '参照元の実績年度の執行額' : '執行額';
  if (p.executionTransparency == null) {
    const reason = amount == null ? 'を確認できない' : amount === 0 ? 'が0円の' : 'が正の額でない';
    return `支出先明細がなく、${label}${reason}ため未評価です。総合点の計算から除きます。`;
  }
  const execution = amount == null ? '記載されています' : `${amount.toLocaleString('ja-JP')}円です`;
  let note = `${label}は${execution}。支出先明細（RS 5-1）がないため、本サイトの基準で0点です。使途が不明と断定するものではありません。`;
  if (item.indirectExpenses != null) {
    note += ` 国が直接支出した間接経費（RS 5-2）の記載額は計${item.indirectExpenses.toLocaleString('ja-JP')}円`;
    if (amount == null) note += 'です。';
    else if (item.indirectExpenses === amount) note += 'で、執行額と一致します。';
    else note += `で、執行額とは${Math.abs(item.indirectExpenses - amount).toLocaleString('ja-JP')}円の差があります。`;
  }
  return note;
}
