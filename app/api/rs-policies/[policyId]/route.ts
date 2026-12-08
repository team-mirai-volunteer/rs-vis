import { NextResponse } from 'next/server';
import { API_CACHE_CONTROL, serverErrorResponse } from '@/app/lib/api/api-notes';
import { parseQualityYear, qualitySourceYear, QUALITY_YEAR_ERROR, qualityYearValue, type QualityYearValue } from '@/app/lib/api/quality-year';
import { loadRsPolicies, loadRsPolicyMetrics, loadRsPolicyTree, RS_POLICY_NOTES } from '@/app/lib/api/rs-policies-loader';
import { policyPath, projectsOfPolicy, type RsPolicyProjectRow, type RsPolicyTreeRow } from '@/app/lib/rs-policy';

/** 施策（または政策・府省）に紐づく事業の一覧 */
export interface RsPolicyDetailResponse {
  /** シート年度は数値、要求年度は 'r2027' などのキー */
  year: QualityYearValue;
  /** 府省 > 政策 > 施策 の名前 */
  path: string[];
  row: RsPolicyTreeRow;
  projects: RsPolicyProjectRow[];
  notes: readonly string[];
}

export async function GET(req: Request, { params }: { params: Promise<{ policyId: string }> }) {
  try {
    const { policyId } = await params;
    const year = parseQualityYear(new URL(req.url).searchParams.get('year'));
    if (year === null) return NextResponse.json({ error: QUALITY_YEAR_ERROR }, { status: 400 });
    const data = loadRsPolicies(qualitySourceYear(year));
    const row = loadRsPolicyTree(year).find(r => r.id === policyId);
    const projects = projectsOfPolicy(data, policyId, loadRsPolicyMetrics(year));
    if (!row || !projects) return NextResponse.json({ error: `施策が見つかりません（policyId=${policyId}）` }, { status: 404 });
    const body: RsPolicyDetailResponse = {
      year: qualityYearValue(year), path: policyPath(data, policyId).map(n => n.name), row, projects, notes: RS_POLICY_NOTES,
    };
    return NextResponse.json(body, { headers: { 'Cache-Control': API_CACHE_CONTROL } });
  } catch (e) {
    return serverErrorResponse('rs-policies', e);
  }
}
