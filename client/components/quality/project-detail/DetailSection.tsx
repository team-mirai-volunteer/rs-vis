'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { cn } from '@/lib/utils';

/**
 * 事業詳細ダイアログの 1 節。見出し（h2）＋本文。
 * 本文が空（中の共有部品がすべて null を返した）ときは節ごと隠す（目次からも消える）。
 */
export function DetailSection({ id, title, label, lead, children, className }: {
  id: string;
  /** 見出し。中の部品が自分の見出しを持つ節（予算・執行の推移など）は省いて label だけ渡す */
  title?: string;
  /** 見出しを出さないときの節の名前（読み上げ用） */
  label?: string;
  /** 見出しの右に並べる補足（件数・外部リンクなど） */
  lead?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section id={id} aria-labelledby={title ? `${id}-heading` : undefined} aria-label={title ? undefined : label}
      className={cn('scroll-mt-14 lg:scroll-mt-0 border-b border-mirai-border px-6 py-4 lg:px-8 lg:py-6 [&:has(>[data-section-body]:empty)]:hidden', className)}>
      {title && (
        <div className="mb-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 lg:mb-3">
          <h2 id={`${id}-heading`} className="m-0 text-base font-bold text-mirai-text">{title}</h2>
          {lead}
        </div>
      )}
      <div data-section-body>{children}</div>
    </section>
  );
}

/** 節の見出しの文字サイズ（px）。h2（text-base）・推移グラフ（large）・共有部品の見出しをこの大きさにそろえる */
export const SECTION_HEADING_PX = 16;

export interface DetailNavItem { id: string; label: string }

/**
 * 目次の状態。描かれていない（隠れた・未取得で null の）節は目次から外し、
 * スクロール位置から今読んでいる節を出す。
 */
export function useDetailNav(scrollRef: RefObject<HTMLElement | null>, items: readonly DetailNavItem[], projectKey: string) {
  const [visible, setVisible] = useState<string[]>(() => items.map(i => i.id));
  const [active, setActive] = useState<string | null>(items[0]?.id ?? null);
  const jumpTarget = useRef<HTMLElement | null>(null);
  const key = items.map(i => i.id).join(',');

  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    const update = () => {
      const rootTop = root.getBoundingClientRect().top;
      // 画面の幅で節の並び（DOM の順）が変わるので、目次は items の順ではなく描かれている順に並べる
      const els = items
        .map(({ id }) => document.getElementById(id))
        .filter((el): el is HTMLElement => !!el && el.getClientRects().length > 0 && el.offsetHeight > 0
          // スクロール領域の外（デスクトップでは見出しの右上にあるみんなの意見）は常に見えているので目次に出さない
          && root.contains(el))
        .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
      const shown = els.map(el => el.id);
      // 頭が上端から 96px 以内まで来た節のうち一番下のもの。横に並んだ節（AI 評価｜予算・執行）は頭が同じ高さなので先の方を取る
      let current: string | null = shown[0] ?? null;
      let currentTop = -Infinity;
      for (const el of els) {
        const top = el.getBoundingClientRect().top - rootTop;
        if (top <= 96 && top > currentTop + 1) { current = el.id; currentTop = top; }
      }
      // 一番下までスクロールしたら最後の節（短い節は上端まで来ない）
      if (root.scrollTop + root.clientHeight >= root.scrollHeight - 4 && shown.length > 0) current = shown[shown.length - 1];
      setVisible(prev => (prev.join(',') === shown.join(',') ? prev : shown));
      setActive(current);
    };
    update();
    const controller = new AbortController();
    const options = { passive: true, signal: controller.signal };
    root.addEventListener('scroll', update, options);
    const release = () => { jumpTarget.current = null; };
    // 目次を押した直後に上の節が読み込まれても、選んだ節を見失わないようにする。
    // 自分でスクロール・タップ・キー操作を始めた後は位置を補正しない。
    for (const event of ['wheel', 'pointerdown', 'keydown']) root.addEventListener(event, release, options);
    const ro = new ResizeObserver(() => {
      const target = jumpTarget.current;
      if (target && root.contains(target) && target.offsetHeight > 0) {
        target.scrollIntoView({ behavior: 'instant', block: 'start' });
      }
      update();
    });
    Array.from(root.children).forEach(c => ro.observe(c));
    return () => { release(); controller.abort(); ro.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- items は key で比較する
  }, [scrollRef, key, projectKey]);

  const jump = (id: string) => {
    jumpTarget.current = document.getElementById(id);
    jumpTarget.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const byId = new Map(items.map(i => [i.id, i]));
  return { items: visible.map(id => byId.get(id)).filter((i): i is DetailNavItem => !!i), active, jump };
}

/** デスクトップ: 左の縦の目次。狭い画面: 上に貼りつく横並びの目次 */
export function DetailNav({ nav, variant }: { nav: ReturnType<typeof useDetailNav>; variant: 'side' | 'bar' }) {
  const barRef = useRef<HTMLElement>(null);
  // 上に貼りつく目次バーの高さを --detail-nav-h として兄弟の領域へ渡す（節の中で貼りつく見出しがその下に付く）
  useLayoutEffect(() => {
    const bar = barRef.current;
    const host = bar?.parentElement;
    if (!bar || !host) return;
    const update = () => host.style.setProperty('--detail-nav-h', `${bar.offsetHeight}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(bar);
    return () => { observer.disconnect(); host.style.removeProperty('--detail-nav-h'); };
  }, [variant]);
  // 目次バーは横に流れるので、いま読んでいる節の項目が見える位置まで横に送る（縦のスクロールは動かさない）
  useEffect(() => {
    const bar = barRef.current;
    const item = bar?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!bar || !item) return;
    const left = item.offsetLeft; // 目次バーは sticky（位置指定あり）なので項目の位置はバーの左端から
    if (left < bar.scrollLeft) bar.scrollTo({ left: left - 16, behavior: 'smooth' });
    else if (left + item.offsetWidth > bar.scrollLeft + bar.clientWidth) bar.scrollTo({ left: left + item.offsetWidth - bar.clientWidth + 16, behavior: 'smooth' });
  }, [nav.active]);
  if (variant === 'bar') {
    return (
      <nav ref={barRef} aria-label="この事業の目次" className="sticky top-0 z-20 flex gap-1 overflow-x-auto [scrollbar-width:none] border-b border-mirai-border bg-card px-4 py-2">
        {nav.items.map(i => (
          <button key={i.id} type="button" onClick={() => nav.jump(i.id)} aria-current={nav.active === i.id ? 'true' : undefined}
            className={cn('shrink-0 rounded-full px-3 py-1 text-xs font-bold whitespace-nowrap',
              nav.active === i.id ? 'bg-mirai-surface-teal text-primary-accent' : 'text-mirai-text-muted hover:text-mirai-text')}>
            {i.label}
          </button>
        ))}
      </nav>
    );
  }
  return (
    <nav aria-label="この事業の目次" className="sticky top-0 py-6 pl-6 pr-2">
      <ul className="m-0 list-none space-y-0.5 p-0">
        {nav.items.map(i => (
          <li key={i.id}>
            <button type="button" onClick={() => nav.jump(i.id)} aria-current={nav.active === i.id ? 'true' : undefined}
              className={cn('w-full border-l-2 py-1.5 pl-3 text-left text-sm',
                nav.active === i.id ? 'border-primary font-bold text-primary-accent' : 'border-transparent text-mirai-text-muted hover:text-mirai-text')}>
              {i.label}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
