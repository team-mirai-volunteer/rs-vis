import { NPO_EXCLUSIONS, NPO_ROUTES } from '@/app/lib/npo-spending';
import { type VendorFilter } from '@/app/lib/vendor-filter';
import { RS_SHEET_YEARS } from '@/app/lib/rs-fiscal-year';
import type { VendorResults } from '@/types/vendor-payments';
import type { NpoExclusion } from '@/types/npo-spending';

const date = (iso: string) => iso.slice(0, 10).replace(/-(\d+)-(\d+)$/, (_, m, d) => `年${Number(m)}月${Number(d)}日`);
const link = 'text-primary-accent underline underline-offset-2';

export function Sources({ data, filter }: {
  data: NonNullable<VendorResults['verification']>;
  filter: VendorFilter;
}) {
  const { excluded } = data;
  const years = filter.fiscalYear ? [filter.fiscalYear] : RS_SHEET_YEARS.map(y => y - 1);
  const period = filter.fiscalYear ? `${filter.fiscalYear}年度` : '全年度';
  const keys = Object.keys(excluded) as NpoExclusion[];
  const count = keys.reduce((n, k) => n + excluded[k]!.count, 0);
  return <details className="contents">
    <summary className="mt-1 cursor-pointer font-bold text-primary-accent max-[360px]:text-[11px]">
      <span className="inline-block">照合方法・出典と集計対象外の候補（{count}組）</span>
      {(filter.q.trim() || filter.keyword || filter.payment || filter.project || filter.funding !== 'all' || filter.signal || filter.ministry) && <span className="inline-block font-normal max-[360px]:text-[10px]">絞り込み前</span>}
    </summary>
    <div className="mt-2 grid max-h-[34dvh] w-full overflow-y-auto gap-4 border-t border-mirai-border pt-3 leading-relaxed md:grid-cols-2">
      <div className="space-y-2">
        <p><strong>集計範囲</strong>　{period}。実績年度の翌年版の行政事業レビューを使用。
          支出先の「金額」と「契約方式等」を使い、支出先合計と明細が一致する組を集計しました。
          契約には「国庫債務負担行為等」を含めます。「その他」は原票の区分です。方式が空欄なら「方式未記載」として分けました。</p>
        <p>担当組織から直接つながる支出先ブロックを「国から直接」とし、経由分、経路がたどれない分を分けました。
          同じ資金が複数段階に記載されることがあるため、経由分と経路未確認分は合算しません。</p>
        <p>法人番号で内閣府と国税庁の資料を照合し、名称、設立・認証、番号指定、解散・閉鎖の日付を確認しました。
          現在の名簿で過去の状態を確認できない団体や、年度途中の設立・解散などは除いています。
          「その他の支出先」などの一括記載には、個別に確認できない支出があります。</p>
        <ul className="space-y-1">
          {years.map(year => <li key={year}><a className={link} href={`https://rssystem.go.jp/download-csv/${year + 1}`} target="_blank" rel="noopener noreferrer">
            行政事業レビュー {year + 1}年版 5-1・5-2 ↗</a></li>)}
          <li><a className={link} href="https://www.npo-homepage.go.jp/npoportal/download/all" target="_blank" rel="noopener noreferrer">
            内閣府NPO法人ポータル 行政入力情報 ↗</a>（{date(data.portal.asOf)}時点）</li>
          <li><a className={link} href="https://www.houjin-bangou.nta.go.jp/download/zenken/" target="_blank" rel="noopener noreferrer">
            国税庁 法人番号公表サイト ↗</a>（{date(data.taxListAsOf)}時点）</li>
        </ul>
        <p>上記の公開資料を政府予算ビューが照合・加工したものです。</p>
      </div>
      <div>
        <h3 className="font-bold">{period}・{filter.route ? NPO_ROUTES[filter.route] : '全経路'}で確認を保留した候補</h3>
        <p className="mt-1">名簿の番号に一致した行、または名称に「特定非営利活動法人」「NPO法人」を含む行が対象です。
          下表は検索・区分・府省庁で絞る前の件数で、NPO法人への支出と確認できた額には含めていません。</p>
        <table className="mt-2 w-full text-right tabular-nums">
          <thead><tr><th scope="col" className="py-1 text-left">理由</th><th scope="col" className="whitespace-nowrap">組数</th>
            {filter.route === 'direct' && <th scope="col">記載額</th>}</tr></thead>
          <tbody>{keys.map(key => {
            const item = excluded[key]!;
            return <tr className="border-t border-mirai-border" key={key}>
              <th scope="row" className="py-1.5 pr-1 text-left font-normal">{NPO_EXCLUSIONS[key]}</th>
              <td>{item.count}</td>
              {filter.route === 'direct' && <td className="whitespace-nowrap pl-2">
                {item.count > item.unreported && <span>{item.amount.toLocaleString('ja-JP')}円</span>}
                {item.unreported > 0 && <span className="block">{item.unreported}組は記載不足</span>}
              </td>}
            </tr>;
          })}</tbody>
        </table>
        <p className="mt-2">事業・ブロック・支出先名・法人番号の組み合わせを1組と数えています。</p>
      </div>
    </div>
  </details>;
}
