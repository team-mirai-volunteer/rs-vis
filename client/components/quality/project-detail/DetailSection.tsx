'use client';

import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { cn } from '@/lib/utils';

/**
 * 事業詳細ダイアログの 1 節。見出し（h2）＋本文。
 * 本文が空（中の共有部品がすべて null を返した）ときは節ごと隠す（目次からも消える）。
 */
export function DetailSection({ id, title, lead, children, className }: {
  id: string;
  title: string;
  /** 見出しの右に並べる補足（件数・外部リンクなど） */
  lead?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`}
      className={cn('scroll-mt-14 lg:scroll-mt-0 border-b border-mirai-border px-6 py-4 lg:px-8 lg:py-6 [&:has(>[data-section-body]:empty)]:hidden', className)}>
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 id={`${id}-heading`} className="m-0 text-base lg:text-lg font-bold text-mirai-text">{title}</h2>
        {lead}
      </div>
      <div data-section-body className="mt-2 lg:mt-3">{children}</div>
    </section>
  );
}

export interface DetailNavItem { id: string; label: string }

/**
 * 目次の状態。描かれていない（隠れた・未取得で null の）節は目次から外し、
 * スクロール位置から今読んでいる節を出す。
 */
export function useDetailNav(scrollRef: RefObject<HTMLElement | null>, items: readonly DetailNavItem[]) {
  const [visible, setVisible] = useState<string[]>(() => items.map(i => i.id));
  const [active, setActive] = useState<string | null>(items[0]?.id ?? null);
  const key = items.map(i => i.id).join(',');

  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    const update = () => {
      const rootTop = root.getBoundingClientRect().top;
      const shown: string[] = [];
      let current: string | null = null;
      for (const { id } of items) {
        const el = document.getElementById(id);
        if (!el || el.getClientRects().length === 0 || el.offsetHeight === 0) continue;
        shown.push(id);
        // 横の列（デスクトップのみんなの意見）は常に上端にあるので、今読んでいる節の判定には使わない
        if (el.closest('aside')) continue;
        // 節の頭が上端から 96px 以内まで来たらその節を読んでいるとみなす
        if (current === null || el.getBoundingClientRect().top - rootTop <= 96) current = id;
      }
      // 一番下までスクロールしたら最後の節（短い節は上端まで来ない）
      if (root.scrollTop + root.clientHeight >= root.scrollHeight - 4 && shown.length > 0) current = shown[shown.length - 1];
      setVisible(prev => (prev.join(',') === shown.join(',') ? prev : shown));
      setActive(current);
    };
    update();
    root.addEventListener('scroll', update, { passive: true });
    // 共有部品は後から読み込まれて高さが変わる・null から中身が出るので、中身の大きさの変化でも測り直す
    const ro = new ResizeObserver(update);
    Array.from(root.children).forEach(c => ro.observe(c));
    return () => { root.removeEventListener('scroll', update); ro.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- items は key で比較する
  }, [scrollRef, key]);

  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return { items: items.filter(i => visible.includes(i.id)), active, jump };
}

/** デスクトップ: 左の縦の目次。狭い画面: 上に貼りつく横並びの目次 */
export function DetailNav({ nav, variant }: { nav: ReturnType<typeof useDetailNav>; variant: 'side' | 'bar' }) {
  if (variant === 'bar') {
    return (
      <nav aria-label="この事業の目次" className="sticky top-0 z-20 flex gap-1 overflow-x-auto border-b border-mirai-border bg-card px-4 py-2">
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
