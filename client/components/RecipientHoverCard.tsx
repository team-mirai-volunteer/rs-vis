'use client';

/**
 * 詳細パネルの支出先の行にホバーしたときのカード（支出先名・金額・主な契約）。
 * 行のクリックは選択の移動に使うので、表示はホバーだけ。
 * ポインタの上側に出す（行の位置で上下が入れ替わると驚くため。パネルの下の方の行でも見切れない）。
 * ただし上に収まらないとき（画面の上端近くの行）だけは下側に出す。上端に寄せると行の文字やポインタにかぶさるため。
 * 横は既定でポインタの右、画面右端に置いたパネルでは side="left" で左に出す。
 * 横は画面端で内側へ寄せ、下側にも収まらないほど高いときは画面の下端に合わせる。
 */
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import { RecipientContractSummary } from './RecipientContractSummary';
import type { ContractLine } from '@/app/lib/contract-method';

export interface RecipientHover {
  x: number;
  y: number;
  /** 支出先名（契約を引くキー） */
  name: string;
  /** 見出し。省略時は支出先名。支出先を選んで事業の行にホバーしたときは事業名を出す */
  title?: string;
  /** 見出しの下の補足（例: 「→ 個人A」） */
  subtitle?: string;
  amount: number;
  /** 金額の下の注記（「その他」行の件数の出どころなど） */
  note?: string;
  /** 手元の契約の概要（1事業の再委託構造から）。無ければ year / pids で取得する */
  contracts?: readonly string[];
  /** 手元の「概要＋契約方式」の行（暫定データなど API で引けないとき）。contracts より優先 */
  lines?: readonly ContractLine[];
  year: number | string | null;
  pids: readonly (string | number)[];
}

const CARD_W = 288;
const OFFSET = 14;
const MARGIN = 8;

export function RecipientHoverCard({ hover, side = 'right' }: { hover: RecipientHover | null; side?: 'left' | 'right' }) {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const visible = hover !== null;
  // 契約の読み込みで高さが変わるので、表示中は高さを追う
  useLayoutEffect(() => {
    const el = ref.current;
    if (!visible || !el) return;
    setHeight(el.getBoundingClientRect().height);
    const observer = new ResizeObserver(() => setHeight(el.getBoundingClientRect().height));
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);
  if (!hover || typeof document === 'undefined') return null;
  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      className="pointer-events-none fixed z-[100] rounded-xl border border-mirai-border bg-card p-2.5 text-xs shadow-soft"
      style={{ width: CARD_W, left: `clamp(${MARGIN}px, ${side === 'left' ? hover.x - OFFSET - CARD_W : hover.x + OFFSET}px, calc(100vw - ${CARD_W + MARGIN}px))`, top: hover.y - OFFSET - height >= MARGIN ? hover.y - OFFSET - height : Math.min(hover.y + OFFSET, Math.max(MARGIN, window.innerHeight - height - MARGIN)) }}
    >
      <p className="font-bold leading-snug text-mirai-text">{hover.title ?? hover.name}</p>
      {hover.subtitle && <p className="text-[11px] text-mirai-text-muted">{hover.subtitle}</p>}
      {Number.isFinite(hover.amount) && <p className="tabular-nums text-mirai-text-secondary">{formatBudgetFromYen(hover.amount)}</p>}
      {hover.note && <p className="mt-1 whitespace-pre-line text-[11px] leading-relaxed text-mirai-text-muted">{hover.note}</p>}
      <RecipientContractSummary className="mt-1.5 border-t border-border pt-1.5" year={hover.year} name={hover.name} pids={hover.pids} contracts={hover.contracts} lines={hover.lines} />
    </div>,
    document.body,
  );
}

/** RecipientHoverLayer を動かす手綱。呼び出し側はこれを ref で持ち、自分の state には座標を置かない */
export interface RecipientHoverHandle {
  /** null は hide と同じ */
  show: (hover: RecipientHover | null) => void;
  /** ポインタに追従させる。表示中でなければ何もしない */
  move: (x: number, y: number) => void;
  hide: () => void;
}

/**
 * 座標を自分で持つホバーカード。行の onMouseMove のたびに親の state を書き換えると、
 * 親（一覧の全行やサンキー図全体）がマウスの1px ごとに描き直されるので、描き直すのはこのカードだけにする。
 * enabled=false の間は出さない（タブを切り替えたときなど）
 */
export const RecipientHoverLayer = forwardRef<RecipientHoverHandle, { side?: 'left' | 'right'; enabled?: boolean }>(
  function RecipientHoverLayer({ side, enabled = true }, ref) {
    const [hover, setHover] = useState<RecipientHover | null>(null);
    useImperativeHandle(ref, () => ({
      show: setHover,
      move: (x, y) => setHover(prev => (prev && (prev.x !== x || prev.y !== y) ? { ...prev, x, y } : prev)),
      hide: () => setHover(null),
    }), []);
    // スクロールするとポインタの下の行が入れ替わるのに mouseleave が来ないことがあるので、スクロールで消す
    const visible = hover !== null;
    useEffect(() => {
      if (!visible) return;
      const hide = () => setHover(null);
      window.addEventListener('scroll', hide, { capture: true, passive: true });
      return () => window.removeEventListener('scroll', hide, { capture: true });
    }, [visible]);
    return <RecipientHoverCard hover={enabled ? hover : null} side={side} />;
  },
);
