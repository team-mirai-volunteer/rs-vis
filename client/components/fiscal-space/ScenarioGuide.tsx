import { memo, useMemo } from 'react';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ScenarioVersion } from './ShareScenario';
import { defaults, type FiscalForm } from '@/client/lib/fiscal-space-form';
import { amountInputId, changedConditions, fiscalChoices } from '@/client/lib/fiscal-space-guide';

export const ScenarioGuide = memo(function ScenarioGuide({ form, selected, onSelect, onEdit, onResults }: {
  selected: string;
  onSelect: (id: string) => void;
  form: FiscalForm;
  onEdit: (inputId: string) => void;
  onResults?: () => void;
}) {
  const base = useMemo(() => defaults(form.dataset), [form.dataset]);
  const changes = useMemo(() => changedConditions(form, base), [form, base]);
  return <section aria-label="試算の手順" className="rounded-2xl bg-mirai-gradient px-3 sm:px-5 sm:py-2">
    <div className="flex min-h-8 items-center gap-3 sm:mb-1">
      <p className="text-sm font-bold">財政余力</p>
      <h1 className="text-lg font-bold tracking-normal max-lg:sr-only xl:text-xl">次の1兆円で、何が最初に足りなくなる？</h1>
      <Button size="sm" variant="link" disabled={!onResults} onClick={onResults}
        className="ml-auto h-10 px-1 text-xs text-mirai-text sm:text-sm">結果と前提を見る<ArrowRight aria-hidden="true" /></Button>
    </div>
    <div className="grid grid-cols-1 items-start gap-x-5 lg:grid-cols-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2 [container-type:inline-size]">
        <label htmlFor="fiscal-policy-choice" className="shrink-0 text-sm font-bold [@container(max-width:28rem)]:sr-only">政策を選ぶ</label>
        <div className="relative min-w-0 flex-[1_1_10.5rem]">
          <select id="fiscal-policy-choice" className="h-11 w-full appearance-none rounded-xl border border-mirai-border bg-card pl-2 pr-7 text-base"
            value={selected} onChange={event => onSelect(event.target.value)}>
            {fiscalChoices.map(({ policy, name }) => <option key={policy.id} value={policy.id}>{name}</option>)}
          </select>
          <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2 top-3 size-5" />
        </div>
        <Button className="h-11 px-3 [@container(max-width:17rem)]:grow" onClick={() => onEdit(amountInputId(selected))}>
          金額を入力<span className="[@container(max-width:28rem)]:sr-only">（兆円／年）</span><ArrowRight className="[@container(max-width:28rem)]:hidden" aria-hidden="true" />
        </Button>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-xs leading-relaxed sm:text-sm lg:text-right">
          <span className="font-bold">試算条件</span>　{form.dataset === 'latest' ? <>最新<span className="max-[380px]:sr-only">データ</span></> : '2024年基準'}・{form.horizon}年
          <span className="ml-2 inline-block rounded-md bg-card px-2 py-1 text-xs font-bold">
            <span className="max-[380px]:sr-only">年額以外{changes.length ? 'の' : 'は'}</span>{changes.length ? `変更あり（${changes.length}）` : '初期設定'}
          </span>
        </summary>
        <div className="space-y-2 rounded-xl bg-card p-3">
          <p className="text-xs leading-relaxed">減税や支出の増加で、物価・人手・電力・生産能力のどれが先に限界に達するかを試算します。「1」で年1兆円です。ほかの政策の額と合算して自動で再計算します。</p>
          {changes.length > 0 && <>
            <p className="font-bold">初期設定から変更した条件</p>
            <ul className="flex flex-wrap gap-2" aria-label="変更した条件">
              {changes.map(change => <li key={change} className="rounded-lg bg-mirai-surface-teal px-2 py-1">{change}</li>)}
            </ul>
          </>}
          <p className="text-xs leading-relaxed">選んだ基準データの初期設定と比較しています。公表モデルの期間は最大5年で、15年評価ではその先を仮定で延長します。</p>
          <p className="text-xs text-mirai-text-subtle"><ScenarioVersion form={form} /></p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => onEdit('fiscal-limits')}>物価や失業率の設定へ</Button>
            <Button variant="outline" size="sm" onClick={() => onEdit('fiscal-advanced')}>詳細な条件を開く</Button>
          </div>
        </div>
      </details>
    </div>
  </section>;
});
