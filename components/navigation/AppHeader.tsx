'use client';

import { fiscalNavigationUrl, LATEST_SHEET_YEAR } from '@/app/lib/rs-fiscal-year';
import Link from 'next/link';
import { createContext, useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { usePathname } from 'next/navigation';
import { BarChart3, Landmark, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { PageNavMenu } from './PageNavMenu';
import { PAGES, PRIMARY_PAGES, PRODUCT_NAME, type NavPageHref } from './pages';
import dynamic from 'next/dynamic';

/**
 * AI ナビは開いたときだけ読み込む。ルートレイアウトに置いたことで、エージェント・ツール実行層・基金／事業者の
 * ライブラリが全ページの初期バンドルに乗っていたため（開かない人には不要な数百 KB）。SSR も不要
 */
const AiAssistant = dynamic(() => import('@/client/components/ai/AiAssistant').then(m => m.AiAssistant), { ssr: false });
import { AiResultProvider } from '@/client/lib/ai/result-handler';

// このタブで画面を行き来している間だけ、各画面で作った一覧条件を年度ごとに保持する。
const linkedViews = ['/quality', '/budget-sankey', '/vendors'] as const;
type RememberView = (path: typeof linkedViews[number], year: number, params: string) => void;

type HeaderConfig = { fiscalYear?: number | null; owner: string; position: 'static' | 'fixed'; hasControls: boolean; className?: string };
const DEFAULT_CONFIG: HeaderConfig = { owner: '', position: 'static', hasControls: false };
const HeaderContext = createContext<{
  slot: HTMLDivElement | null;
  configure: Dispatch<SetStateAction<HeaderConfig>>;
  rememberView: RememberView;
} | null>(null);

export function useRememberView() {
  return useContext(HeaderContext)?.rememberView;
}

/** Keep navigation mounted while pages provide their own controls through a portal. */
export function AppHeaderProvider({ children }: { children: ReactNode }) {
  // ソフトキーボードで表示領域だけが縮む端末でも、固定パネルを見える範囲に収める。
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      const bottom = Math.round(viewport.offsetTop + viewport.height);
      if (viewport.scale === 1 && bottom < window.innerHeight) {
        root.style.setProperty('--visible-bottom', `${bottom}px`);
        frame = requestAnimationFrame(() => {
          const input = document.activeElement;
          if (input instanceof HTMLInputElement && input.closest('[data-search-panel]')) {
            input.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }
        });
      } else {
        root.style.removeProperty('--visible-bottom');
      }
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      root.style.removeProperty('--visible-bottom');
    };
  }, []);
  const pathname = usePathname();
  const current = PAGES.find(page => pathname === page.href || pathname.startsWith(`${page.href}/`))?.href ?? '/';
  const [config, configure] = useState(DEFAULT_CONFIG);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [visits, setVisits] = useState<Record<string, string>>({});
  const rememberView = useCallback<RememberView>((path, year, params) => {
    const key = path + '/' + year;
    setVisits(previous => previous[key] === params ? previous : { ...previous, [key]: params });
  }, []);
  const context = useMemo(() => ({ slot, configure, rememberView }), [slot, rememberView]);
  const navigationUrl = (path: NavPageHref) => {
    const year = config.fiscalYear;
    if (year != null && path !== current && linkedViews.some(view => current === view)) {
      const saved = visits[path + '/' + year];
      if (saved) return path + '?' + saved;
    }
    return fiscalNavigationUrl(path, year);
  };
  // AI ナビ（全ページ共通）。ここに 1 つだけ置くので、ページを移動しても会話は消えない
  const [aiOpen, setAiOpen] = useState(false);
  const closeAi = useCallback(() => setAiOpen(false), []);
  const pageLabel = PAGES.find(page => page.href === current)?.navLabel ?? 'トップ';
  // 年度を持つページはその実績年度のシート（実績年度 + 1）、持たないページは最新
  const aiSheetYear = config.fiscalYear != null ? config.fiscalYear + 1 : LATEST_SHEET_YEAR;

  return <HeaderContext.Provider value={context}>
    <AiResultProvider>
      <HeaderFrame current={current} navigationUrl={navigationUrl} config={config} slotRef={setSlot} aiOpen={aiOpen} onToggleAi={() => setAiOpen(v => !v)} />
      <AiAssistant open={aiOpen} onClose={closeAi} sheetYear={aiSheetYear} page={pageLabel} />
      {children}
    </AiResultProvider>
  </HeaderContext.Provider>;
}

/**
 * 全ページ共通の浮島ヘッダー（チームみらいデザインシステム §7「固定ヘッダー」）。
 * 白い rounded-2xl のカードが warm gray の地に浮く。左にワードマークと製品名、
 * 中央（xl 以上）に主要ナビ、右に各ページ固有のコントロール（年度セレクト等）と全件メニュー。
 *
 * 実際の高さを --app-header-h に反映して、文字拡大や折り返しでも本文と重ならないようにする。
 * 狭い端末ではページ固有の操作を2段目に置く。文字拡大時は右側の操作全体が折り返す。
 * - `position="static"`（既定）: 縦 flex のページで最初の子として置く
 * - `position="fixed"`: 全画面キャンバス型ページで使う。キャンバス側は
 *   `top: var(--app-header-h)` から始める（`fixed inset-x-0 bottom-0 top-[var(--app-header-h)]`）
 */
export function AppHeader({
  children,
  position = 'static',
  fiscalYear,
  className,
}: {
  current: NavPageHref | '/';
  fiscalYear?: number | null;
  /** 右側スロット。YearSelect・ViewSelect・「データについて」など、ページ固有のコントロール */
  children?: ReactNode;
  position?: 'static' | 'fixed';
  className?: string;
}) {
  const context = useContext(HeaderContext);
  const owner = useId();
  const hasControls = Boolean(children);
  const configure = context?.configure;
  useLayoutEffect(() => {
    if (!configure) return;
    configure({ owner, position, hasControls, className, fiscalYear });
    return () => configure(previous => previous.owner === owner ? DEFAULT_CONFIG : previous);
  }, [configure, owner, position, hasControls, className, fiscalYear]);

  return <>
    {/* ナビだけのページでは、計測前にも2段目の余白を取らない。タップ途中の本文の移動を防ぐ。 */}
    {position === 'static' && <div aria-hidden="true" className={cn('h-[var(--app-header-h)] shrink-0',
      !hasControls && !context?.slot && 'max-lg:h-[64px]')} />}
    {context?.slot && createPortal(children, context.slot)}
  </>;
}

/** 主要ナビのホバーカードの幅（px） */
const HINT_WIDTH = 280;

function HeaderFrame({ current, navigationUrl, config, slotRef, aiOpen, onToggleAi }: {
  current: NavPageHref | '/';
  config: HeaderConfig;
  navigationUrl: (path: NavPageHref) => string;
  slotRef: (element: HTMLDivElement | null) => void;
  aiOpen: boolean;
  onToggleAi: () => void;
}) {
  const frame = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const header = frame.current;
    if (!header) return;
    const root = document.documentElement;
    const measure = () => root.style.setProperty('--app-header-h', Math.ceil(header.getBoundingClientRect().height) + 'px');
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => { observer.disconnect(); root.style.removeProperty('--app-header-h'); };
  }, []);
  // 主要ナビは右スロットの幅しだいで入り切らなくなる。文字の途中で切れないよう、
  // 収まらない項目は丸ごと隠す（全件は右端のメニューから辿れる）。768px 以上なら幅に応じて出せる分だけ出す（以前は 1280px 未満で全部隠していた）
  const isAnalyze = usePathname().startsWith('/analyze');
  const navRef = useRef<HTMLElement>(null);
  const [fitCount, setFitCount] = useState<number>(PRIMARY_PAGES.length);
  // 主要ナビの項目にホバー・フォーカスしたとき、正式名と説明を小さなカードで出す。
  // ナビは overflow-hidden で測っているので、カードは fixed で項目の下に置く（画面右端は内側に寄せる）
  const [hint, setHint] = useState<{ index: number; left: number; top: number } | null>(null);
  const hintId = useId();
  const showHint = (index: number, element: HTMLElement) => {
    const r = element.getBoundingClientRect();
    setHint({ index, left: Math.max(8, Math.min(r.left, window.innerWidth - HINT_WIDTH - 8)), top: r.bottom + 6 });
  };
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const measure = () => {
      const links = Array.from(nav.children) as HTMLElement[];
      const overflow = links.findIndex(link => link.offsetLeft + link.offsetWidth > nav.clientWidth + 0.5);
      setFitCount(overflow === -1 ? links.length : overflow);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(nav);
    // Web フォント（Noto Sans JP）の読み込み後は文字幅が変わるが、ナビ自体の幅は変わらず observer が発火しないので測り直す
    let active = true;
    void document.fonts?.ready.then(() => { if (active) measure(); });
    return () => {
      active = false;
      observer.disconnect();
    };
  }, []);

  return (
    <header ref={frame}
      data-pan-disabled="true"
      className={cn(
        'pointer-events-none inset-x-0 top-0 z-40 p-3 max-lg:px-[10px] max-lg:py-[5px]',
        config.position === 'fixed' ? 'fixed' : 'absolute',
        config.className
      )}
    >
      <div className="pointer-events-auto flex flex-wrap items-center gap-x-3 rounded-2xl border border-mirai-border bg-card px-4 shadow-xs max-lg:gap-x-1 max-lg:px-[8px] max-lg:py-[3px] min-h-[48px]">
        {/* ブランドマーク。チームみらいのワードマークはいったん外し、丸地のアイコン＋製品名にする */}
        <Link href="/" className="flex min-h-[46px] shrink-0 items-center gap-2 max-lg:gap-1 transition-opacity hover:opacity-80" aria-label={`${PRODUCT_NAME} トップ`}>
          <span aria-hidden="true" className="flex size-7 max-lg:size-[26px] items-center justify-center rounded-full bg-mirai-gradient text-mirai-text">
            <Landmark className="size-4" strokeWidth={2.25} />
          </span>
          <span className="text-[15px] font-bold tracking-normal text-mirai-text">{PRODUCT_NAME}</span>
        </Link>

        <nav ref={navRef} aria-label="主要ビュー" className="relative lg:ml-2 hidden min-w-0 max-w-max items-center gap-0.5 overflow-hidden md:flex md:flex-1">
          {PRIMARY_PAGES.map((item, index) => {
            const isCurrent = item.href === current;
            const fits = index < fitCount;
            return (
              <Link
                key={item.href}
                href={navigationUrl(item.href)}
                aria-current={isCurrent ? 'page' : undefined}
                aria-hidden={fits ? undefined : true}
                tabIndex={fits ? undefined : -1}
                aria-describedby={hint?.index === index ? hintId : undefined}
                onMouseEnter={e => showHint(index, e.currentTarget)}
                onMouseLeave={() => setHint(null)}
                onFocus={e => showHint(index, e.currentTarget)}
                onBlur={() => setHint(null)}
                className={cn(
                  'shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-xs transition-colors',
                  !fits && 'invisible',
                  isCurrent
                    ? 'bg-mirai-surface-teal font-bold text-primary-accent'
                    : 'font-medium text-mirai-text-subtle hover:bg-mirai-surface hover:text-mirai-text'
                )}
              >
                {item.navLabel}
              </Link>
            );
          })}
        </nav>
        {/* 「自分で分析する」はビューではなく入口なので、主要ナビとは縦線で区切って置く */}
        <span aria-hidden="true" className="hidden h-5 w-px shrink-0 bg-mirai-border md:block" />
        <Link
          href="/analyze"
          aria-current={isAnalyze ? 'page' : undefined}
          className={cn(
            'hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-xs transition-colors md:inline-flex',
            isAnalyze
              ? 'bg-mirai-surface-teal font-bold text-primary-accent'
              : 'font-medium text-mirai-text-subtle hover:bg-mirai-surface hover:text-mirai-text'
          )}
        >
          <BarChart3 className="size-3.5" aria-hidden="true" />
          自分で分析する
        </Link>
        {hint && (
          <div
            id={hintId}
            role="tooltip"
            className="pointer-events-none fixed z-[60] rounded-xl border border-mirai-border bg-card px-3 py-2 text-xs leading-relaxed shadow-soft"
            style={{ left: hint.left, top: hint.top, width: HINT_WIDTH }}
          >
            <p className="font-bold text-mirai-text">{PRIMARY_PAGES[hint.index].label}</p>
            <p className="mt-0.5 text-mirai-text-subtle">{PRIMARY_PAGES[hint.index].description}</p>
          </div>
        )}

        {/* 文字拡大で収まらないときは年度・AI・メニューをまとめて次の行へ。スマホではページ固有の操作だけ2段目へ。 */}
        <div className="contents sm:ml-auto sm:flex sm:max-w-full sm:items-center sm:gap-1 lg:gap-3">
          <div ref={slotRef} className={cn('order-last min-h-[46px] min-w-0 basis-full items-center gap-1 overflow-x-auto pb-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:order-none sm:basis-auto sm:pb-0 lg:gap-2 lg:overflow-visible',
            'max-lg:[&_select]:[field-sizing:content] max-lg:[&_select]:pl-[8px] max-lg:[&_select]:pr-[24px] max-lg:[&_select+svg]:right-[5px]',
            config.hasControls ? 'flex' : 'hidden')} />
          <div className="ml-auto flex min-h-[46px] shrink-0 items-center gap-1.5 sm:max-md:gap-1">
            {/* 主要ナビが隠れる幅では AI の左に置く。年度も同じ段に並ぶ幅では余白を詰める。 */}
            <Link
              href="/analyze"
              aria-label="自分で分析する"
              aria-current={isAnalyze ? 'page' : undefined}
              className={cn(
                'inline-flex h-9 shrink-0 items-center gap-0.5 rounded-full border border-mirai-border px-2 text-xs font-bold transition-colors sm:px-1.5 md:hidden',
                isAnalyze ? 'bg-mirai-surface-teal text-primary-accent' : 'bg-card text-mirai-text-subtle hover:bg-mirai-surface'
              )}
            >
              <BarChart3 className="size-4" aria-hidden="true" /><span className="max-[359px]:sr-only">分析</span>
            </Link>
            {/* AI ナビ。全件メニューの左に、同じ体裁の丸ボタンで置く */}
            <Button
              variant="outline"
              size="sm"
              onClick={onToggleAi}
              aria-label="AIに聞く"
              aria-pressed={aiOpen}
              title="AIに聞く（公開データから事業を探す）"
              data-testid="ai-assistant-open"
              className={cn('gap-1 border-mirai-border px-2.5 max-md:px-2 text-xs font-bold', aiOpen ? 'bg-mirai-surface-teal text-primary-accent' : 'text-mirai-text-subtle')}
            >
              <Sparkles className="size-4" />AI
            </Button>
            <PageNavMenu current={current} navigationUrl={navigationUrl} />
          </div>
        </div>
      </div>
    </header>
  );
}
