import type { AmountRevision } from '@/app/lib/quality-amounts';

function yen(value: number | null) {
  return value === null ? '記載なし' : `${value.toLocaleString('ja-JP')}円`;
}

/** 丸めた表示額が同じでも差が分かるよう、原票と同じ円単位で示す。 */
export function AmountRevisionNotice({ revision }: { revision: AmountRevision }) {
  const { fiscalYear, original, comparison } = revision;
  const title = `${fiscalYear}年度は公表版によって記載が異なります`;
  return <aside aria-label={title} className="mt-2 rounded-lg border border-mirai-border bg-card p-2.5 text-xs leading-relaxed text-mirai-text-secondary">
    <p className="m-0 font-bold text-mirai-text">{title}</p>
    <div className="mt-1.5 grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-x-5 gap-y-2 tabular-nums">
      {[original, comparison].map(row => {
        const rate = row.budget != null && row.budget > 0 && row.execution != null && row.execution > 0
          ? (row.execution / row.budget * 100).toLocaleString('ja-JP', { maximumFractionDigits: 2 }) + '%' : '判定不能';
        return <div key={row.sheetYear} className="min-w-0">
          <a className="font-bold text-primary-accent underline underline-offset-2" target="_blank" rel="noopener noreferrer"
            href={`https://rssystem.go.jp/download-csv/${row.sheetYear}`}>
            {row.sheetYear}年版{row === original ? '（当時）' : ''} ↗
          </a>
          <dl className="m-0 mt-1 [&_dd]:m-0 [&_dd]:break-words [&_dd]:text-right [&>div]:flex [&>div]:flex-wrap [&>div]:justify-between [&>div]:gap-x-1">
            <div><dt>予算現額</dt><dd>{yen(row.budget)}</dd></div>
            <div><dt>執行額</dt><dd>{yen(row.execution)}</dd></div>
            <div><dt>執行率</dt><dd>{rate}</dd></div>
          </dl>
        </div>;
      })}
    </div>
    <p className="m-0 mt-1.5 text-mirai-text-subtle">評価は{original.sheetYear}年版に基づきます。執行率は各版の予算現額と執行額から計算しています。</p>
  </aside>;
}
