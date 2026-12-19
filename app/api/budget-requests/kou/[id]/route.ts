import { NextResponse } from 'next/server';
import { API_CACHE_CONTROL, serverErrorResponse } from '@/app/lib/api/api-notes';
import { loadRequestKouIndex } from '@/app/lib/api/budget-request-kou-loader';
import { requestKouDetail } from '@/app/lib/budget-request-kou';

/**
 * GET /api/budget-requests/kou/[id]
 * 項の詳細: 事項と目の内訳、この項の目と歳出予算項目が一致した RS 事業。
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!/^k[0-9a-z]{2,20}$/.test(id)) return NextResponse.json({ error: '項の指定が正しくありません。' }, { status: 400 });
    const loaded = loadRequestKouIndex();
    if (!loaded) return NextResponse.json({ error: '2027年度の概算要求データはまだ取得されていません。', code: 'DATA_NOT_AVAILABLE' }, { status: 404 });
    const detail = requestKouDetail(loaded.index, id);
    if (!detail) return NextResponse.json({ error: 'この項は見つかりません。データが更新された可能性があります。', code: 'NOT_FOUND' }, { status: 404 });
    return NextResponse.json(detail, { headers: { 'Cache-Control': API_CACHE_CONTROL } });
  } catch (error) { return serverErrorResponse('budget-requests/kou/[id]', error); }
}
