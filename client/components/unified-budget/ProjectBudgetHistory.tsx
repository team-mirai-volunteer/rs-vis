'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import type { ProjectBudgetHistoryResponse } from '@/types/project-budget-history';
import { Button } from '@/components/ui/button';
import { budgetYears, comparisonEdition } from '@/app/lib/project-budget-comparison';
import { BudgetYearComparison } from './BudgetYearComparison';
import { budgetAdjustments } from './BudgetYearBreakdown';

/**
 * 概算要求は「前年度の行にある翌年度要求額（RS の 翌年度要求額(合計)＝この事業の分）」をその年度に置く。
 * 最新年度の行に要求額があれば、横軸を 1 年先（要求の年度）まで伸ばして点線で描く。
 */
const series = [
  { key: 'initialBudget', label: '当初予算', color: '#2563eb', dash: '5 3', legend: 'dashed' },
  { key: 'totalBudget', label: '予算現額', color: '#9333ea', dash: undefined, legend: 'solid' },
  { key: 'executedAmount', label: '執行額', color: '#059669', dash: undefined, legend: 'solid' },
  { key: 'request', label: '概算要求', color: '#d97706', dash: '1.5 4', legend: 'dotted' },
] as const;
const cache = new Map<number, ProjectBudgetHistoryResponse>();
const tooltipRows = [series[0], ...budgetAdjustments, series[1], series[2], series[3]] as const;
// グラフは目盛りと同じ桁数で表示し、減額補正でも絶対額から単位を選ぶ。
const tooltipYen = (amount: number) => (amount < 0 ? '-' : '') + formatBudgetFromYen(Math.abs(amount));

/**
 * グラフは実寸（px）で描く。viewBox で拡大すると幅の広いパネルで文字と高さが膨らみ、
 * 下の「予算・ブロック・支出先」タブの領域を圧迫するため、高さはパネル幅に連動させない。
 * 画面が小さいとき（ラベル文字サイズが 13px 未満のとき）だけ `scale` で縦方向と文字を縮める。
 */
/**
 * 寸法セット。`default` はサイドパネル（高さ 96px）。`large` は評価一覧の詳細ダイアログの
 * デスクトップ表示用で、2 列レイアウトの右列いっぱいに高く描き、目盛りを 5 本に増やす。
 */
const SIZES = {
  default: { chartH: 96, plotTop: 6, plotBottom: 76, axisLabelY: 90, plotLeft: 66, tickPx: 9, textPx: 12, legendPx: 10, strokeWidth: 1.5, dotR: 2, activeDotR: 3.5, gridRatios: [0, 0.5, 1] },
  large: { chartH: 260, plotTop: 12, plotBottom: 228, axisLabelY: 250, plotLeft: 84, tickPx: 12, textPx: 16, legendPx: 12, strokeWidth: 2.25, dotR: 3.5, activeDotR: 5.5, gridRatios: [0, 0.25, 0.5, 0.75, 1] },
} as const;
const PLOT_RIGHT_PAD = 14;

/**
 * Mount with key={pid}, so changing projects cannot retain another project's selection/data.
 * @param scale 縦方向と文字の倍率（1 がフル HD の既定。小さい画面で 1 未満）
 * @param size 寸法セット。`large` は詳細ダイアログのデスクトップ表示
 */
export function ProjectBudgetHistory({ pid, scale = 1, size = 'default', comparisonYear }: {
  pid: number; scale?: number; size?: keyof typeof SIZES; comparisonYear?: number;
}) {
  const [response, setData] = useState(() => cache.get(pid));
  const data = response && comparisonEdition(response, comparisonYear);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [activeYear, setActiveYear] = useState<number | null>(null);
  const [selectedYear, setSelectedYear] = useState(comparisonYear);
  const tooltipId = useId();
  const [pointer, setPointer] = useState({ x: 0, y: 0 });
  const chartRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  useLayoutEffect(() => {
    const element = chartRef.current;
    if (!element) return;
    const measure = () => setWidth(Math.max(120, Math.round(element.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [data]);
  useEffect(() => {
    const dismiss = () => setActiveYear(null);
    let viewportWidth = window.innerWidth;
    let viewportHeight = window.innerHeight;
    const onResize = () => {
      if (window.innerWidth === viewportWidth && window.innerHeight === viewportHeight) return;
      viewportWidth = window.innerWidth;
      viewportHeight = window.innerHeight;
      dismiss();
    };
    window.addEventListener('wheel', dismiss, { capture: true, passive: true });
    // フォーカス移動による自動スクロールで、開いたばかりの金額表示を消さない。
    window.addEventListener('touchmove', dismiss, { capture: true, passive: true });
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('wheel', dismiss, true);
      window.removeEventListener('touchmove', dismiss, true);
      window.removeEventListener('resize', onResize);
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    if (cache.has(pid)) { setData(cache.get(pid)); return; }
    setError(false);
    fetch(`/api/project-budget-history/${pid}`, { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error('Failed to load history');
        return response.json() as Promise<ProjectBudgetHistoryResponse>;
      })
      .then(result => {
        if (controller.signal.aborted) return;
        if (result.projectId !== pid) throw new Error('Unexpected project in budget history');
        cache.set(pid, result);
        setData(result);
      })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [pid, attempt]);

  if (error) return <div className="py-3 text-xs" role="alert">予算の推移を取得できませんでした。<Button variant="link" className="ml-2 text-xs font-medium text-primary-accent" onClick={() => setAttempt(value => value + 1)}>再試行する</Button></div>;
  if (!data || !response) return <p role="status" className="py-3 text-xs text-mirai-text-muted">予算の推移を読み込み中…</p>;
  if (data.points.length === 0) return <p className="py-3 text-xs text-mirai-text-muted">{data.sheetYear}年版レビューシートにこの事業の予算推移の記載はありません。</p>;

  const points = budgetYears(data, comparisonYear);
  const firstYear = points[0].fiscalYear;
  const lastYear = points[points.length - 1].fiscalYear;
  const selectYear = (year: number) => {
    if (comparisonYear !== undefined) setSelectedYear(year);
  };
  const max = Math.max(0, ...points.flatMap(point => series.map(item => point[item.key] ?? 0)));
  const dims = SIZES[size];
  const PLOT_LEFT = dims.plotLeft;
  const k = Math.min(1, Math.max(0.6, scale));
  const heightScale = size === 'large' && width < 440 ? 0.65 : k;
  const chartH = Math.round(dims.chartH * heightScale);
  const plotTop = Math.round(dims.plotTop * k);
  const plotBottom = chartH - Math.round((dims.chartH - dims.plotBottom) * k);
  const axisLabelY = chartH - Math.round((dims.chartH - dims.axisLabelY) * k);
  const tickPx = size === 'large' && width < 340 ? 10 : Math.max(8, Math.round(dims.tickPx * k));
  const textPx = Math.max(10, Math.round(dims.textPx * k));
  const legendPx = Math.max(9, Math.round(dims.legendPx * k));
  const plotWidth = width - PLOT_LEFT - PLOT_RIGHT_PAD;
  const step = points.length === 1 ? plotWidth : plotWidth / (points.length - 1);
  const x = (index: number) => points.length === 1 ? PLOT_LEFT + plotWidth / 2 : PLOT_LEFT + index * step;
  const y = (amount: number) => plotBottom - amount / (max || 1) * (plotBottom - plotTop);
  // 狭い場合にも比較対象の年のラベルは残す。ヒット領域は全年度に置く。
  const labelEvery = Math.max(1, Math.ceil((tickPx * 2.8) / step));
  const active = points.find(point => point.fiscalYear === activeYear);

  return <section className="pb-1 pt-2" aria-label="予算・執行額の推移">
    {data.sheetYear !== response.sheetYear && (
      <p className="mb-2 rounded-lg bg-mirai-surface px-3 py-2 text-xs leading-relaxed text-mirai-text-secondary">
        {response.sheetYear}年版にこの事業の推移がないため、{data.sheetYear}年版の記載だけで比較しています。
      </p>
    )}
    {/* 見出し・凡例・出典を 1 行にまとめる（狭い幅では凡例が次の行へ折り返す） */}
    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
      <h3 className="font-bold text-mirai-text" style={{ fontSize: textPx }}>予算・執行額の推移</h3>
      <div className="flex flex-wrap gap-x-2.5 text-mirai-text-secondary" style={{ fontSize: legendPx }}>
        {series.map(item => <span key={item.key} className="inline-flex items-center gap-1"><span aria-hidden="true" className="inline-block w-3 border-t-2" style={{ borderColor: item.color, borderStyle: item.legend }} />{item.label}</span>)}
      </div>
      <a href={data.sourceUrl} target="_blank" rel="noopener noreferrer" className="ml-auto text-mirai-text-muted hover:underline" style={{ fontSize: legendPx }} title={`${data.sheetYear}年版レビューシートの訂正を含む記載値。取得日：${new Date(data.retrievedAt).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' })}。予算現額は補正・繰越等を含みます。概算要求は前年度のシートに記載された翌年度要求額（この事業の分）です。`}>出典 ↗</a>
    </div>
    <div ref={chartRef} className="relative mt-1"
      // タッチ後の互換マウスイベントで、タップして開いた金額を消さない。
      onPointerLeave={event => { if (event.pointerType !== 'touch') setActiveYear(null); }}
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setActiveYear(null); } }}>
    <svg width={width} height={chartH} viewBox={`0 0 ${width} ${chartH}`} className="block" role="group" aria-label={`${firstYear}〜${lastYear}年度の予算・執行額。グラフに触れると金額を表示します。${selectedYear !== undefined ? '年度を選ぶと前年と比較します。' : ''}`}>
      {selectedYear !== undefined && selectedYear > firstYear && <rect aria-hidden="true" x={x(selectedYear - firstYear - 1)}
        y={plotTop} width={step} height={plotBottom - plotTop} className="fill-mirai-surface-teal" />}
      {selectedYear !== undefined && <line x1={x(selectedYear - firstYear)} x2={x(selectedYear - firstYear)}
        y1={plotTop} y2={plotBottom} stroke="currentColor" strokeDasharray="3 3" className="text-mirai-text-muted" />}
      {(max === 0 ? [0] : dims.gridRatios).map(ratio => <g key={ratio}>
        <line x1={PLOT_LEFT} x2={width - PLOT_RIGHT_PAD} y1={y(max * ratio)} y2={y(max * ratio)} stroke="currentColor" className="text-mirai-border" />
        <text x={PLOT_LEFT - 5} y={y(max * ratio) + 3} textAnchor="end" fontSize={tickPx} fill="currentColor" className="text-mirai-text-muted">{formatBudgetFromYen(max * ratio)}</text>
      </g>)}
      {series.map(item => {
        let previous = false;
        const path = points.map((point, i) => {
          const value = point[item.key];
          if (value === null) { previous = false; return ''; }
          const command = `${previous ? 'L' : 'M'}${x(i)},${y(value)}`;
          previous = true;
          return command;
        }).join(' ');
        return <g key={item.key}>
          <path d={path} fill="none" stroke={item.color} strokeWidth={dims.strokeWidth} strokeDasharray={item.dash} strokeLinecap={item.key === 'request' ? 'round' : undefined} />
          {points.map((point, i) => point[item.key] !== null && <circle key={point.fiscalYear} cx={x(i)} cy={y(point[item.key]!)} r={point.fiscalYear === activeYear || point.fiscalYear === selectedYear ? dims.activeDotR : dims.dotR} fill={item.color} />)}
        </g>;
      })}
      {points.map((point, i) => <g key={point.fiscalYear}>
        {((selectedYear ?? lastYear) - point.fiscalYear) % labelEvery === 0 && <text x={x(i)} y={axisLabelY} textAnchor="middle" fontSize={tickPx} fill="currentColor"
          className={point.fiscalYear === selectedYear ? 'font-bold text-primary-accent' : 'text-mirai-text-muted'}>{point.fiscalYear}</text>}
        <rect x={points.length === 1 ? PLOT_LEFT : i === 0 ? PLOT_LEFT - 8 : x(i) - step / 2} y={0} width={points.length === 1 ? plotWidth : (i === 0 || i === points.length - 1) ? step / 2 + 8 : step} height={chartH} fill="transparent"
          tabIndex={0} role="button" aria-label={`${point.fiscalYear}年度の金額`} aria-describedby={activeYear === point.fiscalYear ? tooltipId : undefined}
          aria-pressed={selectedYear === undefined ? undefined : selectedYear === point.fiscalYear}
          onPointerMove={event => { setPointer({ x: event.clientX, y: event.clientY }); setActiveYear(point.fiscalYear); }}
          onFocus={event => { const bounds = event.currentTarget.getBoundingClientRect(); setPointer({ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }); setActiveYear(point.fiscalYear); }}
          onBlur={() => setActiveYear(null)} onClick={event => { if (event.detail > 0) setPointer({ x: event.clientX, y: event.clientY }); setActiveYear(point.fiscalYear); selectYear(point.fiscalYear); }}
          onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setActiveYear(point.fiscalYear); selectYear(point.fiscalYear); } }} />
      </g>)}
    </svg>
    {active && createPortal(<div id={tooltipId} role="tooltip" className="pointer-events-none fixed z-[100] w-[220px] rounded-md border border-border bg-card p-2 text-[11px] leading-[17px] shadow-lg"
      style={{ left: `clamp(8px, ${pointer.x - 110}px, calc(100vw - 228px))`, top: pointer.y < 190 ? `min(${pointer.y + 12}px, calc(100dvh - 182px))` : pointer.y - 12, transform: pointer.y < 190 ? undefined : 'translateY(-100%)' }}>
      <p className="mb-1 font-bold text-mirai-text">{active.fiscalYear}年度</p>
      {tooltipRows.map(item => {
        const amount = active[item.key];
        if (!('color' in item) && amount === null) return null;
        const pending = item.key === 'executedAmount' && active.fiscalYear >= data.sheetYear;
        return <div key={item.key} className={`flex justify-between gap-2 ${item.key === 'totalBudget' ? 'border-t border-mirai-border' : ''}`}>
          <span className="text-mirai-text-secondary" style={{ color: 'color' in item ? item.color : undefined }}>{item.label}</span>
          <span className="tabular-nums text-mirai-text">{amount === null ? (pending ? '未確定' : '未記載') : tooltipYen(amount)}</span>
        </div>;
      })}
      {active.carryoverToNext !== null && <div className="flex justify-between gap-2 text-mirai-text-secondary">
        <span>翌年度への繰越し</span><span className="tabular-nums">{tooltipYen(active.carryoverToNext)}</span>
      </div>}
    </div>, document.body)}
    </div>
    {selectedYear !== undefined && <BudgetYearComparison years={points} year={selectedYear} sheetYear={data.sheetYear}
      hasCarryoverToNextColumn={data.hasCarryoverToNextColumn} narrow={width < 460} onYearChange={selectYear} />}
  </section>;
}
