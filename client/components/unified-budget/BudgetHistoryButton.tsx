'use client';

import { ChartNoAxesCombined, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { useDialogFocus } from '@/client/hooks/useDialogFocus';
import { ProjectBudgetHistory } from './ProjectBudgetHistory';

/** 図の選択を保ったまま、スクロール領域の小さなパネルから推移と増減を開く。 */
export function BudgetHistoryButton({ pid, name, year }: { pid: number; name: string; year: number }) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useDialogFocus(dialog, close, open);
  return <>
    <Button variant="secondary" size="xs" aria-haspopup="dialog" onClick={event => {
      // クリックだけではフォーカスが移らないブラウザでも、閉じた後にこのボタンへ戻す。
      event.currentTarget.focus({ preventScroll: true });
      setOpen(true);
    }}
      className="bg-mirai-surface-teal text-primary-accent" title="予算・執行額の推移と増減を見る">
      <ChartNoAxesCombined aria-hidden />年度比較
    </Button>
    {open && createPortal(
      <div data-pan-disabled="true" className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-2 sm:p-4"
        onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) close(); }}>
        <div ref={dialog} role="dialog" aria-modal="true" aria-label={name + 'の年度比較'} tabIndex={-1}
          className="flex max-h-[94dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-mirai-border bg-card text-mirai-text shadow-xl">
          <div className="flex items-center gap-2 border-b border-mirai-border px-3 py-2 sm:px-5 sm:py-3">
            <h2 className="min-w-0 flex-1 break-words text-sm font-bold sm:text-base">{name}</h2>
            <Button variant="ghost" size="icon-sm" aria-label="年度比較を閉じる" onClick={close}><X /></Button>
          </div>
          <div className="min-h-0 overflow-y-auto overscroll-contain px-3 pb-3 sm:px-5 sm:pb-5 sm:pt-2">
            <ProjectBudgetHistory key={pid} pid={pid} size="large" comparisonYear={year} />
          </div>
        </div>
      </div>, document.body)}
  </>;
}
