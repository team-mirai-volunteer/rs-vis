'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ConnectClient } from '@/app/developers/content';

/** 「お使いの AI につなぐ」のタブ。クライアントごとの手順と、コピーできる設定値を出す */
export function ConnectTabs({ clients }: { clients: readonly ConnectClient[] }) {
  const [index, setIndex] = useState(0);
  const [copied, setCopied] = useState(false);
  const client = clients[index];

  async function copy() {
    try {
      await navigator.clipboard.writeText(client.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // クリップボードが使えない環境では何もしない（コードは選択してコピーできる）
    }
  }

  return (
    <div className="rounded-2xl border border-mirai-border bg-card p-4 shadow-xs sm:p-6">
      <div role="tablist" aria-label="つなぐ AI を選ぶ" className="flex flex-wrap gap-2">
        {clients.map((c, i) => (
          <button
            key={c.label}
            type="button"
            role="tab"
            aria-selected={i === index}
            onClick={() => {
              setIndex(i);
              setCopied(false);
            }}
            className={cn(
              'rounded-full border px-4 py-1.5 text-sm font-bold transition-colors',
              i === index ? 'border-black bg-black text-white' : 'border-mirai-border bg-white text-mirai-text hover:border-black',
            )}
          >
            {c.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" className="mt-5 grid gap-5 lg:grid-cols-2">
        <div>
          <ol className="list-decimal space-y-2 pl-5 text-[15px] leading-relaxed">
            {client.steps.map(step => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          {client.note && <p className="mt-3 text-xs text-mirai-text-muted">{client.note}</p>}
        </div>
        <div className="relative min-w-0">
          <pre className="overflow-x-auto rounded-xl bg-[#111312] p-4 pr-24 text-[13px] leading-relaxed text-white">
            <code>{client.code}</code>
          </pre>
          <button
            type="button"
            onClick={copy}
            className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 text-xs font-bold text-white hover:bg-white/25"
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            {copied ? 'コピーしました' : 'コピー'}
          </button>
        </div>
      </div>
    </div>
  );
}
