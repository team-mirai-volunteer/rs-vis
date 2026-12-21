import { useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { ArrowDown, ChevronDown, Minus, Plus, X } from 'lucide-react';
import { REFERENCES } from '@/app/lib/fiscal-space/calibration';
import { evaluationHorizons, EXTENDED_HORIZON } from '@/client/lib/fiscal-scenario';
import { THRESHOLD_BOUNDS } from '@/client/lib/fiscal-space-ranges';
import { splitConsumptionTax, totalPolicyCostYen, transferSteps } from '@/client/lib/fiscal-space-amounts';
import { envelopeAmount, policyAmount } from '@/client/lib/fiscal-space-display';
import type { FiscalCalculation } from '@/client/lib/fiscal-space-engine';
import { defaults, type FiscalForm } from '@/client/lib/fiscal-space-form';
import { amountInputId, changedConditions, fiscalChoices } from '@/client/lib/fiscal-space-guide';
import { Button } from '@/components/ui/button';
import { AnnualAssessment } from './AnnualAssessment';
import { FiscalYearComparison } from './FiscalYearComparison';

const figure = (n: number) => Number(n.toFixed(4)).toLocaleString('ja-JP', { maximumFractionDigits: 4 });
const period = ({ kind, duration }: FiscalForm['policySettings'][string]) =>
  kind === 'permanent' ? '評価期間中は毎年' : `${duration}年間`;

function SimpleResults({ result, onCompareDuration }: { result: FiscalCalculation; onCompareDuration: () => void }) {
  const { estimate, totalYen } = result;
  const empty = estimate.status === 'empty-mix';
  const searching = estimate.status === 'search-cap' && estimate.recommendedEnvelope === estimate.theoreticalMaximum;
  const available = !empty && totalYen > 0 && estimate.status !== 'unevaluated';
  const limit = estimate.recommendedEnvelope;
  const scale = Math.max(limit, totalYen, 1);
  return <>
    <div className="space-y-3 rounded-2xl bg-mirai-gradient p-4 sm:p-5">
      <p className="text-sm font-semibold">{searching ? '試算した金額の上限' : '今の配分での参考上限'}</p>
      <div role="status" data-testid="simple-envelope" className="text-2xl font-bold tabular-nums sm:text-3xl">
        {empty ? '金額を選んでください' : available ? <>{envelopeAmount(limit)}<span className="ml-1 text-base">／年</span></> : '計算できません'}
      </div>
      {available &&
        <div aria-hidden="true" className="relative h-3 rounded-full bg-card">
          <div className="h-full rounded-full bg-primary-accent" style={{ width: (100 * totalYen / scale) + '%' }} />
          <span className="absolute -top-1 h-5 w-0.5 -translate-x-1/2 bg-mirai-text" style={{ left: (100 * limit / scale) + '%' }} />
        </div>
      }
      <AnnualAssessment result={result} />
    </div>
    <FiscalYearComparison result={result} onCompareDuration={onCompareDuration} />
  </>;
}

type Allocation = { id: string; name: string; amount: number; max: number; change: (next: number) => void };

function PolicySplit({ rows }: { rows: Allocation[] }) {
  const [[leftId, rightId], setPair] = useState([rows[0].id, rows[1].id]);
  const left = rows.find(r => r.id === leftId) ?? rows.find(r => r.id !== rightId)!;
  const right = rows.find(r => r.id === rightId && r !== left) ?? rows.find(r => r !== left)!;
  const toLeft = transferSteps(right, left);
  const toRight = transferSteps(left, right);
  const steps = toLeft + toRight;
  const label = (row: Allocation) => row.name + ' ' + figure(row.amount) + '兆円';
  const picker = (side: string, row: Allocation, other: Allocation, select: (id: string) => void) =>
    <label className="flex min-w-0 items-center gap-2">
      <span className="shrink-0">{side}</span>
      <select className="h-10 min-w-0 flex-1 rounded-lg border border-mirai-border bg-card px-1 text-base" aria-label={side + 'の政策'}
        value={row.id} onChange={event => select(event.target.value)}>
        {rows.map(r => <option key={r.id} value={r.id} disabled={r === other}>{r.name}</option>)}
      </select>
    </label>;

  return <details className="mt-3 rounded-xl bg-mirai-surface px-3 text-sm">
    <summary className="cursor-pointer font-medium">合計を変えずに配分を調整</summary>
    {rows.length > 2 && <div className="mb-3 grid gap-2">
      {picker('左', left, right, id => setPair([id, right.id]))}
      {picker('右', right, left, id => setPair([left.id, id]))}
    </div>}
    <div className="grid grid-cols-2 gap-3 text-xs">
      {[left, right].map(row => <div key={row.id} className="last:text-right">{row.name}
        <span className="block text-sm font-bold tabular-nums">{figure(row.amount)}兆円</span>
      </div>)}
    </div>
    <input type="range" className="policy-range mt-1 w-full" aria-label="合計を変えずに配分を調整"
      aria-valuetext={label(left) + '、' + label(right)} min={0} max={steps} step={1} value={toLeft} disabled={!steps}
      onChange={event => {
        const shift = (event.target.valueAsNumber - toLeft) / 10;
        left.change(left.amount - shift);
        right.change(right.amount + shift);
      }} />
    <p className="pb-3 text-xs leading-relaxed text-mirai-text-subtle">
      {steps ? '増やしたい政策の方へ動かすと、0.1兆円ずつ移せます。' : '今の金額では、2つの政策を残したまま0.1兆円を移せません。'}
    </p>
  </details>;
}

type Props = {
  form: FiscalForm;
  selected: string;
  onSelect: (id: string) => void;
  onAmount: (id: string, value: number) => void;
  onHorizon: (years: number) => void;
  onCompareDuration: () => void;
  onInflationLimit: (value: number) => void;
  policyMax: Record<string, number>;
  ready: boolean;
  result?: FiscalCalculation;
  pending: boolean;
  retry: () => void;
  failure?: string;
};

export function SimpleFiscalSpace({ form, selected, onSelect, onAmount, onHorizon, onInflationLimit, onCompareDuration, policyMax, ready, result, pending, retry, failure }: Props) {
  const { amounts, calibration, policySettings } = form;
  const base = useMemo(() => defaults(form.dataset), [form.dataset]);
  const changes = useMemo(() => changedConditions(form, base), [form, base]);
  const maxYears = REFERENCES[calibration.referenceModel].years;
  const horizon = form.horizon === EXTENDED_HORIZON ? form.horizon : Math.min(form.horizon, maxYears);
  const baseHorizon = Math.min(base.horizon, maxYears);
  const inflationLimit = form.thresholds.inflation;
  const [blank, setBlank] = useState(false);
  const rows = fiscalChoices.map(({ policy: { id }, partner, name }) => {
    const primary = Math.min(amounts[id], policyMax[id]);
    const secondary = partner ? Math.min(amounts[partner.id], policyMax[partner.id]) : 0;
    const max = policyMax[id] + (partner ? policyMax[partner.id] : 0);
    const duration = period(policySettings[id]);
    const secondPeriod = partner && period(policySettings[partner.id]);
    const term = secondPeriod && duration !== secondPeriod ? `標準税率は${duration}、軽減税率は${secondPeriod}` : duration;
    const change = (value: number) => {
      const next = Number(Math.min(max, Math.max(0, value)).toFixed(4));
      if (!partner) return onAmount(id, next);
      const split = splitConsumptionTax(next, primary, secondary, calibration);
      onAmount(id, split.standard);
      onAmount(partner.id, split.reduced);
    };
    return { id, name, term, max, change, amount: Number((primary + secondary).toFixed(4)) };
  });
  const current = rows.find(row => row.id === selected)!;
  const active = rows.filter(row => row.amount > 0);
  const total = totalPolicyCostYen(amounts, calibration);
  const choose = (id: string) => { setBlank(false); onSelect(id); };
  const input = amountInputId(current.id);
  const goToResult = () => {
    const target = document.getElementById('simple-results');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start' });
  };

  return <div className="space-y-5" data-testid="simple-fiscal-space">
    <div>
      <h1 className="text-2xl font-bold tracking-normal sm:text-3xl">財政余力<span className="inline-block">シミュレータ</span></h1>
      <p className="mt-2 text-sm leading-relaxed sm:text-base">減税や支出を増やすと、物価や雇用はどう変わる？</p>
    </div>
    <div className="grid items-start gap-4 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-6">
      <section aria-labelledby="simple-amounts-title" className="min-w-0 [container-type:inline-size] rounded-3xl border border-mirai-border bg-card p-4 shadow-xs sm:p-6">
        <h2 id="simple-amounts-title" className="text-lg font-bold">政策と金額を選ぶ</h2>
        <fieldset disabled={!ready} className="mt-5 min-w-0 space-y-5">
          <div>
            <label htmlFor="simple-policy" className="text-sm font-medium">政策</label>
            <div className="relative mt-1.5">
              <select id="simple-policy" className="h-12 w-full appearance-none rounded-xl border border-mirai-border bg-card pl-3 pr-9 [@container(max-width:14rem)]:pl-2 [@container(max-width:14rem)]:pr-7 text-base font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                value={selected} onChange={event => choose(event.target.value)}>
                {rows.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select>
              <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 top-3.5 size-5" />
            </div>
          </div>
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <label className="text-sm font-medium" htmlFor={input}>1年あたりの金額<span className="hidden [@container(max-width:17rem)]:inline">（兆円）</span></label>
              <span className="text-xs text-mirai-text-subtle">実施期間　{current.term}</span>
            </div>
            <div className="my-2 flex items-center gap-1.5">
              <Button variant="outline" size="icon" className="size-[44px] border-mirai-border" aria-label="0.1兆円減らす" disabled={current.amount <= 0}
                onClick={() => current.change(current.amount - .1)}><Minus aria-hidden="true" /></Button>
              <div className="flex min-w-0 flex-1 items-baseline justify-center gap-2 rounded-xl border border-mirai-border px-3 py-2 [@container(max-width:17rem)]:px-1 focus-within:ring-2 focus-within:ring-primary">
                <input id={input} type="number" inputMode="decimal" aria-label={`${current.name}・数値で入力`} aria-describedby="simple-amount-hint"
                  className="min-w-0 max-w-[8ch] flex-1 appearance-none bg-transparent text-right text-2xl [@container(max-width:17rem)]:text-center [@container(max-width:17rem)]:text-xl font-bold tabular-nums outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                  min={0} max={current.max} step="any" value={blank ? '' : current.amount}
                  onFocus={event => event.currentTarget.select()} onBlur={() => setBlank(false)}
                  onChange={event => {
                    const { value, valueAsNumber } = event.currentTarget;
                    setBlank(value === '');
                    if (Number.isFinite(valueAsNumber)) current.change(valueAsNumber);
                  }} />
                <span className="shrink-0 text-sm font-medium [@container(max-width:17rem)]:hidden">兆円</span>
              </div>
              <Button variant="outline" size="icon" className="size-[44px] border-mirai-border" aria-label="0.1兆円増やす" disabled={current.amount >= current.max}
                onClick={() => current.change(current.amount + .1)}><Plus aria-hidden="true" /></Button>
            </div>
            <div className="grid grid-cols-4 gap-1.5 [@container(max-width:14rem)]:grid-cols-2">
              {[1, 3, 5, 10].map(n => <Button key={n} variant="outline" size="sm" aria-pressed={current.amount === n}
                className="h-10 min-w-0 border-mirai-border px-1 text-sm aria-pressed:border-primary-accent aria-pressed:bg-mirai-surface-teal aria-pressed:text-primary-accent"
                disabled={n > current.max} onClick={() => current.change(n)}>{n}兆円</Button>)}
            </div>
            <p id="simple-amount-hint" className="mt-2 text-xs leading-relaxed text-mirai-text-subtle">0.1兆円は1,000億円です。入力上限は{figure(current.max)}兆円です。</p>
            {selected === 'consumption-tax' && current.amount > 0 && <p className="mt-1 text-xs leading-relaxed text-mirai-text-subtle">
              標準税率分 {figure(amounts['consumption-tax'])}兆円、軽減税率分 {figure(amounts['consumption-tax-reduced'])}兆円。内訳は「詳しく」で調整できます。
            </p>}
          </div>
          <div className="border-t border-mirai-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold">年額の合計</h3>
              <output data-testid="simple-annual-total" className="text-xl font-bold tabular-nums">{policyAmount(total, 0)}</output>
            </div>
            {active.length > 0 && <ul className="mt-2 divide-y divide-mirai-border" aria-label="年額の内訳">
              {active.map(row => <li key={row.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-1 py-1.5 text-sm [@container(max-width:19rem)]:grid-cols-[minmax(0,1fr)_auto]">
                <Button variant="ghost" size="sm" className="h-auto min-w-0 justify-start whitespace-normal rounded-lg px-1 py-2 text-left text-primary-accent underline"
                  aria-label={row.name + 'を編集'} onClick={() => {
                    // 一覧が長い場合も、操作したタップの中で編集欄へ移る。
                    flushSync(() => choose(row.id));
                    document.getElementById(amountInputId(row.id))?.focus();
                  }}>{row.name}</Button>
                <div className="flex items-center justify-end gap-1 [@container(max-width:19rem)]:col-span-2 [@container(max-width:19rem)]:row-start-2 [@container(max-width:19rem)]:justify-center">
                  {active.length > 1 && <Button variant="outline" size="icon" className="border-mirai-border" disabled={row.amount <= .1}
                    aria-label={row.name + 'を0.1兆円減らす'} onClick={() => row.change(row.amount - .1)}><Minus aria-hidden="true" /></Button>}
                  <span className="min-w-[5em] whitespace-nowrap text-center tabular-nums">{figure(row.amount)}兆円</span>
                  {active.length > 1 && <Button variant="outline" size="icon" className="border-mirai-border" disabled={row.amount >= row.max}
                    aria-label={row.name + 'を0.1兆円増やす'} onClick={() => row.change(row.amount + .1)}><Plus aria-hidden="true" /></Button>}
                </div>
                <Button variant="ghost" size="icon" aria-label={row.name + 'を外す'} onClick={() => row.change(0)}><X aria-hidden="true" /></Button>
              </li>)}
            </ul>}
            <p className="mt-2 text-xs leading-relaxed text-mirai-text-subtle">
              {active.length > 1 ? '政策名を押すと、金額を直接入力できます。' : 'ほかの政策を選んでも、入力した金額は合計に残ります。'}
            </p>
            {active.length > 1 && <PolicySplit rows={active} />}
          </div>
          <Button className="h-11 w-full md:hidden" onClick={goToResult}>試算結果を見る<ArrowDown aria-hidden="true" /></Button>
          <div className="space-y-3 border-t border-mirai-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-x-2">
              <h3 className="font-bold">試算の条件</h3>
              <Button variant="ghost" size="sm" className="px-1 text-xs text-primary-accent underline"
                disabled={horizon === baseHorizon && inflationLimit === base.thresholds.inflation}
                onClick={() => { onHorizon(baseHorizon); onInflationLimit(base.thresholds.inflation); }}>
                期間と物価を初期値に戻す
              </Button>
            </div>
            <div>
              <p id="simple-horizon-label" className="text-sm font-medium">何年先まで試算するか</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-labelledby="simple-horizon-label">
                {evaluationHorizons(maxYears).map(n =>
                  <Button key={n} size="sm" variant="outline" aria-pressed={n === horizon} onClick={() => onHorizon(n)}
                    className="h-10 flex-1 border-mirai-border px-2 text-sm aria-pressed:border-primary-accent aria-pressed:bg-mirai-surface-teal aria-pressed:text-primary-accent">
                    {n}年{n === EXTENDED_HORIZON && '（延長）'}
                  </Button>)}
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-mirai-text-subtle">
                政策の実施期間は変わりません。{horizon === EXTENDED_HORIZON && `${maxYears}年を超える期間は仮定を置いて延長します。`}
              </p>
            </div>
            <div>
              <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                <label htmlFor="simple-inflation" className="text-sm font-medium">物価上昇率の上限</label>
                <output htmlFor="simple-inflation" className="font-bold tabular-nums">{figure(inflationLimit * 100)}%</output>
              </div>
              <input id="simple-inflation" type="range" step={0.1} className="policy-range w-full" aria-describedby="simple-inflation-note"
                min={THRESHOLD_BOUNDS.inflation[0] * 100} max={THRESHOLD_BOUNDS.inflation[1] * 100}
                value={inflationLimit * 100} aria-valuetext={figure(inflationLimit * 100) + '%'}
                onChange={event => onInflationLimit(event.target.valueAsNumber / 100)} />
              <p id="simple-inflation-note" className="text-xs leading-relaxed text-mirai-text-subtle">
                {calibration.inflationRule === 'average' ? '期間中の平均' : '期間中で最も高い年の上昇率'}が、この値を超えない範囲で年額を試算します。
                {(amounts['consumption-tax'] > 0 || amounts['consumption-tax-reduced'] > 0) && '消費税減税による直接の値下がりを除いた上昇率も判定に使います。'}
              </p>
            </div>
          </div>
          {changes.length > 0 && <details className="rounded-xl border border-mirai-border bg-mirai-surface-warm px-4 text-sm">
            <summary className="cursor-pointer font-semibold">変更した試算条件を反映中（{changes.length}件）</summary>
            <ul className="list-disc space-y-1 pb-3 pl-5">{changes.map(change => <li key={change}>{change}</li>)}</ul>
          </details>}
        </fieldset>
      </section>
      <section id="simple-results" aria-labelledby="simple-results-title" aria-busy={pending} tabIndex={-1}
        className="min-w-0 scroll-mt-3 space-y-4 rounded-3xl border border-mirai-border bg-card p-4 shadow-xs focus-visible:outline-primary sm:p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="simple-results-title" className="text-lg font-bold">試算結果</h2>
          <span className="text-xs text-mirai-text-secondary">{form.dataset === 'latest' ? '最新データ' : '2024年基準'}・{horizon}年間</span>
        </div>
        <div className="grid">
          {result && !failure && <div className={`col-start-1 row-start-1 min-w-0 space-y-4 ${pending ? 'invisible' : ''}`}>
            <SimpleResults result={result} onCompareDuration={onCompareDuration} />
          </div>}
          {(pending || failure) && <div className="col-start-1 row-start-1 min-h-32 space-y-3 rounded-2xl bg-mirai-surface p-4 text-sm">
            <p role={failure ? 'alert' : 'status'}>{failure || '試算しています…'}</p>
            {ready && <Button size="sm" variant="outline" onClick={retry}>{failure ? '計算を再試行' : '計算をやり直す'}</Button>}
          </div>}
        </div>
        <p className="border-t border-mirai-border pt-3 text-xs leading-relaxed text-mirai-text-secondary">
          {!result?.totalYen && horizon > maxYears && `${maxYears}年を超える期間は、仮定を置いた延長試算です。`}実際に使える予算額や将来の数値を保証するものではありません。「詳しく」で条件を確認・変更できます。
        </p>
      </section>
    </div>
  </div>;
}
