/**
 * RS の契約 1 行と、調達ポータルの落札を照合する（Pure 層）。統合ビューの「落札」列が使う。
 * 根拠: docs/tasks/20261208_1451_調達ポータルとRS支出先の一致率.md と、その後の取りこぼしの分類
 *（docs/tasks/20261209_0344_サンキー図の落札列.md）。
 *
 * 前提: 落札は RS の契約と「法人番号が同じ・親府省が同じ」ものだけを候補として渡す。
 *
 * 一致（exact）: 取り違えはまず起きない
 *   - 落札価格 × 1.1（円未満切り捨て）が RS の金額と 1 円単位で一致（落札は税抜、RS は税込とみられる）
 *   - 税込で 0.1% 以内（端数処理の差）
 *   - 落札価格がそのまま RS の金額と一致（税込で落札した契約）
 *   - 2〜3 件の落札の税込の合計が一致（RS が複数の契約を 1 行にまとめて記載）
 *   落札決定年度は執行年度とその前年度。
 * 推定（estimated）: 同じ契約である可能性が高いが確かめられない
 *   - 件名が似ていて（文字 2-gram の Dice 係数 0.6 以上）、RS の金額が税込の落札価格より小さい
 *     （複数年契約の当年度払い・分割払いとみられる）。落札決定年度は執行年度の 3 年前まで
 *   - ただし件名の頭の年度（令和７年度 など）が両方にあって違うものは別の契約とみなす
 *     （毎年同じ件名で調達する契約の、翌年度分の落札を拾わないため）
 *   件名が似ているだけで別の契約（定型の件名の番号違いなど）を拾うことがあるので、画面では一致と分けて出す。
 *   0.5〜0.6 は「消耗品の購入」と「消耗品（文房具等）の購入」のような別の契約が多かったので推定に入れない。
 */
import { withConsumptionTax } from '@/app/lib/procurement';

export type ProcurementMatchTier = 'exact' | 'estimated';

export interface MatchableAward {
  id: string;
  /** 落札決定日の会計年度 */
  year: number;
  /** 落札価格（円。税抜。小数 2 桁まで） */
  yen: number;
  /** 案件名の文字 2-gram */
  grams: Set<string>;
  /** 案件名の頭の年度（titleYear） */
  titleYear?: number | null;
}

export interface MatchableContract {
  /** RS の契約金額（円。税込とみられる） */
  amount: number;
  /** 契約概要の文字 2-gram */
  grams: Set<string>;
  /** 契約概要の頭の年度（titleYear） */
  titleYear?: number | null;
}

export interface ProcurementMatchResult {
  tier: ProcurementMatchTier;
  /** 一致した落札と、RS の金額のうちその落札に割り当てる額（合計は RS の金額） */
  awards: { id: string; amount: number }[];
  /** どの規則で一致したか（説明用） */
  rule: 'tax' | 'tax-near' | 'pretax' | 'sum' | 'name-partial';
}

export const NAME_SIMILARITY = 0.6;
/** 税込で一致とみなす誤差（相対）。端数処理の差を吸収する */
export const NEAR_TOLERANCE = 0.001;
/** 推定で見る落札決定年度の幅（執行年度から何年前まで） */
export const ESTIMATED_YEARS_BACK = 3;
const MAX_SUM_CANDIDATES = 40;

const TITLE_YEAR = /^(令和|平成)?(\d+|元)年度(分)?/;
/** NFKC・空白除去のうえ、調達ポータルの案件名の頭に付く番号（07-0049-0018 など）を除く */
const cleanTitle = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').replace(/^\d{2}-\d{4}-\d{4}/, '');

/** 件名の頭の年度（令和７年度 → 2025）。無ければ null */
export function titleYear(s: string): number | null {
  const m = cleanTitle(s).match(TITLE_YEAR);
  if (!m || !m[1]) return null;
  const n = m[2] === '元' ? 1 : Number(m[2]);
  return m[1] === '令和' ? 2018 + n : 1988 + n;
}

/** 件名の比較用: NFKC・空白・案件番号を除き、年度の前置き（令和６年度 など）も除いた文字 2-gram */
export function bigrams(s: string): Set<string> {
  const t = cleanTitle(s).replace(TITLE_YEAR, '');
  const g = new Set<string>();
  for (let i = 0; i + 1 < t.length; i++) g.add(t.slice(i, i + 2));
  return g;
}

/** Dice 係数 */
export function dice(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return (2 * n) / (a.size + b.size);
}

/**
 * RS の契約 1 行を、同じ法人・同じ親府省の落札と照合する。見つからなければ null。
 * 一致の規則を先に試し、どれにも当たらないときだけ推定を試す。
 */
export function matchContract(contract: MatchableContract, candidates: readonly MatchableAward[], execYear: number): ProcurementMatchResult | null {
  const amount = contract.amount;
  if (!(amount > 0) || candidates.length === 0) return null;
  const recent = candidates.filter(a => a.year === execYear || a.year === execYear - 1);
  const taxed = recent.map(a => ({ a, tax: withConsumptionTax(a.yen) }));

  const exact = taxed.find(t => t.tax === amount);
  if (exact) return { tier: 'exact', rule: 'tax', awards: [{ id: exact.a.id, amount }] };
  const pretax = recent.find(a => Math.round(a.yen) === amount);
  if (pretax) return { tier: 'exact', rule: 'pretax', awards: [{ id: pretax.id, amount }] };
  const near = taxed
    .filter(t => Math.abs(t.tax - amount) <= amount * NEAR_TOLERANCE)
    .sort((x, y) => Math.abs(x.tax - amount) - Math.abs(y.tax - amount))[0];
  if (near) return { tier: 'exact', rule: 'tax-near', awards: [{ id: near.a.id, amount }] };

  const sum = findSum(taxed.slice().sort((x, y) => x.tax - y.tax).slice(0, MAX_SUM_CANDIDATES), amount);
  if (sum) return { tier: 'exact', rule: 'sum', awards: sum.map(t => ({ id: t.a.id, amount: t.tax })) };

  // 推定: 件名が似ていて、RS の方が小さい（複数年契約の当年度払い・分割払い）。最も似ている落札を 1 件
  let best: { a: MatchableAward; score: number } | null = null;
  for (const a of candidates) {
    if (a.year > execYear || a.year < execYear - ESTIMATED_YEARS_BACK) continue;
    if (!(amount < withConsumptionTax(a.yen))) continue;
    if (contract.titleYear && a.titleYear && contract.titleYear !== a.titleYear) continue;
    const score = dice(contract.grams, a.grams);
    if (score < NAME_SIMILARITY) continue;
    if (!best || score > best.score || (score === best.score && a.year > best.a.year)) best = { a, score };
  }
  return best ? { tier: 'estimated', rule: 'name-partial', awards: [{ id: best.a.id, amount }] } : null;
}

/** 税込額の 2〜3 件の組み合わせで、合計がちょうど amount になるもの（小さい順に並んだ候補から） */
function findSum<T extends { tax: number }>(sorted: readonly T[], amount: number): T[] | null {
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const two = sorted[i]!.tax + sorted[j]!.tax;
      if (two === amount) return [sorted[i]!, sorted[j]!];
      if (two > amount) break;
      for (let k = j + 1; k < sorted.length; k++) {
        const three = two + sorted[k]!.tax;
        if (three === amount) return [sorted[i]!, sorted[j]!, sorted[k]!];
        if (three > amount) break;
      }
    }
  }
  return null;
}
