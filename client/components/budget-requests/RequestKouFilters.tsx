'use client';

/** 概算要求の項一覧の絞り込み（左の欄）。見た目は /mof-kou の FilterSidebar に揃える */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { MultiSelectCombo } from '@/client/components/mof-kou/MultiSelectCombo';
import { RegexTextFilter } from '@/client/components/mof-kou/RegexTextFilter';
import { REQUEST_KOU_CHANGE_LABELS, type RequestKouChange, type RequestKouFilterState } from '@/app/lib/budget-request-kou-filter';

export interface RequestKouFilterOptions {
  ministries: string[];
  accounts: string[];
  organizations: string[];
  changeCounts: Record<RequestKouChange, number>;
  rsCount: number;
  transferCount: number;
}

export function RequestKouFilters({ state, options, activeCount, onChange, onReset }: {
  state: RequestKouFilterState;
  options: RequestKouFilterOptions;
  activeCount: number;
  onChange: <K extends keyof RequestKouFilterState>(key: K, value: RequestKouFilterState[K]) => void;
  onReset: () => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const combo = (key: string) => ({ open: open === key, onOpenChange: (next: boolean) => setOpen(next ? key : null) });
  return (
    <div className="space-y-4 text-xs">
      <div className="flex items-center justify-between">
        <h2 className="font-bold text-mirai-text">絞り込み</h2>
        <Button variant="ghost" size="xs" onClick={onReset} disabled={!activeCount} className="text-mirai-text-muted">解除</Button>
      </div>
      <div className="space-y-2">
        <div className="space-y-1">
          <span className="font-medium text-mirai-text-subtle">府省</span>
          <MultiSelectCombo label="府省" options={options.ministries} selected={state.ministry} onChange={value => onChange('ministry', value)} {...combo('ministry')} />
        </div>
        <div className="space-y-1">
          <span className="font-medium text-mirai-text-subtle">会計</span>
          <MultiSelectCombo label="会計" options={options.accounts} selected={state.account} onChange={value => onChange('account', value)} {...combo('account')} />
        </div>
        <div className="space-y-1">
          <span className="font-medium text-mirai-text-subtle">組織／勘定</span>
          <MultiSelectCombo label="組織／勘定" options={options.organizations} selected={state.organization} onChange={value => onChange('organization', value)} disabled={!options.organizations.length} {...combo('organization')} />
        </div>
      </div>
      <RegexTextFilter label="項名・組織名" value={state.query} onChange={value => onChange('query', value)} useRegex={state.regex} onToggleRegex={value => onChange('regex', value)} />
      <fieldset className="space-y-1">
        <legend className="mb-1 font-medium text-mirai-text-subtle">前年度予算からの増減</legend>
        {(Object.keys(REQUEST_KOU_CHANGE_LABELS) as RequestKouChange[]).map(key => (
          <label key={key} className="flex cursor-pointer items-center justify-between gap-2 rounded px-1 py-0.5 hover:bg-mirai-surface">
            <span className="flex items-center gap-1.5">
              <input type="radio" name="request-kou-change" className="accent-primary" checked={state.change === key} onChange={() => onChange('change', key)} />
              {REQUEST_KOU_CHANGE_LABELS[key]}
            </span>
            {key !== 'any' && <span className="tabular-nums text-mirai-text-muted">{options.changeCounts[key].toLocaleString()}</span>}
          </label>
        ))}
      </fieldset>
      <fieldset className="space-y-1">
        <legend className="mb-1 font-medium text-mirai-text-subtle">その他</legend>
        <label className="flex cursor-pointer items-center justify-between gap-2 rounded px-1 py-0.5 hover:bg-mirai-surface">
          <span className="flex items-center gap-1.5"><input type="checkbox" className="accent-primary" checked={state.rsOnly} onChange={event => onChange('rsOnly', event.target.checked)} />RS事業と対応がある項だけ</span>
          <span className="tabular-nums text-mirai-text-muted">{options.rsCount.toLocaleString()}</span>
        </label>
        <label className="flex cursor-pointer items-center justify-between gap-2 rounded px-1 py-0.5 hover:bg-mirai-surface" title="他の会計への繰入は、繰入先の会計でも支出として載るため二重計上になります">
          <span className="flex items-center gap-1.5"><input type="checkbox" className="accent-primary" checked={state.excludeTransfer} onChange={event => onChange('excludeTransfer', event.target.checked)} />会計間の繰入を除く</span>
          <span className="tabular-nums text-mirai-text-muted">{options.transferCount.toLocaleString()}</span>
        </label>
      </fieldset>
    </div>
  );
}
