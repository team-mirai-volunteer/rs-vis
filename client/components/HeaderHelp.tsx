'use client';

/**
 * ヘッダーの「説明」ボタンと、その下に浮かせて出す説明パネル。サンキー図・バブルチャート・評価一覧・委託構造で共通。
 * 広い画面はボタンの右端に揃える。狭い画面ではヘッダーの横スクロールで切れないよう画面内に固定する。
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { isImeKey } from '@/client/lib/ime';

export function HeaderHelp({ id, label, children }: {
  id: string;
  /** パネルの読み上げ名（例: 「この図の説明」） */
  label: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) panel.current?.focus({ preventScroll: true });
  }, [open]);
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  return <div className="relative shrink-0">
    <Button ref={trigger} aria-haspopup="dialog" variant="outline" size="sm" onClick={() => setOpen(v => !v)} aria-expanded={open} aria-controls={id}
      className="h-9 shrink-0 border-mirai-border px-2.5 text-xs font-medium text-mirai-text-subtle hover:text-mirai-text">説明</Button>
    {open && <>
      <div className="fixed inset-0 z-[230]" onClick={close} aria-hidden="true" />
      <div ref={panel} tabIndex={-1} id={id} role="dialog" aria-label={label} onKeyDown={e => { if (e.key === 'Escape' && !isImeKey(e.nativeEvent)) { e.stopPropagation(); close(); } }}
        className="z-[240] max-lg:fixed max-lg:inset-x-[12px] max-lg:top-[var(--app-header-h)] max-lg:mx-auto lg:absolute lg:right-0 lg:top-full lg:mt-2 max-h-[calc(100dvh-var(--app-header-h)-24px)] w-[26rem] max-w-[calc(100vw-24px)] overflow-y-auto overscroll-contain rounded-xl border border-mirai-border bg-card p-3.5 text-xs leading-relaxed shadow-soft">
        {children}
      </div>
    </>}
  </div>;
}
