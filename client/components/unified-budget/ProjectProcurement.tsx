'use client';

/**
 * 事業の詳細に出す「調達ポータルの該当案件」。閉じた状態では見出しと件数だけの 1 行（概算要求と同じアコーディオン）。
 * この事業の RS の契約のうち、法人番号・親府省・税込額（落札価格 × 1.1）が調達ポータルの落札と一致したものに、
 * RS に無い情報（落札決定日・案件名・入札方式・税抜の落札価格・案件番号）を添える。一致が無い事業では何も出さない。
 * 基準は app/lib/procurement.ts の isSameContract。件名が似ているだけの候補は出さない。
 */
import { useId, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ProjectProcurementResponse } from '@/app/lib/procurement';
import { CONTRACT_METHOD_LABELS, isContractMethodCode } from '@/app/lib/contract-method';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import { useCached } from './policy-summary-cache';

const cache = new Map<string, ProjectProcurementResponse | null>();
const extract = (d: unknown) => d as ProjectProcurementResponse;
const MAX_ROWS = 20;

const shortDate = (date: string) => date.replace(/^(\d{4})-(\d{2})-(\d{2})$/, (_, y: string, m: string, d: string) => `${y}/${Number(m)}/${Number(d)}`);
const price = (yen: number) => (yen < 10_000 ? `${yen.toLocaleString('ja-JP', { maximumFractionDigits: 2 })}円` : formatBudgetFromYen(yen));

export function ProjectProcurement({ pid, scaleFont, padding = 'px-3.5 py-2' }: { pid: number; scaleFont: (px: number) => number; padding?: string }) {
  const data = useCached(cache, String(pid), `/api/procurement/project/${pid}`, extract);
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (!data || data.matches.length === 0) return null;
  const metaPx = scaleFont(10);
  const title = '調達ポータルの該当案件';
  const explanation = 'この事業のRSの契約のうち、調達ポータルの落札と同じ契約とみなせたもの（法人番号・府省が同じで、落札価格×1.1がRSの契約金額と1円単位で一致）。落札価格は税抜とみられます';
  const shown = data.matches.slice(0, MAX_ROWS);
  return <section aria-label={title} title={explanation} className={padding} style={{ fontSize: scaleFont(11) }}>
    <Button variant="ghost" size="xs" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(v => !v)} title={`${open ? '該当案件を閉じる' : '該当案件を開く'}。${explanation}`}
      className="h-auto justify-start gap-[5px] rounded-md p-0 font-normal hover:bg-transparent hover:text-mirai-text has-[>svg]:px-0">
      <span className="font-bold text-mirai-text-subtle" style={{ fontSize: scaleFont(11) }}>{title}</span>
      <span className="text-mirai-text-muted" style={{ fontSize: metaPx }}>RSの契約{data.matches.length}件が落札と一致</span>
      {open
        ? <ChevronDown aria-hidden="true" className="shrink-0 text-mirai-text-muted" style={{ width: metaPx, height: metaPx }} />
        : <ChevronRight aria-hidden="true" className="shrink-0 text-mirai-text-muted" style={{ width: metaPx, height: metaPx }} />}
    </Button>
    {open && <div id={listId} className="mt-1.5">
      <ul className="space-y-1.5">
        {shown.map(m => <li key={`${m.sheetYear}|${m.cn}|${m.amount}|${m.awards[0]?.caseNo}`}>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="min-w-0 text-mirai-text-secondary">{m.recipientName}</span>
            <span className="tabular-nums text-mirai-text">{formatBudgetFromYen(m.amount)}</span>
            <span className="text-mirai-text-muted" style={{ fontSize: metaPx }}>
              {m.sheetYear - 1}年度の支出{m.method && isContractMethodCode(m.method) && `・${CONTRACT_METHOD_LABELS[m.method]}`}
            </span>
          </div>
          {m.awards.map(a => <div key={a.caseNo} className="pl-3 text-mirai-text-muted" style={{ fontSize: metaPx }}
            title={`調達案件番号 ${a.caseNo}／落札者 ${a.vendorName}／${a.ministry}`}>
            落札 {shortDate(a.date)}「{a.name}」{a.method}・税抜 {price(a.yen)}
          </div>)}
          {m.awards.length > 1 && <div className="pl-3 text-status-warn-fg" style={{ fontSize: metaPx }}>同じ金額・府省の落札が{m.awards.length}件あり、どれに当たるかは決められません</div>}
        </li>)}
      </ul>
      {data.matches.length > shown.length && <p className="mt-1 text-mirai-text-muted" style={{ fontSize: metaPx }}>ほか{data.matches.length - shown.length}件（新しい年度・金額の大きい順に{shown.length}件を表示）</p>}
      <p className="mt-1 text-mirai-text-muted" style={{ fontSize: metaPx }}>照合したRSの契約{data.checked.toLocaleString()}件のうち。一致しない契約も、調達ポータルに無いとは限りません（複数年契約・単価契約・契約変更などで金額が合わないことがあります）。{data.credit}</p>
    </div>}
  </section>;
}
