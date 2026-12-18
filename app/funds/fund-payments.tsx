'use client';

/**
 * 基金の詳細に出す「支出先」。基金シートの支出先グループ（A・B…）を年度別に並べる。
 * グループ間のつながりはシートに無く、国→基金→事業実施主体→最終的な支払先の各段階が並ぶので、合計は出さない。
 */
import { useEffect, useState } from 'react';
import type { FundPaymentGroup } from '@/types/funds';
import { PaymentGroupList } from '@/client/components/PaymentGroupList';

/** preferSheetYear があれば、その年版の支出先を最初に開く（一覧で選んでいる年度に合わせる） */
export function FundPayments({ fundKey, preferSheetYear }: { fundKey: string; preferSheetYear?: number }) {
  const [years, setYears] = useState<Record<string, FundPaymentGroup[]> | null | undefined>(undefined);
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setYears(undefined);
    setSelected(null);
    fetch(`/api/fund-payments?fund=${encodeURIComponent(fundKey)}`).then(r => (r.ok ? r.json() : null))
      .then(d => { if (!cancelled) setYears(d?.years ?? null); })
      .catch(() => { if (!cancelled) setYears(null); });
    return () => { cancelled = true; };
  }, [fundKey]);
  if (!years) return null;
  const available = Object.keys(years).sort();
  if (!available.length) return null;
  // 一覧と違う年度へ暗黙に切り替えない。明細がなくても選択中の年度を残す。
  const preferred = preferSheetYear ? String(preferSheetYear) : available.at(-1)!;
  const choices = available.includes(preferred) ? available : [...available, preferred].sort();
  const year = selected ?? preferred;
  const groups = years[year];
  return <section aria-label="基金の支出先">
    <div className="mb-1 mt-4 flex items-center justify-between gap-2">
      <h3 className="font-bold text-mirai-text-secondary">支出先（基金シート）</h3>
      {choices.length > 1 && <select aria-label="支出先の年度" className="rounded-md border border-mirai-border bg-card px-1.5 py-0.5 text-[11px]" value={year} onChange={e => setSelected(e.target.value)}>
        {choices.map(y => <option key={y} value={y}>{Number(y) - 1}年度実績</option>)}
      </select>}
    </div>
    {!groups?.length ? <p className="text-mirai-text-secondary">{Number(year) - 1}年度の支出先明細はありません。</p> : <>
      <p className="text-[11px] leading-relaxed text-mirai-text-muted">
        グループ（A・B…）の間のつながりは基金シートに記載がないため、国→基金→事業実施主体→最終的な支払先の各段階が並びます。合計すると同じお金を重ねて数えます。「基金自身」は保有法人が受け取る段階（国からの交付・基金の管理）で、基金の外へ出た支払いではありません。
      </p>
      <PaymentGroupList groups={groups} selfLabel="基金自身" />
    </>}
  </section>;
}
