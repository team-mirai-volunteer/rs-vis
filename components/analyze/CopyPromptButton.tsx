'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

/**
 * 依頼文をコピーするボタン（「〇〇で試す」を使わない人向けの予備）。
 * 結果は onResult で返し、失敗時の案内（文を選択してコピー）は呼び出し側が出す。
 */
export function CopyPromptButton({ text, disabled, onResult }: { text: string; disabled: boolean; onResult?: (ok: boolean) => void }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      onResult?.(true);
    } catch {
      onResult?.(false);
    }
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => void copy()}
      data-testid="copy-prompt"
      className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border border-[#b1b1b1] bg-white px-4 text-[13px] font-bold text-mirai-text transition-colors hover:border-mirai-text disabled:cursor-wait disabled:opacity-60"
    >
      {copied ? <Check className="size-[18px]" aria-hidden="true" /> : <Copy className="size-[18px]" aria-hidden="true" />}
      <span aria-live="polite">{copied ? 'コピーしました' : 'この文をコピー'}</span>
    </button>
  );
}
