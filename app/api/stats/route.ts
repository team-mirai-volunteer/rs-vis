/**
 * GET /api/stats?year=2025&by=ministry|category|fiscal_year[&q=...&scope=details]
 *
 * 「府省ごとの合計」「分野ごとの割合」「〇〇の予算の推移」のような全体を見る問いに、数十行・数KBで答える集計 API。
 * 集計は app/lib/api/stats-loader.ts（→ app/lib/stats.ts）に委ねる。
 */
import { NextResponse } from 'next/server';
import { API_CACHE_CONTROL, serverErrorResponse } from '@/app/lib/api/api-notes';
import { buildStats } from '@/app/lib/api/stats-loader';
import { parseStatsParams } from '@/app/lib/stats';

export async function GET(req: Request) {
  try {
    const sp = new URL(req.url).searchParams;
    const parsed = parseStatsParams({
      by: sp.get('by'),
      year: sp.get('year'),
      q: sp.get('q'),
      scope: sp.get('scope'),
    });
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
    return NextResponse.json(buildStats(parsed.params), { headers: { 'Cache-Control': API_CACHE_CONTROL } });
  } catch (e) {
    return serverErrorResponse('stats', e);
  }
}
