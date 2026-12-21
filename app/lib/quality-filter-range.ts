export type RangeKind = 'amount' | 'score' | 'years';
export type RangeInputs = { min: string; max: string };
export type QualityRange = {
  min: number | null;
  max: number | null;
  invalid: 'min' | 'max' | 'both' | null;
  error: string | null;
};

const UNITS: Record<string, number> = { '': 0, 千: 3, 万: 4, 億: 8, 兆: 12 };

/** 数字だけの金額は円。小数点を文字列上で移動して、例えば 0.29億 の境界を 1 円もずらさない。 */
export function parseAmountInput(input: string): number | null {
  const match = input.normalize('NFKC').trim().match(/^(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d*))?\s*([千万億兆]?)円?$/);
  if (!match || (!match[1] && !match[2])) return null;
  const places = UNITS[match[3]];
  const fraction = match[2] ?? '';
  if (/[1-9]/.test(fraction.slice(places))) return null;
  const amount = Number((match[1] ?? '0').replaceAll(',', '') + fraction.slice(0, places).padEnd(places, '0'));
  return Number.isSafeInteger(amount) ? amount : null;
}

/** 1,000万円ずつ増減。表示も整数の桁を分け、少額が指数表記になったり1円ずれたりしないようにする。 */
export function stepAmount(current: string, dir: 1 | -1): string {
  const amount = parseAmountInput(current);
  if (amount === null && current.trim()) return current;
  const next = (amount ?? 0) + dir * 10_000_000;
  if (next < 0) return '';
  if (!Number.isSafeInteger(next)) return current;
  if (next < 10_000) return `${next}円`;
  const places = next >= 1e11 ? 12 : 8;
  const digits = String(next).padStart(places + 1, '0');
  const fraction = digits.slice(-places).replace(/0+$/, '');
  return digits.slice(0, -places) + (fraction ? '.' + fraction : '') + (places === 12 ? '兆' : '億');
}

function parseBound(raw: string, kind: RangeKind) {
  if (kind === 'amount') return parseAmountInput(raw);
  const text = raw.normalize('NFKC').trim();
  if (!/^\d+(?:\.\d*)?$/.test(text)) return null;
  const n = Number(text);
  return (kind === 'score' ? n <= 100 : Number.isSafeInteger(n)) ? n : null;
}

const hints: Record<RangeKind, string> = {
  amount: '円単位の数字か「100億」「1兆」のように入力してください。',
  score: '0〜100の数値を入力してください。',
  years: '0以上の整数を入力してください。',
};

/** 空欄は制限なし。誤入力と上下逆転は範囲全体を保留し、別の条件は適用する。 */
export function qualityRange(input: RangeInputs, kind: RangeKind): QualityRange {
  const min = parseBound(input.min, kind);
  const max = parseBound(input.max, kind);
  const badMin = input.min.trim() !== '' && min === null;
  const badMax = input.max.trim() !== '' && max === null;
  if (badMin || badMax) {
    const invalid = badMin && badMax ? 'both' : badMin ? 'min' : 'max';
    const field = invalid === 'both' ? '上下限' : invalid === 'min' ? '下限' : '上限';
    return { min: null, max: null, invalid, error: `${field}に${hints[kind]}` };
  }
  if (min !== null && max !== null && min > max) {
    return { min: null, max: null, invalid: 'both', error: '下限を上限以下にしてください。' };
  }
  return { min, max, invalid: null, error: null };
}

export const hasRange = ({ min, max }: QualityRange) => min !== null || max !== null;

export function inQualityRange(value: number | null | undefined, range: QualityRange) {
  if (!hasRange(range)) return true;
  return value != null && (range.min === null || value >= range.min) && (range.max === null || value <= range.max);
}
