/**
 * 法人番号 1 つの、調達ポータルの落札実績（支出先パネル用）
 *   GET /api/procurement/vendor?cn=法人番号13桁
 *
 * 年度ごとの件数・落札価格の単純合計と、新しい順の落札（最大 30 件）を返す。
 * 落札ごとに、RS の契約（契約方式データ、シート 2024〜2026）と、法人番号・親府省・税込額が一致したものを添える。
 * 落札実績にこの法人番号が無いときも 200 で返す（totalCount = 0）。データファイルが無ければ 404。
 */
import { NextResponse, type NextRequest } from 'next/server';
import { API_CACHE_CONTROL, serverErrorResponse } from '@/app/lib/api/api-notes';
import { loadProcurementMeta, loadProcurementYears, rsContractsByCn } from '@/app/lib/api/procurement-loader';
import { buildVendorProcurement } from '@/app/lib/procurement';

export async function GET(req: NextRequest) {
  try {
    const cn = req.nextUrl.searchParams.get('cn') ?? '';
    if (!/^\d{13}$/.test(cn)) return NextResponse.json({ error: 'cn は法人番号（13桁の数字）で指定してください' }, { status: 400 });
    const meta = loadProcurementMeta();
    if (!meta) return NextResponse.json({ error: '落札実績のデータがありません' }, { status: 404 });
    const body = buildVendorProcurement(cn, loadProcurementYears(), meta, rsContractsByCn().get(cn) ?? []);
    return NextResponse.json(body, { headers: { 'Cache-Control': API_CACHE_CONTROL } });
  } catch (e) {
    return serverErrorResponse('procurement-vendor', e);
  }
}
