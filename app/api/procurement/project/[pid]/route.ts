/**
 * 事業の RS の契約と、調達ポータルの落札実績の照合（事業の詳細パネル用）
 *   GET /api/procurement/project/1457
 *
 * 契約方式データ（シート 2024〜2026）にあるこの事業の契約のうち、法人番号・親府省・税込額が落札と一致したものを返す。
 * 一致が無いときも 200（matches は空）。データファイルが無ければ 404。
 */
import { NextResponse, type NextRequest } from 'next/server';
import { API_CACHE_CONTROL, serverErrorResponse } from '@/app/lib/api/api-notes';
import { loadProcurementMeta, procurementAwardsByCn, rsContractsByPid } from '@/app/lib/api/procurement-loader';
import { buildProjectProcurement } from '@/app/lib/procurement';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ pid: string }> }) {
  try {
    const { pid } = await params;
    if (!/^\d{1,12}$/.test(pid)) return NextResponse.json({ error: 'pid が不正です' }, { status: 400 });
    const meta = loadProcurementMeta();
    if (!meta) return NextResponse.json({ error: '落札実績のデータがありません' }, { status: 404 });
    const body = buildProjectProcurement(pid, rsContractsByPid().get(pid) ?? [], procurementAwardsByCn(), meta.source.credit);
    return NextResponse.json(body, { headers: { 'Cache-Control': API_CACHE_CONTROL } });
  } catch (e) {
    return serverErrorResponse('procurement-project', e);
  }
}
