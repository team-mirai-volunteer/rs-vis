import { NextResponse } from 'next/server';
import { loadQualityScores } from '@/app/lib/api/quality-scores-loader';
import { loadProjectDetails } from '@/app/lib/api/project-details-loader';
import { matchProjects, searchProjects, PROJECT_SEARCH_SCOPES, type ProjectSearchScope } from '@/app/lib/search/project-search';
import { parseYear, buildMetadata, API_CACHE_CONTROL, serverErrorResponse, YEAR_ERROR } from '@/app/lib/api/api-notes';
import { absoluteUrl, aiGuideMeta, projectLinks, requestOrigin, sankeyProjectViewLink } from '@/app/lib/api/links';

const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 20;

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const origin = requestOrigin(req);
    const q = url.searchParams.get('q') ?? '';
    if (!q.trim()) {
      return NextResponse.json({ error: 'q パラメータが必要です' }, { status: 400 });
    }
    const year = parseYear(url.searchParams.get('year'));
    if (year === null) {
      return NextResponse.json({ error: YEAR_ERROR }, { status: 400 });
    }
    const limit = Math.min(MAX_LIMIT, Math.max(1, parseInt(url.searchParams.get('limit') ?? '', 10) || DEFAULT_LIMIT));
    const offset = Math.max(0, parseInt(url.searchParams.get('offset') ?? '', 10) || 0);
    const sortBy = url.searchParams.get('sort') === 'spending' ? 'spending' : 'budget';

    const scopeParam = url.searchParams.get('scope') ?? 'name';
    if (!PROJECT_SEARCH_SCOPES.includes(scopeParam as ProjectSearchScope)) {
      return NextResponse.json(
        { error: `scope は "name" または "details" を指定してください（受領値: ${scopeParam}）` },
        { status: 400 },
      );
    }
    const scope = scopeParam as ProjectSearchScope;

    const { items: allItems } = loadQualityScores(year);
    const projectDetails = scope === 'details' ? loadProjectDetails(year) : undefined;
    // only=details: 事業名に一致した事業を除き、内容だけに一致した事業を返す（サンキー図の検索が名前の一致を自前で引くため）
    const detailsOnly = scope === 'details' && url.searchParams.get('only') === 'details';
    // 既に事業一覧を持つ画面用。説明文を一括配信せず、100件を超える一致もIDで照合できる。
    if (url.searchParams.get('format') === 'ids') {
      const pids = matchProjects(allItems, q, { scope, projectDetails, detailsOnly }).map(hit => hit.item.pid);
      return NextResponse.json({
        metadata: buildMetadata(year, { query: q, scope, totalHits: pids.length, ...aiGuideMeta(origin) }),
        pids,
      }, { headers: { 'Cache-Control': API_CACHE_CONTROL } });
    }
    const { totalHits, items } = searchProjects(allItems, q, { limit, offset, sortBy, scope, projectDetails, detailsOnly });

    const nextOffset = offset + limit < totalHits ? offset + limit : null;
    const body = {
      metadata: buildMetadata(year, { query: q, scope, totalHits, limit, offset, sortBy, ...aiGuideMeta(origin) }, [
        'budgetAmount・execAmount・spendTotal は、対応する Status が reported の場合にだけ原票の金額を確認できます',
      ]),
      items: items.map(({ item: i, matchedIn, excerpt }) => ({
        pid: i.pid,
        name: i.name,
        ministry: i.ministry,
        bureau: i.bureau,
        budgetAmount: i.budgetAmount,
        execAmount: i.execAmount,
        budgetAmountStatus: i.budgetAmountStatus,
        execAmountStatus: i.execAmountStatus,
        spendTotal: i.spendTotal,
        spendTotalStatus: i.spendTotalStatus,
        hasRedelegation: i.hasRedelegation,
        redelegationDepth: i.redelegationDepth,
        matchedIn,
        ...(excerpt !== undefined ? { excerpt } : {}),
        links: {
          ...projectLinks(i.pid, year, origin),
          sankeyView: sankeyProjectViewLink(i.name, year, origin),
        },
      })),
      links: {
        next: nextOffset != null
          ? absoluteUrl(`/api/search/projects?q=${encodeURIComponent(q)}&year=${year}&limit=${limit}&offset=${nextOffset}&sort=${sortBy}&scope=${scope}${detailsOnly ? '&only=details' : ''}`, origin)
          : null,
      },
    };

    return NextResponse.json(body, { headers: { 'Cache-Control': API_CACHE_CONTROL } });
  } catch (e) {
    return serverErrorResponse('search/projects', e);
  }
}
