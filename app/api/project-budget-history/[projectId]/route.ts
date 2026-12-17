import { NextResponse } from 'next/server';
import { API_CACHE_CONTROL } from '@/app/lib/api/api-notes';
import { loadBudgetHistory } from '@/app/lib/api/budget-history-loader';
import { aiGuideMeta, requestOrigin } from '@/app/lib/api/links';
import type { ProjectBudgetHistoryApiResponse } from '@/types/project-budget-history';

/** 表示年度にかかわらず、最新のシートで訂正された金額を使う。 */
export async function GET(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  if (!/^\d+$/.test(projectId)) return NextResponse.json({ error: 'Invalid projectId' }, { status: 400 });
  try {
    const { projects, ...source } = loadBudgetHistory();
    const points = projects[projectId] ?? [];
    const notes = [
      `予算の推移は${source.sheetYear}年版シートの記載に基づきます。事業開始後でもシートに載っていない年度は欠けることがあります`,
    ];
    if (points.length === 0) {
      notes.unshift(
        `事業ID ${projectId} は${source.sheetYear}年版シートに推移の記載がありません（points は空）。` +
          `year=${source.sheetYear} で事業名を検索し、/api/project-details/{pid}?year=${source.sheetYear} の oldProjectNumber で旧事業とのつながりを確認してください`,
      );
    }
    const response: ProjectBudgetHistoryApiResponse = {
      ...source,
      projectId: Number(projectId),
      points,
      notes,
      ...aiGuideMeta(requestOrigin(request)),
    };
    return NextResponse.json(response, { headers: { 'Cache-Control': API_CACHE_CONTROL } });
  } catch (error) {
    console.error('[project-budget-history]', error);
    return NextResponse.json({ error: 'Failed to load budget history' }, { status: 500 });
  }
}
