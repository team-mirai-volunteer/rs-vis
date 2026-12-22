import { NextResponse } from 'next/server';
import { API_CACHE_CONTROL, serverErrorResponse } from '@/app/lib/api/api-notes';
import { budgetRequestReport } from '@/app/lib/api/budget-request-links-loader';

/**
 * GET /api/budget-request-links/[pid]
 * RS 2-1の事業要求額と、関連する予算科目（2-2・明細表）。目の額は複数事業で共有される。
 */
export async function GET(_request: Request, { params }: { params: Promise<{ pid: string }> }) {
  const { pid } = await params;
  if (!/^\d{1,8}$/.test(pid)) return NextResponse.json({ error: 'pid が不正です' }, { status: 400 });
  try {
    return NextResponse.json(budgetRequestReport(pid), { headers: { 'Cache-Control': API_CACHE_CONTROL } });
  } catch (error) { return serverErrorResponse('budget-request-links', error); }
}
