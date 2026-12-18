import { TRILLION } from '@/app/lib/fiscal-space/assumptions';
import { REFERENCES } from '@/app/lib/fiscal-space/calibration';
import { unemploymentRate } from '@/app/lib/fiscal-space/constraints';
import { AI_PAGE_STATE_MAX } from './ai/result-handler';
import { assessAnnualInput, envelopeAmount, policyAmount } from './fiscal-space-display';
import type { FiscalCalculation } from './fiscal-space-engine';
import type { FiscalForm } from './fiscal-space-form';

function signed(value: number, digits: number, unit: string) {
  const n = Math.abs(value).toFixed(digits);
  if (value && !Number(n)) return value < 0 ? '微減' : '微増';
  return (value < 0 ? '−' : value > 0 ? '+' : '') + n + unit;
}

const changes = (gdp: number, inflation: number, debt: number) =>
  `実質GDP ${signed(gdp / TRILLION, 2, '兆円')}、物価上昇率 ${signed(inflation * 100, 3, 'ポイント')}、債務/GDP ${signed(debt * 100, 2, 'ポイント')}`;

// AIには比較対象と年を明示する。評価期間より長い経路の末尾を評価年として扱わない。
export function buildFiscalPageState(result: FiscalCalculation, dataset: FiscalForm['dataset']) {
  const { totalYen, allocated, horizon, estimate, p, projection, baseline } = result;
  const published = REFERENCES[p.referenceModel].years;
  const assessment = assessAnnualInput(result);
  const lines = [
    `財政余力シミュレータの条件付き試算（${dataset === 'latest' ? '最新データ' : '2024年基準'}、評価期間${horizon}年${horizon > published ? `、${published + 1}年目から延長試算` : ''}）。`,
    `追加する年額の合計 ${policyAmount(totalYen, 2)}。${assessment.text}`,
  ];
  if (allocated.length) {
    lines.push(allocated.map(policy => `${policy.name} ${policyAmount(policy.annualCost, 0)}／年（${policy.kind === 'permanent' ? '恒久' : policy.duration + '年'}）`).join('、'));
    lines.push('設定した案全体と同じ年に政策を追加しない場合との差（追加のストレスなし）。');
    for (const [i, step] of projection.steps.slice(0, horizon).entries()) {
      const base = baseline.steps[i];
      const delta = changes(step.state.macro.realGdp - base.state.macro.realGdp,
        step.state.macro.inflation - base.state.macro.inflation, step.metrics.grossDebtGdp - base.metrics.grossDebtGdp);
      lines.push(`${i + 1}年目（追加額${policyAmount(step.policyCost, 0)}） ${delta}、失業率 ${signed((unemploymentRate(step) - unemploymentRate(base)) * 100, 3, 'ポイント')}`);
    }
  }
  const available = estimate.status !== 'empty-mix' && estimate.status !== 'unevaluated';
  if (available) {
    lines.push(`同じ配分の参考上限 ${envelopeAmount(estimate.recommendedEnvelope)}／年（通常時 ${envelopeAmount(estimate.theoreticalMaximum)}／年）。`);
  }
  lines.push(assessment.reason);
  if (result.inputStresses.length) lines.push('個別に判定したリスクは' + result.inputStresses.map(s => s.label).join('、') + '。');
  const last = result.longRun.at(-1);
  if (last && allocated.length) lines.push(`長期シナリオ${last.year}年目の債務/GDPの政策なしとの差 ${signed((last.debtGdp - last.baselineDebtGdp) * 100, 2, 'ポイント')}`);

  const marginal: { year: number; text: string }[] = [];
  for (const { policy, periods } of result.comparison) {
    if (!allocated.some(item => item.id === policy.id)) continue;
    for (const period of periods) {
      if (period.year !== 1 && period.year !== horizon) continue;
      marginal.push({ year: period.year,
        text: `${policy.name}の追加分（${period.year}年目） ${changes(period.realGdpEffect, period.inflationPressure, period.debtGdpChange)}` });
    }
  }
  if (!marginal.length) return lines.join('\n');
  const heading = '別の試算。各政策に1年限りで1兆円をそれぞれ単独で追加した場合の、今の案との差。';
  const full = [...lines, heading, ...marginal.map(row => row.text)].join('\n');
  if (full.length <= AI_PAGE_STATE_MAX) return full;
  // 年や単位の途中で切れないよう、長い場合は案全体の推移と追加分の評価最終年を優先。
  const lastOnly = [...lines, heading, ...marginal.filter(row => row.year === horizon).map(row => row.text)].join('\n');
  return lastOnly.length <= AI_PAGE_STATE_MAX ? lastOnly : lines.join('\n');
}
