'use client';

import { useId, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import type { AgentTab, ConnectClient } from '@/app/analyze/content';

function Pills<T extends { label: string }>({ items, index, onPick, label }: { items: readonly T[]; index: number; onPick: (i: number) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {items.map((item, i) => (
        <button
          key={item.label}
          type="button"
          aria-pressed={i === index}
          onClick={() => onPick(i)}
          className={cn(
            'rounded-full border px-4 py-1.5 text-sm font-bold transition-colors',
            i === index ? 'border-mirai-text bg-mirai-text text-white' : 'border-mirai-border bg-white text-mirai-text hover:border-mirai-text',
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

/** カードを開いたときの末尾に置く留保（小さい注記） */
function Caveat({ children }: { children: string }) {
  return <p className="text-xs leading-[1.8] text-mirai-text-muted">{children}</p>;
}

function CodeBlock({ children }: { children: string }) {
  return (
    <pre className="overflow-x-auto rounded-xl bg-mirai-text p-4 font-mono text-[13px] leading-relaxed whitespace-pre text-white">
      <code>{children}</code>
    </pre>
  );
}

/** 2 枚のカードの共通の形。説明の下のボタンで中身を開閉する */
function Card({ tag, tagClass, title, body, openLabel, children }: { tag: string; tagClass: string; title: string; body: string; openLabel: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <article className="flex min-w-0 flex-[1_1_480px] flex-col gap-3.5 rounded-[20px] border border-[#d2d2d2] bg-card p-6 sm:p-[26px]">
      <span className={cn('self-start rounded-full px-3 py-1 text-xs font-bold', tagClass)}>{tag}</span>
      <h3 className="text-xl/normal font-bold tracking-normal">{title}</h3>
      <p className="text-sm leading-[1.9] text-[#404040]">{body}</p>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(v => !v)}
        className="self-start rounded-full border border-mirai-text px-4 py-2 text-sm font-bold transition-colors hover:bg-mirai-surface"
      >
        {open ? '閉じる' : openLabel}
      </button>
      {open && (
        <div id={panelId} className="flex flex-col gap-3.5 border-t border-[#eee] pt-4">
          {children}
        </div>
      )}
    </article>
  );
}

export function McpCard({ clients, skillHref, caveat }: { clients: readonly ConnectClient[]; skillHref: string; caveat: string }) {
  const [index, setIndex] = useState(0);
  const client = clients[index];
  return (
    <Card
      tag="何度も使う人向け"
      tagClass="bg-mirai-surface-teal text-[#0b5f52]"
      title="AIツールに「MCP」と「スキル」を導入する"
      body="一度設定すれば、毎回URLを貼らなくても、いつものAIとの会話の中ですぐに分析を始められます。金額の単位や年度の数え方など、データの読み方をまとめたスキルをAIが毎回参照するので、分析の結果が安定します。"
      openLabel="設定のしかたを見る"
    >
      <Pills items={clients} index={index} onPick={setIndex} label="AIの種類" />
      <ol className="list-decimal space-y-1 pl-5 text-sm leading-[1.95]">
        {client.steps.map(step => <li key={step}>{step}</li>)}
      </ol>
      <CodeBlock>{client.code}</CodeBlock>
      <a href={skillHref} download className="self-start text-[13px] font-bold text-primary-accent underline underline-offset-4 hover:opacity-80">
        分析スキル（rs-vis-data）をダウンロード →
      </a>
      <Caveat>{caveat}</Caveat>
    </Card>
  );
}

export function AgentCard({ tabs, note, caveat }: { tabs: readonly AgentTab[]; note: string; caveat: string }) {
  const [index, setIndex] = useState(0);
  return (
    <Card
      tag="本格的に分析したい人向け"
      tagClass="bg-[#f7e8db] text-[#805f34]"
      title="コーディングエージェントで、手元で分析する"
      body="Claude CodeやCodexなどで、データを丸ごと自分のパソコンに置いて分析します。AIがスクリプトを書いて全事業を集計できるので、統計的な分析も、切り口を変えながら何十回でも試せます。"
      openLabel="始め方を見る"
    >
      <Pills items={tabs} index={index} onPick={setIndex} label="やり方" />
      <CodeBlock>{tabs[index].code}</CodeBlock>
      <p className="text-[13px] leading-[1.8] text-mirai-text-muted">{note}</p>
      <Caveat>{caveat}</Caveat>
    </Card>
  );
}
