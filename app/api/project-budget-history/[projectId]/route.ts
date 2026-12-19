import { NextResponse } from 'next/server';
import { API_CACHE_CONTROL } from '@/app/lib/api/api-notes';
import { projectBudgetHistoryReport } from '@/app/lib/api/budget-history-loader';
import { aiGuideMeta, requestOrigin } from '@/app/lib/api/links';
import type { ProjectBudgetHistoryApiResponse } from '@/types/project-budget-history';

/** 最新版の既存応答を保ち、掲載がない事業だけ比較候補として旧版を別添する。 */
export async function GET(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  if (!/^\d+$/.test(projectId)) return NextResponse.json({ error: 'Invalid projectId' }, { status: 400 });
  try {
    const response: ProjectBudgetHistoryApiResponse = {
      ...projectBudgetHistoryReport(projectId),
      ...aiGuideMeta(requestOrigin(request)),
    };
    return NextResponse.json(response, { headers: { 'Cache-Control': API_CACHE_CONTROL } });
  } catch (error) {
    console.error('[project-budget-history]', error);
    return NextResponse.json({ error: 'Failed to load budget history' }, { status: 500 });
  }
}
