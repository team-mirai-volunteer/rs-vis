import { formatBudgetFromYen } from './formatBudget';

/** 増減額は円単位で差を取ってから単位を選ぶ。 */
export function comparisonYen(value: number, signed = false) {
  const sign = value < 0 ? '-' : signed && value > 0 ? '+' : '';
  return sign + formatBudgetFromYen(Math.abs(value)).replace(/\.00/, '').replace(/(\.\d)0/, '$1');
}

const detailed = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 2 });

/** 丸めると同額に見える組だけ、違いが見えるまで両方の単位を下げる。 */
export function comparisonYenPair(before: number | null, after: number | null): [string | null, string | null] {
  const a = before === null ? null : comparisonYen(before);
  const b = after === null ? null : comparisonYen(after);
  if (before === null || after === null || before === after || a !== b) return [a, b];
  for (const [unit, suffix] of [[1e8, '億円'], [1e4, '万円']] as const) {
    if (Math.min(before, after) < unit * 10_000) continue;
    const left = detailed.format(before / unit);
    const right = detailed.format(after / unit);
    if (left !== right) return [left + suffix, right + suffix];
  }
  return [detailed.format(before) + '円', detailed.format(after) + '円'];
}

const percent = new Intl.NumberFormat('ja-JP', { style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 2 });

export function comparisonRate(rate: number) {
  if (rate !== 0 && Math.abs(rate) < 0.0001) return rate > 0 ? '0.01%未満の増加' : '0.01%未満の減少';
  if (rate > -1 && rate < -0.9999) return '99.99%超の減少';
  return percent.format(rate);
}
