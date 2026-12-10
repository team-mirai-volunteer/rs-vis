/**
 * RS の契約と、調達ポータルの落札を照合する（Pure 層）。統合ビューの「落札」列が使う。
 * 根拠: docs/tasks/20261208_1451_調達ポータルとRS支出先の一致率.md と、その後の取りこぼしの分類
 *（docs/tasks/20261209_0344_サンキー図の落札列.md）。
 *
 * 前提: 落札は RS の契約と「法人番号が同じ・親府省が同じ」ものだけを候補として渡す。
 * 照合は、その組（法人 × 親府省）の契約と落札をまとめて割り当てる（matchContracts）。
 * 1 件の落札には、税込の落札価格を超えて RS の金額を割り当てない（同じ額の別の契約が 1 件の落札に集まらないように）。
 *
 * 一致（exact）: 件名の Dice 係数が 0.3 以上で、以下の金額条件を満たす。件名の裏付けが弱い金額一致（と前年度に一致で使った落札）は推定。落札 1 件に RS の契約 1 行
 *   - 落札価格 × 1.1（円未満切り捨て）が RS の金額と 1 円単位で一致（落札は税抜、RS は税込とみられる）
 *   - 落札価格がそのまま RS の金額と一致（税込で落札した契約）
 *   - 税込で 0.1% 以内（端数処理の差）。ただし差が 1,000 円を超えるものは件名も似ていること
 *   落札決定年度は執行年度とその前年度。同じ額の候補が複数あれば、件名が似ている順・執行年度の順に割り当てる。
 *   件名の頭の年度が両方にあって重ならないものは一致にもしない（毎年同額の同名契約の前年度分）。
 *   （「2〜3 件の落札の合計が一致」は件名の関係ない組み合わせばかり拾ったので入れない）
 * 推定（estimated）: 同じ契約である可能性が高いが確かめられない
 *   - 件名が似ていて（文字 2-gram の Dice 係数 0.6 以上）、RS の金額が税込の落札価格より小さい
 *     （複数年契約の当年度払い・分割払いとみられる）。落札決定年度は執行年度の 3 年前まで
 *   - ただし件名の頭の年度（令和７年度・R7年度・2025年度・令和6～8年度 など）が両方にあって重ならないものは別の契約とみなす
 *     （毎年同じ件名で調達する契約の、翌年度分の落札を拾わないため）
 *   件名が似ているだけで別の契約（定型の件名の番号違いなど）を拾うことがあるので、画面では一致と分けて出す。
 *   0.5〜0.6 は「消耗品の購入」と「消耗品（文房具等）の購入」のような別の契約が多かったので推定に入れない。
 */
import { withConsumptionTax } from '@/app/lib/procurement';

export type ProcurementMatchTier = 'exact' | 'estimated';
export type ProcurementMatchRule = 'tax' | 'pretax' | 'tax-near' | 'name-partial' | 'prior-year';

/** 件名の頭の年度の幅（西暦の会計年度。単年度なら from = to） */
export interface TitleYears { from: number; to: number }

export interface MatchableAward {
  id: string;
  /** 落札決定日の会計年度 */
  year: number;
  /** 前の執行年度で既に一致した落札。前年度の索引が欠けている場合も確定を避ける */
  priorExact?: boolean;
  /** 落札価格（円。税抜。小数 2 桁まで） */
  yen: number;
  /** 案件名の文字 2-gram */
  grams: Set<string>;
  /** 案件名の頭の年度（titleYears） */
  titleYears?: TitleYears | null;
}

export interface MatchableContract {
  /** RS の契約金額（円。税込とみられる） */
  amount: number;
  /** 契約概要の文字 2-gram */
  grams: Set<string>;
  /** 契約概要の頭の年度（titleYears） */
  titleYears?: TitleYears | null;
}

export interface ProcurementMatchResult {
  tier: ProcurementMatchTier;
  /** 一致した落札と、RS の金額のうちその落札に割り当てる額（合計は RS の金額） */
  awards: { id: string; amount: number }[];
  /** どの規則で一致したか（説明用） */
  rule: ProcurementMatchRule;
}

export const NAME_SIMILARITY = 0.6;
/**
 * 金額が合った組を一致とする件名の Dice 係数の下限。金額の裏付けがあるので推定（NAME_SIMILARITY）より緩い。
 * 2024〜2026 年版の抜き取りで 0.3 以上はほぼ同じ契約、0.2 未満には「ロッカールーム整備等工事 ↔ 液晶ディスプレイの納入」のような別件が混ざった
 */
export const EXACT_NAME_SIMILARITY = 0.3;
/** 税込で一致とみなす誤差（相対）。端数処理の差を吸収する */
export const NEAR_TOLERANCE = 0.001;
/** 0.1% 以内でも、件名を見ずに一致とする差の上限（円）。大きな契約で 0.1% は数百万円になる */
export const NEAR_ABSOLUTE_YEN = 1000;
/** 推定で見る落札決定年度の幅（執行年度から何年前まで） */
export const ESTIMATED_YEARS_BACK = 3;

/**
 * 年度の数字: 西暦 4 桁 / 元号つき 1〜2 桁 / 元号なしは 1 桁だけ（令和とみなす）。
 * 元号なしの 2 桁（「25年度」）は西暦の下 2 桁か平成か決められないので読まない
 */
const YEAR = '(20\\d{2}|(?:令和|平成|R)(?:\\d{1,2}|元)|\\d(?!\\d))';
/** 件名の頭の年度: 令和７年度 / R7年度 / 2025年度 / ７年度 / 令和6・7年度 / 令和6年度～令和8年度 / 2024～2026年度 */
const TITLE_YEAR = new RegExp(`^${YEAR}(?:年度)?(?:[・~〜\\-－]${YEAR})?年度(分)?`);
/**
 * 頭の括弧: 【再公告】のような年度を含まないものは外し、（令和7年度）のように年度を含むものは中身だけ残す。
 * 「」『』は件名そのものの引用（「ラジオ放送聴取等の実態に関する調査研究」）なので中身を残す。外すと何も残らないときも中身を残す
 */
const LEADING_BRACKET = /^([【[(「『〔])([^】\])」』〕]*)[】\])」』〕]/;

/** NFKC・空白除去のうえ、調達ポータルの案件名の頭に付く番号（07-0049-0018 など）と括弧を除く */
function cleanTitle(s: string): string {
  let t = s.normalize('NFKC').replace(/\s+/g, '').replace(/^\d{2}-\d{4}-\d{4}/, '');
  for (let i = 0; i < 3; i++) {
    const m = t.match(LEADING_BRACKET);
    if (!m) break;
    const rest = t.slice(m[0].length);
    const keep = m[1] === '「' || m[1] === '『' || m[2]!.includes('年度') || rest === '';
    t = (keep ? m[2]! : '') + rest;
    if (keep) break; // 中身を残したら、その中の括弧はそのまま
  }
  return t;
}

function toWestern(token: string, eraOf?: string): number {
  if (/^20\d{2}$/.test(token)) return Number(token);
  const era = token.match(/^(令和|平成|R)/)?.[1] ?? eraOf;
  const n = token.replace(/^(令和|平成|R)/, '');
  const v = n === '元' ? 1 : Number(n);
  return era === '平成' ? 1988 + v : 2018 + v;
}

/** 件名の頭の年度の幅。無ければ null */
export function titleYears(s: string): TitleYears | null {
  const m = cleanTitle(s).match(TITLE_YEAR);
  if (!m) return null;
  const era = m[1]!.match(/^(令和|平成|R)/)?.[1];
  const from = toWestern(m[1]!);
  const to = m[2] ? toWestern(m[2], era) : from;
  return { from: Math.min(from, to), to: Math.max(from, to) };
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

const yearsDisjoint = (a?: TitleYears | null, b?: TitleYears | null) => !!a && !!b && (a.to < b.from || b.to < a.from);
const RULE_ORDER: Record<ProcurementMatchRule, number> = { tax: 0, pretax: 1, 'tax-near': 2, 'name-partial': 3, 'prior-year': 4 };

/**
 * 同じ法人・同じ親府省の RS の契約と落札をまとめて照合する。返り値は contracts と同じ並び（照合できなければ null）。
 * 1. 一致: 金額が合い件名も似ている組を「規則 → 件名の似ている順 → 執行年度に近い順」に並べ、契約も落札も 1 回ずつ割り当てる
 * 2. 推定: 一致しなかった契約について、件名の似ている順に、落札の残りの枠（税込の落札価格 − 割り当て済み）に収まるものを割り当てる
 * 3. 推定: 金額だけが合う組（件名の裏付けが弱い・前年度に一致で使った落札）を、まだ使っていない落札に 1 回ずつ割り当てる。
 *    件名で選んだ 2 より後にするのは、金額だけの候補が落札の枠を先に使い切らないため
 */
export function matchContracts(contracts: readonly MatchableContract[], candidates: readonly MatchableAward[], execYear: number): (ProcurementMatchResult | null)[] {
  const result: (ProcurementMatchResult | null)[] = contracts.map(() => null);
  if (candidates.length === 0) return result;
  const taxOf = new Map(candidates.map(a => [a.id, withConsumptionTax(a.yen)]));
  const allocated = new Map<string, number>();

  type Pair = { ci: number; a: MatchableAward; rule: ProcurementMatchRule; score: number };
  const exactPairs: Pair[] = [];
  contracts.forEach((c, ci) => {
    const amount = c.amount;
    if (!(amount > 0)) return;
    for (const a of candidates) {
      if (a.year !== execYear && a.year !== execYear - 1) continue;
      if (yearsDisjoint(c.titleYears, a.titleYears)) continue; // 毎年同額の同名契約の、前年度分の落札を取らない
      const tax = taxOf.get(a.id)!;
      const score = dice(c.grams, a.grams);
      if (tax === amount) exactPairs.push({ ci, a, rule: 'tax', score });
      else if (Math.round(a.yen) === amount) exactPairs.push({ ci, a, rule: 'pretax', score });
      else if (Math.abs(tax - amount) <= amount * NEAR_TOLERANCE && (Math.abs(tax - amount) <= NEAR_ABSOLUTE_YEN || score >= NAME_SIMILARITY)) {
        exactPairs.push({ ci, a, rule: 'tax-near', score });
      }
    }
  });
  const confirmed = (p: Pair) => !p.a.priorExact && p.score >= EXACT_NAME_SIMILARITY;
  const amountOnly: Pair[] = [];
  exactPairs.sort((x, y) => Number(confirmed(y)) - Number(confirmed(x)) || RULE_ORDER[x.rule] - RULE_ORDER[y.rule] || y.score - x.score || Math.abs(execYear - x.a.year) - Math.abs(execYear - y.a.year) || x.ci - y.ci);
  for (const p of exactPairs) {
    if (!confirmed(p)) { amountOnly.push(p); continue; }
    if (result[p.ci] || allocated.has(p.a.id)) continue;
    const amount = contracts[p.ci]!.amount;
    result[p.ci] = { tier: 'exact', rule: p.rule, awards: [{ id: p.a.id, amount }] };
    allocated.set(p.a.id, Math.max(amount, taxOf.get(p.a.id)!)); // 一致した落札は使い切る
  }

  const estPairs: Pair[] = [];
  contracts.forEach((c, ci) => {
    if (result[ci] || !(c.amount > 0)) return;
    for (const a of candidates) {
      if (a.year > execYear || a.year < execYear - ESTIMATED_YEARS_BACK) continue;
      if (!(c.amount < taxOf.get(a.id)!)) continue;
      if (yearsDisjoint(c.titleYears, a.titleYears)) continue;
      const score = dice(c.grams, a.grams);
      if (score >= NAME_SIMILARITY) estPairs.push({ ci, a, rule: 'name-partial', score });
    }
  });
  estPairs.sort((x, y) => y.score - x.score || y.a.year - x.a.year || x.ci - y.ci);
  for (const p of estPairs) {
    if (result[p.ci]) continue;
    const amount = contracts[p.ci]!.amount;
    const used = allocated.get(p.a.id) ?? 0;
    if (used + amount > taxOf.get(p.a.id)!) continue;
    result[p.ci] = { tier: 'estimated', rule: 'name-partial', awards: [{ id: p.a.id, amount }] };
    allocated.set(p.a.id, used + amount);
  }

  for (const p of amountOnly) {
    if (result[p.ci] || allocated.has(p.a.id)) continue;
    const amount = contracts[p.ci]!.amount;
    result[p.ci] = { tier: 'estimated', rule: p.rule, awards: [{ id: p.a.id, amount }] };
    allocated.set(p.a.id, Math.max(amount, taxOf.get(p.a.id)!));
  }
  return result;
}

/** 契約 1 行だけを照合する（matchContracts の 1 行版） */
export function matchContract(contract: MatchableContract, candidates: readonly MatchableAward[], execYear: number): ProcurementMatchResult | null {
  return matchContracts([contract], candidates, execYear)[0] ?? null;
}

/**
 * まだ支払いの実績（RS の執行）が無い年度の落札を、前年度の RS の契約から事業へ仮につなぐ（すべて推定）。
 * 同じ法人・同じ親府省の前年度の契約のうち、件名が最も似ている（Dice 0.6 以上）ものを 1 つ選ぶ。
 * 件名の頭の年度は比べない（「令和７年度…」の翌年度分が「令和８年度…」になるのが普通なので）。
 * 同点は、前年度の契約の金額が税込の落札価格に近いもの。返り値は awards と同じ並びの、契約の添字（無ければ null）
 */
export function matchPriorYear(awards: readonly MatchableAward[], priorContracts: readonly MatchableContract[]): (number | null)[] {
  return awards.map(a => {
    const tax = withConsumptionTax(a.yen);
    let best: { ci: number; score: number; gap: number } | null = null;
    priorContracts.forEach((c, ci) => {
      if (!(c.amount > 0)) return;
      const score = dice(c.grams, a.grams);
      if (score < NAME_SIMILARITY) return;
      const gap = Math.abs(Math.log(Math.max(tax, 1) / c.amount));
      if (!best || score > best.score || (score === best.score && gap < best.gap)) best = { ci, score, gap };
    });
    return best ? (best as { ci: number }).ci : null;
  });
}
