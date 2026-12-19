import { encodeSharedScenario } from '@/client/lib/fiscal-space-share';
import { useEffect, useRef, useState } from 'react';
import type { FiscalForm } from '@/client/lib/fiscal-space-form';
import { FISCAL_MODEL_VERSION, type ScenarioRestore } from '@/client/lib/fiscal-space-url';
import { Button } from '@/components/ui/button';
import { fiscalModeUrl, type FiscalMode } from '@/client/lib/fiscal-space-display';

export function ScenarioVersion({ form }: { form: FiscalForm }) {
  const [calculatedOn, setCalculatedOn] = useState('');
  useEffect(() => {
    setCalculatedOn(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date()));
  }, [form]);
  return <span data-testid="model-version">モデル {FISCAL_MODEL_VERSION}{calculatedOn && `・計算日 ${calculatedOn}`}</span>;
}

export function ShareScenario({ form, mode, ready, onPreset, onOptimizationSettings, sharedForm, onShared, restore }: {
  mode: FiscalMode; ready: boolean;
  form: FiscalForm; onPreset: (amounts: FiscalForm['amounts']) => void; onOptimizationSettings: () => void;
  sharedForm: FiscalForm | null; onShared: (form: FiscalForm) => void; restore?: ScenarioRestore | null;
}) {
  const [link, setLink] = useState('');
  const [notice, setNotice] = useState('');
  const [undo, setUndo] = useState<{ previous: FiscalForm['amounts']; applied: FiscalForm['amounts'] }>();
  const hasAmount = Object.values(form.amounts).some(value => value > 0);
  const isExample = Object.entries(form.amounts).every(([id, value]) => value === (id === 'social-insurance' ? 15 : 0));
  const changed = ready && sharedForm && sharedForm !== form && JSON.stringify(sharedForm) !== JSON.stringify(form);
  const replace = () => {
    const applied = { ...Object.fromEntries(Object.keys(form.amounts).map(id => [id, 0])), 'social-insurance': 15 };
    setUndo({ previous: form.amounts, applied });
    onPreset(applied);
  };
  useEffect(() => {
    setLink(''); setNotice('');
  }, [form, mode]);
  const latest = useRef({ form, mode, ready });
  latest.current = { form, mode, ready };
  const current = () => latest.current.ready && latest.current.form === form && latest.current.mode === mode;
  const share = async () => {
    try {
      const hash = await encodeSharedScenario(form);
      if (!current()) return;
      const url = fiscalModeUrl(new URL(window.location.href), mode);
      url.hash = hash;
      window.history.replaceState(null, '', url);
      onShared(form);
      setLink(url.href);
      let message = '条件付きURLをコピーしました。';
      try { await navigator.clipboard.writeText(url.href); }
      catch { message = '下のURLをコピーしてください。'; }
      if (current()) setNotice(message);
    } catch { if (current()) setNotice('共有できない入力があります。入力範囲を確認してください。'); }
  };
  const migrated = restore && (restore.sourceVersion !== FISCAL_MODEL_VERSION || restore.filled.length > 0 || restore.clipped.length > 0);
  return <section className="space-y-2 text-sm" aria-label={mode === 'simple' ? '条件の共有' : '条件の共有と配分例'}>
    <div className={mode === 'simple' ? 'flex flex-wrap items-center gap-3' : 'grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1.5 sm:flex sm:flex-wrap sm:gap-3'}>
      <Button variant="outline" size="sm" disabled={!ready} onClick={share} className={mode === 'detail' ? 'max-sm:h-11 max-sm:px-1.5' : ''}>
        {mode === 'detail' ? <><span className="max-sm:sr-only">この条件のURLをコピー</span><span aria-hidden="true" className="sm:hidden">共有</span></> : 'この条件のURLをコピー'}
      </Button>
      {mode === 'detail' && <>
        {undo?.applied === form.amounts
          ? <Button variant="outline" size="sm" className="max-sm:h-11 max-sm:px-1 max-sm:text-xs" disabled={!ready} onClick={() => {
            onPreset(undo.previous); setUndo(undefined);
          }}>元の配分に戻す</Button>
          : <Button variant="outline" size="sm" className="h-auto min-w-0 max-w-full flex-wrap gap-x-2 gap-y-0.5 whitespace-normal py-2 leading-snug max-sm:min-h-11 max-sm:rounded-2xl max-sm:px-1 max-sm:py-1 max-sm:text-xs"
            disabled={!ready || isExample} onClick={replace}>
            {hasAmount ? <><span>配分例に置き換える</span><span className="text-xs">社会保険料の軽減のみ <span className="whitespace-nowrap">年15兆円</span></span></>
              : <span className="text-balance">例：社会保険料の軽減だけで<span className="whitespace-nowrap">15兆円</span></span>}
          </Button>}
        <Button variant="outline" size="sm" aria-haspopup="dialog" className="max-sm:h-11 max-sm:px-1.5" onClick={onOptimizationSettings}>
          <span className="max-sm:sr-only">価値の重み・自動最適化</span><span aria-hidden="true" className="sm:hidden">最適化</span>
        </Button>
      </>}
      {mode === 'simple' && <ScenarioVersion form={form} />}
    </div>
    {migrated && <p role="status" data-testid="restore-notice" className="rounded-lg bg-mirai-surface-warm p-2 text-xs">
      共有時のモデル版 {restore.sourceVersion} → 現行 {FISCAL_MODEL_VERSION} で再計算しています。送信者が見た数値と一致しない場合があります。
      {restore.filled.length > 0 && ` 現行の既定値で補完した条件：${restore.filled.join('、')}。`}
      {restore.clipped.length > 0 && ` 入力範囲へ調整した条件：${restore.clipped.join('、')}。`}
    </p>}
    {changed && <p role="status" className="rounded-lg bg-mirai-surface-warm px-2 py-1 text-xs leading-relaxed">条件が変わりました。表示中の条件を共有するには、URLを再コピーしてください。</p>}
    {notice && <p role="status">{notice}</p>}
    {link && <input aria-label="共有URL" className="w-full rounded border p-2" readOnly value={link} onFocus={e => e.target.select()} />}
  </section>;
}
