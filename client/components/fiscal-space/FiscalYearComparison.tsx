import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { TRILLION } from '@/app/lib/fiscal-space/assumptions';
import { REFERENCES } from '@/app/lib/fiscal-space/calibration';
import { unemploymentRate } from '@/app/lib/fiscal-space/constraints';
import type { FiscalCalculation } from '@/client/lib/fiscal-space-engine';
import { policyAmount } from '@/client/lib/fiscal-space-display';
import type { ProjectionStep } from '@/types/fiscal-space';
import { money, percent } from './format';
import { FiscalYearBars } from './FiscalYearBars';

const indicators = [
  { id: 'gdp', label: '実質GDP', value: (s: ProjectionStep) => s.state.macro.realGdp, unit: '兆円', format: money },
  { id: 'inflation', label: '物価上昇率', value: (s: ProjectionStep) => s.state.macro.inflation, unit: 'ポイント', format: percent },
  { id: 'unemployment', label: '失業率', value: unemploymentRate, unit: 'ポイント', format: percent },
] as const;

type Indicator = (typeof indicators)[number];

// 額は兆円、率は増減率ではなくポイント差。表示を丸める前に引く。
function difference(metric: Indicator, before: ProjectionStep, after: ProjectionStep) {
  const output = metric.id === 'gdp';
  const value = (metric.value(after) - metric.value(before)) * (output ? 1 / TRILLION : 100);
  const magnitude = Number(Math.abs(value).toFixed(output ? 2 : 3));
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  const tiny = magnitude === 0 && value !== 0;
  const text = tiny ? (value > 0 ? '微増' : '微減') : sign + magnitude.toLocaleString('ja-JP');
  return { value, text, unit: tiny ? '' : metric.unit };
}

function NoPolicyComparison({ result }: { result: FiscalCalculation }) {
  const { horizon, baseline } = result;
  const years = horizon <= 5 ? Array.from({ length: horizon }, (_, i) => i + 1) : [1, 5, horizon];
  // 幅が狭いときは見通しを1・3・5年目に絞り、金額を横スクロールせずに読めるようにする。
  const yearStyle = (year: number) => horizon === 5 && year % 2 === 0 ? '[@container(max-width:38rem)]:hidden' : '';
  return <div className="[container-type:inline-size]">
    <h3 className="font-bold">政策を追加しない場合の見通し</h3>
    <table className="mt-2 w-full table-fixed text-right text-sm tabular-nums [@container(max-width:27rem)]:text-xs">
      <thead><tr>
        <th scope="col" className="w-[25%] py-2 text-left font-medium">項目</th>
        {years.map(year => <th key={year} scope="col" className={yearStyle(year)}>{year}年目</th>)}
      </tr></thead>
      <tbody>{indicators.map(item => <tr key={item.id} className="border-t border-mirai-border">
        <th scope="row" className="py-3 text-left font-medium">{item.label}</th>
        {years.map(year => <td key={year} className={`break-words ${yearStyle(year)}`}>{item.format(item.value(baseline.steps[year - 1]))}</td>)}
      </tr>)}</tbody>
    </table>
    <p className="text-xs leading-relaxed text-mirai-text-subtle">実質GDPは物価の影響を除いた国内の生産額です。政策を加えると、この見通しとの差が分かります。</p>
  </div>;
}

// 表示中の年と指標だけをモード間で引き継ぐ。試算の入力や共有URLには含めない。
function useYearSelection() {
  const [metric, setMetric] = useState<Indicator>(indicators[0]);
  const [selected, setSelected] = useState(0);
  return useMemo(() => ({ metric, setMetric, selected, setSelected }), [metric, selected]);
}

const YearSelection = createContext<ReturnType<typeof useYearSelection> | null>(null);

export function FiscalYearProvider({ children }: { children: ReactNode }) {
  const selection = useYearSelection();
  return <YearSelection.Provider value={selection}>{children}</YearSelection.Provider>;
}

export function FiscalYearComparison({ result, heading, onCompareDuration }: {
  result: FiscalCalculation; heading?: ReactNode; onCompareDuration?: () => void;
}) {
  const selection = useContext(YearSelection);
  if (!selection) throw new Error('FiscalYearComparison requires FiscalYearProvider');
  const { metric, setMetric, selected, setSelected } = selection;
  const { horizon, baseline, projection, totalYen } = result;
  // 比較計算のために評価期間より後の年が含まれることがある。
  const years = projection.steps.slice(0, horizon);
  const publishedYears = REFERENCES[result.p.referenceModel].years;
  const extended = years.length > publishedYears;
  const title = heading && <div className={`flex flex-wrap items-baseline gap-x-2 sm:gap-x-4 ${extended ? 'mb-1.5 sm:mb-2 sm:gap-y-1' : 'mb-2 gap-y-1'}`}>
    {heading}
    {totalYen > 0 && years.length > 1 && <p className="text-xs text-mirai-text-secondary sm:text-sm">
      <span className="max-sm:sr-only">政策を追加しない場合との差</span><span aria-hidden="true" className="sm:hidden">追加なしとの差</span>（{metric.unit}）
    </p>}
  </div>;
  if (totalYen === 0) return <>{title}<NoPolicyComparison result={result} /></>;
  const index = Math.min(selected, years.length - 1);
  const before = baseline.steps[index];
  const after = years[index];
  const active = result.allocated.filter(policy => policy.kind === 'permanent' || after.state.year <= policy.duration);
  // 終了年もその年の追加額に含まれる。GDP等の符号から終了時期を推測しない。
  const series = years.map((step, i) => {
    const year = step.state.year;
    const ending = result.allocated.filter(p => p.kind !== 'permanent' && p.duration === year && p.annualCost > 0);
    return {
      ...difference(metric, baseline.steps[i], step),
      ending: ending.length ? `${year}年目で${ending.map(p => p.name).join('・')}の追加が終了` : undefined,
    };
  });
  const endNotes = series.flatMap(row => row.ending ? [row.ending] : []);
  const rows = indicators.map(item => ({ item, ...difference(item, before, after) }));
  const hasTinyChange = rows.some(d => !d.unit) || (!extended && series.some(d => !d.unit));

  return <div className="min-w-0 [container-type:inline-size]">
    {title}
    <div className={years.length > 1 ? 'grid items-start gap-x-6 [@container(min-width:54rem)]:grid-cols-2' : ''}>
      {years.length > 1 && <div className="min-w-0 [container-type:inline-size]">
        {!heading && <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <h3 className="font-bold">政策を追加しない場合との差</h3>
          <span className="text-xs text-mirai-text-subtle">単位　{metric.unit}</span>
          {extended && <p className="w-full text-xs text-mirai-text-subtle">{publishedYears + 1}年目からは延長試算です。</p>}
        </div>}
        <div className="flex flex-wrap gap-1 rounded-2xl bg-mirai-surface p-1" role="group" aria-label="推移を見る項目">
          {indicators.map(item => <Button key={item.id} variant="ghost" size="sm" aria-pressed={item.id === metric.id}
            onClick={() => setMetric(item)} className="h-9 flex-1 rounded-xl px-1 text-sm [@container(max-width:21rem)]:text-xs aria-pressed:bg-card aria-pressed:text-primary-accent aria-pressed:shadow-sm">
            {item.label}
          </Button>)}
        </div>
        <FiscalYearBars label={metric.label} series={series} index={index} onSelect={setSelected}
          publishedYears={publishedYears} minimumStep={metric.id === 'gdp' ? 0.01 : 0.001} />
        {endNotes.length > 0 && <div className="mb-1 flex flex-wrap items-center gap-x-2 text-xs leading-relaxed">
          <span className="text-mirai-text-secondary"><span aria-hidden="true" className="mr-1 text-amber-700 dark:text-amber-400">◆</span>{endNotes.join('。')}。</span>
          {onCompareDuration && result.durationSensitivity.length > 0 &&
            <button type="button" className="min-h-8 font-medium text-primary-accent underline underline-offset-2" onClick={onCompareDuration}>終了年を変えた試算を見る</button>}
        </div>}
        <p className={`mb-2 text-xs leading-relaxed text-mirai-text-subtle ${extended ? 'text-center [@container(max-width:25rem)]:sr-only' : ''}`}>
          年を選ぶと、追加額と表が切り替わります。
        </p>
      </div>}
      <div className="min-w-0 [container-type:inline-size]">
        <div data-testid="year-policy-cost" className="mb-2 rounded-lg bg-mirai-surface px-3 py-2 text-sm leading-relaxed">
          <p className="flex flex-wrap justify-between gap-x-2 font-medium">
            <span>{after.state.year}年目の追加額</span>
            <strong className="tabular-nums">{after.policyCost ? policyAmount(after.policyCost, 0) : '0円'}</strong>
          </p>
          {active.length > 0 && <p className="text-xs leading-relaxed">{active.map(policy =>
            policy.name + (active.length > 1 ? ' ' + policyAmount(policy.annualCost, 0) : '')).join('、')}</p>}
          {active.length < result.allocated.length && <p className="text-xs leading-relaxed">実施期間が終わった政策の影響も、その後の試算に残ることがあります。</p>}
        </div>
        <table className="w-full table-fixed text-right text-sm tabular-nums [@container(max-width:27rem)]:text-xs" aria-live="polite">
          <caption className="sr-only">{index + 1}年目の変化</caption>
          <thead className="text-mirai-text-secondary">
            <tr><th className="w-[26%] py-2 text-left font-bold text-mirai-text" scope="col">{index + 1}年目</th>
              <th scope="col">追加なし</th><th scope="col">追加あり</th>
              <th scope="col" className="w-[29%] [@container(max-width:25rem)]:hidden">差</th>
            </tr>
          </thead>
          <tbody>{rows.map(({ item, text, unit }) => {
            const diff = <>{text}<span className="inline-block text-xs">{unit}</span></>;
            return <tr key={item.id} className="border-t border-mirai-border">
              <th scope="row" className="py-3 text-left font-medium">{item.label}</th>
              <td className="break-words">{item.format(item.value(before))}</td>
              <td className="break-words font-bold">{item.format(item.value(after))}
                <span className="hidden text-xs font-normal [@container(max-width:25rem)]:block">差 {diff}</span>
              </td>
              <td className="break-words [@container(max-width:25rem)]:hidden">{diff}</td>
            </tr>;
          })}</tbody>
        </table>
        <p className="text-xs leading-relaxed text-mirai-text-subtle">
          実質GDPは物価の影響を除いた国内の生産額です。差は丸める前の値から計算しています。
          {hasTinyChange && '微増・微減は、小数を丸めると0になる差です。'}
        </p>
      </div>
    </div>
  </div>;
}
