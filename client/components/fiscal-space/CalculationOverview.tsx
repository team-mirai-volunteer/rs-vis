import { memo } from 'react';
import type { FiscalCalculation } from '@/client/lib/fiscal-space-engine';
import { REFERENCES } from '@/app/lib/fiscal-space/calibration';
import { policyAmount } from '@/client/lib/fiscal-space-display';
import { AnnualBudget } from './ScenarioConditions';
import { FiscalYearComparison } from './FiscalYearComparison';
import { ConstraintMeters } from './ConstraintMeters';
import { ResultAssumptions } from './ResultAssumptions';
import { CurrentMetrics, ProjectionDetails } from './Projection';
import { FiscalExternal } from './FiscalExternal';
import { PublicCapital } from './PublicCapital';
import { PowerTimeline } from './PowerTimeline';

/** Only a completed calculation changes these views; editing a control must not redraw them. */
export const CalculationOverview = memo(function CalculationOverview({ result, latest }: { result: FiscalCalculation; latest: boolean }) {
  const { horizon, p } = result;
  const steps = result.projection.steps.slice(0, horizon);
  const publishedYears = REFERENCES[p.referenceModel].years;
  return <>
    <section id="fiscal-results" tabIndex={-1} aria-labelledby="fiscal-result-title" data-testid="input-overview"
      className="scroll-mt-4 rounded-xl border border-mirai-border bg-card p-3 min-[360px]:p-4 sm:p-5">
      <FiscalYearComparison result={result} heading={<>
        <h2 id="fiscal-result-title" className="text-lg font-bold max-[360px]:text-base">{horizon}年間の推移</h2>
        {horizon > publishedYears && <p className="order-last text-xs text-mirai-text-subtle sm:ml-auto">公表期間は{publishedYears}年で、{publishedYears + 1}年目からは延長試算です。</p>}
      </>} />
      <AnnualBudget result={result} />
      <ProjectionDetails result={result} latest={latest} />
    </section>
    <CurrentMetrics medium={result.medium.projection.steps[horizon - 1]} step={steps[horizon - 1]} baseline={result.baseline.steps[horizon - 1]} poverty={result.poverty} referenceModel={p.referenceModel} publishedYears={publishedYears} latest={latest} />
    <PublicCapital result={result} />
    <ConstraintMeters constraints={result.constraints} baseline={result.baselineConstraints} sensitivity={result.sensitivity} latest={latest} structuralUnemployment={result.p.structuralUnemployment} steps={steps} inflationRule={result.p.inflationRule} />
    <PowerTimeline rows={result.powerTimeline} />
    <ResultAssumptions result={result} latest={latest} />
    <p className="text-sm">{latest ? '財政の初期値はIMFの2026年推計比率を最新GDPに掛けた橋渡し推計です。同時点の観測値ではありません。' : '財政の初期値は2024年で揃えています。'}</p>
    <div className="rounded-xl border border-mirai-border bg-white p-4"><FiscalExternal rows={result.inputExternal.slice(0, result.horizon)} model={result.p.referenceModel} label={`追加の財政措置 ${policyAmount(result.totalYen)} / 年`} /></div>
  </>;
});
