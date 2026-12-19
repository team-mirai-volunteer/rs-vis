import { TRILLION } from '@/app/lib/fiscal-space/assumptions';
import { policyReliefLimit } from '@/app/lib/fiscal-space/policy-limits';
import { isConsumptionTax } from '@/app/lib/fiscal-space/calibration';
import type { ModelParameters } from '@/types/fiscal-space';

/** Align personal-tax and insurance controls to their 0.1 trillion step. */
export const policyInputLimitYen = (id: string, p: ModelParameters) => !isConsumptionTax(id)
  ? Math.floor(policyReliefLimit(id, p) / 1e11) * 1e11 : policyReliefLimit(id, p);

/** Form amounts are trillion yen; the engine and revenue caps use yen. */
export const policyCostYen = (id: string, amount: number, p: ModelParameters) =>
  Math.min(amount * TRILLION, policyInputLimitYen(id, p));

export const totalPolicyCostYen = (amounts: Record<string, number>, p: ModelParameters) =>
  Object.entries(amounts).reduce((sum, [id, amount]) => sum + policyCostYen(id, amount, p), 0);

// 1目盛りは0.1兆円。手入力した1億円単位の端数を保ち、両方の政策が残る範囲で動かす。
export function transferSteps(from: { amount: number }, to: { amount: number; max: number }) {
  const available = Math.round(from.amount * 10_000) - 1;
  const room = Math.floor((to.max - to.amount) * 10_000 + 1e-6);
  return Math.max(0, Math.floor(Math.min(available, room) / 1_000));
}

// 消費税の年額は両モードで共通。初回は同じ税率幅で下げ、以降は現在の配分を保つ。
// 一方の税収が上限に達した分だけ、もう一方に振り分ける。
export function splitConsumptionTax(value: number, standard: number, reduced: number, p: ModelParameters) {
  const maxStandard = policyInputLimitYen('consumption-tax', p) / TRILLION;
  const maxReduced = policyInputLimitYen('consumption-tax-reduced', p) / TRILLION;
  const total = Math.max(0, Math.min(value, maxStandard + maxReduced));
  const ratio = standard + reduced > 0 ? reduced / (standard + reduced)
    : p.reducedConsumptionTax.revenuePerPoint / (p.reducedConsumptionTax.revenuePerPoint + p.consumptionTax.revenuePerPoint);
  const second = Number(Math.min(maxReduced, Math.max(total - maxStandard, total * ratio)).toFixed(4));
  return { standard: Number((total - second).toFixed(4)), reduced: second };
}
