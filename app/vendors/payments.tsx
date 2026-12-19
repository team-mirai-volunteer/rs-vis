import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { DETAIL_SECTION, qualityDetailUrl } from '@/app/lib/quality-detail';
import { unifiedProjectUrl } from '@/app/lib/unified-budget/links';
import { PAYMENT_PAGE_SIZE, PAYMENT_ROUTES, type VendorFilter } from '@/app/lib/vendor-filter';
import type { VendorResults } from '@/types/vendor-payments';

const yen = (n: number) => n.toLocaleString('ja-JP') + '円';

type Selected = NonNullable<VendorResults['selected']>;

export function VendorRegistration({ selected, taxListAsOf }: { selected: Selected; taxListAsOf?: string }) {
  const { npo, namesakes } = selected;
  if (!npo) return null;
  return <div className="mt-1 space-y-1 text-xs text-mirai-text-secondary">
    <a href={`https://www.npo-homepage.go.jp/npoportal/detail/${npo.portalId}`} target="_blank" rel="noopener noreferrer"
      className="text-primary-accent underline underline-offset-2">内閣府NPO法人ポータル ↗</a>
    {npo.prefecture && <p>登記上の所在地　{npo.prefecture}{taxListAsOf && `（国税庁・${taxListAsOf}時点）`}</p>}
    {namesakes.length > 0 && <p className="rounded-lg bg-mirai-surface p-2 leading-relaxed">
      同名の別法人（{namesakes.map(({ number, prefecture }) => [prefecture, number].filter(Boolean).join(' ')).join('、')}）も収録しています。
      ここには法人番号 {selected.vendor.corporateNumber} の明細だけを表示します。
    </p>}
  </div>;
}

export function VendorPayments({ selected, filter, onPage }: {
  selected: Selected; filter: VendorFilter; onPage: (page: number) => void;
}) {
  const { vendor, payments, paymentPage } = selected;
  const total = vendor.total.count;
  const pages = Math.ceil(total / PAYMENT_PAGE_SIZE);
  const [expanded, setExpanded] = useState(paymentPage > 1);
  return <section aria-label="支出明細" className="mt-4">
    {selected.directHistory && <details className="mb-3 rounded-lg bg-mirai-surface px-2.5 py-2">
      <summary className="cursor-pointer font-bold text-primary-accent">直接支出の年度比較（円単位）</summary>
      <dl className="mt-2 space-y-1">{selected.directHistory.map(({ fiscalYear, amount }) =>
        <div key={fiscalYear} className={`flex justify-between gap-2 tabular-nums ${fiscalYear === filter.fiscalYear ? 'font-bold' : ''}`}>
          <dt>{fiscalYear}年度</dt><dd>{amount === null ? '該当明細なし' : yen(amount)}</dd>
        </div>)}</dl>
      <p className="mt-1 text-mirai-text-muted">同じ事業者の直接支出を、府省・事業・明細区分の条件をそろえて比較します。</p>
    </details>}
    <div className="flex flex-wrap items-center justify-between gap-1">
      <h3 className="font-bold text-mirai-text-secondary">支出明細（{total.toLocaleString()}件）</h3>
      {pages > 1 && <nav className="flex items-center gap-1" aria-label="明細ページ">
        <Button variant="outline" size="xs" disabled={paymentPage <= 1} onClick={() => onPage(paymentPage - 1)}>前の明細</Button>
        <span>{paymentPage} / {pages}</span>
        <Button variant="outline" size="xs" disabled={paymentPage >= pages} onClick={() => onPage(paymentPage + 1)}>次の明細</Button>
      </nav>}
    </div>
    {filter.route !== 'direct' && <p className="mt-1 leading-relaxed text-mirai-text-secondary">
      同じ資金が複数段階に現れるため、経由分と経路未確認分は直接支出額に含めません。
    </p>}
    <ol className="mt-2 space-y-2" aria-label="支出の内訳">
      {(expanded ? payments : payments.slice(0, 3)).map(line => <li key={`${line.fiscalYear}-${line.row}`} className="rounded-lg border border-mirai-border p-2.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <strong>{line.fiscalYear}年度</strong>
          <span className={`rounded px-1.5 py-0.5 font-medium ${line.route === 'direct' ? 'bg-mirai-surface-teal text-primary-accent' : 'bg-mirai-surface text-mirai-text-secondary'}`}>
            {PAYMENT_ROUTES[line.route]}
          </span>
          <strong className="ml-auto tabular-nums">{yen(line.amount)}</strong>
        </div>
        <p className="mt-1 break-words font-bold">{line.project}</p>
        <p className="mt-1 text-mirai-text-subtle">{line.ministry} · 事業ID {line.projectId} · ブロック {line.block}</p>
        <p className="mt-1">{line.method || '方式未記載'}</p>
        {line.purpose && <p className="mt-0.5 break-words leading-relaxed text-mirai-text-secondary">{line.purpose}</p>}
        {line.recipient !== vendor.name && <p className="mt-1 break-words text-mirai-text-subtle">原票の支出先名　{line.recipient}</p>}
        {!line.checked && <p className="mt-1 leading-relaxed text-mirai-text-secondary">原票の契約額を表示しています。名義や金額の確認を保留したため、経路別の集計には含めません。</p>}
        <div className="mt-2 flex flex-wrap gap-x-2 gap-y-1">
          <Link className="font-bold text-primary-accent hover:underline" prefetch={false}
            href={qualityDetailUrl(line.projectId, String(line.fiscalYear + 1), DETAIL_SECTION.recipients)}>この事業の支出先を見る →</Link>
          <Link className="text-primary-accent underline underline-offset-2" prefetch={false}
            href={unifiedProjectUrl(line.projectId, line.fiscalYear + 1)}>サンキー図で見る</Link>
          <a href={`https://rssystem.go.jp/download-csv/${line.fiscalYear + 1}`} target="_blank" rel="noopener noreferrer"
            className="text-primary-accent underline underline-offset-2">原票 {line.fiscalYear + 1}年版 5-1・5-2 ↗</a>
        </div>
        <p className="mt-1 text-[11px] text-mirai-text-subtle">5-1　{line.row.toLocaleString('ja-JP')}件目（見出しを除く）</p>
      </li>)}
    </ol>
    {payments.length > 3 && <Button variant="outline" size="xs" className="mt-2" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? '先頭の3件に戻す' : `このページの残り${payments.length - 3}件を表示`}
    </Button>}
  </section>;
}
