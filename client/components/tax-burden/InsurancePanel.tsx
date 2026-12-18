import Link from 'next/link';
import { useState } from 'react';
import { ArrowRight, ChevronRight, Download, Landmark, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { INSURANCE_ACCOUNTS, INSURANCE_PERIODS, isInsurancePeriod, type InsuranceSelection } from '@/types/insurance-accounts';
import type { InsuranceSummary } from '@/app/lib/tax-burden/insurance';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';

type Format = (amount: number) => string;

function Lines({ rows, format }: { rows: { label: string; amount: number; note?: string }[]; format: Format }) {
  return <dl className="divide-y divide-mirai-border/30 text-sm">
    {rows.map(({ label, amount, note }) => <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
      <dt className="min-w-0 flex-1 basis-32">{label}
        {note && <span className="mt-1 block text-xs leading-relaxed text-mirai-text-secondary">{note}</span>}
      </dt>
      <dd className="ml-auto whitespace-nowrap text-right font-medium tabular-nums">{format(amount)}</dd>
    </div>)}
  </dl>;
}

export function InsuranceSource({ summary: s }: { summary: InsuranceSummary }) {
  const settlement = s.period.endsWith('settlement');
  const guide = s.account === 'pension'
    ? 'https://www.mof.go.jp/policy/budget/topics/special_account/fy2025/2025_kakuron_8.pdf'
    : 'https://www.mof.go.jp/policy/budget/topics/special_account/fy2025/2025_kakuron_7.pdf';
  return <div className="space-y-2 text-sm leading-relaxed">
    <p className="font-bold">{s.periodLabel} · {s.accountLabel}</p>
    <p>財務省の特別会計の科目別内訳で「特別会計」が「{INSURANCE_ACCOUNTS[s.account]}」の行を集計しました。
      {settlement ? '歳入は収納済歳入額、歳出は支出済歳出額です。' : '当初予算は年度当初の計画額です。原表の本年度額を千円から円に換算しています。'}</p>
    <p>サンキー図では、歳入の款「保険収入」のうち、目「一般会計より受入」を「他会計からの受入」に分けています。残りが図の「保険収入」です。勘定間の繰入は、同じ特別会計内で相手の勘定の受入額と照合しています。</p>
    <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2 font-medium text-primary-accent">
      <a className="inline-flex items-center gap-1 underline underline-offset-4" href={s.url}>
        <Download className="size-4 shrink-0" aria-hidden />財務省の原表を入手（ZIP・歳入と歳出のCSV）
      </a>
      <a className="underline underline-offset-4" href={guide} target="_blank" rel="noreferrer">財務省の勘定と制度変更の解説（2025年度版PDF）</a>
    </div>
  </div>;
}

function Income({ summary: s, format }: { summary: InsuranceSummary; format: Format }) {
  const pension = s.account === 'pension';
  return <Card className="min-w-0">
    <CardHeader>
      <h3 className="flex items-center gap-2 font-bold text-primary-accent"><Wallet className="size-5" />{pension ? '年金' : '労働保険'}の保険料収入</h3>
      <p className="text-xl font-bold tabular-nums min-[375px]:text-2xl sm:text-3xl">{format(s.premiumTotal)}</p>
      <p className="text-sm leading-relaxed text-mirai-text-secondary">歳入のうち、原表の「目名」が「保険料収入」の行を集計しています。</p>
    </CardHeader>
    <CardContent className="space-y-4">
      <Lines rows={s.premiums.map(r => ({ label: r.sub, amount: r.amount }))} format={format} />
      <div className="space-y-2 rounded-xl bg-mirai-surface-teal p-4 text-sm leading-relaxed">
        <h4 className="flex flex-wrap justify-between gap-x-2 font-bold"><span>サンキー図の「保険収入」</span><span className="tabular-nums">{format(s.insuranceTotal)}</span></h4>
        <p>{pension
          ? '上の年金保険料に加え、健康勘定の保険料や共済組合等の拠出金、他の勘定からの受入などを含みます。'
          : '徴収勘定で受け取った保険料と、そこから労災・雇用の各勘定に移したお金が両方含まれます。一般会計からの財源の受入、未経過保険料・支払備金の受入、雇用保険の印紙納付金も含むため、合計を新たに納めた保険料としては扱えません。'}</p>
        <details>
          <summary className="cursor-pointer py-1 font-medium text-primary-accent">図に含まれる全{s.insurance.length}項目を見る</summary>
          <p className="text-xs text-mirai-text-secondary">原表の勘定と目を表示しています。0円の行は除きます。</p>
          <Lines rows={s.insurance.map(r => ({ label: r.sub + '・' + r.item, amount: r.amount,
            note: r.category !== r.item ? '項「' + r.category + '」' : undefined }))} format={format} />
        </details>
      </div>
      <Button variant="outline" asChild>
        <Link prefetch={false} href={s.graphUrl}>サンキー図で保険収入を見る<ArrowRight /></Link>
      </Button>
    </CardContent>
  </Card>;
}

function Spending({ summary: s, format }: { summary: InsuranceSummary; format: Format }) {
  const groups = [
    {
      label: '主な給付（' + s.benefits.length + '項目）', amount: s.benefitTotal, color: 'bg-teal-600',
      description: '原表から次の給付項目だけを集計しました。全国の給付総額とは範囲が異なります。',
      rows: s.benefits.map(r => ({ label: r.sub + '・' + r.item, amount: r.amount })),
    },
    {
      label: '勘定間の資金移動', amount: s.transferTotal, color: 'bg-sky-600',
      description: '同じ特別会計の中で移した額です。移した先でも歳入に計上されます。',
      rows: s.transfers.map(r => ({ label: r.from + ' → ' + r.to, amount: r.amount })),
    },
    {
      label: 'その他の歳出', amount: s.other, color: 'bg-slate-400',
      description: '主な給付と勘定間の資金移動を除いた額です。勘定ごとに、その中で最も金額の大きい支出項目も示します。',
      rows: s.accounts.filter(r => r.other > 0).map(r => ({ label: r.name, amount: r.other,
        note: r.largest && 'うち ' + r.largest.item + ' ' + format(r.largest.amount) })),
    },
  ];
  return <Card className="min-w-0">
    <CardHeader>
      <h3 className="flex items-center gap-2 font-bold text-primary-accent"><Landmark className="size-5" />{s.accountLabel}の歳出総額</h3>
      <p className="text-xl font-bold tabular-nums min-[375px]:text-2xl sm:text-3xl">{format(s.spending)}</p>
      <p className="text-sm leading-relaxed text-mirai-text-secondary">保険料以外の財源も含む会計全体の支出です。勘定間の移動も歳出に計上されます。</p>
    </CardHeader>
    <CardContent className="text-sm">
      <div aria-hidden className="mb-2 flex h-3 overflow-hidden rounded-full">
        {groups.map(g => <div key={g.label} className={g.color} style={{ width: (100 * g.amount / s.spending) + '%' }} />)}
      </div>
      {groups.map((g, i) => <details key={g.label} open={i === 0} className="group border-b border-mirai-border/40">
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-x-2 gap-y-1 py-3 font-bold [&::-webkit-details-marker]:hidden">
          <span className="flex items-center gap-1"><ChevronRight aria-hidden className="size-4 group-open:rotate-90" />
            <span className={`mr-1 inline-block size-2.5 rounded-sm ${g.color}`} />{g.label}</span>
          <span className="ml-auto whitespace-nowrap tabular-nums">{format(g.amount)}</span>
        </summary>
        <div className="pb-2">
          <p className="text-xs leading-relaxed text-mirai-text-secondary">{g.description}</p>
          <Lines rows={g.rows} format={format} />
        </div>
      </details>)}
      <p className="mt-3 leading-relaxed">{s.account === 'pension'
        ? '年金特別会計には健康勘定もあります。共済組合等への交付金や健康勘定の保険料等交付金は「その他の歳出」に含めました。'
        : '労災勘定と雇用勘定の給付を抜き出しています。保険料の返還金や他の会計への繰入などは「その他の歳出」に含めました。'}</p>
    </CardContent>
  </Card>;
}

function Accounts({ summary: s, format }: { summary: InsuranceSummary; format: Format }) {
  const difference = s.income - s.spending;
  return <Card>
    <CardHeader>
      <h3 className="font-bold">勘定ごとの歳入と歳出</h3>
      <p className="text-sm leading-relaxed">勘定は、会計の中で目的ごとに分けたお金の区分です。各勘定の総額には勘定間の資金移動も含みます。</p>
    </CardHeader>
    <CardContent className="text-sm">
      <div className="overflow-x-auto">
        <table className="w-full text-right tabular-nums">
          <thead><tr><th scope="col" className="min-w-20 py-2 text-left">勘定</th><th scope="col" className="pl-2">歳入</th><th scope="col" className="pl-2">歳出</th></tr></thead>
          <tbody>{s.accounts.map(a => <tr className="border-t border-mirai-border/30" key={a.name}>
            <th scope="row" className="py-2 text-left font-normal">{a.name}</th>
            <td className="whitespace-nowrap pl-2">{format(a.income)}</td><td className="whitespace-nowrap pl-2">{format(a.spending)}</td>
          </tr>)}</tbody>
          <tfoot className="border-t border-mirai-border font-bold"><tr><th scope="row" className="py-3 text-left">会計全体</th>
            <td className="whitespace-nowrap pl-2">{format(s.income)}</td><td className="whitespace-nowrap pl-2">{format(s.spending)}</td></tr></tfoot>
        </table>
      </div>
      {difference !== 0 && <p className="mt-2 rounded-xl bg-mirai-surface p-3">歳入と歳出の差は{format(Math.abs(difference))}です（{difference > 0 ? '歳入' : '歳出'}の方が多い）。差の内訳は未確認です。</p>}
    </CardContent>
  </Card>;
}

export function InsurancePanel({ summary: s, onChange }: { summary: InsuranceSummary; onChange: (selection: InsuranceSelection) => void }) {
  const [exact, setExact] = useState(false);
  const format: Format = exact ? amount => amount.toLocaleString('ja-JP') + '円' : formatBudgetFromYen;
  return <section className="min-w-0 space-y-4" aria-label="年金・労働保険の内訳">
    <div className="flex flex-wrap items-center gap-3">
      <div role="group" aria-label="特別会計の選択" className="flex flex-wrap gap-2">
        {(['pension', 'labor'] as const).map(account => <Button key={account} size="sm" variant={s.account === account ? 'default' : 'outline'}
          aria-pressed={s.account === account} onClick={() => onChange({ period: s.period, account })}>{INSURANCE_ACCOUNTS[account]}特別会計</Button>)}
      </div>
      <label className="flex items-center gap-2 text-sm">年度・基準
        <select className="rounded-lg border border-mirai-border bg-card p-2" value={s.period} onChange={e => {
          const period = e.target.value;
          if (isInsurancePeriod(period)) onChange({ period, account: s.account });
        }}>
          {Object.entries(INSURANCE_PERIODS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={exact} onChange={e => setExact(e.target.checked)} />円単位で表示</label>
    </div>
    <div className="space-y-1">
      <h2 aria-live="polite" className="text-xl font-bold">{s.periodLabel} · {s.accountLabel}</h2>
      <p className="text-sm leading-relaxed">{s.period.endsWith('settlement') ? '実際の収入と支出です。' : '年度当初の計画額です。'}
        {s.account === 'pension' ? '2024年度まで含まれていた子ども・子育て支援勘定は、2025年度に別の特別会計に移りました。' : '2025年度から育児休業給付金は子ども・子育て支援特別会計に移りました。'}
        {!exact && '概算表示のため、端数で合計がずれる場合があります。'}</p>
    </div>
    <div key={s.period + s.account} className="grid items-start gap-4 lg:grid-cols-2">
      <Income summary={s} format={format} />
      <Spending summary={s} format={format} />
    </div>
    <Accounts summary={s} format={format} />
    <Card><CardContent className="space-y-3 pt-5">
      <InsuranceSource summary={s} />
      <p className="text-sm leading-relaxed text-mirai-text-secondary">ここで扱うのは国の特別会計の一部です。健康保険全体の収支や、個人が納めた保険料の行き先は追えません。</p>
    </CardContent></Card>
  </section>;
}
