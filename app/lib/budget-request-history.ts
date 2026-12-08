/**
 * 概算要求の 項 を年度をまたいでつなぐ（推移）。HTTP・React を持たない純粋関数。
 *
 * - 過年度の 項 は scripts/generate-budget-request-history.ts が igomuni/nihon-no-yosan の明細表 CSV から作った一覧（BudgetRequestHistoryFile）
 * - 当年度の 項 は当方のデータセットから組んだ一覧。つなぎは読み込み時に行うので、当年度のデータを更新しても推移が付く
 * - 年度をまたぐキーは 会計 + 組織（特会は勘定）+ 項名。項コードは組織内の連番で年度により変わるのでキーにしない
 *   （igomuni の docs/guides/trend.md と同じ考え方。所管コードも使わない）
 * - 同じキーが同じ年度に複数あるとき（共管の特会・復興特会の持ち分・分冊）は、府省が重なるもの → 要求額が後の年度の当初予算に近いもの（分冊の合計を含む）
 * - 組織が印字されない分冊（組織が空）・末尾の切れた組織名は、会計 + 項名 で府省が重なる候補が 1 つならつなぐ
 * - 名称変更・移管: 前年度に無い項と、その年度に無くなった項で、会計が同じ・項名がほぼ同じ（編集距離 2 以内、6 文字以上）・
 *   新しい側の前年度予算額が旧い側の要求額の ±30% 以内・候補が 1 対 1 のものをつなぐ（igomuni の「項のつなぎ」に倣う）
 * - 1 年度だけ欠けたとき（明細表を取れなかった書）は、同じキーに限って更に前をたどる
 */
import type { BudgetRequestHistoryFile, RequestKouHistoryPoint } from '@/types/budget-request-kou';
import { normalizeRequestName } from '@/app/lib/budget-request-kou';

/** 年度をまたぐ項のキー */
export const historyKey = (row: { account: string | null; organization: string | null; kouName: string }) =>
  [row.account ?? '', normalizeRequestName(row.organization), normalizeRequestName(row.kouName)].join('|');

export interface HistoryKou {
  key: string; account: string | null; organization: string | null; kouName: string; ministries: string[];
  requestYen: number | null; previousYen: number | null; url: string; page: number | null;
}

const editDistance = (a: string, b: string): number => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
};
const nameNear = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 6 && editDistance(a, b) <= 2);
const near = (a: number | null, b: number | null) => !!a && !!b && a > 0 && b > 0 && Math.abs(a - b) <= 0.3 * b;

/**
 * 同じキーの候補から 1 つ選ぶ: 府省が重なるもの → 要求額が後の年度の前年度予算額（＝成立した当初予算）に最も近いもの → 最大額。
 * 内閣府の分冊のように同じ項が書ごとの持ち分で複数あるとき、持ち分どうしを取り違えにくくする
 */
function pick(candidates: HistoryKou[], ministries: string[], target: number | null): HistoryKou | null {
  if (!candidates.length) return null;
  if (candidates.length === 1) return candidates[0];
  const shared = candidates.filter(row => row.ministries.some(m => ministries.includes(m)));
  const pool = [...(shared.length ? shared : candidates)];
  // 分冊（文部科学省・内閣府など）で 1 つの項が複数の PDF に分かれて載るときは、合計も候補にする
  const sum = (field: 'requestYen' | 'previousYen') => pool.every(row => row[field] !== null) ? pool.reduce((total, row) => total + row[field]!, 0) : null;
  if (pool.length > 1 && new Set(pool.map(row => row.url)).size === pool.length && new Set(pool.map(row => row.ministries.join())).size === 1) {
    pool.push({ ...pool[0], requestYen: sum('requestYen'), previousYen: sum('previousYen') });
  }
  const distance = (row: HistoryKou) => target === null || row.requestYen === null ? Number.POSITIVE_INFINITY : Math.abs(row.requestYen - target);
  return [...pool].sort((a, b) => distance(a) - distance(b) || (b.requestYen ?? 0) - (a.requestYen ?? 0) || (b.previousYen ?? 0) - (a.previousYen ?? 0))[0];
}
/** 組織が同じとみなせる（どちらかが空、または抽出で末尾が切れて前方一致） */
const organizationCompatible = (a: string | null, b: string | null) => {
  const x = normalizeRequestName(a), y = normalizeRequestName(b);
  return !x || !y || x.startsWith(y) || y.startsWith(x);
};

export interface HistoryInput { year: number; rows: HistoryKou[] }
export interface CurrentKou extends HistoryKou { id: string }

/**
 * 当年度の 項 ごとに、過年度を新しい順にたどる。キーが見つからない年度は、名称変更・移管のつなぎを試し、
 * つないだらそのキーで更にさかのぼる
 */
export function buildHistory(current: CurrentKou[], past: HistoryInput[], fy: number): { byKou: Record<string, RequestKouHistoryPoint[]>; stats: Record<string, number> } {
  const years = [...past].sort((a, b) => b.year - a.year);
  const maps = new Map(years.map(({ year, rows }) => {
    const map = new Map<string, HistoryKou[]>();
    for (const row of rows) map.set(row.key, [...(map.get(row.key) ?? []), row]);
    return [year, map];
  }));
  // 組織が印字されない分冊（文部科学省の明細表など）は組織が空になるので、会計 + 項名 で府省が重なる候補が 1 つならそれとする
  const looseKey = (row: HistoryKou) => `${row.account ?? ''}|${normalizeRequestName(row.kouName)}`;
  const loose = new Map(years.map(({ year, rows }) => {
    const map = new Map<string, HistoryKou[]>();
    for (const row of rows) map.set(looseKey(row), [...(map.get(looseKey(row)) ?? []), row]);
    return [year, map];
  }));
  const looseHit = (year: number, row: HistoryKou, ministries: string[]): HistoryKou | null => {
    const candidates = (loose.get(year)?.get(looseKey(row)) ?? [])
      .filter(item => item.ministries.some(m => ministries.includes(m)) && organizationCompatible(item.organization, row.organization));
    return new Set(candidates.map(item => item.key)).size === 1 ? pick(candidates, ministries, row.previousYen) : null;
  };
  // つなぎ: 年度 y の新規キー（y-1 に無い）→ y-1 の消滅キー（y に無い）
  const links = new Map<number, Map<string, string>>(); // year -> (key in year -> key in year-1)
  const allYears = [fy, ...years.map(item => item.year)];
  const rowsOf = (year: number): HistoryKou[] => year === fy ? current : years.find(item => item.year === year)?.rows ?? [];
  for (let i = 0; i < allYears.length - 1; i++) {
    const year = allYears[i], prev = allYears[i + 1];
    const keysNow = new Set(rowsOf(year).map(row => row.key)), keysPrev = new Set(rowsOf(prev).map(row => row.key));
    const added = rowsOf(year).filter(row => !keysPrev.has(row.key));
    const removed = rowsOf(prev).filter(row => !keysNow.has(row.key));
    const candidates = new Map<string, Set<string>>(), reverse = new Map<string, Set<string>>();
    for (const a of added) for (const r of removed) {
      if (a.account !== r.account || !nameNear(normalizeRequestName(a.kouName), normalizeRequestName(r.kouName)) || !near(a.previousYen, r.requestYen)) continue;
      candidates.set(a.key, (candidates.get(a.key) ?? new Set()).add(r.key));
      reverse.set(r.key, (reverse.get(r.key) ?? new Set()).add(a.key));
    }
    const map = new Map<string, string>();
    for (const [from, to] of candidates) if (to.size === 1 && reverse.get([...to][0])?.size === 1) map.set(from, [...to][0]);
    links.set(year, map);
  }
  const byKou: Record<string, RequestKouHistoryPoint[]> = {};
  const stats: Record<string, number> = { current: current.length, linkedRenames: 0, linkedWithoutOrganization: 0, acrossGap: 0 };
  for (const year of years.map(item => item.year)) stats[`found${year}`] = 0;
  for (const row of current) {
    const points: RequestKouHistoryPoint[] = [{ fy, requestYen: row.requestYen, previousYen: row.previousYen, url: row.url, page: row.page, kouName: row.kouName, organization: row.organization }];
    let last: HistoryKou = row, key = row.key, ministries = row.ministries, prevYear = fy, gap = false;
    for (const { year } of years) {
      let hit = pick(maps.get(year)?.get(key) ?? [], ministries, last.previousYen);
      if (!hit && !gap) { hit = looseHit(year, last, ministries); if (hit) stats.linkedWithoutOrganization++; }
      if (!hit && !gap) {
        const renamed = links.get(prevYear)?.get(key);
        if (renamed) { hit = pick(maps.get(year)?.get(renamed) ?? [], ministries, last.previousYen); if (hit) stats.linkedRenames++; }
      }
      // 1 年度だけ欠けた（FY2024 の金融庁のように明細表を取れなかった書がある）ときは、同じキーに限って更に前をたどる。2 年度続けて無ければやめる
      if (!hit) { if (gap) break; gap = true; continue; }
      if (gap) stats.acrossGap++;
      gap = false;
      points.push({ fy: year, requestYen: hit.requestYen, previousYen: hit.previousYen, url: hit.url, page: hit.page, kouName: hit.kouName, organization: hit.organization });
      stats[`found${year}`]++;
      last = hit; key = hit.key; ministries = hit.ministries; prevYear = year;
    }
    byKou[row.id] = points.reverse();
  }
  return { byKou, stats };
}

/** 生成物（年度ごとの 項 の一覧。URL は表に寄せてある）を展開する */
export function pastHistoryRows(file: BudgetRequestHistoryFile): HistoryInput[] {
  return file.years.map(year => ({
    year,
    rows: (file.past[String(year)] ?? []).map(([account, organization, kouName, ministries, requestYen, previousYen, url, page]) => {
      const row = { account, organization, kouName };
      return { ...row, key: historyKey(row), ministries, requestYen, previousYen, url: file.urls[url] ?? '', page };
    }),
  }));
}
