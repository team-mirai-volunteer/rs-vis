/**
 * 事業者別の横断集計
 *   GET /api/vendors              契約額か直接交付額が下限以上の事業者
 *   GET /api/vendors?list=1       共通の年度・経路・法人種別を反映する画面用のページ単位の集計
 *   GET /api/vendors?kind=npo     名簿で照合済みの事業者（金額の下限なし）
 *   GET /api/vendors?key=法人番号  その事業者の全項目（年度別・府省別・複数年度で1者応札の事業）
 *   GET /api/vendors?q=名前        名前・法人番号で検索（一覧の下限未満の事業者も対象。上位 VENDOR_SEARCH_LIMIT 件）
 */
import { NextResponse, type NextRequest } from 'next/server';
import { API_CACHE_CONTROL, serverErrorResponse } from '@/app/lib/api/api-notes';
import { loadNpoVendors, loadVendors } from '@/app/lib/api/vendors-loader';
import { queryVendorPayments } from '@/app/lib/api/vendor-payments-loader';
import {
  inVendorList, matchesVendorFunding, matchVendor, parseVendorFunding, toVendorRow,
  VENDOR_LIST_MIN_CONTRACT, VENDOR_LIST_MIN_GRANT, VENDOR_SEARCH_LIMIT,
} from '@/app/lib/vendors';

export async function GET(req: NextRequest) {
  try {
    const data = loadVendors();
    if (!data) return NextResponse.json({ error: '事業者データがありません（scripts/generate-vendors.ts）' }, { status: 404 });
    const params = req.nextUrl.searchParams;
    const key = params.get('key');
    const q = params.get('q')?.trim();
    if ((key && key.length > 220) || (q && q.length > 200)) return NextResponse.json({ error: 'key / q が不正です' }, { status: 400 });
    const headers = { 'Cache-Control': API_CACHE_CONTROL };
    if (params.get('list') === '1') {
      return NextResponse.json(queryVendorPayments(data, params), { headers });
    }
    const npo = params.get('kind') === 'npo';
    const vendors = npo ? loadNpoVendors(data) : data.vendors;
    if (key) {
      const vendor = vendors.find(v => v.key === key) ?? null;
      return NextResponse.json({ metadata: data.metadata, vendor }, { headers });
    }
    if (q) {
      const funding = parseVendorFunding(params.get('funding'));
      const rows = vendors.filter(v => matchesVendorFunding(v, funding) && matchVendor(v, q)).slice(0, VENDOR_SEARCH_LIMIT).map(toVendorRow);
      return NextResponse.json({ metadata: data.metadata, rows, limit: VENDOR_SEARCH_LIMIT }, { headers });
    }
    const minContract = npo ? 0 : VENDOR_LIST_MIN_CONTRACT;
    const minGrant = npo ? 0 : VENDOR_LIST_MIN_GRANT;
    const rows = (npo ? vendors : vendors.filter(inVendorList)).map(toVendorRow);
    return NextResponse.json({ metadata: data.metadata, rows, minContract, minGrant, totalVendors: vendors.length }, { headers });
  } catch (e) {
    return serverErrorResponse('vendors', e);
  }
}
