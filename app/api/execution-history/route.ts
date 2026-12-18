import { NextResponse } from 'next/server';
import { API_CACHE_CONTROL, parseYear, serverErrorResponse, YEAR_ERROR } from '@/app/lib/api/api-notes';
import { priorBudgetHistory } from '@/app/lib/api/prior-budget-history';
import type { AmountRevision } from '@/app/lib/quality-amounts';

/**
 * 前年度の執行実績だけを最小限で返す API。
 *
 * 政策評価の縮小判定で「単年度の不用」と「2年連続の構造的な計上過大」を区別するために使う。
 * 品質スコア本体（1事業あたり40項目超）をもう1年度分クライアントへ送ると
 * ペイロードが倍増するため、ここでは執行率・繰越控除後の不用率と、
 * 後の公表版で金額が異なる事業だけ、その版別の金額を返す。
 */
export interface ExecutionHistoryResponse {
  /** 基準年度（リクエストされた年度） */
  year: string;
  /** 比較対象の前年度。データが無ければ null */
  priorYear: string | null;
  /**
   * pid → 前年度の執行率（執行額 / 予算額・判定前は丸めない）。
   * 前年度に予算額・執行額の実績がある事業のみ含む。含まれない pid は「判定不能」。
   */
  priorExecutionRates: Record<string, number>;
  priorUnusedRatios: Record<string, number>;
  priorAmountRevisions: Record<string, AmountRevision>;
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const year = parseYear(url.searchParams.get('year'));
    if (year === null) {
      return NextResponse.json({ error: YEAR_ERROR }, { status: 400 });
    }
    return NextResponse.json({ year, ...priorBudgetHistory(year) }, {
      headers: { 'Cache-Control': API_CACHE_CONTROL },
    });
  } catch (e) {
    return serverErrorResponse('execution-history', e);
  }
}
