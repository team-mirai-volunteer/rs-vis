'use client';

import { flushSync } from 'react-dom';
import { ScenarioGuide } from '@/client/components/fiscal-space/ScenarioGuide';
import { SimpleFiscalSpace } from '@/client/components/fiscal-space/SimpleFiscalSpace';
import { FiscalYearProvider } from '@/client/components/fiscal-space/FiscalYearComparison';
import { envelopeAmount, fiscalModeFromUrl, fiscalModeUrl, policyAmount, type FiscalMode } from '@/client/lib/fiscal-space-display';
import { firstChoice } from '@/client/lib/fiscal-space-guide';
import { decodeSharedScenario } from '@/client/lib/fiscal-space-share';

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { policyCostYen, policyInputLimitYen, totalPolicyCostYen } from '@/client/lib/fiscal-space-amounts';
import { CalculationOverview } from '@/client/components/fiscal-space/CalculationOverview';
import { defaults, type FiscalForm } from '@/client/lib/fiscal-space-form';
import { ShareScenario } from '@/client/components/fiscal-space/ShareScenario';
import { useFiscalCalculation } from '@/client/hooks/useFiscalCalculation';
import { type ScenarioRestore } from '@/client/lib/fiscal-space-url';
import { buildFiscalPageState } from '@/client/lib/fiscal-space-ai';
import { LongRun, LongRunSettings, ProductionSettings, DurationSensitivity } from '@/client/components/fiscal-space/ScenarioConditions';
import { PolicyLoads } from '@/client/components/fiscal-space/PolicyLoads';
import { ResourceEstimation, ResourceSettings } from '@/client/components/fiscal-space/ResourceEstimation';
import { Demographics, DemographicSettings } from '@/client/components/fiscal-space/Demographics';
import { CapacityCalibration } from '@/client/components/fiscal-space/CapacityCalibration';
import { CashSettings, ChildcareCashSettings } from '@/client/components/fiscal-space/Poverty';
import { ClipboardCheck, Info, SlidersHorizontal, X } from 'lucide-react';
import { AppHeader } from '@/components/navigation/AppHeader';
import { useAiPageState } from '@/client/lib/ai/result-handler';
import { Button } from '@/components/ui/button';
import { POLICIES, TRILLION } from '@/app/lib/fiscal-space/assumptions';
import { CONSTRAINTS } from '@/app/lib/fiscal-space/constraints';
import { Controls } from '@/client/components/fiscal-space/Controls';
import { Summary } from '@/client/components/fiscal-space/Summary';
import { Comparison } from '@/client/components/fiscal-space/Comparison';
import { Explanations, JapanBaseline, DatasetSettings } from '@/client/components/fiscal-space/Assumptions';
import { Calibration } from '@/client/components/fiscal-space/Calibration';
import { BurdenIndicators, BurdenSettings } from '@/client/components/fiscal-space/BurdenIndicators';
import { PolicyTrade } from '@/client/components/fiscal-space/PolicyTrade';
import { Optimization } from '@/client/components/fiscal-space/Optimization';
import { PowerMix } from '@/client/components/fiscal-space/PowerMix';
import { ElectricityBaseline, ElectricitySettings } from '@/client/components/fiscal-space/ElectricityBaseline';
import { REFERENCES } from '@/app/lib/fiscal-space/calibration';
import { EXTENDED_HORIZON } from '@/client/lib/fiscal-space-engine';
import type { StressId } from '@/app/lib/fiscal-space/stress-envelope';
import { SupplyConditions } from '@/client/components/fiscal-space/SupplyConditions';
import type { PolicyKind, Thresholds } from '@/types/fiscal-space';


const MemoExplanations = memo(Explanations);
const MemoComparison = memo(Comparison);
const MemoControls = memo(Controls);
const MemoSummary = memo(Summary);
const MemoLongRun = memo(LongRun);
const MemoDurationSensitivity = memo(DurationSensitivity);
const MemoJapanBaseline = memo(JapanBaseline);
const MemoBurdenIndicators = memo(BurdenIndicators);
const MemoCalibration = memo(Calibration);
const MemoSupplyConditions = memo(SupplyConditions);
const MemoElectricityBaseline = memo(ElectricityBaseline);
const MemoPowerMix = memo(PowerMix);
const MemoPolicyLoads = memo(PolicyLoads);
const MemoPolicyTrade = memo(PolicyTrade);
const MemoResourceEstimation = memo(ResourceEstimation);
const MemoDemographics = memo(Demographics);

const DETAIL_SETTINGS = { baseline: '基準データ・初期条件', burden: '家計負担の推計条件', trade: '政策別の事業条件', poverty: '現金給付の対象', childcare: '子育て予算の現金給付割合', capacity: '最大GDP・生産モデルの条件', demographics: '人口動態・出生率の条件', resource: '産業・電力負荷の条件' };
type DetailSetting = keyof typeof DETAIL_SETTINGS;

// 再計算中のスクロールや回転、ブラウザ自身による位置の補正を上書きしない。
function useResultPosition(recalculating: boolean) {
  const results = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ section: Element; top: number; scroll: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const previous = anchor.current;
    anchor.current = null;
    if (recalculating && results.current && window.scrollY > 0) {
      for (const section of Array.from(results.current.children)) {
        const { top, height } = section.getBoundingClientRect();
        if (height > 0 && top >= 0 && top < window.innerHeight) {
          anchor.current = { section, top, scroll: window.scrollY, width: window.innerWidth };
          break;
        }
      }
    } else if (previous?.section.isConnected && previous.scroll === window.scrollY && previous.width === window.innerWidth) {
      // WebKit はスクロール量を整数に丸める。移動前後の表示位置を同じ精度で比較する。
      const shift = Math.round(previous.section.getBoundingClientRect().top) - Math.round(previous.top);
      if (shift) window.scrollBy(0, shift);
    }
  }, [recalculating]);
  return results;
}

export default function FiscalSpacePage() {
  return <FiscalYearProvider><FiscalSpace /></FiscalYearProvider>;
}

function FiscalSpace() {
  const [form, setForm] = useState(() => defaults());
  const [shareError, setShareError] = useState('');
  const [restore, setRestore] = useState<ScenarioRestore | null>(null);
  const [sharedForm, setSharedForm] = useState<FiscalForm | null>(null);
  const [controlsOpen, setControlsOpen] = useState(false);
  // 初回の入力が React の準備や共有条件の復元より早いと、表示値だけ変わって計算に反映されない。
  const [controlsReady, setControlsReady] = useState(false);
  const [mode, setMode] = useState<FiscalMode>('simple');
  const simple = mode === 'simple';
  const [choice, setChoice] = useState<string>();
  const selected = choice ?? firstChoice(form);
  // 表示だけを切り替える。入力や試算結果は同じ画面で共有する。
  const switchMode = (next: FiscalMode) => {
    if (next === mode) return;
    window.history.replaceState(null, '', fiscalModeUrl(new URL(window.location.href), next));
    setControlsOpen(false);
    setMode(next);
  };
  const editControl = useCallback((id: string) => {
    const target = document.getElementById(id);
    if (!target) return;
    // Keep mobile keyboard focus within the tap that reveals the hidden panel.
    if (!target.getClientRects().length) flushSync(() => setControlsOpen(true));
    if (target.parentElement instanceof HTMLDetailsElement) target.parentElement.open = true;
    target.focus({ preventScroll: true });
    if (target instanceof HTMLInputElement) target.select();
    target.scrollIntoView({ block: 'start' });
    // 入力欄は操作パネル内、推移はページ内でそれぞれ先頭に合わせる。
    if (target instanceof HTMLInputElement) document.getElementById('fiscal-results')?.scrollIntoView({ block: 'start' });
  }, []);
  const toggleControls = () => {
    const results = document.getElementById('fiscal-results');
    const top = results?.getBoundingClientRect().top;
    // 下の詳細を読んでいる場合は、パネルを開いてもその位置を保つ。
    if (!controlsOpen && top !== undefined && top > 0 && top < window.innerHeight) {
      results?.scrollIntoView({ block: 'start' });
    }
    setControlsOpen(open => !open);
  };
  const showResults = useCallback(() => {
    const results = document.getElementById('fiscal-results');
    if (!results) return;
    setControlsOpen(false);
    const assumptions = results.querySelector<HTMLDetailsElement>('#fiscal-assumptions');
    if (assumptions) assumptions.open = true;
    results.focus({ preventScroll: true });
    results.scrollIntoView({ block: 'start' });
  }, []);
  const detailDialog = useRef<HTMLDialogElement>(null);
  const [detailSetting, setDetailSetting] = useState<DetailSetting>('poverty');
  const openBaselineSettings = useCallback(() => { setDetailSetting('baseline'); detailDialog.current?.showModal(); }, []);
  const openBurdenSettings = useCallback(() => { setDetailSetting('burden'); detailDialog.current?.showModal(); }, []);
  const openCashSettings = useCallback(() => { setDetailSetting('poverty'); detailDialog.current?.showModal(); }, []);
  const openChildcareSettings = useCallback(() => { setDetailSetting('childcare'); detailDialog.current?.showModal(); }, []);
  const dataDialog = useRef<HTMLDialogElement>(null);
  const optimizationDialog = useRef<HTMLDialogElement>(null);
  const openOptimizationSettings = useCallback(() => optimizationDialog.current?.showModal(), []);
  const powerDialog = useRef<HTMLDialogElement>(null);
  const calibrationDialog = useRef<HTMLDialogElement>(null);
  const supplyDialog = useRef<HTMLDialogElement>(null);
  const openPowerSettings = useCallback(() => powerDialog.current?.showModal(), []);
  const openCalibrationSettings = useCallback(() => calibrationDialog.current?.showModal(), []);
  const openSupplySettings = useCallback(() => supplyDialog.current?.showModal(), []);
  const [dialogOpen, setDialogOpen] = useState(false);
  const { completed, error, pending, retry } = useFiscalCalculation(form);
  useEffect(() => {
    let restoreSequence = 0;
    const restore = async () => {
      const sequence = ++restoreSequence;
      setControlsReady(false);
      setMode(fiscalModeFromUrl(new URL(window.location.href)));
      try {
        if (window.location.hash.startsWith('#scenario=')) {
          const { form: restored, ...info } = await decodeSharedScenario(window.location.hash);
          if (sequence !== restoreSequence) return;
          setForm(restored); setSharedForm(restored); setRestore(info); setChoice(undefined);
        } else {
          setSharedForm(null); setRestore(null);
        }
        setShareError('');
      } catch {
        if (sequence !== restoreSequence) return;
        setForm(defaults()); setSharedForm(null); setRestore(null); setChoice(undefined);
        setShareError('初期状態（既定の条件）で計算しています。以下の数値は送信者の条件ではありません。');
      } finally {
        if (sequence === restoreSequence) setControlsReady(true);
      }
    };
    restore(); window.addEventListener('hashchange', restore);
    return () => { restoreSequence++; window.removeEventListener('hashchange', restore); };
  }, []);
  useEffect(() => {
    if (controlsReady && !simple && new URL(window.location.href).searchParams.get('panel') === 'optimization') {
      optimizationDialog.current?.showModal();
    }
  }, [controlsReady, simple]);
  const update = useCallback(<K extends keyof FiscalForm>(key: K, value: FiscalForm[K]) =>
    setForm(f => Object.is(f[key], value) ? f : { ...f, [key]: value }), []);
  // Stable callbacks let unchanged controls skip rendering without retaining stale form values.
  const change = useMemo(() => ({
    amount: (id: string, n: number) => setForm(f => f.amounts[id] === n ? f : { ...f, amounts: { ...f.amounts, [id]: n } }),
    optimization: (v: FiscalForm['optimization']) => update('optimization', v),
    preset: (amounts: FiscalForm['amounts']) => update('amounts', amounts),
    kind: (id: string, kind: PolicyKind) => setForm(f => ({ ...f, policySettings: { ...f.policySettings, [id]: { ...f.policySettings[id], kind } } })),
    duration: (id: string, duration: number) => setForm(f => ({ ...f, policySettings: { ...f.policySettings, [id]: { ...f.policySettings[id], duration } } })),
    horizon: (n: number) => update('horizon', n), rate: (n: number) => update('rateShock', n), energy: (n: number) => update('energyShock', n),
    stress: (id: StressId, on: boolean) => setForm(f => f.stresses[id] === on ? f : { ...f, stresses: { ...f.stresses, [id]: on } }),
    gap: (n: number) => update('gap', n), inflation: (n: number) => update('inflation', n),
    construction: (n: number) => update('construction', n), firm: (n: number) => update('firmCapacity', n),
    threshold: (id: keyof Thresholds, n: number) => setForm(f => ({ ...f, thresholds: { ...f.thresholds, [id]: n } })),
    cpiLimit: (n: number) => setForm(f => ({ ...f, thresholds: { ...f.thresholds, inflation: n } })),
    inputs: (v: FiscalForm['inputs']) => setForm(f => ({ ...f, inputs: v, capacity: { ...f.capacity, mode: 'manual' } })), longRun: (v: FiscalForm['longRun']) => update('longRun', v),
    calibration: (v: FiscalForm['calibration']) => setForm(f => ({ ...f, calibration: v, horizon: f.horizon === EXTENDED_HORIZON ? f.horizon : Math.min(f.horizon, REFERENCES[v.referenceModel].years),
      amounts: Object.fromEntries(Object.entries(f.amounts).map(([id, n]) => [id, policyCostYen(id, n, v) / TRILLION])) })),
    insuranceSplit: (amount: number, healthShare: number) => setForm(f => ({ ...f, insuranceHealthShare: healthShare, amounts: { ...f.amounts, 'social-insurance': amount } })),
    supply: (v: FiscalForm['supply']) => update('supply', v), corporate: (v: number) => update('corporateShare', v),
    electricity: (v: FiscalForm['calibration']['electricity']) => setForm(f => ({ ...f, calibration: { ...f.calibration, electricity: v } })),
    demographics: (v: FiscalForm['calibration']['demographics']) => setForm(f => ({ ...f, calibration: { ...f.calibration, demographics: v } })),
    trade: (v: FiscalForm['trade']) => update('trade', v),
    resource: (v: FiscalForm['resource']) => update('resource', v),
    capacity: (v: FiscalForm['capacity']) => update('capacity', v),
    poverty: (v: FiscalForm['poverty']) => update('poverty', v),
    power: (trade: FiscalForm['trade'], total: number) => setForm(f => ({ ...f, trade, amounts: { ...f.amounts, generation: total } })),
    load: (id: string, load: FiscalForm['loads'][string]) => setForm(f => ({ ...f, loads: { ...f.loads, [id]: load } })),
    reset: () => setForm(f => defaults(f.dataset)),
    dataset: (dataset: FiscalForm['dataset']) => setForm(f => {
      const base = defaults(dataset);
      return { ...f, dataset, gap: base.gap, inflation: base.inflation, construction: base.construction, firmCapacity: base.firmCapacity };
    }),
  }), [update]);
  const result = completed?.result;
  const resultsRef = useResultPosition(!simple && pending && !!result);
  const onResults = result && !pending && !error ? showResults : undefined;
  const calculationForm = completed?.form;
  const policies = useMemo(() => POLICIES.map(policy => ({ ...policy, ...form.policySettings[policy.id] })), [form.policySettings]);
  // 減税の入力上限（兆円）。税収・保険料収入を限度とし、上限の無い支出系は100兆円
  const policyMax = useMemo(() => Object.fromEntries(POLICIES.map(policy => { const limit = policyInputLimitYen(policy.id, form.calibration); return [policy.id, Number.isFinite(limit) ? limit / TRILLION : 100]; })), [form.calibration]);
  const loadedPolicies = useMemo(() => result?.allocated.map(policy => ({ ...policy, load: form.loads[policy.id] ?? policy.load })) ?? [], [result, form.loads]);

  const headline = error ? '計算できません' : !result || pending ? undefined
    : result.estimate.status === 'unevaluated' ? '参考上限は算出不可'
    : result.estimate.status === 'empty-mix' ? '政策の配分を入力してください'
    : `参考上限 ${envelopeAmount(result.estimate.recommendedEnvelope)}／年`;
  const aiPageState = useMemo(() => {
    if (!controlsReady || pending || error || !result || !calculationForm) return null;
    return buildFiscalPageState(result, calculationForm.dataset);
  }, [controlsReady, pending, error, result, calculationForm]);
  useAiPageState(aiPageState);
  const failure = error === 'timeout' ? '計算の応答がないため停止しました。入力を保ったまま再試行できます。'
    : error === 'worker' ? '計算を読み込めませんでした。再試行してください。'
    : error ? 'この条件は計算範囲を超えています。入力を調整して再試行してください。' : undefined;
  return <div data-fiscal-space className="min-h-screen bg-background text-mirai-text [&_summary]:min-h-11 [&_summary]:py-2"
    onClickCapture={event => {
      // WebKit でもダイアログを閉じた後に、開いたボタンへ戻す。
      if (event.target instanceof Element) event.target.closest<HTMLButtonElement>('button[aria-haspopup="dialog"]')?.focus({ preventScroll: true });
    }}>
    <AppHeader current="/fiscal-space">
      <div className="flex w-full items-center justify-between gap-1 sm:w-auto sm:gap-2">
        <Button aria-label="データについて" aria-haspopup="dialog" variant="outline" size="sm" className="border-mirai-border max-sm:px-2" onClick={() => { setDialogOpen(true); dataDialog.current?.showModal(); }}>
          <Info aria-hidden="true" /><span className="hidden min-[360px]:inline">データ<span className="hidden md:inline">について</span></span>
        </Button>
        <div role="group" aria-label="表示モード" className="flex shrink-0 items-center rounded-full border border-mirai-border bg-mirai-surface p-0.5">
          {([['simple', 'かんたん'], ['detail', '詳しく']] as const).map(([value, label]) =>
            <Button key={value} type="button" size="sm" variant="ghost" aria-pressed={mode === value}
              disabled={!controlsReady} onClick={() => switchMode(value)}
              className="h-8 border border-transparent px-3 max-sm:px-2 text-mirai-text-secondary focus-visible:ring-inset focus-visible:ring-offset-0 aria-pressed:border-primary-accent aria-pressed:bg-mirai-surface-teal aria-pressed:text-primary-accent">
              {label}
            </Button>)}
        </div>
      </div>
    </AppHeader>
    <main className={simple ? 'mx-auto max-w-6xl space-y-5 px-3 py-6 sm:px-6 sm:py-9' : 'mx-auto max-w-screen-2xl space-y-2 px-3 pb-24 pt-2 sm:space-y-4 sm:pt-4 lg:pb-10'}>
      {shareError && <div role="alert" className="rounded-xl border-2 border-mirai-text bg-card p-4 text-sm"><p className="font-bold">共有条件を復元できませんでした。</p><p>{shareError}</p></div>}
      {simple ? (
        <SimpleFiscalSpace form={form} selected={selected} onSelect={setChoice} onAmount={change.amount} policyMax={policyMax}
          onHorizon={change.horizon} onInflationLimit={change.cpiLimit}
          onCompareDuration={() => {
            flushSync(() => switchMode('detail'));
            const target = document.getElementById('fiscal-duration');
            target?.focus({ preventScroll: true });
            target?.scrollIntoView({ block: 'start' });
          }}
          ready={controlsReady} result={result} pending={pending || !controlsReady} failure={failure} retry={retry} />
      ) : (
        <ScenarioGuide form={form} selected={selected} onSelect={setChoice} onEdit={editControl} onResults={onResults} />
      )}
      <ShareScenario form={form} mode={mode} ready={controlsReady} onPreset={change.preset} onOptimizationSettings={openOptimizationSettings}
        sharedForm={sharedForm} restore={restore} onShared={snapshot => {
          setSharedForm(snapshot); setShareError(''); setRestore(null);
        }} />
      {!simple && <div className="contents" data-testid="calculation-status" aria-live="polite">
        {pending && <div className="fixed right-3 top-[var(--app-header-h)] z-30 max-w-[calc(100vw-1.5rem)] rounded-xl border border-mirai-border bg-card p-3 text-sm shadow-soft lg:bottom-3 lg:top-auto">
          <p role="status" data-testid={result ? 'recalculating' : undefined}>{!controlsReady ? '入力欄を準備しています。' : result ? '入力を反映しています。結果は直前の条件です。' : '最初の計算を準備しています。政策額は入力できます。'}</p>
          <Button variant="link" disabled={!controlsReady} className="mt-1 h-auto text-sm font-medium text-primary-accent" onClick={retry}>計算をやり直す</Button>
        </div>}
      </div>}
      {!simple && failure && <div role="alert" className="rounded-xl border border-mirai-border bg-card p-4 text-sm">
        <p>{failure}</p>
        {result && <p>下の結果は直前に計算できた条件です。</p>}
        <Button variant="outline" onClick={retry} className="mt-2">計算を再試行</Button>
      </div>}
      {!simple && <>
      {result && <p role="status" aria-live="polite" className="sr-only">追加の財政措置は年間{policyAmount(result.totalYen)}。追加1兆円への感応度は制約の一覧を参照してください。</p>}

      <div className="grid items-start gap-5 lg:grid-cols-[300px_minmax(0,1fr)]">
        <aside className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 lg:sticky lg:inset-x-auto lg:bottom-auto lg:top-4 lg:z-10">
          <Button variant="outline" className="mb-2 w-full justify-between border-mirai-border bg-card shadow-soft lg:hidden"
            disabled={!controlsReady} aria-expanded={controlsOpen} aria-controls="fiscal-policy-controls" onClick={toggleControls}>
            <span className="flex items-center gap-2"><SlidersHorizontal aria-hidden="true" />{controlsOpen ? '政策パネルを閉じる' : '政策を調整'}</span>
            <span className="tabular-nums">{policyAmount(totalPolicyCostYen(form.amounts, form.calibration), 0)}/年</span>
          </Button>
          <fieldset disabled={!controlsReady} id="fiscal-policy-controls" className={controlsOpen ? 'block min-w-0' : 'hidden min-w-0 lg:block'}
            onKeyDown={e => {
              if (e.key === 'Escape' && controlsOpen) {
                setControlsOpen(false);
                document.querySelector<HTMLButtonElement>('[aria-controls="fiscal-policy-controls"]')?.focus();
              }
            }}>
        <MemoControls
          structuralUnemployment={form.calibration.structuralUnemployment} headline={headline}
          onClose={() => setControlsOpen(false)} onResults={onResults}
          amounts={form.amounts} rateShock={form.rateShock} energyShock={form.energyShock} stresses={form.stresses} onStress={change.stress}
          thresholds={form.thresholds} gap={form.gap} inflation={form.inflation} construction={form.construction} firmCapacity={form.firmCapacity}
          policyMax={policyMax} calibration={form.calibration} healthShare={form.insuranceHealthShare} onInsuranceSplit={change.insuranceSplit}
          additionalSettings={Object.entries(DETAIL_SETTINGS).filter(([key]) => key !== 'poverty' && key !== 'childcare').map(([key, label]) => <Button key={key} variant="outline" className="w-full" aria-haspopup="dialog" onClick={() => { setDetailSetting(key as DetailSetting); detailDialog.current?.showModal(); }}>{label}</Button>)}
          policies={policies} onPowerSettings={openPowerSettings} onCashSettings={openCashSettings} onChildcareSettings={openChildcareSettings} onCalibrationSettings={openCalibrationSettings} onSupplySettings={openSupplySettings}
          horizon={form.horizon === EXTENDED_HORIZON ? EXTENDED_HORIZON : Math.min(form.horizon, REFERENCES[form.calibration.referenceModel].years)}
          total={totalPolicyCostYen(form.amounts, form.calibration) / TRILLION}
          maxHorizon={REFERENCES[form.calibration.referenceModel].years}
          definitions={CONSTRAINTS}
          onAmount={change.amount} onHorizon={change.horizon} onPolicyKind={change.kind} onPolicyDuration={change.duration}
          onRateShock={change.rate} onEnergyShock={change.energy} onThreshold={change.threshold}
          onGap={change.gap} onInflation={change.inflation} onConstruction={change.construction} onFirmCapacity={change.firm} onReset={change.reset} />
          </fieldset>
        </aside>
        <div ref={resultsRef} className={`min-w-0 space-y-5 transition-opacity ${pending && result ? 'opacity-60' : ''}`} aria-busy={pending}>
        {result && calculationForm ? <>
          <CalculationOverview result={result} latest={calculationForm.dataset === 'latest'} />
        </> : <p className="rounded-xl border border-mirai-border bg-card p-5">{error
          ? '入力を調整するか、上のボタンで計算を再試行してください。'
          : '政策を入力できます。計算結果を準備しています。'}</p>}
      {result && <>
      <MemoSummary estimate={result.estimate} horizon={result.horizon} inflationRule={result.p.inflationRule} riskAudit={result.riskAudit} longRun={result.longRun}
        rows={result.modelSensitivity} initial={result.initial} />
      <MemoResourceEstimation result={result} value={calculationForm!.resource} />
      <MemoDurationSensitivity rows={result.durationSensitivity} />
      <MemoLongRun rows={result.longRun} value={calculationForm!.longRun} />
      <MemoDemographics steps={result.projection.steps} baseline={result.baseline.steps} longRun={result.longRun} value={calculationForm!.calibration.demographics} baseYear={result.initial.baseCalendarYear} />
      <MemoComparison rows={result.comparison} horizon={result.horizon} />
      </>}
      <h2 className="pt-4 text-xl font-bold">詳細条件・出典</h2>
      <MemoJapanBaseline dataset={form.dataset} onOpenSettings={openBaselineSettings} />
      <MemoBurdenIndicators latest={form.dataset === 'latest'} corporateShare={form.corporateShare} onOpenSettings={openBurdenSettings} />
      {result && <>
      <MemoElectricityBaseline baseline={result.baseline} projection={result.projection} />
      <MemoPolicyTrade policies={result.policies} value={calculationForm!.trade} />
      </>}
        </div>
      </div>
      </>}
    </main>
    {!simple && <>
    <dialog ref={optimizationDialog} aria-labelledby="optimization-title"
      className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-6xl overflow-y-auto rounded-2xl border border-mirai-border bg-card p-0 text-mirai-text backdrop:bg-foreground/30">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-mirai-border bg-card p-4">
        <h2 id="optimization-title" className="text-lg font-bold">価値の重み・自動最適化</h2>
        <Button variant="ghost" size="icon" aria-label="自動最適化のパネルを閉じる" onClick={() => optimizationDialog.current?.close()}><X aria-hidden="true" /></Button>
      </div>
      <div className="space-y-4 p-3 sm:p-5">
        <Optimization form={form} onChange={change.optimization} onEvaluationChange={(horizon, aggregation) => setForm(f => ({
          ...f, horizon, optimization: { ...f.optimization, aggregation },
        }))} onApply={change.preset} />
        <Button variant="outline" onClick={() => optimizationDialog.current?.close()}>設定を閉じて結果を見る</Button>
      </div>
    </dialog>
    <dialog ref={detailDialog} aria-labelledby="detail-settings-title"
      className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-4xl overflow-y-auto rounded-2xl border border-mirai-border bg-card p-0 text-mirai-text backdrop:bg-foreground/30">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-mirai-border bg-card p-4">
        <h2 id="detail-settings-title" className="text-lg font-bold">{DETAIL_SETTINGS[detailSetting]}</h2>
        <Button variant="ghost" size="icon" aria-label="詳細条件を閉じる" onClick={() => detailDialog.current?.close()}><X aria-hidden="true" /></Button>
      </div>
      <div className="space-y-4 p-3 sm:p-5">
        <p className="text-sm">変更はすぐに計算へ反映されます。</p>
        {detailSetting === 'baseline' && <DatasetSettings dataset={form.dataset} onDataset={change.dataset} />}
        {detailSetting === 'burden' && <BurdenSettings corporateShare={form.corporateShare} onCorporateShare={change.corporate} />}
        {detailSetting === 'trade' && <PolicyTrade policies={result?.policies ?? policies} value={form.trade} onChange={change.trade} settings onPowerSettings={() => { detailDialog.current?.close(); openPowerSettings(); }} />}
        {detailSetting === 'poverty' && <><CashSettings value={form.poverty} onChange={change.poverty} /><p className="text-xs">貧困率の直接効果を比較する条件です。GDP・出生率の反応係数は変わりません。</p></>}
        {detailSetting === 'childcare' && <><ChildcareCashSettings value={form.poverty} onChange={change.poverty} /><p className="text-xs">子ども1人当たりの現金給付として貧困率に反映する割合です。残りの現物サービスの効果は未推計で、GDP・出生率の反応係数は変わりません。</p></>}
        {detailSetting === 'capacity' && <>
          {result && <CapacityCalibration value={form.capacity} onChange={change.capacity} inputs={form.inputs} parameters={form.calibration} realGdp={result.initial.macro.realGdp} gap={form.gap} />}
          <h3 className="text-base font-bold">生産モデル・価格補正・初期投入指数</h3>
          <p className="text-xs">初期投入指数を変更すると、最大GDPの根拠は直接設定に戻ります。</p>
          <ProductionSettings controlInputs={form.inputs} controlParameters={form.calibration} controlInflation={form.thresholds.inflation} onParameters={change.calibration} onInputs={change.inputs} onInflation={change.cpiLimit} />
        </>}
        {detailSetting === 'demographics' && <DemographicSettings value={form.calibration.demographics} onChange={change.demographics} />}
        {detailSetting === 'resource' && <>
          <h3 className="text-base font-bold">産業・電力負荷の概算条件</h3>
          <ResourceSettings value={form.resource} onChange={change.resource} />
          <ElectricitySettings value={form.calibration.electricity} onChange={change.electricity} estimated={form.resource.mode === 'estimated'} />
          <MemoPolicyLoads policies={loadedPolicies} onChange={change.load} />
        </>}
        <Button variant="outline" onClick={() => detailDialog.current?.close()}>設定を閉じて結果を見る</Button>
      </div>
    </dialog>
    <dialog ref={supplyDialog} aria-labelledby="supply-settings-title"
      className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-4xl overflow-y-auto rounded-2xl border border-mirai-border bg-card p-0 text-mirai-text backdrop:bg-foreground/30">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-mirai-border bg-card p-4">
        <h2 id="supply-settings-title" className="text-lg font-bold">政策別の供給力・長期条件</h2>
        <Button variant="ghost" size="icon" aria-label="供給力・長期条件を閉じる" onClick={() => supplyDialog.current?.close()}><X aria-hidden="true" /></Button>
      </div>
      <div className="space-y-3 p-3 sm:p-5">
        <p className="text-sm">変更はすぐに計算へ反映されます。</p>
        <MemoSupplyConditions value={form.supply} onChange={change.supply} embedded />
        <h3 className="text-base font-bold">長期の成長率・物価・借換金利</h3>
        <LongRunSettings value={form.longRun} onChange={change.longRun} />
        <Button variant="outline" onClick={() => supplyDialog.current?.close()}>設定を閉じて結果を見る</Button>
      </div>
    </dialog>
    <dialog ref={calibrationDialog} aria-labelledby="calibration-settings-title"
      className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-4xl overflow-y-auto rounded-2xl border border-mirai-border bg-card p-0 text-mirai-text backdrop:bg-foreground/30">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-mirai-border bg-card p-4">
        <h2 id="calibration-settings-title" className="text-lg font-bold">乗数・税収・労働反応の条件</h2>
        <Button variant="ghost" size="icon" aria-label="乗数・労働反応の設定を閉じる" onClick={() => calibrationDialog.current?.close()}><X aria-hidden="true" /></Button>
      </div>
      <div className="space-y-3 p-3 sm:p-5">
        <p className="text-sm">変更はすぐに計算へ反映されます。</p>
        <MemoCalibration value={form.calibration} onChange={change.calibration} embedded />
        <Button variant="outline" onClick={() => calibrationDialog.current?.close()}>設定を閉じて結果を見る</Button>
      </div>
    </dialog>
    <dialog ref={powerDialog} aria-labelledby="power-settings-title"
      className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-6xl overflow-y-auto rounded-2xl border border-mirai-border bg-card p-0 text-mirai-text backdrop:bg-foreground/30">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-mirai-border bg-card p-4">
        <h2 id="power-settings-title" className="text-lg font-bold">発電設備投資の設定</h2>
        <Button variant="ghost" size="icon" aria-label="電源設定を閉じる" onClick={() => powerDialog.current?.close()}><X aria-hidden="true" /></Button>
      </div>
      <div className="space-y-3 p-3 sm:p-5">
        <p className="text-sm">変更はすぐに政策の計算へ反映されます。発電投資の総額は政策欄の入力と連動しています。</p>
        <MemoPowerMix value={form.trade} total={form.amounts.generation ?? 0} onChange={change.power} />
        <Button variant="outline" onClick={() => powerDialog.current?.close()}>設定を閉じて結果を見る</Button>
      </div>
    </dialog>
    </>}
    <dialog ref={dataDialog} aria-labelledby="fiscal-data-title" onClose={() => setDialogOpen(false)}
      className="max-h-[85vh] w-[calc(100%-2rem)] max-w-4xl overflow-y-auto rounded-3xl border border-mirai-border bg-card p-0 text-mirai-text backdrop:bg-foreground/30">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-mirai-border bg-card p-6">
        <h2 id="fiscal-data-title" className="flex items-center gap-2 text-lg font-bold">
          <ClipboardCheck aria-hidden="true" className="size-5 text-primary-accent" />データと計算条件
        </h2>
        <Button variant="ghost" size="icon" aria-label="計算条件を閉じる" onClick={() => dataDialog.current?.close()}>
          <X aria-hidden="true" />
        </Button>
      </div>
      <div className="space-y-5 p-3 text-sm leading-relaxed sm:p-6">
        <p>結果は入力条件を変えたときの違いを見る目安です。将来の確定予測や国の返済能力の判定には使えません。</p>
        {dialogOpen && result ? <>
          {(pending || error) && <p role="status">以下は直前に計算できた条件です。</p>}
          <MemoExplanations initial={result.initial} step={result.projection.steps[0]} parameters={result.p} policies={result.policies} records={result.records} />
        </> : <p>計算条件の詳細はデータ読み込み後に表示します。</p>}
        <Button variant="outline" onClick={() => dataDialog.current?.close()}>閉じる</Button>
      </div>
    </dialog>
  </div>;
}
