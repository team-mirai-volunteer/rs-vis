/**
 * 事業名検索（Pure関数）。
 * quality-scores のアイテム配列を入力に、正規化済み部分一致でフィルタする。
 * scope=details 指定時は project-details（purpose/overview/currentIssues）も対象に含める。
 * 詳細側では、3文字以下の英数字だけの語は単語の区切りで照合する（「IT」が FIT・ITER・Habitat に当たらないように）。
 * sortBy='relevance' では、詳細の一致を「どの欄で・何回・単語の区切りどおりに」一致したかの点数順に並べる。
 */
import type { QualityScoreItem } from '@/app/lib/api/quality-scores-loader';
import type { ProjectDetailsData } from '@/types/project-details';
import { buildExcerpt } from '@/app/lib/search/excerpt';

/** 検索用正規化: NFKC + 小文字化 + 空白除去 */
export function normalizeQuery(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

export type ProjectSearchScope = 'name' | 'details';

export const PROJECT_SEARCH_SCOPES: readonly ProjectSearchScope[] = ['name', 'details'];

export interface ProjectSearchOptions {
  limit: number;
  offset: number;
  /** relevance: 事業名の一致（予算順）→ 詳細の一致（関連度順・同点は予算順） */
  sortBy: 'budget' | 'spending' | 'relevance';
  /** 検索対象。'name'（既定）= 事業名のみ / 'details' = 事業名 + 事業詳細（purpose/overview/currentIssues） */
  scope?: ProjectSearchScope;
  /** scope='details' 時に使う事業詳細データ（app/lib/api/project-details-loader.ts の loadProjectDetails 結果） */
  projectDetails?: ProjectDetailsData;
  /** scope='details' のとき、事業名に一致した事業を除き、内容だけに一致した事業を返す（totalHits もその件数） */
  detailsOnly?: boolean;
}

export interface ProjectSearchHit {
  item: QualityScoreItem;
  /** マッチ箇所。事業名・詳細の両方にマッチした場合は 'name' を優先する */
  matchedIn: 'name' | 'details';
  /** matchedIn='details' のとき、マッチした詳細テキストの前後の抜粋（約120字） */
  excerpt?: string;
  /** matchedIn='details' のときの関連度（大きいほど関係が深い）。relevanceScore を参照 */
  score?: number;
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

/** 欄の重み（DETAIL_FIELDS と同じ順: purpose, overview, currentIssues）。概要に出る語がいちばん事業の中身を表す */
const FIELD_WEIGHTS = [2, 3, 1];
/** 単語の途中に当たった一致（「京都」が「東京都」に当たる等）の重み */
const MISALIGNED_WEIGHT = 0.4;
/** 回数の効き目を頭打ちにする定数（BM25 の k1 相当）。長い説明文で同じ語を繰り返す事業が上に来すぎないように */
const TF_SATURATION = 1.2;
/** 1 欄で数える一致の上限（単語分割の手間を抑える） */
const MAX_OCCURRENCES = 20;
/** 単語の区切りを調べるとき、一致の前後に見る文字数 */
const SEGMENT_CONTEXT = 16;

let segmenter: Intl.Segmenter | null = null;

/** [start, end) が日本語の単語の区切り（ICU の辞書による分割）に揃っているか。複数の単語にまたがってもよい */
function isWordAligned(text: string, start: number, end: number): boolean {
  segmenter ??= new Intl.Segmenter('ja', { granularity: 'word' });
  const from = Math.max(0, start - SEGMENT_CONTEXT);
  const to = Math.min(text.length, end + SEGMENT_CONTEXT);
  const bounds = new Set<number>();
  for (const seg of segmenter.segment(text.slice(from, to))) {
    bounds.add(from + seg.index);
    bounds.add(from + seg.index + seg.segment.length);
  }
  return bounds.has(start) && bounds.has(end);
}

/** 空白を残した正規化テキストでの位置を、空白除去後（compact）の位置に直す */
function toCompactIndex(spaced: string, pos: number): number {
  return pos - (spaced.slice(0, pos).match(/\s/g)?.length ?? 0);
}

interface DetailsMatch {
  score: number;
  /** 抜粋の元にする欄と、その欄の compact テキストでの一致位置 */
  field: number;
  compactIndex: number;
}

/**
 * 事業詳細の 3 欄に対する一致の点数。一致しなければ null。
 * 欄ごとに一致を数え（単語の途中の一致は MISALIGNED_WEIGHT）、回数を頭打ちにして欄の重みを掛けて足す。
 * 抜粋は、いちばん重い欄の、単語の区切りに揃った最初の一致（無ければ最初の一致）から取る。
 */
function matchDetails(texts: NormalizedDetail, q: string, boundary: RegExp | null): DetailsMatch | null {
  let score = 0;
  let best: { rank: number; field: number; compactIndex: number } | null = null;
  for (let f = 0; f < DETAIL_FIELDS.length; f++) {
    const spaced = texts.spaced[f];
    let tf = 0;
    let n = 0;
    const visit = (pos: number, aligned: boolean) => {
      tf += aligned ? 1 : MISALIGNED_WEIGHT;
      const rank = FIELD_WEIGHTS[f] * (aligned ? 1 : MISALIGNED_WEIGHT);
      if (!best || rank > best.rank) best = { rank, field: f, compactIndex: toCompactIndex(spaced, pos) };
    };
    if (boundary) {
      for (const m of spaced.matchAll(new RegExp(boundary.source, 'g'))) {
        visit(m.index, true);
        if (++n >= MAX_OCCURRENCES) break;
      }
    } else {
      for (let pos = spaced.indexOf(q); pos !== -1 && n < MAX_OCCURRENCES; pos = spaced.indexOf(q, pos + 1), n++) {
        visit(pos, isWordAligned(spaced, pos, pos + q.length));
      }
      // 空白をまたぐ一致（「デジタル 庁」に「デジタル庁」）は空白入りのテキストでは見つからない。単語の途中扱いで 1 回と数える
      if (n === 0) {
        const c = texts.compact[f].indexOf(q);
        if (c !== -1) {
          tf += MISALIGNED_WEIGHT;
          const rank = FIELD_WEIGHTS[f] * MISALIGNED_WEIGHT;
          if (!best || rank > best.rank) best = { rank, field: f, compactIndex: c };
        }
      }
    }
    if (tf > 0) score += FIELD_WEIGHTS[f] * (tf * (TF_SATURATION + 1)) / (tf + TF_SATURATION);
  }
  const b = best as { rank: number; field: number; compactIndex: number } | null;
  return b ? { score, field: b.field, compactIndex: b.compactIndex } : null;
}

export interface ProjectSearchResult {
  totalHits: number;
  items: ProjectSearchHit[];
}

export function searchProjects(
  allItems: QualityScoreItem[],
  query: string,
  opts: ProjectSearchOptions,
): ProjectSearchResult {
  const q = normalizeQuery(query);
  if (!q) return { totalHits: 0, items: [] };

  const scope = opts.scope ?? 'name';
  const details = opts.projectDetails;
  const normalizedDetails = scope === 'details' && details ? normalizedDetailsOf(details) : undefined;
  const boundary = SHORT_ALNUM.test(q) ? wordBoundaryPattern(q) : null;

  const hits: ProjectSearchHit[] = [];
  for (const item of allItems) {
    const nameMatch = normalizeQuery(item.name).includes(q);
    if (nameMatch) {
      if (!(scope === 'details' && opts.detailsOnly)) hits.push({ item, matchedIn: 'name' });
      continue;
    }
    const texts = normalizedDetails?.get(item.pid);
    const m = texts ? matchDetails(texts, q, boundary) : null;
    if (m) {
      const excerpt = buildExcerpt(details?.[item.pid]?.[DETAIL_FIELDS[m.field]] ?? '', q, 60, m.compactIndex);
      hits.push({ item, matchedIn: 'details', excerpt, score: m.score });
    }
  }

  const byBudget = (a: ProjectSearchHit, b: ProjectSearchHit) => b.item.budgetAmount - a.item.budgetAmount;
  hits.sort(
    opts.sortBy === 'spending' ? (a, b) => b.item.spendTotal - a.item.spendTotal
    : opts.sortBy === 'relevance' ? (a, b) =>
      (a.matchedIn === 'name' ? 0 : 1) - (b.matchedIn === 'name' ? 0 : 1) || (b.score ?? 0) - (a.score ?? 0) || byBudget(a, b)
    : byBudget,
  );

  return {
    totalHits: hits.length,
    items: hits.slice(opts.offset, opts.offset + opts.limit),
  };
}
