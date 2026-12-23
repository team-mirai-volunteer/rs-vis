import { GENERAL_REQUEST, REQUEST_INCLUDED, REQUEST_OFFICES, REQUEST_OVERVIEW_PDF, REQUEST_PARTS,
  SPECIAL_ACCOUNT_INDEX, requestAmount, type RequestLine } from '@/app/lib/unified-budget/request-2027';
import { SPECIAL_ACCOUNTS, specialAmount } from '@/app/lib/unified-budget/special-request-2027';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';

const link = 'text-primary-accent underline underline-offset-2';

function GeneralFigures({ row }: { row: RequestLine }) {
  return (
    <section className="space-y-1">
      <h3 className="font-bold text-mirai-text">
        {row === GENERAL_REQUEST ? '一般会計の公表額' : `一般会計分（${row.label}）`}
      </h3>
      <dl className="grid grid-cols-[1fr_auto] gap-x-2 tabular-nums">
        {REQUEST_PARTS.map(({ id, label }) => <div key={id} className="contents">
          <dt>{label}</dt><dd className="text-right">{requestAmount(row[id])}</dd>
        </div>)}
        <dt className="font-medium">合計</dt><dd className="text-right font-medium">{requestAmount(row.total)}</dd>
        <dt>前年度当初予算</dt><dd className="text-right">{requestAmount(row.initial)}</dd>
        <dt>前年度当初比</dt><dd className="text-right">{row.change > 0 ? '+' : ''}{requestAmount(row.change)}</dd>
        {REQUEST_INCLUDED[row.id]?.map(r => <div key={r.id} className="contents">
          <dt>うち {r.label}</dt><dd className="text-right">{requestAmount(r.total)}</dd>
        </div>)}
      </dl>
      <details className="text-mirai-text-subtle">
        <summary className="cursor-pointer">2025年度補正と2026年度当初の合計と比較</summary>
        <p>比較額 {requestAmount(row.combined)}　差額 {row.total > row.combined ? '+' : ''}{requestAmount(row.total - row.combined)}</p>
      </details>
    </section>
  );
}

/** 通常の詳細パネルで、選択した会計・所管の公表額と出典を参照する。 */
export function RequestFacts({ id }: { id: string }) {
  const special = SPECIAL_ACCOUNTS.find(a => 'acct-sp-' + a.label === id);
  if (special) return (
    <div className="mb-2 space-y-1.5 text-xs leading-relaxed text-mirai-text-secondary">
      <h3 className="font-bold text-mirai-text">{special.unit}別の概算要求額</h3>
      <dl className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-1 tabular-nums">
        {special.rows.map((r, i) => <div key={i} className="contents">
          <dt><a className={link} href={r.source} target="_blank" rel="noopener noreferrer">{r.label}</a></dt>
          <dd className="text-right" title={r.total.toLocaleString('ja-JP') + '円'}>{formatBudgetFromYen(r.total)}</dd>
        </div>)}
        <dt>前年度当初予算</dt><dd className="text-right">{specialAmount(special.initial)}</dd>
        <dt>前年度当初比</dt><dd className="text-right">{special.change > 0 ? '+' : ''}{specialAmount(special.change)}</dd>
      </dl>
      <p>会計間の繰入や借換えを含む総計です。<a className={link} href={SPECIAL_ACCOUNT_INDEX} target="_blank" rel="noopener noreferrer">特別会計の原資料</a></p>
    </div>
  );
  if (id.startsWith('request-')) return (
    <p className="mb-2 text-xs leading-relaxed text-mirai-text-secondary">
      {id === 'request-unitemized' ? '集計表の概算要求額と収録した項の合計との差額です。'
        : '所管別の公表額を集計しています。'}項・目別の内訳を確認できない分は、事業に配分していません。
    </p>
  );
  const offices = id === 'acct-general' ? [GENERAL_REQUEST]
    : REQUEST_OFFICES.filter(o => id === 'min-' + (o.id === 'debt' ? '財務省' : o.label));
  if (!offices.length) return null;
  return (
    <div className="mb-2 space-y-2 text-xs leading-relaxed text-mirai-text-secondary">
      {offices.map(row => <GeneralFigures key={row.id} row={row} />)}
      <p>億円単位の丸めで合計と内訳に差があります。<a href={REQUEST_OVERVIEW_PDF} className={link} target="_blank" rel="noopener noreferrer">財務省の集計表</a></p>
      <a className={link} href="/budget-requests">概算要求の項一覧を見る</a>
    </div>
  );
}
