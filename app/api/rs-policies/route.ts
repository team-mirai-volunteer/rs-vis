import { NextResponse } from 'next/server';
import { API_CACHE_CONTROL, serverErrorResponse } from '@/app/lib/api/api-notes';
import { parseQualityYear, qualitySourceYear, QUALITY_YEAR_ERROR, qualityYearValue, type QualityYearValue } from '@/app/lib/api/quality-year';
import { loadRsPolicies, loadRsPolicyTree, RS_POLICY_NOTES } from '@/app/lib/api/rs-policies-loader';
import type { RsPolicyTreeRow } from '@/app/lib/rs-policy';
import type { RsPoliciesMetadata } from '@/types/rs-policies';

/**
 * /quality の「施策」表示: 府省 > 政策 > 施策 の木と、各段の事業数・予算額・執行額・AI 総合点（加重平均）。
 * 年度は /quality と同じ（2026 は 2025年版シートの紐づけ・採点で、予算額は 2026年度要求額）。
 */
export interface RsPoliciesResponse {
  /** シート年度は数値、要求年度は 'r2027' などのキー */
  year: QualityYearValue;
  /** 紐づけを読んだシート年度 */
  sheetYear: number;
  metadata: RsPoliciesMetadata;
  notes: readonly string[];
  rows: RsPolicyTreeRow[];
}

export async function GET(req: Request) {
  try {
    const year = parseQualityYear(new URL(req.url).searchParams.get('year'));
    if (year === null) return NextResponse.json({ error: QUALITY_YEAR_ERROR }, { status: 400 });
    const sheetYear = qualitySourceYear(year);
    const body: RsPoliciesResponse = {
      year: qualityYearValue(year), sheetYear: Number(sheetYear), metadata: loadRsPolicies(sheetYear).metadata,
      notes: RS_POLICY_NOTES, rows: loadRsPolicyTree(year),
    };
    return NextResponse.json(body, { headers: { 'Cache-Control': API_CACHE_CONTROL } });
  } catch (e) {
    return serverErrorResponse('rs-policies', e);
  }
}
