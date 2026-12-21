/**
 * 事業名検索（Pure関数）。
 * 事業IDと名前を持つ配列を入力に、正規化済み部分一致でフィルタする。
 * scope=details 指定時は project-details（purpose/overview/currentIssues）も対象に含める。
 * 詳細側では、3文字以下の英数字だけの語は単語の区切りで照合する（「IT」が FIT・ITER・Habitat に当たらないように）。
 */
import type { QualityScoreItem } from '@/app/lib/api/quality-scores-loader';
import type { ProjectDetailsData } from '@/types/project-details';
import { buildExcerpt, sliceAround } from '@/app/lib/search/excerpt';

/** 検索用正規化: NFKC + 小文字化 + 空白除去 */
export function normalizeQuery(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

/** 事業・支出先の名称フィルタ。照合前に検索語だけ一度正規化する。 */
export function literalNameMatcher(query: string): (name: string) => boolean {
  const term = normalizeQuery(query);
  return name => normalizeQuery(name).includes(term);
}

export type ProjectSearchScope = 'name' | 'details';

export const PROJECT_SEARCH_SCOPES: readonly ProjectSearchScope[] = ['name', 'details'];

export interface ProjectSearchOptions extends ProjectMatchOptions {
  limit: number;
  offset: number;
  sortBy: 'budget' | 'spending';
}

export interface ProjectSearchHit<T = QualityScoreItem> {
  item: T;
  /** マッチ箇所。事業名・詳細の両方にマッチした場合は 'name' を優先する */
  matchedIn: 'name' | 'details';
  /** matchedIn='details' のとき、マッチした詳細テキストの前後の抜粋（約120字） */
  excerpt?: string;
}

const DETAIL_FIELDS = ['purpose', 'overview', 'currentIssues'] as const;

interface NormalizedDetail {
  /** normalizeQuery 済み（空白除去）。通常の部分一致用 */
  compact: string[];
  /** NFKC + 小文字化のみ（空白を残す）。単語の区切りで照合する短い英数字用 */
  spaced: string[];
}

/** 事業詳細の正規化済みテキスト。データは年度ごとに読み込み後キャッシュされ不変なので、オブジェクト単位で覚える */
const normalizedDetailsCache = new WeakMap<ProjectDetailsData, Map<string, NormalizedDetail>>();

function normalizedDetailsOf(details: ProjectDetailsData): Map<string, NormalizedDetail> {
  let m = normalizedDetailsCache.get(details);
  if (!m) {
    m = new Map();
    for (const [pid, d] of Object.entries(details)) {
      const spaced = DETAIL_FIELDS.map(f => (d[f] ?? '').normalize('NFKC').toLowerCase());
      m.set(pid, { compact: spaced.map(t => t.replace(/\s+/g, '')), spaced });
    }
    normalizedDetailsCache.set(details, m);
  }
  return m;
}

/** 単語の区切りで照合する語か。短い英数字は長い語の一部に当たりやすい（it → fit, iter, habitat） */
const SHORT_ALNUM = /^[a-z0-9]{1,3}$/;

/** q を前後が英数字でない位置でだけ探す正規表現 */
function wordBoundaryPattern(q: string): RegExp {
  return new RegExp(`(?<![a-z0-9])${q}(?![a-z0-9])`);
}

export interface ProjectSearchResult {
  totalHits: number;
  items: ProjectSearchHit[];
}

export interface ProjectMatchOptions {
  /** 検索対象。'name'（既定）= 事業名のみ / 'details' = 事業名 + 事業詳細（purpose/overview/currentIssues） */
  scope?: ProjectSearchScope;
  /** scope='details' 時に使う事業詳細データ（app/lib/api/project-details-loader.ts の loadProjectDetails 結果） */
  projectDetails?: ProjectDetailsData;
  /** scope='details' のとき、事業名に一致した事業を除き、内容だけに一致した事業を返す（totalHits もその件数） */
  detailsOnly?: boolean;
}

/**
 * キーワードに一致する事業を全件返す（並べ替え・ページングなし、入力順のまま）。
 * /api/search/projects（searchProjects）と /api/stats の q 絞り込みが同じ一致判定を使うための共通部。
 */
export function matchProjects<T extends Pick<QualityScoreItem, 'pid' | 'name'>>(
  allItems: readonly T[],
  query: string,
  opts: ProjectMatchOptions = {},
): ProjectSearchHit<T>[] {
  const q = normalizeQuery(query);
  if (!q) return [];

  const scope = opts.scope ?? 'name';
  const details = opts.projectDetails;
  const normalizedDetails = scope === 'details' && details ? normalizedDetailsOf(details) : undefined;
  const boundary = SHORT_ALNUM.test(q) ? wordBoundaryPattern(q) : null;
  /** マッチした詳細欄の抜粋。マッチしなければ undefined */
  const detailsExcerpt = (pid: string): string | undefined => {
    const texts = normalizedDetails?.get(pid);
    if (!texts) return undefined;
    if (boundary) {
      for (let i = 0; i < DETAIL_FIELDS.length; i++) {
        const m = boundary.exec(texts.spaced[i]);
        // 位置は NFKC 済みの原文で数える（小文字化で長さは変わらない）
        if (m) return sliceAround((details?.[pid]?.[DETAIL_FIELDS[i]] ?? '').normalize('NFKC'), m.index, m.index + q.length);
      }
      return undefined;
    }
    const i = texts.compact.findIndex(t => t.includes(q));
    if (i === -1) return undefined;
    return buildExcerpt(details?.[pid]?.[DETAIL_FIELDS[i]] ?? '', q);
  };

  const hits: ProjectSearchHit<T>[] = [];
  for (const item of allItems) {
    const nameMatch = normalizeQuery(item.name).includes(q);
    if (nameMatch) {
      if (!(scope === 'details' && opts.detailsOnly)) hits.push({ item, matchedIn: 'name' });
      continue;
    }
    const excerpt = detailsExcerpt(item.pid);
    if (excerpt !== undefined) {
      hits.push({ item, matchedIn: 'details', excerpt });
    }
  }
  return hits;
}

export function searchProjects(
  allItems: QualityScoreItem[],
  query: string,
  opts: ProjectSearchOptions,
): ProjectSearchResult {
  const hits = matchProjects(allItems, query, opts);

  hits.sort((a, b) =>
    opts.sortBy === 'spending'
      ? b.item.spendTotal - a.item.spendTotal
      : b.item.budgetAmount - a.item.budgetAmount,
  );

  return {
    totalHits: hits.length,
    items: hits.slice(opts.offset, opts.offset + opts.limit),
  };
}
