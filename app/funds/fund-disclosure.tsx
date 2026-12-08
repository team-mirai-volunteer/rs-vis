import React from 'react';
import type { Fund } from '@/types/funds';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';

const yen = (value: number | null | undefined) => value == null ? '未記載' : formatBudgetFromYen(value);

export function FundDisclosure({ fund }: { fund: Fund }) {
  const investmentYears = fund.years.filter(y => y.sheetType === 'investment');
  return <>
    {investmentYears.length > 0 && <section aria-label="出資状況" className="mt-3">
      <h3 className="font-bold text-mirai-text-secondary">出資状況</h3>
      <p className="my-1 text-mirai-text-muted">出資累計は基金残高や投資損失とは異なります。投資先ごとの回収額・減損額は、この表だけでは判断できません。</p>
      <table className="w-full text-[11px] tabular-nums">
        <thead><tr><th className="text-left">出典</th><th className="text-right">政府出資累計</th><th className="text-right">民間出資累計</th></tr></thead>
        <tbody>{investmentYears.map(y => <tr key={y.sheetYear} className="border-t border-border">
          <td className="py-1"><a className="text-primary underline" href={`https://rssystem.go.jp/api/projects/${encodeURIComponent(y.projectId)}/`} target="_blank" rel="noopener noreferrer">{y.sheetYear}年版</a></td>
          <td className="text-right">{yen(y.investments?.governmentTotal)}</td><td className="text-right">{yen(y.investments?.privateTotal)}</td>
        </tr>)}</tbody>
      </table>
      <p className="mt-1 text-[10px] text-mirai-text-muted">各年版のシートに記載された累計額です。年度間の合算はできません。</p>
    </section>}
    {fund.years.filter(y => y.remark).slice().reverse().map(y => <details key={y.sheetYear} className="mt-3 rounded-lg border border-border px-3 py-2">
      <summary className="cursor-pointer font-bold text-mirai-text-secondary">{y.sheetYear}年版の注記・訂正</summary>
      <p className="mt-2 whitespace-pre-wrap leading-relaxed text-mirai-text-subtle">{y.remark}</p>
      <a className="text-primary underline" href={`https://rssystem.go.jp/api/projects/${encodeURIComponent(y.projectId)}/`} target="_blank" rel="noopener noreferrer">RS公開データで確認 ↗</a>
    </details>)}
  </>;
}
