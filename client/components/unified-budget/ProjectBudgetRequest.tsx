'use client';

/**
 * 事業の詳細に出す「2027年度概算要求（原資料）」。閉じた状態では見出しと件数だけの 1 行（みんなの意見と同じアコーディオン）。
 * 原資料が未取得の府省や、一致する行が無い事業では何も出さない（行が無いことは要求が無いことを意味しないので、注記より非表示を選ぶ）。
 * 開くと、事業が使う歳出予算項目（項・目）ごとに、歳出概算要求額明細表に記載された 目 全体の要求額と前年度額を並べ、
 * 原資料の PDF（ページ指定）へリンクする。目 は複数の事業で共有されるため、事業への按分はしない。
 * 対応づけは scripts/generate-budget-request-links.ts（RS 2-2 と明細表の 項・目 の名前で突き合わせ）。
 */
import { useId, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import { comparisonRate, comparisonYen } from '@/client/lib/formatBudgetChange';
import { requestChangeRate } from '@/app/lib/budget-request-kou-filter';
import { Button } from '@/components/ui/button';
import type { BudgetRequestProjectLinks } from '@/types/budget-request-links';
import { useCached } from './policy-summary-cache';

type Payload = BudgetRequestProjectLinks & { requestedFY: number; sheetYear: number };
const cache = new Map<string, Payload | null>();
const extract = (d: unknown) => d as Payload;

const change = (requestYen: number | null, previousYen: number | null): string => {
  if (requestYen === null || previousYen === null) return '';
  if (previousYen === 0) return requestYen === 0 ? '増減なし' : comparisonYen(requestYen, true);
  const rate = requestChangeRate({ requestYen, previousYen });
  return rate === null ? '' : comparisonRate(rate);
};

const amount = (value: number | null) => value === null ? '記載なし' : formatBudgetFromYen(value);

/**
 * @param inline 開閉をやめて 1 行にまとめる（評価一覧の詳細）。目ごとの内訳はツールチップに出す。サイドパネルは既定のアコーディオン
 */
export function ProjectBudgetRequest({ pid, scaleFont, padding = 'px-3.5 py-2', inline = false }: { pid: number; scaleFont: (px: number) => number; padding?: string; inline?: boolean }) {
  const data = useCached(cache, String(pid), `/api/budget-request-links/${pid}`, extract);
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (!data || data.coverage !== 'linked' || !data.items.length) return null;
  const title = `${data.requestedFY}年度概算要求`;
  const metaPx = scaleFont(10);
  const common = padding;
  const summary = `歳出予算項目${data.items.length}件が明細表と一致${data.unmatched.length ? `・${data.unmatched.length}件は一致なし` : ''}`;
  const explanation = `事業が使う歳出予算項目（目）ごとの、歳出概算要求額明細表に記載された 目 全体の${data.requestedFY}年度要求額。目は他の事業と共有されることがあり、この事業だけの額ではありません`;
  if (inline) {
    // 未記載・未対応の目は小計から外す。前年度と対象範囲が一致するときだけ比較する。
    const known = data.items.map(item => item.requestYen).filter(v => v !== null);
    const total = data.items.length + data.unmatched.length;
    const partial = known.length < total;
    const request = known.length ? known.reduce((a, v) => a + v, 0) : null;
    const previousAmounts = data.items.map(item => item.previousYen);
    const previous = previousAmounts.every(v => v !== null) ? previousAmounts.reduce((a, v) => a + v, 0) : null;
    const exclusions = [
      known.length < data.items.length && `要求額の記載なし${data.items.length - known.length}件`,
      data.unmatched.length > 0 && `明細表と一致しない項目${data.unmatched.length}件`,
    ].filter(Boolean).join('、');
    const first = data.items[0];
    const href = first.page ? `${first.url}#page=${first.page}` : first.url;
    const breakdown = data.items.map(item => `・${item.moku}（${item.kou}） ${amount(item.requestYen)}（前年度 ${amount(item.previousYen)}）`).join('\n');
    const diff = partial ? '' : change(request, previous);
    const base = previous === 0 ? '予算0円から' : '予算比';
    return <p aria-label={title} className={`m-0 ${common}`} style={{ fontSize: scaleFont(11) }}
      title={`${data.requestedFY}年度概算要求。${explanation}\n${breakdown}${data.unmatched.length ? `\n明細表に対応する行が無い目　${data.unmatched.map(item => item.moku).join('、')}` : ''}`}>
      <span className="font-bold text-mirai-text-subtle">{title}（目全体）</span>
      <span className="ml-1.5 tabular-nums text-mirai-text">
        {partial && request !== null && `記載分の小計（${known.length}/${total}件） `}{amount(request)}
      </span>
      {diff && <span className="ml-1 text-mirai-text-muted">（{data.requestedFY - 1}年度{base} {diff}）</span>}
      <a href={href} target="_blank" rel="noopener noreferrer" className="ml-1.5 text-primary underline-offset-4 hover:underline hover:text-primary-accent" title={first.documentTitle}>原資料 ↗</a>
      <span className="block text-xs text-mirai-text-subtle">
        {partial ? `${exclusions}。`
          : previous === null ? '前年度予算に記載のない項目があるため比較できません。' : '明細表で一致した予算項目の合計です。'}
        他の事業の分も含む場合があります。
      </span>
    </p>;
  }
  return <section aria-label={title} title={explanation} className={common} style={{ fontSize: scaleFont(11) }}>
    <Button variant="ghost" size="xs" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(v => !v)} title={`${open ? '概算要求の内訳を閉じる' : '概算要求の内訳を開く'}。${explanation}`}
      className="h-auto max-w-full flex-wrap justify-start gap-x-[5px] gap-y-0.5 whitespace-normal rounded-md p-0 text-left font-normal hover:bg-transparent hover:text-mirai-text has-[>svg]:px-0">
      <span className="font-bold text-mirai-text-subtle" style={{ fontSize: scaleFont(11) }}>{title}</span>
      <span className="text-mirai-text-muted" style={{ fontSize: metaPx }}>{summary}</span>
      {open
        ? <ChevronDown aria-hidden="true" className="shrink-0 text-mirai-text-muted" style={{ width: metaPx, height: metaPx }} />
        : <ChevronRight aria-hidden="true" className="shrink-0 text-mirai-text-muted" style={{ width: metaPx, height: metaPx }} />}
    </Button>
    {open && <div id={listId} className="mt-1.5">
      <p className="mb-1 text-mirai-text-subtle">各金額は「目」全体の額です。他の事業の分も含む場合があります。</p>
      <ul className="space-y-0.5">
        {data.items.map(item => {
          const href = item.page ? `${item.url}#page=${item.page}` : item.url;
          const diff = change(item.requestYen, item.previousYen);
          return <li key={`${item.organization}|${item.kou}|${item.moku}`} className="flex flex-wrap items-baseline gap-x-2">
            <span className="min-w-0 text-mirai-text-secondary" title={`${item.ministry}／${item.organization}／項「${item.kou}」／目「${item.moku}」。この事業の${data.sheetYear}年度当初予算 ${formatBudgetFromYen(item.rsBudgetYen)}、${data.sheetYear + 1}年度要求 ${formatBudgetFromYen(item.rsNextRequestYen)}（RS記載）`}>
              {item.moku}<span className="ml-1 text-mirai-text-muted">（{item.kou}）</span>
            </span>
            <span className="tabular-nums text-mirai-text">{amount(item.requestYen)}</span>
            <span className="tabular-nums text-mirai-text-muted">{data.requestedFY - 1}年度予算 {amount(item.previousYen)}{diff && `・${diff}`}</span>
            <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-4 hover:text-primary-accent" title={item.documentTitle}>原資料{item.page ? `（p.${item.page}）` : ''} ↗</a>
          </li>;
        })}
      </ul>
      {data.unmatched.length > 0 && <p className="mt-1 text-mirai-text-muted" style={{ fontSize: metaPx }}>対応する行が見つからない歳出予算項目: {data.unmatched.map(item => item.moku).join('、')}</p>}
    </div>}
  </section>;
}
