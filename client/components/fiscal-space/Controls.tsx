import { type ReactNode, memo, useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { amountInputId, policyRows } from '@/client/lib/fiscal-space-guide';
import { splitConsumptionTax } from '@/client/lib/fiscal-space-amounts';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import type { ConstraintDefinition, Policy, PolicyKind, Thresholds } from '@/types/fiscal-space';
import { fieldClass, KIND_LABELS, money } from './format';
import { personalTaxRevenue, SOCIAL_INSURANCE_REVENUE } from '@/app/lib/fiscal-space/policy-limits';
import { THRESHOLD_BOUNDS } from '@/client/lib/fiscal-space-ranges';
import { permittedUnemploymentFloor } from '@/app/lib/fiscal-space/assumptions';
import { STRESSES, type StressId, type StressSelection } from '@/app/lib/fiscal-space/stress-envelope';
import { evaluationHorizons, EXTENDED_HORIZON } from '@/client/lib/fiscal-scenario';
import { policyAmount } from '@/client/lib/fiscal-space-display';
import { amountToInstrument, instrumentsFor, instrumentToAmount } from '@/client/lib/fiscal-space-instruments';
import type { ModelParameters } from '@/types/fiscal-space';

const DETAILS_KEY = 'fiscal-space:advanced-open';
const CONDITIONS_KEY = 'fiscal-space:constraint-conditions-open';
function usePersistedOpen(key: string) {
  const [open, setOpen] = useState(false);
  useEffect(() => { try { setOpen(window.localStorage.getItem(key) === '1'); } catch { /* per-viewer convenience only */ } }, [key]);
  const change = (next: boolean) => { setOpen(next); try { window.localStorage.setItem(key, next ? '1' : '0'); } catch { /* ignore */ } };
  return [open, change] as const;
}

export function RangeField({ label, value, min, max, step = 1, inputStep = step, unit, onChange, compact = false, inputId }: {
  label: string; value: number; min: number; max: number; step?: number; inputStep?: number; unit: string; onChange: (v: number) => void;
  /** 政策の中に入れ子で置く小さい欄。ラベルと入力を1行に収める */
  compact?: boolean;
  inputId?: string;
}) {
  const id = useId();
  const [empty, setEmpty] = useState(false);
  const clamp = (n: number) => Number(Math.max(min, Math.min(max, min + Math.round((n - min) / inputStep) * inputStep)).toFixed(8));
  return <div className={compact ? 'space-y-1' : 'space-y-2'}><div className="flex items-center justify-between gap-2"><label htmlFor={id} className={`min-w-0 font-medium ${compact ? 'text-xs' : 'text-sm'}`}>{label}</label><span className="flex shrink-0 items-center gap-1 text-xs tabular-nums">
    <input id={inputId} aria-label={`${label}・数値で入力`} type="number" min={min} max={max} step={inputStep} value={empty ? '' : Number(value.toFixed(6))}
      onBlur={() => setEmpty(false)} onChange={e => { setEmpty(e.target.value === ''); const n = e.target.valueAsNumber; if (Number.isFinite(n)) onChange(clamp(n)); }}
      className={`${compact ? 'w-14' : inputStep < step ? 'w-[6.5rem]' : 'w-20'} rounded-lg border border-mirai-border bg-card px-2 py-1 text-right tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary`} />{unit}</span></div>
    <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={e => { setEmpty(false); onChange(e.target.valueAsNumber); }} className="policy-range w-full" />
  </div>;
}
/**
 * 減税を制度の言葉（税率・控除額・保険料率）で入力する欄。値は年間減収額（兆円）と相互に換算し、保存するのは兆円だけ。
 * 社会保険料は健保と厚生年金の2つの欄で1つの年額を作るので、健保に当たる割合（healthShare）を別に持つ。
 */
function InstrumentFields({ policyId, amount, max, calibration, healthShare, onAmount, onInsuranceSplit, bare = false }: {
  policyId: string; amount: number; max: number; calibration: ModelParameters; healthShare: number;
  onAmount: (id: string, n: number) => void; onInsuranceSplit: (amount: number, healthShare: number) => void;
  /** 消費税のように2つの政策の欄を1つの枠に並べるときは、外側で枠を描く */
  bare?: boolean;
}) {
  const instruments = instrumentsFor(policyId, calibration);
  if (!instruments.length) return null;
  const capped = Math.min(amount, max);
  const round = (n: number) => Number(n.toFixed(4));
  const shares = instruments.length === 2 ? [healthShare, 1 - healthShare] : [1];
  return <div className={bare ? 'space-y-2' : 'space-y-2 rounded-lg bg-mirai-surface p-2'}>
    {instruments.map((i, k) => {
      const own = capped * shares[k];
      const other = capped - own;
      const room = Math.max(0, max - other);
      const value = amountToInstrument(i, own);
      // 目盛りを刻み（0.1ポイント・1万円）の倍数にそろえる。下限から刻むと 8% が 8.03% のようにずれる
      const grid = (n: number, up: boolean) => (up ? Math.ceil : Math.floor)(n / i.step - 1e-9) * i.step;
      const [min, top] = i.mode === 'rate' ? [grid(Math.max(0, (i.current ?? 0) - room * 1e12 / i.yenPerUnit), true), i.current ?? 0] : [0, grid(room * 1e12 / i.yenPerUnit, false)];
      const per = i.unit === '万円' ? { label: '10万円', yen: i.yenPerUnit * 10 } : { label: '1%', yen: i.yenPerUnit };
      const change = (v: number) => {
        const next = Math.min(room, instrumentToAmount(i, v));
        if (instruments.length === 2) {
          const total = next + other;
          onInsuranceSplit(round(total), total > 0 ? (k === 0 ? next : other) / total : healthShare);
        } else onAmount(policyId, round(next));
      };
      return <div key={i.key} className="space-y-1">
        <RangeField compact label={i.label} value={Number(value.toFixed(2))} min={Number(min.toFixed(2))} max={Number(top.toFixed(2))} step={i.step} unit={i.unit} onChange={change} />
        <p className="text-xs tabular-nums text-mirai-text-subtle">{i.mode === 'rate' ? `${i.current}%→${Number(value.toFixed(2))}%` : `${Number(value.toFixed(2))}${i.unit}`}・減収 {policyAmount(own * 1e12)}／年</p>
        <details className="text-xs text-mirai-text-subtle"><summary className="cursor-pointer">換算の根拠</summary>
          <p className="mt-1 leading-relaxed">{per.label}＝{money(per.yen, 2)}。{i.note}<a className="ml-1 underline" href={i.sourceUrl} target="_blank" rel="noreferrer">{i.sourceLabel}</a></p>
        </details>
      </div>;
    })}
  </div>;
}
const PolicyControl = memo(function PolicyControl({ policy, name, amount, partner, policyMax, calibration, healthShare, onInsuranceSplit, onPowerSettings, onCashSettings, onChildcareSettings, onAmount, onPolicyKind, onPolicyDuration }: {
  policy: Policy; name: string; amount: number; policyMax: Record<string, number>; calibration: ModelParameters; healthShare: number;
  /** 同じ枠で一緒に入力する政策（消費税の標準税率に対する軽減税率） */
  partner?: { policy: Policy; amount: number };
  onInsuranceSplit: (amount: number, healthShare: number) => void;
  onPowerSettings: () => void;
  onCashSettings: () => void;
  onChildcareSettings: () => void;
  onAmount: (id: string, n: number) => void;
  onPolicyKind: (id: string, kind: PolicyKind) => void;
  onPolicyDuration: (id: string, duration: number) => void;
}) {
  const revenue = personalTaxRevenue(policy.id);
  const max = policyMax[policy.id] ?? 100;
  const partnerMax = partner ? policyMax[partner.policy.id] ?? 100 : 0;
  const total = Math.min(amount, max) + (partner ? Math.min(partner.amount, partnerMax) : 0);
  const changeTotal = (n: number) => {
    if (!partner) return onAmount(policy.id, n);
    const next = splitConsumptionTax(n, Math.min(amount, max), Math.min(partner.amount, partnerMax), calibration);
    onAmount(partner.policy.id, next.reduced);
    onAmount(policy.id, next.standard);
  };

  const kind = (k: PolicyKind) => { onPolicyKind(policy.id, k); if (partner) onPolicyKind(partner.policy.id, k); };
  const duration = (n: number) => { onPolicyDuration(policy.id, n); if (partner) onPolicyDuration(partner.policy.id, n); };
  const fields = (id: string, a: number, m: number, bare = false) => <InstrumentFields policyId={id} amount={a} max={m} calibration={calibration} healthShare={healthShare} onAmount={onAmount} onInsuranceSplit={onInsuranceSplit} bare={bare} />;
  return <div key={policy.id} className="space-y-2 rounded-xl border border-mirai-border p-3 focus-within:border-primary-accent [&_input]:scroll-mt-4">
    <RangeField inputId={amountInputId(policy.id)} label={name} value={total} min={0} max={max + partnerMax} step={.1} inputStep={.0001} unit="兆円/年" onChange={changeTotal} />
    {partner && <p className="text-xs leading-relaxed text-mirai-text-subtle">合計額を入力すると、今の配分を保ち、片方の上限を超えた分だけもう片方に振り分けます。</p>}
    {partner ? <div className="space-y-3 rounded-lg bg-mirai-surface p-2">{fields(policy.id, amount, max, true)}{fields(partner.policy.id, partner.amount, partnerMax, true)}</div> : fields(policy.id, amount, max)}
    {policy.id === 'cash' && <Button variant="link" aria-haspopup="dialog" className="h-auto whitespace-normal text-left text-sm font-medium text-primary-accent" onClick={onCashSettings}>給付対象を設定</Button>}
    {policy.id === 'childcare' && <Button variant="link" aria-haspopup="dialog" className="h-auto whitespace-normal text-left text-sm font-medium text-primary-accent" onClick={onChildcareSettings}>現金給付の割合を設定</Button>}
    {policy.id === 'generation' && <Button variant="link" aria-haspopup="dialog" className="h-auto whitespace-normal text-left text-sm font-medium text-primary-accent" onClick={onPowerSettings}>電源構成・稼働時期を設定</Button>}
    <label className="block space-y-1 text-xs"><span>継続方法</span><select aria-label={`${name}・継続方法`} className={fieldClass} value={policy.kind} onChange={e => kind(e.target.value as PolicyKind)}>
      {Object.entries(KIND_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select></label>
    {policy.kind === 'permanent' ? <p className="text-xs text-mirai-text-subtle">評価期間中、毎年継続します。</p> :
      <label className="flex items-center justify-between gap-2 text-xs"><span>支出期間</span><span className="flex items-center gap-1">
        <input aria-label={`${name}・支出期間・数値で入力`} className="w-20 rounded-lg border border-mirai-border bg-card px-2 py-1 text-right tabular-nums" type="number" min={1} max={10} step={1} value={policy.duration}
          onChange={e => { const n = e.target.valueAsNumber; if (Number.isFinite(n)) duration(Math.max(1, Math.min(10, Math.round(n)))); }} />年</span></label>}
    {(policy.id === 'social-insurance' || revenue) && <details className="text-xs text-mirai-text-subtle">
      <summary className="cursor-pointer font-medium">入力上限・計算の前提</summary>
      <div className="mt-2 space-y-2">
    {policy.id === 'social-insurance' && <p className="mt-1 text-xs leading-relaxed text-mirai-text-subtle">本人・事業主の双方を軽減します。この政策の年額を両者に分け、配分と就労反応は「乗数・税収・労働反応の条件」で変更できます。</p>}
    {policy.id === 'social-insurance' && <p className="text-xs leading-relaxed text-mirai-text-subtle">現在の配分での入力上限：{money(max * 1e12, 1)}／年（0.1兆円単位で切下げ）。<a className="underline" href={SOCIAL_INSURANCE_REVENUE.sourceUrl} target="_blank" rel="noreferrer">2024年度の保険料収入</a>は計{money(SOCIAL_INSURANCE_REVENUE.total)}、本人{money(SOCIAL_INSURANCE_REVENUE.insured)}・事業主{money(SOCIAL_INSURANCE_REVENUE.employer)}。各側の収入を超えない額を上限とし、評価期間中はこの収入基準を固定します。</p>}
    {revenue && <p className="text-xs leading-relaxed text-mirai-text-subtle">入力上限：{money(max * 1e12, 1)}／年。<a className="underline" href={revenue.sourceUrl} target="_blank" rel="noreferrer">2024年度の{revenue.label}の税収</a>を限度とし、0.1兆円単位で切り下げます。{'municipalSourceUrl' in revenue && <><a className="underline" href={revenue.municipalSourceUrl} target="_blank" rel="noreferrer">市町村分の出典</a>。</>}{revenue.scope}評価期間中はこの基準額を固定します。税額を超える分は「現金給付」に入力してください。</p>}
    {policy.id === 'resident-tax' && <p className="mt-1 text-xs leading-relaxed text-mirai-text-subtle">個人住民税の所得に比例する軽減を仮定。入力は年間減収額です。所得税減税の乗数・就労反応を代用し、地方を含む一般政府の税収減として計上します。均等割・徴収時期・自治体別の財政は未推計です。</p>}
      </div>
    </details>}
  </div>;
});
export function Controls({ policyMax, calibration, healthShare, onInsuranceSplit, policies, amounts, total, horizon, maxHorizon = 5, rateShock, energyShock, thresholds, definitions, gap, inflation, construction, firmCapacity,
  structuralUnemployment, headline, onClose, onResults, stresses, onStress,
  onPowerSettings, onCashSettings, onChildcareSettings, onCalibrationSettings, onSupplySettings, additionalSettings, onAmount, onPolicyKind, onPolicyDuration, onHorizon, onRateShock, onEnergyShock, onThreshold, onGap, onInflation, onConstruction, onFirmCapacity, onReset }: {
  policyMax: Record<string, number>; calibration: ModelParameters; healthShare: number; onInsuranceSplit: (amount: number, healthShare: number) => void; policies: Policy[];
  amounts: Record<string, number>; total: number; horizon: number; maxHorizon?: number;
  rateShock: number; energyShock: number; thresholds: Thresholds; definitions: ConstraintDefinition[];
  stresses: StressSelection; onStress: (id: StressId, on: boolean) => void;
  gap: number; inflation: number; construction: number; firmCapacity: number;
  structuralUnemployment: number; headline?: string; onClose?: () => void; onResults?: () => void;
  onPowerSettings: () => void;
  onCashSettings: () => void;
  onChildcareSettings: () => void;
  onCalibrationSettings: () => void;
  onSupplySettings: () => void;
  additionalSettings?: ReactNode;
  onAmount: (id: string, n: number) => void; onPolicyDuration: (id: string, n: number) => void;
  onPolicyKind: (id: string, v: PolicyKind) => void; onHorizon: (n: number) => void; onRateShock: (n: number) => void; onEnergyShock: (n: number) => void;
  onThreshold: (id: keyof Thresholds, n: number) => void;
  onGap: (n: number) => void; onInflation: (n: number) => void; onConstruction: (n: number) => void; onFirmCapacity: (n: number) => void; onReset: () => void;
}) {
  // 消費税の標準税率と軽減税率は1つの枠で入力する（計算上は直接の物価効果が違うので別の政策のまま）
  const rows = policyRows(policies);
  const policyField = ({ policy, partner, name }: typeof rows[number]) => <PolicyControl key={policy.id} policy={policy} name={name} amount={amounts[policy.id] ?? 0} partner={partner && { policy: partner, amount: amounts[partner.id] ?? 0 }} policyMax={policyMax} calibration={calibration} healthShare={healthShare} onInsuranceSplit={onInsuranceSplit} onPowerSettings={onPowerSettings} onCashSettings={onCashSettings} onChildcareSettings={onChildcareSettings} onAmount={onAmount} onPolicyKind={onPolicyKind} onPolicyDuration={onPolicyDuration} />;
  const economyDialog = useRef<HTMLDialogElement>(null);
  const economyTitle = useId();
  const [advancedOpen, setAdvancedOpen] = usePersistedOpen(DETAILS_KEY);
  const [conditionsOpen, setConditionsOpen] = usePersistedOpen(CONDITIONS_KEY);
  const floor = permittedUnemploymentFloor(structuralUnemployment, thresholds.labour);
  const thresholdInput = (d: ConstraintDefinition) => {
    const [min, max] = THRESHOLD_BOUNDS[d.id];
    if (d.id === 'labour') {
      // The editable quantity is the permitted unemployment floor; the stored threshold is u*/floor.
      const floorMin = structuralUnemployment / max, floorMax = structuralUnemployment / min;
      return <label key={d.id} className="block text-xs">{d.label}：許容する失業率の下限（%）<input className={`${fieldClass} mt-1`} type="number" min={Number((floorMin * 100).toFixed(2))} max={Number((floorMax * 100).toFixed(2))} step={.1} value={Number((floor * 100).toFixed(2))}
        onChange={e => { const n = e.target.valueAsNumber / 100; if (Number.isFinite(n) && n > 0) onThreshold('labour', Math.min(max, Math.max(min, structuralUnemployment / n))); }} />
        <span className="mt-1 block text-mirai-text-subtle">構造的失業率{(structuralUnemployment * 100).toFixed(1)}%（仮定）を下回れる幅。上限比 {thresholds.labour.toFixed(2)}。</span></label>;
    }
    return <label key={d.id} className="block text-xs">{d.label} 上限（%）<input className={`${fieldClass} mt-1`} type="number" min={Number((min * 100).toFixed(2))} max={Number((max * 100).toFixed(2))} step={.1} value={Number((thresholds[d.id] * 100).toFixed(3))}
      onChange={e => { const n = e.target.valueAsNumber; if (Number.isFinite(n) && n > 0) onThreshold(d.id, Math.min(max, Math.max(min, n / 100))); }} />
      <span className="mt-1 block text-mirai-text-subtle">入力範囲 {(min * 100).toFixed(1)}〜{(max * 100).toFixed(0)}%（共有URLも同じ範囲）</span></label>;
  };
  return <Card role="region" aria-label="政策の操作パネル" tabIndex={0} className="max-h-[max(35dvh,11rem)] overflow-y-auto overscroll-contain scroll-pt-16 lg:scroll-pt-3 lg:max-h-[calc(100dvh-2rem)]">
    <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-mirai-border bg-card px-4 py-2 text-xs lg:hidden">
      <span className="min-w-0 flex-1 truncate tabular-nums" data-testid="controls-headline">{headline ?? '計算中'}</span>
      <Button variant="link" size="sm" disabled={!onResults} onClick={onResults}>結果へ</Button>
      {onClose && <Button variant="ghost" size="sm" aria-label="政策パネルを閉じる" onClick={onClose}><X aria-hidden="true" /></Button>}
    </div>
    <CardHeader><h2 className="text-lg font-bold">政策を積み上げる</h2><p className="text-xs leading-relaxed text-mirai-text-subtle">各政策の年間追加額を入力すると合計に反映します。ひとつの政策を変えても、ほかの政策の金額は変わりません。</p></CardHeader>
    <CardContent className="space-y-5">
      <fieldset className="min-w-0 space-y-1.5 text-sm" data-testid="horizon-toggle">
        <legend className="font-medium">評価期間</legend>
        <span className="flex flex-wrap overflow-hidden rounded-xl border border-mirai-border">
          {evaluationHorizons(maxHorizon).map(n => <button key={n} type="button" aria-pressed={horizon === n} onClick={() => onHorizon(n)}
            className={`min-h-10 flex-auto whitespace-nowrap px-1.5 py-1 text-xs transition-colors ${horizon === n ? 'bg-mirai-surface-teal font-bold text-primary-accent' : 'bg-card text-mirai-text-subtle'}`}>{n}年{n === EXTENDED_HORIZON ? '（延長）' : ''}</button>)}
        </span>
      </fieldset>
      {horizon === EXTENDED_HORIZON && <p className="-mt-3 text-xs text-mirai-text-subtle">15年は公表期間（{maxHorizon}年）後の反応解消・長期供給の条件に従う延長計算。新設原子力（11年目稼働）などを同じ制約評価で見るための条件で、公表推計ではありません。</p>}
      <details data-testid="constraint-conditions" className="rounded-xl border border-mirai-border px-3 py-1.5" open={conditionsOpen} onToggle={e => setConditionsOpen((e.target as HTMLDetailsElement).open)}>
        <summary id="fiscal-limits" className="cursor-pointer text-sm font-bold leading-tight [&::marker]:text-xs">予算を制約する条件<span className="block whitespace-nowrap text-[11px] font-normal leading-tight text-mirai-text-subtle tabular-nums">CPI {(thresholds.inflation * 100).toFixed(1)}% / 失業率 {(floor * 100).toFixed(1)}% / ギャップ {gap.toFixed(1)}%</span></summary>
        <div className="mt-2 space-y-3 pb-1">
          <p className="text-xs text-mirai-text-subtle">CPI（消費者物価指数）は、家計が買う商品やサービスの価格の動きを表します。ここでは年間の上昇率に上限を設けます。</p>
          <RangeField label="CPI許容上限" value={thresholds.inflation * 100} min={THRESHOLD_BOUNDS.inflation[0] * 100} max={THRESHOLD_BOUNDS.inflation[1] * 100} step={.1} unit="%" onChange={n => onThreshold('inflation', n / 100)} />
          <RangeField label="許容する失業率の下限" value={Number((floor * 100).toFixed(2))} min={Number((structuralUnemployment / THRESHOLD_BOUNDS.labour[1] * 100).toFixed(2))} max={Number((structuralUnemployment / THRESHOLD_BOUNDS.labour[0] * 100).toFixed(2))} step={.05} unit="%" onChange={n => onThreshold('labour', Math.min(THRESHOLD_BOUNDS.labour[1], Math.max(THRESHOLD_BOUNDS.labour[0], structuralUnemployment / (n / 100))))} />
          <RangeField label="潜在GDPギャップ（年0）" value={gap} min={-10} max={3} step={.1} unit="%" onChange={onGap} />
          <p className="text-xs leading-relaxed text-mirai-text-subtle">GDPギャップは、実際の国内総生産（GDP）が潜在的な生産水準をどれだけ上回るか、下回るかを示す割合です。マイナスは需要不足を表します。</p>
          <fieldset className="space-y-1 text-xs" data-testid="stress-selection">
            <legend className="font-medium">参考上限が耐えるべきストレス</legend>
            <p className="text-mirai-text-subtle">ストレスは、金利上昇などの厳しい想定です。選んだ条件を1つずつ加えて試算し、最も低い額を参考上限にします。選ばなければ通常の想定で試算します。</p>
            {(Object.keys(STRESSES) as StressId[]).map(id => <label key={id} className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={stresses[id]} onChange={e => onStress(id, e.target.checked)} /><span>{STRESSES[id].label}<span className="block text-mirai-text-subtle">{STRESSES[id].note}</span></span></label>)}
          </fieldset>
        </div>
      </details>
      <div className="rounded-xl bg-primary/10 p-3"><p className="text-sm font-medium">追加の財政措置（年額）</p><output data-testid="annual-total" aria-label="追加の財政措置（年額）" className="mt-1 block text-2xl font-bold tabular-nums">{policyAmount(total * 1e12)}</output><p className="mt-1 text-xs text-mirai-text-subtle">減税・社会保険料軽減と追加支出の年額合計。実際の年別費用は継続方法・期間に従います。</p></div>
      <Button variant="outline" className="w-full" onClick={onReset}>初期条件に戻す</Button>
      <div className="space-y-4">
        {rows.map(policyField)}
        {total === 0 && <p role="status" className="text-sm">政策の追加額は0円です。金額を入力すると、その構成の条件付き参考額を計算します。</p>}
      </div>
      <details className="border-t border-mirai-border pt-4" open={advancedOpen} onToggle={e => setAdvancedOpen((e.target as HTMLDetailsElement).open)}>
        <summary id="fiscal-advanced" className="cursor-pointer text-sm font-bold">詳細な条件</summary>
        <div className="mt-3 space-y-3">
          <Button variant="outline" className="w-full" aria-haspopup="dialog" onClick={() => economyDialog.current?.showModal()}>経済状態・評価条件を変える</Button>
          <Button variant="outline" className="w-full" aria-haspopup="dialog" onClick={onCalibrationSettings}>乗数・税収・労働反応の条件</Button>
          <p className="text-xs leading-relaxed text-mirai-text-subtle">GDP乗数は、支出や減税の額の何倍だけ実質GDPが変化すると見込むかを示します。</p>
          <Button variant="outline" className="w-full" aria-haspopup="dialog" onClick={onSupplySettings}>政策別の供給力・長期条件</Button>
          {additionalSettings}
        </div>
      </details>
    </CardContent>
    <dialog ref={economyDialog} aria-labelledby={economyTitle}
      onKeyDown={e => { if (e.key === 'Escape') e.stopPropagation(); }}
      className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-4xl overflow-y-auto rounded-2xl border border-mirai-border bg-card p-0 text-mirai-text backdrop:bg-foreground/30">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-mirai-border bg-card p-4">
        <h2 id={economyTitle} className="text-lg font-bold">経済状態・評価条件</h2>
        <Button variant="ghost" size="icon" aria-label="経済状態・評価条件を閉じる" onClick={() => economyDialog.current?.close()}><X aria-hidden="true" /></Button>
      </div>
      <div className="space-y-4 p-3 sm:p-5">
        <p className="text-sm">変更はすぐに計算へ反映されます。</p>
        <p className="text-xs leading-relaxed">年0は選択したデータの初期状態。GDPギャップは（実際−潜在）÷潜在。マイナスが需要不足、プラスが需要超過で、公表値と同じ符号です。建設利用率と確実電力供給は仮定です。</p>
        <RangeField label="潜在GDPギャップ（年0）" value={gap} min={-10} max={3} step={.1} unit="%" onChange={onGap} />
        <RangeField label="CPI総合・初期インフレ率（年0）" value={inflation} min={-3} max={10} step={.1} unit="%" onChange={onInflation} />
        <p className="text-xs leading-relaxed">CPIの変更は初期インフレ率に反映します。将来の基準物価にはGDPギャップ感度も加わります。「乗数・税収・労働反応の条件」で変更できます。</p>
        <RangeField label="建設利用率（年0）" value={construction} min={70} max={100} unit="%" onChange={onConstruction} />
        <RangeField label="確実電力供給（年0）" value={firmCapacity} min={170} max={250} unit="GW" onChange={onFirmCapacity} />
        <label className="block space-y-2 text-sm"><span>制約の評価期間</span><select aria-label="制約の評価期間" className={fieldClass} value={horizon} onChange={e => onHorizon(Number(e.target.value))}>{evaluationHorizons(maxHorizon).map(n => <option key={n} value={n}>{n}年間（{n === EXTENDED_HORIZON ? `公表期間${maxHorizon}年を超える延長` : '公表期間内'}）</option>)}</select>
          <span className="block text-xs text-mirai-text-subtle">15年は反応解消・長期供給の条件に従う延長計算です。新設原子力（11年目稼働）など公表期間後に立ち上がる投資を同じ画面で見るための条件で、公表推計ではありません。</span></label>
        <RangeField label="借換金利の外生ショック" value={rateShock / 100} min={0} max={3} unit="%" onChange={n => onRateShock(n * 100)} />
        <p className="text-xs">借換金利は基準金利＋公表モデルの政策反応＋外生ショックです。外生ショックは資金調達条件のみの感度で、追加の金融政策によるGDP・CPI反応は未推計です。</p>
        <RangeField label="輸入エネルギー価格ショック" value={energyShock} min={0} max={100} step={10} unit="%" onChange={onEnergyShock} />
        <p className="text-xs leading-relaxed">以下は政策判断のための仮の許容閾値です。科学的な危険ラインではありません。各指標がこの割合を超えると違反とします。</p>
        {definitions.map(thresholdInput)}
        <Button variant="outline" onClick={() => economyDialog.current?.close()}>設定を閉じて結果を見る</Button>
      </div>
    </dialog>
  </Card>;
}
