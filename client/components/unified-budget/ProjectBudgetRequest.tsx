'use client';

import { useId, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import { comparisonRate, comparisonYen } from '@/client/lib/formatBudgetChange';
import { requestChangeRate } from '@/app/lib/budget-request-kou-filter';
import { Button } from '@/components/ui/button';
import { useProjectBudgetRequest } from '@/client/hooks/useProjectBudgetRequest';
import type { BudgetRequestProjectReport, ProjectRequest } from '@/types/budget-request-links';

const change = (requestYen: number | null, previousYen: number | null): string => {
  if (requestYen === null || previousYen === null) return '';
  if (previousYen === 0) return requestYen === 0 ? '増減なし' : comparisonYen(requestYen, true);
  const rate = requestChangeRate({ requestYen, previousYen });
  return rate === null ? '' : comparisonRate(rate);
};

const exactYen = (value: number | null) => value === null ? '記載なし' : value.toLocaleString('ja-JP') + '円';

function ItemSummary({ data }: { data: BudgetRequestProjectReport }) {
  const title = `${data.requestedFY}年度概算要求`;
  if (data.items.some(item => item.matchedBy === 'moku-unique')) {
    return <p aria-label={title} className="m-0 mt-1 text-xs text-mirai-text-subtle">
      目の名前だけで照合した候補があるため、目全体の合計や前年度比は表示していません。
    </p>;
  }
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
  const missingRows = data.items.some(item => item.missingRequestRows || item.missingPreviousRows);
  const diff = partial || missingRows ? '' : change(request, previous);
  const base = previous === 0 ? '予算0円から' : '予算比';
  return <p aria-label={title} className="m-0 mt-1 text-xs text-mirai-text-subtle">
    <span>{title}（目全体）</span>
    <span className="ml-1.5 tabular-nums text-mirai-text">
      {partial && request !== null && `記載分の小計（${known.length}/${total}件） `}{request === null ? '記載なし' : formatBudgetFromYen(request)}
    </span>
    {diff && <span className="ml-1 text-mirai-text-muted">（{data.requestedFY - 1}年度{base} {diff}）</span>}
    <span className="block text-xs text-mirai-text-subtle">
      {partial && `${exclusions}。`}
      {missingRows ? '金額を確認できない行があるため、記載分のみを表示しています。'
        : !partial && (previous === null ? '前年度予算に記載のない項目があるため比較できません。' : '明細表で一致した予算項目の合計です。')}
      他の事業の分も含む場合があります。
    </span>
  </p>;
}

function requestText(request: ProjectRequest): string {
  if (request.status === 'reported' && request.amountYen !== null) return exactYen(request.amountYen);
  if (request.status === 'blank') return '要求欄が空欄';
  if (request.status === 'no-row') return `${request.fiscalYear}年度の行なし`;
  return '未確認';
}

const coverageNote = {
  'no-line-items': '照合に使える当初予算の目がありません。',
  'no-match': '明細表で対応する目を確認できませんでした。',
  'not-crawled': 'この府省の明細表は未取得です。',
  unavailable: '科目の対応表は未収録です。',
};

/** 事業額は2-1から表示する。科目の照合結果や開閉とは独立。 */
export function ProjectBudgetRequest({ pid, scaleFont, padding = 'px-3.5 py-2', inline = false }: {
  pid: number; scaleFont: (px: number) => number; padding?: string; inline?: boolean;
}) {
  const { data, retry } = useProjectBudgetRequest(String(pid));
  const [openPid, setOpenPid] = useState<number>();
  const open = openPid === pid;
  const listId = useId();
  if (data === undefined) return null;
  if (!data) return <div className={`${padding} text-xs text-mirai-text-subtle`}>
    <span role="alert">概算要求を取得できませんでした。</span>
    <Button variant="ghost" size="xs" onClick={retry}>概算要求を再取得</Button>
  </div>;
  const { requestedFY, projectRequest, sheetYear, rsNextRequestFY, items, unmatched } = data;
  const title = `${requestedFY}年度概算要求`;
  const metaPx = scaleFont(11);
  const Icon = open ? ChevronDown : ChevronRight;
  return <section aria-label={title} className={`min-w-0 max-w-full leading-relaxed ${padding}`} style={{ fontSize: scaleFont(12) }}>
    <p className="m-0 flex flex-wrap items-baseline gap-x-2">
      <span className="font-medium text-mirai-text-subtle">{requestedFY}年度の事業要求額</span>
      <strong className="tabular-nums text-mirai-text">{requestText(projectRequest)}</strong>
      <a href={projectRequest.sourceUrl} target="_blank" rel="noopener noreferrer"
        title={`予算・執行サマリ（2-1）の${projectRequest.fiscalYear}年度行「翌年度要求額」`}
        className="text-primary underline-offset-4 hover:underline hover:text-primary-accent" style={{ fontSize: metaPx }}>
        RS {projectRequest.sheetYear}年版 ↗
      </a>
    </p>
    {data.coverage !== 'linked' ? (
      <p className="m-0 text-mirai-text-muted" style={{ fontSize: metaPx }}>{coverageNote[data.coverage]}</p>
    ) : <>
      {inline && <ItemSummary data={data} />}
      <Button variant="ghost" size="xs" aria-expanded={open} aria-controls={listId} onClick={() => setOpenPid(open ? undefined : pid)}
        className="h-auto max-w-full flex-wrap justify-start gap-x-1 whitespace-normal rounded-md p-0 py-1 text-left font-medium text-primary hover:bg-transparent has-[>svg]:px-0"
        style={{ fontSize: scaleFont(12) }}>
        <Icon aria-hidden="true" className="size-3.5 shrink-0" />
        関連する予算科目と原資料（{items.length}件）
        {unmatched.length > 0 && <span className="font-normal text-mirai-text-muted">ほか{unmatched.length}件は一致なし</span>}
      </Button>
      {open && <div id={listId}>
        <p className="m-0 mb-1 text-mirai-text-subtle">
          各目の金額は、原資料から読み取れた通常要求額の合計です。{(!inline || items.some(item => item.matchedBy === 'moku-unique')) && '他の事業の分も含む場合があります。'}
          {rsNextRequestFY !== requestedFY && `照合元はRS ${sheetYear}年版で、科目別の要求は${rsNextRequestFY}年度分です。`}
        </p>
        <ul className="divide-y divide-mirai-border">
          {items.map(item => {
            const href = item.page ? `${item.url}#page=${item.page}` : item.url;
            const missing = [
              item.missingRequestRows && `要求額${item.missingRequestRows}行`,
              item.missingPreviousRows && `前年度予算${item.missingPreviousRows}行`,
            ].filter(Boolean).join('、');
            const diff = missing ? '' : change(item.requestYen, item.previousYen);
            return <li key={`${item.ministry}|${item.organization}|${item.kou}|${item.moku}`} className="break-words py-1.5">
              <div className="font-medium text-mirai-text">{item.moku}</div>
              <div className="text-mirai-text-subtle" style={{ fontSize: metaPx }}>
                {item.organization || item.ministry}・{item.kou}{item.matchedBy === 'moku-unique' && '（目名のみで照合）'}
              </div>
              <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2 tabular-nums">
                <span>目全体 {exactYen(item.requestYen)}</span>
                <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary-accent underline underline-offset-4" title={item.documentTitle}>
                  原資料{item.page ? `（p.${item.page}）` : ''} ↗
                </a>
              </div>
              <div className="text-mirai-text-subtle tabular-nums" style={{ fontSize: metaPx }}>
                <div>{requestedFY - 1}年度予算 {exactYen(item.previousYen)}{diff && `・${diff}`}</div>
                {missing && <p className="m-0">金額未確認（{missing}）のため比較を省略</p>}
                <div className="mt-1 rounded-md bg-mirai-surface px-2 py-1">
                  <p className="m-0 font-medium">この事業の内訳（RS記載分）</p>
                  <div className="flex flex-wrap justify-between gap-x-1"><span>{rsNextRequestFY}年度要求 </span><span>{exactYen(item.rsNextRequestYen)}</span></div>
                  <div className="flex flex-wrap justify-between gap-x-1"><span>{sheetYear}年度当初 </span><span>{exactYen(item.rsBudgetYen)}</span></div>
                </div>
              </div>
            </li>;
          })}
        </ul>
        {unmatched.length > 0 && <p className="mt-1 text-mirai-text-muted" style={{ fontSize: metaPx }}>
          明細表と一致しない目　{unmatched.map(item => item.moku).join('、')}
        </p>}
      </div>}
    </>}
  </section>;
}
