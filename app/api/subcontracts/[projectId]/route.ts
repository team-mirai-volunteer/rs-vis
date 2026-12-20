import { NextRequest, NextResponse } from 'next/server';
import { buildMetadata, API_CACHE_CONTROL, RECIPIENT_NOTES, SUPPORTED_YEARS } from '@/app/lib/api/api-notes';
import { aiGuideMeta, projectLinks, recipientLinks, requestOrigin } from '@/app/lib/api/links';
import { buildRecipientKey, isExcludedRecipientName } from '@/app/lib/recipient-key';
import { loadSubcontracts, loadProjectBudgetComposition } from '@/app/lib/api/subcontracts-loader';
import { loadOthersCounts } from '@/app/lib/api/contract-methods-loader';
import { blockOthersCount } from '@/app/lib/others-count';
import { loadRsAmountStatus } from '@/app/lib/api/rs-amount-status-loader';
import { subcontractAmountStatus } from '@/app/lib/rs-amount-status';

type SupportedYear = typeof SUPPORTED_YEARS[number];

function isSupportedYear(y: string): y is SupportedYear {
  return (SUPPORTED_YEARS as readonly string[]).includes(y);
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await params;
  const year = request.nextUrl.searchParams.get('year') ?? '2024';
  const origin = requestOrigin(request);

  if (!isSupportedYear(year)) {
    return NextResponse.json({ error: `Unsupported year: ${year}` }, { status: 400 });
  }

  const data = loadSubcontracts(year);
  if (!data) {
    return NextResponse.json({ error: `Data file not found for year ${year}` }, { status: 404 });
  }

  const graph = Object.hasOwn(data, projectId) ? data[projectId] : undefined;
  if (!graph) {
    return NextResponse.json({ error: `Project ${projectId} not found` }, { status: 404 });
  }

  // 予算・執行は再委託データ側に持たないため app/lib で合成する（サンキーグラフから）
  const { budgetSummary, budgetBreakdown } = loadProjectBudgetComposition(year, projectId);
  // 「その他」行の件数（RS公開API由来。金額が一致するブロックだけ）
  const othersCounts = loadOthersCounts(year)?.[projectId];

  // 既存フィールドはそのまま、各支出先に逆引きキーと関連リンクを追加
  const body = {
    ...graph,
    ...subcontractAmountStatus(graph, loadRsAmountStatus(year)),
    budgetSummary,
    budgetBreakdown,
    metadata: buildMetadata(year, { projectId: graph.projectId, ...aiGuideMeta(origin) }, [
      ...RECIPIENT_NOTES,
      'budget・execution は図との互換性のため未記載も 0 です。予算・執行の合計はそれぞれ budgetAmountStatus・execAmountStatus が reported のときだけ記載額として扱います。',
    ]),
    blocks: graph.blocks.map(block => ({
      ...block,
      othersCount: blockOthersCount(block.recipients, othersCounts?.[block.blockId]) ?? undefined,
      recipients: block.recipients.map(r =>
        isExcludedRecipientName(r.name)
          ? r
          : {
              ...r,
              recipientKey: buildRecipientKey(r.name, r.corporateNumber),
              links: recipientLinks(buildRecipientKey(r.name, r.corporateNumber), year, origin),
            }
      ),
    })),
    links: projectLinks(projectId, year, origin),
  };

  return NextResponse.json(body, { headers: { 'Cache-Control': API_CACHE_CONTROL } });
}
