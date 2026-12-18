import { NextResponse } from 'next/server';
import { API_CACHE_CONTROL, parseYear, serverErrorResponse, YEAR_ERROR } from '@/app/lib/api/api-notes';
import { joinProjectMap } from '@/app/lib/project-map';
import { loadQualityScores } from '@/app/lib/api/quality-scores-loader';
import type { ProjectMapFile, ProjectMapResponse } from '@/types/project-map';
import type { SupportedYear } from '@/types/rs-year';
// パス解決は data-file.ts に一元化する（Vercel の関数バンドルは data/server の .gz のみ）
import { tryReadDataJson as readDataJson } from '@/app/lib/api/data-file';
import { loadPolicyEvaluations } from '@/app/lib/api/policy-evaluations-loader';

/**
 * 事業の意味的2次元マップ API（/project-map のバブルチャート用）。
 *
 * /api/quality-scores は1事業40項目超を返すため全件で約9MB あり、
 * 5,794個のバブルを描くためだけに読ませるには重い。
 * ここでは描画に要るフィールドだけに絞って返す。
 *
 * 座標ファイルが無い年度（AI評価が未生成の年度）は 404 を返す。
 * 年度タブから切り替えたときに、UI 側で「未生成」を出し分けるため。
 */

const cache = new Map<string, ProjectMapResponse>();

/** 座標ファイルが無い年度を呼び出し側で 404 にするための番兵 */
class MapNotGenerated extends Error {}

function loadData(year: SupportedYear): ProjectMapResponse {
  const cached = cache.get(year);
  if (cached) return cached;

  const map = readDataJson<ProjectMapFile>(`project-map-${year}.json`);
  if (!map) {
    throw new MapNotGenerated(
      `project-map-${year}.json が見つかりません。` +
      `OPENROUTER_API_KEY=... python3 scripts/generate-project-map.py --year ${year} を実行してください。`,
    );
  }

  // 評価一覧と同じ読込処理で、金額の空欄と0円を区別する。継続年数もここで取得できる。
  const { items: quality } = loadQualityScores(year);
  const result = joinProjectMap({
    map,
    quality,
    policies: loadPolicyEvaluations(year),
  });
  cache.set(year, result);
  return result;
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const year = parseYear(url.searchParams.get('year'));
    if (year === null) {
      return NextResponse.json({ error: YEAR_ERROR }, { status: 400 });
    }
    return NextResponse.json(loadData(year), {
      headers: { 'Cache-Control': API_CACHE_CONTROL },
    });
  } catch (e) {
    if (e instanceof MapNotGenerated) {
      return NextResponse.json(
        { error: 'この年度の事業マップはまだ生成されていません', code: 'MAP_NOT_GENERATED' },
        { status: 404 },
      );
    }
    return serverErrorResponse('project-map', e);
  }
}
