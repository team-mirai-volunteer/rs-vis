import { NextResponse } from 'next/server';
import { API_CACHE_CONTROL } from '@/app/lib/api/api-notes';
import { projectBudgetHistory } from '@/app/lib/api/budget-history-loader';
import { aiGuideMeta, requestOrigin } from '@/app/lib/api/links';
import type { ProjectBudgetHistoryApiResponse } from '@/types/project-budget-history';

/** 最新版の既存応答を保ち、掲載がない事業だけ比較候補として旧版を別添する。 */
export async function GET(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  if (!/^\d+$/.test(projectId)) return NextResponse.json({ error: 'Invalid projectId' }, { status: 400 });
  try {
    const history = projectBudgetHistory(projectId);
    const { sheetYear, points, previousEdition } = history;
    const notes = [
      `予算の推移は${sheetYear}年版シートの記載に基づきます。事業開始後でもシートに載っていない年度は欠けることがあります`,
    ];
    if (points.length === 0) {
      notes.unshift(
        `事業ID ${projectId} は${sheetYear}年版シートに推移の記載がありません（points は空）。` +
          (previousEdition
            ? `${previousEdition.sheetYear}年版の記録を previousEdition に添えています。異なる版の金額を足し合わせないでください`
            : `year=${sheetYear} で事業名を検索し、/api/project-details/{pid}?year=${sheetYear} の oldProjectNumber で旧事業とのつながりを確認してください`),
      );
    }
    const response: ProjectBudgetHistoryApiResponse = {
      ...history,
      notes,
      ...aiGuideMeta(requestOrigin(request)),
    };
    return NextResponse.json(response, { headers: { 'Cache-Control': API_CACHE_CONTROL } });
  } catch (error) {
    console.error('[project-budget-history]', error);
    return NextResponse.json({ error: 'Failed to load budget history' }, { status: 500 });
  }
}
