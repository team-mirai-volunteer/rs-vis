'use client';

/**
 * 概算要求の項の年度推移（詳細パネルの「推移」タブ）と、一覧の小さな折れ線。
 *
 * 各年度の要求書には「前年度予算額」（前年度の当初予算）と「要求額」が載る。
 * FY の当初予算は FY+1 の要求書の前年度予算額から取るので、FY2022〜(当年度-1) の当初予算と FY2023〜当年度 の要求額が並ぶ。
 */
import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatYen } from '@/client/components/mof-jikou/format';
import { requestSourceUrl } from '@/app/lib/budget-requests';
import { normalizeRequestName } from '@/app/lib/budget-request-kou';
import type { RequestKouHistoryPoint } from '@/types/budget-request-kou';
import { changeClass, rateText } from './RequestKouTable';

interface YearRow { fy: number; budgetYen: number | null; requestYen: number | null; point: RequestKouHistoryPoint | null }

/** 年度ごとに、その年度の当初予算（翌年度の要求書の前年度予算額）と要求額を並べる */
export function trendRows(history: RequestKouHistoryPoint[]): YearRow[] {
  if (!history.length) return [];
  const byFy = new Map(history.map(point => [point.fy, point]));
  const first = history[0].fy - 1, last = history.at(-1)!.fy;
  const rows: YearRow[] = [];
  for (let fy = first; fy <= last; fy++) {
    rows.push({ fy, budgetYen: byFy.get(fy + 1)?.previousYen ?? null, requestYen: byFy.get(fy)?.requestYen ?? null, point: byFy.get(fy) ?? null });
  }
  // 最初の年度の要求書に前年度予算額が無い（新設の項）ときは、空の年度を出さない
  while (rows.length && rows[0].budgetYen === null && rows[0].requestYen === null) rows.shift();
  return rows;
}

const W = 400, H = 168, PAD = { top: 10, right: 8, bottom: 22, left: 44 };
/** 目盛りの短い表記（目盛りは切りのよい値なので小数は最小限） */
const tickLabel = (value: number) => {
  const fmt = (n: number) => String(Number(n.toFixed(2)));
  if (value >= 1e12) return `${fmt(value / 1e12)}兆`;
  if (value >= 1e8) return `${fmt(value / 1e8)}億`;
  if (value >= 1e4) return `${fmt(value / 1e4)}万`;
  return fmt(value);
};
/** 上端だけ 4px 丸めた棒（基線側は角） */
const barPath = (x: number, y: number, w: number, h: number) => {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
};
const niceMax = (value: number) => {
  if (value <= 0) return 1;
  const unit = 10 ** Math.floor(Math.log10(value));
  return [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(step => step * unit).find(step => step >= value)!;
};

export function RequestKouTrendChart({ history, requestedFY }: { history: RequestKouHistoryPoint[]; requestedFY: number }) {
  const rows = trendRows(history);
  const [hover, setHover] = useState<number | null>(null);
  if (rows.length < 2) return null;
  const max = niceMax(Math.max(0, ...rows.flatMap(row => [row.budgetYen ?? 0, row.requestYen ?? 0])));
  const plotW = W - PAD.left - PAD.right, plotH = H - PAD.top - PAD.bottom;
  const slot = plotW / rows.length, barW = Math.min(16, (slot - 10) / 2);
  const y = (value: number) => PAD.top + plotH - (value / max) * plotH;
  const ticks = [0, max / 2, max];
  const active = hover === null ? null : rows[hover];
  return (
    <figure className="m-0">
      <div className="flex items-center gap-3 px-1 pb-1 text-[10px] text-mirai-text-muted">
        <span className="inline-flex items-center gap-1"><span className="inline-block size-2.5 rounded-sm bg-mirai-border" />当初予算</span>
        <span className="inline-flex items-center gap-1"><span className="inline-block size-2.5 rounded-sm bg-primary" />概算要求</span>
      </div>
      <div className="relative" onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label="年度ごとの当初予算と概算要求額の棒グラフ（数値は下の表）">
          {ticks.map(tick => (
            <g key={tick}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(tick)} y2={y(tick)} className="stroke-mirai-border-light" strokeWidth={1} />
              <text x={PAD.left - 6} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-mirai-text-muted text-[10px] tabular-nums">{tickLabel(tick)}</text>
            </g>
          ))}
          {rows.map((row, i) => {
            const cx = PAD.left + slot * i + slot / 2;
            return (
              <g key={row.fy}>
                {hover === i && <rect x={PAD.left + slot * i + 1} y={PAD.top} width={slot - 2} height={plotH} rx={4} className="fill-mirai-surface" />}
                {row.budgetYen !== null && row.budgetYen > 0 && <path d={barPath(cx - barW - 1, y(row.budgetYen), barW, PAD.top + plotH - y(row.budgetYen))} className="fill-mirai-border" />}
                {row.requestYen !== null && row.requestYen > 0 && <path d={barPath(cx + 1, y(row.requestYen), barW, PAD.top + plotH - y(row.requestYen))} className={row.fy === requestedFY ? 'fill-primary-accent' : 'fill-primary'} />}
                <text x={cx} y={H - 6} textAnchor="middle" className={cn('text-[10px] tabular-nums', row.fy === requestedFY ? 'fill-mirai-text font-bold' : 'fill-mirai-text-muted')}>{row.fy}</text>
                {/* 当たり判定は年度の枠全体 */}
                <rect x={PAD.left + slot * i} y={0} width={slot} height={H} fill="transparent" onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} />
              </g>
            );
          })}
          <line x1={PAD.left} x2={W - PAD.right} y1={PAD.top + plotH} y2={PAD.top + plotH} className="stroke-mirai-text-placeholder" strokeWidth={1} />
        </svg>
        {active && hover !== null && (
          <div role="tooltip" className="pointer-events-none absolute top-1 z-10 w-40 rounded-lg border border-mirai-border bg-card px-2.5 py-2 text-[11px] shadow-md"
            style={{ left: `clamp(0px, calc(${((PAD.left + slot * hover + slot / 2) / W) * 100}% - 80px), calc(100% - 160px))` }}>
            <p className="font-bold text-mirai-text">{active.fy}年度</p>
            <p className="mt-1 flex items-center justify-between gap-2"><span className="inline-flex items-center gap-1 text-mirai-text-muted"><span className="inline-block size-2 rounded-sm bg-mirai-border" />当初予算</span><span className="tabular-nums text-mirai-text">{active.budgetYen === null ? '—' : formatYen(active.budgetYen)}</span></p>
            <p className="flex items-center justify-between gap-2"><span className="inline-flex items-center gap-1 text-mirai-text-muted"><span className="inline-block size-2 rounded-sm bg-primary" />概算要求</span><span className="tabular-nums font-semibold text-mirai-text">{active.requestYen === null ? '—' : formatYen(active.requestYen)}</span></p>
          </div>
        )}
      </div>
    </figure>
  );
}

export function RequestKouTrendTable({ history, kouName, organization }: { history: RequestKouHistoryPoint[]; kouName: string; organization: string | null }) {
  const rows = trendRows(history);
  return (
    <table className="w-full text-[11px]">
      <thead className="text-left text-mirai-text-muted">
        <tr><th className="py-1 font-medium">年度</th><th className="py-1 text-right font-medium">当初予算</th><th className="py-1 text-right font-medium">概算要求</th><th className="py-1 text-right font-medium" title="その年度の要求額 ÷ 前年度の当初予算">伸び</th><th className="py-1 pl-2 font-medium">原資料</th></tr>
      </thead>
      <tbody>
        {[...rows].reverse().map(row => {
          const rate = row.point && row.point.requestYen !== null && row.point.previousYen ? row.point.requestYen / row.point.previousYen - 1 : null;
          const renamed = row.point && (normalizeRequestName(row.point.kouName) !== normalizeRequestName(kouName) || normalizeRequestName(row.point.organization) !== normalizeRequestName(organization));
          const href = row.point ? requestSourceUrl(row.point.url, row.point.page) : null;
          return (
            <tr key={row.fy} className="border-t border-border align-top">
              <td className="py-1 pr-2 tabular-nums">
                {row.fy}
                {renamed && <span className="block text-[10px] leading-snug text-status-warn-fg">{row.point!.organization ? `${row.point!.organization}・` : ''}{row.point!.kouName}</span>}
              </td>
              <td className="whitespace-nowrap py-1 pl-1 text-right tabular-nums text-mirai-text-muted">{row.budgetYen === null ? '—' : formatYen(row.budgetYen)}</td>
              <td className="whitespace-nowrap py-1 pl-1 text-right font-medium tabular-nums">{row.requestYen === null ? '—' : formatYen(row.requestYen)}</td>
              <td className={cn('whitespace-nowrap py-1 pl-1 text-right tabular-nums', changeClass(rate))}>{rate === null ? '—' : rateText(rate)}</td>
              <td className="whitespace-nowrap py-1 pl-2">{href ? <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-primary-accent underline-offset-4 hover:underline">要求書<ExternalLink className="size-3" aria-hidden="true" /></a> : null}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** 一覧の小さな折れ線（要求額の推移）。値の無い年度は線を切る */
export function TrendSparkline({ values, className }: { values: (number | null)[]; className?: string }) {
  const known = values.filter((value): value is number => value !== null);
  if (known.length < 2) return <span className="text-mirai-text-placeholder">—</span>;
  const w = 56, h = 18, pad = 3;
  // 縦の幅は少なくとも平均の ±10%。数%の増減を大きな振れに見せない
  const lo = Math.min(...known), hi = Math.max(...known), mid = (lo + hi) / 2;
  const span = Math.max(hi - lo, Math.abs(known.reduce((sum, value) => sum + value, 0) / known.length) * 0.2);
  const min = mid - span / 2;
  const x = (i: number) => pad + (i / (values.length - 1)) * (w - pad * 2);
  const y = (value: number) => span === 0 ? h / 2 : pad + (1 - (value - min) / span) * (h - pad * 2);
  const segments: string[] = [];
  let current = '';
  values.forEach((value, i) => {
    if (value === null) { if (current) segments.push(current); current = ''; return; }
    current += `${current ? 'L' : 'M'}${x(i).toFixed(1)},${y(value).toFixed(1)}`;
  });
  if (current) segments.push(current);
  const lastIndex = values.length - 1, last = values[lastIndex];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} className={cn('inline-block align-middle', className)} aria-hidden="true">
      {segments.map(d => <path key={d} d={d} fill="none" className="stroke-primary" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />)}
      {last !== null && <circle cx={x(lastIndex)} cy={y(last)} r={2.5} className="fill-primary-accent" />}
    </svg>
  );
}
