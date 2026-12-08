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
import { loadProcurementMeta, loadProcurementYears } from '@/app/lib/api/procurement-loader';
import { loadContractMethods, loadProjectLabels } from '@/app/lib/api/contract-methods-loader';
import { HISTORY_SHEET_YEARS } from '@/app/lib/contract-history';
import { buildVendorProcurement, type RsContractForMatch } from '@/app/lib/procurement';

/** 法人番号 → RS の契約（金額のあるものだけ）。初回の呼び出しで全シート分を作る */
let rsIndex: Map<string, RsContractForMatch[]> | null = null;
function rsContractsByCn(): Map<string, RsContractForMatch[]> {
  if (rsIndex) return rsIndex;
  const index = new Map<string, RsContractForMatch[]>();
  // 事業名・府省はシート年度の採点データから引く。シート 2026 の採点データは無いので、事業ID が年度をまたいで同じことを使い 2025 → 2024 の順に引く
  const label = (sheet: string, pid: string) => loadProjectLabels(sheet)?.get(pid) ?? loadProjectLabels('2025')?.get(pid) ?? loadProjectLabels('2024')?.get(pid);
  for (const sheet of HISTORY_SHEET_YEARS) {
    const byPid = loadContractMethods(sheet);
    if (!byPid) continue;
    for (const [pid, entries] of Object.entries(byPid)) {
      const l = label(sheet, pid);
      for (const e of entries) {
        if (!/^\d{13}$/.test(e.cn) || e.a === null || e.a <= 0) continue;
        const list = index.get(e.cn) ?? index.set(e.cn, []).get(e.cn)!;
        list.push({ sheetYear: Number(sheet), pid, amount: e.a, ministry: l?.ministry, projectName: l?.name });
      }
    }
  }
  rsIndex = index;
  return index;
}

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
