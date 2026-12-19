'use client';

import { ChevronDown } from 'lucide-react';

/**
 * 年度セレクト。共通ヘッダーでは AI ボタンの左隣に置く。
 *
 * 見た目は PageNavMenu のボタン（h-9・白・mirai-border・shadow-xs）に揃える。
 * 矢印は appearance:none ＋ lucide アイコンに統一する。ネイティブのままだと
 * ブラウザ・OS で形と幅が変わり、隣のメニューボタンと高さが揃わないため。
 */

export function YearSelect({
  value,
  onChange,
  years,
  fontPx,
  testId,
  labelForYear,
}: {
  value: string;
  onChange: (year: string) => void;
  years: readonly (string | number)[];
  /** 互換用。デザインシステム適用後は常にライト配色のため未使用 */
  theme?: 'auto' | 'light';
  /** フォントスケール対応ページ用。未指定なら text-xs 相当 */
  fontPx?: number;
  testId?: string;
  labelForYear?: (year: string | number) => string;
}) {
  return (
    <div className="relative shrink-0 max-sm:sticky max-sm:left-0 max-sm:z-10 max-sm:order-first max-sm:bg-card">
      <select
        data-testid={testId}
        value={value}
        onChange={e => onChange(e.target.value)}
        aria-label="年度"
        style={fontPx ? { fontSize: fontPx } : undefined}
        className="h-9 cursor-pointer appearance-none rounded-full border border-mirai-border bg-card pl-3 pr-8 text-xs font-bold text-mirai-text shadow-xs transition-colors hover:bg-mirai-surface focus-visible:ring-[3px] focus-visible:ring-primary/40 focus-visible:ring-offset-2"
      >
        {years.map(y => (
          <option key={y} value={String(y)}>{labelForYear ? labelForYear(y) : `${y}年度`}</option>
        ))}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-mirai-text-muted"
      />
    </div>
  );
}

/** 事業者・基金の一覧は実績年度か、収録期間全体を選ぶ。URLにも実績の年度を渡す。 */
export function ActualYearSelect({ sheetYears, value, allLabel, onChange }: {
  sheetYears: readonly number[];
  value: number | null;
  allLabel: string;
  onChange: (fiscalYear: number | null) => void;
}) {
  const years = [...sheetYears].sort((a, b) => b - a).map(y => y - 1);
  return <YearSelect value={value === null ? 'all' : String(value)} years={[...years, 'all']}
    labelForYear={y => y === 'all' ? allLabel : `${y}実績`}
    onChange={y => onChange(y === 'all' ? null : Number(y))} />;
}
