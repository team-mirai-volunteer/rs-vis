function roundStepUp(rawStep: number) {
  const power = 10 ** Math.floor(Math.log10(rawStep));
  return [1, 2, 5, 10].map(m => m * power).find(s => s >= rawStep) ?? 10 * power;
}

// 15年の棒を同じゼロ線から描く。目盛りは最大5本。単位は兆円またはポイント。
export function annualDifferenceScale(values: number[], minimumStep: number) {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  if (low === high) return { low: -minimumStep, high: minimumStep, ticks: [-minimumStep, 0, minimumStep] };

  const step = roundStepUp(Math.max(minimumStep, (high - low) / 3));
  const first = Math.floor(low / step);
  const last = Math.ceil(high / step);
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step);
  return { low: first * step, high: last * step, ticks };
}

/** Zero-anchored scale for policy-minus-baseline differences. Units are yen. */
export function differenceChartScale(values: number[]) {
  const magnitude = Math.max(1e12, ...values.map(Math.abs));
  const step = roundStepUp(magnitude / 4);
  const low = Math.min(0, Math.floor(Math.min(...values) / step) * step);
  const high = Math.max(step, Math.ceil(Math.max(...values) / step) * step);
  const ticks = Array.from({ length: Math.round((high - low) / step) + 1 }, (_, i) => low + i * step);
  return { low, high, ticks };
}

/** Keep SVG work bounded even for very large supply scenarios. Units are yen.
 * The floor is NOT zero: any chart using this scale must say so. */
export function fiscalChartScale(values: number[]) {
  const minimumStep = 50e12;
  const lowValue = Math.min(...values), highValue = Math.max(...values);
  const desiredStep = Math.max(minimumStep, (highValue - lowValue) / 6);
  const step = minimumStep * 10 ** Math.ceil(Math.log10(desiredStep / minimumStep));
  const low = Math.floor(lowValue / step) * step;
  const high = Math.max(low + step, Math.ceil(highValue / step) * step);
  const ticks = Array.from({ length: Math.min(9, Math.round((high - low) / step) + 1) }, (_, i) => low + i * step);
  return { low, high, ticks };
}
