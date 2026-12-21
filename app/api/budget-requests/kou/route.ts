import { NextResponse } from 'next/server';
import { API_CACHE_CONTROL, serverErrorResponse } from '@/app/lib/api/api-notes';
import { loadRequestKouIndex } from '@/app/lib/api/budget-request-kou-loader';
import { requestKouList } from '@/app/lib/budget-request-kou';

/**
 * GET /api/budget-requests/kou
 * 概算要求を「項」の粒度で一覧する（全件。絞り込み・並べ替えは画面側）。
 */
export async function GET() {
  try {
    const loaded = loadRequestKouIndex();
    if (!loaded) return NextResponse.json({ error: '2027年度の概算要求データはまだ取得されていません。', code: 'DATA_NOT_AVAILABLE' }, { status: 404 });
    return NextResponse.json(requestKouList(loaded.data, loaded.index), { headers: { 'Cache-Control': API_CACHE_CONTROL } });
  } catch (error) { return serverErrorResponse('budget-requests/kou', error); }
}
