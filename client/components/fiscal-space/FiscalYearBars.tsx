import { useRef, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { annualDifferenceScale } from '@/client/lib/fiscal-chart-scale';

interface YearBarsProps {
  label: string;
  series: { value: number; text: string; unit: string; ending?: string }[];
  minimumStep: number;
  publishedYears: number;
  index: number;
  onSelect: (index: number) => void;
}

function EndMarker() {
  return <span aria-hidden="true" className="absolute right-0 top-1/2 size-1.5 -translate-y-1/2 rotate-45 bg-amber-700 dark:bg-amber-400" />;
}

/** 延長試算は全期間を同時に描き、細い棒を押しにくい場合も1年ずつ選べるようにする。 */
function ExtendedYearBars({ label, series, minimumStep, publishedYears, index, onSelect }: YearBarsProps) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const { low, high, ticks } = annualDifferenceScale(series.map(d => d.value), minimumStep);
  const y = (value: number) => 100 * (high - value) / (high - low);
  const current = series[index];
  const last = series.length - 1;

  function navigate(event: KeyboardEvent<HTMLButtonElement>, i: number) {
    let next: number;
    switch (event.key) {
      case 'ArrowLeft': next = Math.max(0, i - 1); break;
      case 'ArrowRight': next = Math.min(last, i + 1); break;
      case 'Home': next = 0; break;
      case 'End': next = last; break;
      default: return;
    }
    event.preventDefault();
    onSelect(next);
    buttons.current[next]?.focus({ preventScroll: true });
  }

  return <>
    <div className="mt-3 grid h-[4.75rem] grid-cols-[auto_minmax(0,1fr)] grid-rows-1 gap-1.5 text-xs tabular-nums [@container(min-width:19rem)]:h-24 [@container(min-width:25rem)]:mt-5 [@container(min-width:25rem)]:h-28">
      <div aria-hidden="true" className="grid min-w-[2.75em] grid-rows-1 text-right text-mirai-text-subtle">
        {ticks.map(tick => <span key={tick} style={{ top: y(tick) + '%' }}
          className="relative col-start-1 row-start-1 -translate-y-1/2 self-start leading-none">
          {tick > 0 ? '+' : tick < 0 ? '−' : ''}{Math.abs(tick).toLocaleString('ja-JP')}
        </span>)}
      </div>
      <div className="relative">
        <div aria-hidden="true" data-testid="extended-years" className="absolute -inset-y-1 right-0 border-l border-dashed border-mirai-text-subtle bg-mirai-surface-gray"
          style={{ left: 100 * publishedYears / series.length + '%' }} />
        {ticks.map(tick => <span key={tick} aria-hidden="true" style={{ top: y(tick) + '%' }}
          className={`absolute inset-x-0 h-px ${tick === 0 ? 'bg-mirai-text/45' : 'bg-mirai-text/10'}`} />)}
        <div role="group" aria-label={label + 'の年別の差'} className="absolute inset-0 grid auto-cols-fr grid-flow-col">
          {series.map(({ value, text, unit, ending }, i) => {
            const year = i + 1;
            const showLabel = year === 1 || year % 5 === 0;
            return <Button key={year} ref={el => { buttons.current[i] = el; }} variant="ghost" size="sm"
              aria-pressed={index === i} aria-label={`${year}年目、${label}の差 ${text}${unit}`}
              aria-description={[year > publishedYears && '延長試算', ending].filter(Boolean).join('。') || undefined}
              tabIndex={index === i ? 0 : -1} aria-keyshortcuts="ArrowLeft ArrowRight Home End"
              onKeyDown={event => navigate(event, i)} onClick={() => onSelect(i)}
              className="group relative h-full min-w-0 rounded-md px-0 text-xs font-normal hover:bg-mirai-text/5 focus-visible:ring-inset focus-visible:ring-offset-0 aria-pressed:bg-mirai-surface-teal/75 aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-primary-accent/60">
              <span aria-hidden="true" className={`absolute inset-x-[18%] ${value >= 0 ? 'rounded-t-sm bg-primary-accent' : 'rounded-b-sm bg-mirai-text-secondary'}`}
                style={{ top: y(Math.max(0, value)) + '%', height: 100 * Math.abs(value) / (high - low) + '%' }} />
              {ending && <EndMarker />}
              <span aria-hidden="true" className={`absolute top-full mt-1 group-aria-pressed:font-bold group-aria-pressed:text-primary-accent ${showLabel ? '' : 'hidden [@container(min-width:25rem)]:block'} ${i === last ? '[@container(max-width:19rem)]:right-0' : ''}`}>
                {year}
              </span>
            </Button>;
          })}
        </div>
      </div>
    </div>
    <div className="mb-2 mt-6 [@container(min-width:25rem)]:mt-7 flex items-center justify-between gap-1">
      <Button variant="outline" size="icon" className="h-10 w-11 max-w-[44px] border-mirai-border" aria-label="前年"
        disabled={index === 0} onClick={() => onSelect(index - 1)}><ChevronLeft aria-hidden="true" /></Button>
      <output aria-label={label + 'の選択年と差'}
        className="flex min-w-0 flex-wrap items-baseline justify-center gap-x-3 text-center text-sm font-medium tabular-nums [@container(max-width:19rem)]:gap-x-1 [@container(max-width:19rem)]:text-xs">
        <span>{index + 1}年目</span>
        <strong className="text-base [@container(max-width:19rem)]:text-sm">
          {current.text}<span className="inline-block">{current.unit}</span>
        </strong>
      </output>
      <Button variant="outline" size="icon" className="h-10 w-11 max-w-[44px] border-mirai-border" aria-label="翌年"
        disabled={index === last} onClick={() => onSelect(index + 1)}><ChevronRight aria-hidden="true" /></Button>
    </div>
  </>;
}

export function FiscalYearBars(props: YearBarsProps) {
  const { series, label, index, onSelect, minimumStep } = props;
  if (series.length > props.publishedYears) return <ExtendedYearBars {...props} />;

  const high = Math.max(0, ...series.map(d => d.value));
  const low = Math.min(0, ...series.map(d => d.value));
  // 丸めると0になるほど小さい差だけを棒の高さ一杯に拡大しない。
  const spread = Math.max(high - low, minimumStep);
  const zero = 100 * (high + (spread - (high - low)) / 2) / spread;
  return <div role="group" aria-label={label + 'の年別の差'} className="mt-3 [@container(max-width:17rem)]:mt-1 grid grid-flow-col auto-cols-fr pb-1">
    {series.map(({ value, text, unit, ending }, i) => {
      const height = 100 * Math.abs(value) / spread;
      const top = value > 0 ? zero - height : zero;
      return <Button key={i} size="sm" variant="ghost" aria-pressed={index === i}
        aria-label={`${i + 1}年目、${label}の差 ${text}${unit}`}
        aria-description={ending}
        onClick={() => onSelect(i)}
        className="group h-auto min-w-0 [@container(max-width:21rem)]:text-[min(0.75rem,4.6cqi)] flex-col gap-0 rounded-xl px-0 py-1 text-xs tabular-nums focus-visible:ring-inset focus-visible:ring-offset-0 aria-pressed:bg-mirai-surface-teal">
        <span className="flex h-7 [@container(max-width:17rem)]:h-5 items-center leading-none font-medium text-mirai-text" aria-hidden="true">{value >= 0 && text}</span>
        <span className="relative block h-16 w-full" aria-hidden="true">
          <span className="absolute inset-x-0 h-px bg-mirai-border-light" style={{ top: zero + '%' }} />
          <span className={`absolute left-1/2 w-1/2 max-w-10 -translate-x-1/2 ${value >= 0 ? 'rounded-t bg-primary-accent' : 'rounded-b bg-mirai-text-secondary'}`}
            style={{ top: top + '%', height: height + '%' }} />
          {ending && <EndMarker />}
        </span>
        {low < 0 && <span className="flex h-7 [@container(max-width:17rem)]:h-5 items-center leading-none font-medium text-mirai-text" aria-hidden="true">{value < 0 && text}</span>}
        <span className="mt-1 rounded-full px-1 py-1 group-aria-pressed:bg-primary-accent group-aria-pressed:text-white">{i + 1}年目</span>
      </Button>;
    })}
  </div>;
}
