import { NextResponse } from 'next/server';
import { API_CACHE_CONTROL } from '@/app/lib/api/api-notes';
import { aiGuideMeta, requestOrigin } from '@/app/lib/api/links';
import { BUDGET_HISTORY_SHEET_YEAR, loadProjectBudgetHistory } from '@/app/lib/api/project-budget-history-loader';
import type { ProjectBudgetHistoryResponse } from '@/types/project-budget-history';

/** 推移は 2025 年版シートの事業 ID だけが対象であること（空の応答で理由が分かるよう、常に返す） */
const BUDGET_HISTORY_SCOPE_NOTE =
  `予算の推移は${BUDGET_HISTORY_SHEET_YEAR}年版シート（year=${BUDGET_HISTORY_SHEET_YEAR}）の事業IDだけが対象です。開始年度より前の値や、シートに載っていない年度は欠けることがあります`;

/** Always use the corrected historical amounts in the 2025 sheet, regardless of the view year. */
export async function GET(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  if (!/^\d+$/.test(projectId)) return NextResponse.json({ error: 'Invalid projectId' }, { status: 400 });
  try {
    const { projects, ...source } = loadProjectBudgetHistory();
    const points = projects[projectId] ?? [];
    const notes = [BUDGET_HISTORY_SCOPE_NOTE];
    if (points.length === 0) {
      notes.unshift(
        `事業ID ${projectId} は${BUDGET_HISTORY_SHEET_YEAR}年版シートにないため、推移を返せません（points は空）。` +
          `${Number(BUDGET_HISTORY_SHEET_YEAR) - 1}年版の検索で見つけた事業なら、year=${BUDGET_HISTORY_SHEET_YEAR} で事業名を検索し直し、` +
          `/api/project-details/{pid}?year=${BUDGET_HISTORY_SHEET_YEAR} の oldProjectNumber で旧事業とのつながりを確かめてください`,
      );
    }
    const response: ProjectBudgetHistoryResponse = {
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
