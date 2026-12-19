import { permittedUnemploymentFloor, POLICIES } from '@/app/lib/fiscal-space/assumptions';
import { CONSTRAINTS } from '@/app/lib/fiscal-space/constraints';
import { STRESSES, type StressId } from '@/app/lib/fiscal-space/stress-envelope';
import { defaults, type FiscalForm } from './fiscal-space-form';
import type { Policy } from '@/types/fiscal-space';

// The two tax rates share a single amount field, including in the shortcut list.
export function policyRows(policies: Policy[]) {
  const reduced = policies.find(p => p.id === 'consumption-tax-reduced');
  return [...policies.filter(p => p.id === 'social-insurance'),
    ...policies.filter(p => p.id !== 'social-insurance' && p.id !== 'consumption-tax-reduced')].map(policy => {
    const partner = policy.id === 'consumption-tax' ? reduced : undefined;
    return { policy, partner, name: partner ? '消費税減税' : policy.name };
  });
}

export const fiscalChoices = policyRows(POLICIES);
export const firstChoice = (form: FiscalForm) => fiscalChoices.find(({ policy, partner }) =>
  form.amounts[policy.id] > 0 || (partner && form.amounts[partner.id] > 0))?.policy.id ?? 'public-investment';

export const amountInputId = (id: string) => `fiscal-amount-${id}`;

// Only compare form data. Shared URLs can restore the same keys in a different order.
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-12;
  if (!a || typeof a !== 'object' || !b || typeof b !== 'object') return false;
  return Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([key, value]) => Object.hasOwn(b, key) && same(value, b[key as keyof typeof b]));
}

const groups = {
  optimization: '自動最適化の条件', capacity: '最大GDP・生産モデル', inputs: '生産要素の入力',
  longRun: '長期条件', resource: '産業・電力負荷', poverty: '現金給付の対象', corporateShare: '家計負担の推計',
} as const;
const percent = (n: number) => `${Number(n.toFixed(3))}%`;

/** Compare with the same baseline as the reset button. Policy amounts are shown separately. */
export function changedConditions(form: FiscalForm, base = defaults(form.dataset)): string[] {
  const changes: string[] = [];
  if (form.horizon !== base.horizon) changes.push(`評価期間 ${form.horizon}年`);
  for (const { id, label } of CONSTRAINTS) {
    if (same(form.thresholds[id], base.thresholds[id])) continue;
    if (id === 'labour') {
      const floor = permittedUnemploymentFloor(form.calibration.structuralUnemployment, form.thresholds.labour);
      changes.push(`失業率の下限 ${percent(floor * 100)}`);
    } else {
      changes.push(`${id === 'inflation' ? 'CPI許容上限' : label + 'の上限'} ${percent(form.thresholds[id] * 100)}`);
    }
  }
  if (!same(form.gap, base.gap)) changes.push(`初期GDPギャップ ${percent(form.gap)}`);
  if (!same(form.inflation, base.inflation)) changes.push(`初期の物価上昇率 ${percent(form.inflation)}`);
  if (!same(form.construction, base.construction)) changes.push(`建設利用率 ${percent(form.construction)}`);
  if (!same(form.firmCapacity, base.firmCapacity)) changes.push(`確実電力供給 ${Number(form.firmCapacity.toFixed(3))} GW`);
  if (!same(form.rateShock, base.rateShock)) changes.push(`借換金利のショック ${percent(form.rateShock / 100)}`);
  if (!same(form.energyShock, base.energyShock)) changes.push(`輸入エネルギー価格ショック ${percent(form.energyShock)}`);
  for (const key of Object.keys(STRESSES) as StressId[]) {
    if (form.stresses[key] !== base.stresses[key]) changes.push(`${STRESSES[key].label} ${form.stresses[key] ? 'あり' : 'なし'}`);
  }
  if (!same(form.insuranceHealthShare, base.insuranceHealthShare)) changes.push('社会保険料の軽減額の内訳');
  for (const { id, name } of POLICIES) {
    if (!same(form.policySettings[id], base.policySettings[id])) changes.push(`${name}の継続方法・期間`);
    if (!same(form.loads[id], base.loads[id])) changes.push(`${name}の追加負荷`);
    if (!same(form.supply[id], base.supply[id])) changes.push(`${name}の供給力`);
    if (!same(form.trade.industry[id], base.trade.industry[id])) changes.push(`${name}の事業条件`);
  }
  // Merely browsing a different industry in the settings dialog is not a change.
  const power = ['power', 'mix', 'powerCases'] as const;
  if (power.some(key => !same(form.trade[key], base.trade[key]))) changes.push('電源構成・稼働時期');
  const { multiplierScale, demographics, ...other } = form.calibration;
  const { multiplierScale: scale, demographics: population, ...original } = base.calibration;
  if (!same(multiplierScale, scale)) changes.push(`GDP乗数の感度倍率 ${multiplierScale}倍`);
  if (!same(demographics, population)) changes.push('人口動態・出生率');
  if (!same(other, original)) changes.push('経済モデル・税収・労働反応の条件');
  for (const key of Object.keys(groups) as (keyof typeof groups)[]) {
    if (!same(form[key], base[key])) changes.push(groups[key]);
  }
  return changes;
}
