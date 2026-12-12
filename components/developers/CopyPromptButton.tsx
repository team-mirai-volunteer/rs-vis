'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

/** 依頼文をコピーするボタン。文の枠の中（左下）に置く */
export function CopyPromptButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // クリップボードが使えない環境では何もしない（文は選択してコピーできる）
    }
  }

  return (
    <button
      type="button"
      onClick={copy}
      data-testid="copy-prompt"
      className="absolute bottom-3 left-3 inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#b1b1b1] bg-white px-4 text-[13px] font-bold text-mirai-text transition-colors hover:border-mirai-text"
    >
      {copied ? <Check className="size-[18px]" aria-hidden="true" /> : <Copy className="size-[18px]" aria-hidden="true" />}
      <span aria-live="polite">{copied ? 'コピーしました' : 'この文をコピー'}</span>
    </button>
  );
}
