/**
 * 概算要求の 項 を年度をまたいでつなぐ（推移）。HTTP・React を持たない純粋関数。
 *
 * - 過年度の 項 は scripts/generate-budget-request-history.ts が igomuni/nihon-no-yosan の明細表 CSV から作った一覧（BudgetRequestHistoryFile）
 * - 当年度の 項 は当方のデータセットから組んだ一覧。つなぎは読み込み時に行うので、当年度のデータを更新しても推移が付く
 * - 年度をまたぐキーは 会計 + 組織（特会は勘定）+ 項名。項コードは組織内の連番で年度により変わるのでキーにしない
 *   （igomuni の docs/guides/trend.md と同じ考え方。所管コードも使わない）
 * - 同じキーが同じ年度に複数あるとき（共管の特会・復興特会の持ち分・分冊）は、府省が重なるものから、要求額が後の年度の当初予算に近いもの（分冊の合計を含む）。
 *   過年度の 1 行は当年度の 1 つの項にだけ割り当てる（年度ごとに、近い組から順に決める）
 * - 府省が重ならない候補は、その府省がその年度のデータに無い（呼び方の違い）ときだけ認める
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

/** 組織が同じとみなせる（どちらかが空、または抽出で末尾が切れて前方一致） */
const organizationCompatible = (a: string | null, b: string | null) => {
  const x = normalizeRequestName(a), y = normalizeRequestName(b);
  return !x || !y || x.startsWith(y) || y.startsWith(x);
};

export interface HistoryInput { year: number; rows: HistoryKou[] }
export interface CurrentKou extends HistoryKou { id: string }

/** 過年度の候補。分冊の合計のときは parts が複数 */
interface Option { chain: Chain; point: HistoryKou; parts: HistoryKou[]; tier: number; distance: number }
interface Chain { row: CurrentKou; points: RequestKouHistoryPoint[]; last: HistoryKou; key: string; ministries: string[]; prevYear: number; gap: boolean; done: boolean }
const TIER = { key: 0, withoutOrganization: 1, renamed: 2 } as const;

/**
 * 当年度の 項 ごとに、過年度を新しい順にたどる。年度ごとに、すべての項の候補を
 * 「キー一致 → 組織なしのつなぎ → 名称変更・移管」の順、同じ段では要求額が後の年度の当初予算に近い順に、
 * 過年度の行を 1 つの項にだけ割り当てる（分冊の持ち分どうし・共管の持ち分と合計を取り違えない）
 */
export function buildHistory(current: CurrentKou[], past: HistoryInput[], fy: number): { byKou: Record<string, RequestKouHistoryPoint[]>; stats: Record<string, number> } {
  const years = [...past].sort((a, b) => b.year - a.year);
  const group = (rows: HistoryKou[], keyOf: (row: HistoryKou) => string) => {
    const map = new Map<string, HistoryKou[]>();
    for (const row of rows) map.set(keyOf(row), [...(map.get(keyOf(row)) ?? []), row]);
    return map;
  };
  const looseKey = (row: HistoryKou) => `${row.account ?? ''}|${normalizeRequestName(row.kouName)}`;
  const maps = new Map(years.map(({ year, rows }) => [year, group(rows, row => row.key)]));
  const loose = new Map(years.map(({ year, rows }) => [year, group(rows, looseKey)]));
  const ministriesOf = new Map(years.map(({ year, rows }) => [year, new Set(rows.flatMap(row => row.ministries))]));
  // つなぎ: 年度 y の新規キー（y-1 に無い）→ y-1 の消滅キー（y に無い）。1 対 1 に決まるものだけ
  const links = new Map<number, Map<string, string>>();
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

  /**
   * 府省: 府省が重なる候補だけ。その府省がその年度のデータに 1 行も無い（呼び方の違い: 国会/衆議院 など）ときに限り、他の府省の候補も認める。
   * 金額: 要求額と、後の年度の前年度予算額（＝その年度の当初予算）との差の割合
   */
  const options = (chain: Chain, year: number): Option[] => {
    const present = ministriesOf.get(year)!;
    const byMinistry = (rows: HistoryKou[]) => {
      const shared = rows.filter(row => row.ministries.some(m => chain.ministries.includes(m)));
      return shared.length || chain.ministries.some(m => present.has(m)) ? shared : rows;
    };
    const target = chain.last.previousYen;
    const distance = (value: number | null) => target === null || value === null ? 1e9 : Math.abs(value - target) / Math.max(Math.abs(target), 1);
    const build = (rows: HistoryKou[], tier: number): Option[] => {
      const list: Option[] = rows.map(row => ({ chain, point: row, parts: [row], tier, distance: distance(row.requestYen) }));
      // 分冊（文部科学省・内閣府など）で 1 つの項が複数の PDF に分かれて載るときは、合計も候補にする
      if (rows.length > 1 && new Set(rows.map(row => row.url)).size === rows.length && new Set(rows.map(row => row.ministries.join())).size === 1) {
        const sum = (field: 'requestYen' | 'previousYen') => rows.every(row => row[field] !== null) ? rows.reduce((total, row) => total + row[field]!, 0) : null;
        const point = { ...rows[0], requestYen: sum('requestYen'), previousYen: sum('previousYen') };
        list.push({ chain, point, parts: rows, tier, distance: distance(point.requestYen) });
      }
      return list;
    };
    const exact = byMinistry(maps.get(year)?.get(chain.key) ?? []);
    // 1 年度欠けた後は、同じキーで候補が 1 つのときだけ（額の比較が 1 年ずれるため）
    if (chain.gap) return exact.length === 1 ? build(exact, TIER.key) : [];
    if (exact.length) return build(exact, TIER.key);
    // 組織が印字されない分冊（組織が空）・末尾の切れた組織名: 会計 + 項名 で、組織が矛盾せず、キーが 1 つに決まる候補
    const looseRows = byMinistry((loose.get(year)?.get(looseKey(chain.last)) ?? []).filter(row => organizationCompatible(row.organization, chain.last.organization)));
    if (looseRows.length && new Set(looseRows.map(row => row.key)).size === 1) return build(looseRows, TIER.withoutOrganization);
    const renamed = links.get(chain.prevYear)?.get(chain.key);
    return renamed ? build(byMinistry(maps.get(year)?.get(renamed) ?? []), TIER.renamed) : [];
  };

  const stats: Record<string, number> = { current: current.length, linkedRenames: 0, linkedWithoutOrganization: 0, acrossGap: 0 };
  const chains: Chain[] = current.map(row => ({
    row, points: [{ fy, requestYen: row.requestYen, previousYen: row.previousYen, url: row.url, page: row.page, kouName: row.kouName, organization: row.organization }],
    last: row, key: row.key, ministries: row.ministries, prevYear: fy, gap: false, done: false,
  }));
  for (const { year } of years) {
    stats[`found${year}`] = 0;
    const all = chains.filter(chain => !chain.done).flatMap(chain => options(chain, year))
      .sort((a, b) => a.tier - b.tier || a.distance - b.distance || (b.chain.row.requestYen ?? 0) - (a.chain.row.requestYen ?? 0));
    const used = new Set<HistoryKou>(), assigned = new Map<Chain, Option>();
    for (const option of all) {
      if (assigned.has(option.chain) || option.parts.some(part => used.has(part))) continue;
      assigned.set(option.chain, option);
      for (const part of option.parts) used.add(part);
    }
    for (const chain of chains) {
      if (chain.done) continue;
      const hit = assigned.get(chain);
      // 1 年度だけ欠けた（FY2024 の金融庁のように明細表を取れなかった書がある）ときは、同じキーに限って更に前をたどる。2 年度続けて無ければやめる
      if (!hit) { if (chain.gap) chain.done = true; else chain.gap = true; continue; }
      if (chain.gap) stats.acrossGap++;
      if (hit.tier === TIER.withoutOrganization) stats.linkedWithoutOrganization++;
      if (hit.tier === TIER.renamed) stats.linkedRenames++;
      stats[`found${year}`]++;
      const point = hit.point;
      chain.points.push({ fy: year, requestYen: point.requestYen, previousYen: point.previousYen, url: point.url, page: point.page, kouName: point.kouName, organization: point.organization });
      Object.assign(chain, { last: point, key: point.key, ministries: point.ministries, prevYear: year, gap: false });
    }
  }
  return { byKou: Object.fromEntries(chains.map(chain => [chain.row.id, chain.points.reverse()])), stats };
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
