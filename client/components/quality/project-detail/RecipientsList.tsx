'use client';

import { useMemo, useRef, useState } from 'react';
import { Link2, Loader2 } from 'lucide-react';
import type { RecipientRow } from '@/app/lib/api/quality-recipients-loader';
import { externalCorporateLinks } from '@/app/lib/api/links';
import { isOthersRowName, othersLabel, othersTitle } from '@/app/lib/others-count';
import { NoRecipientsNote } from '@/client/components/unified-budget/UnifiedProjectBlocks';
import { contractLines } from '@/app/lib/contract-method';
import { Button } from '@/components/ui/button';
import { RecipientHoverLayer, type RecipientHover, type RecipientHoverHandle } from '@/client/components/RecipientHoverCard';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import { STATUS_META } from '@/client/components/quality/score-meta';
import { ContractMethodBadge } from '../ContractMethodBadge';

function CorporateNumber({ value }: { value: string | undefined }) {
  const cn = value?.trim() ?? '';
  if (!cn) return <span className="text-mirai-text-placeholder">—</span>;
  // 有効な法人番号のみ gBizINFO へリンク。番号はコピペ用に選択可能なテキストのままにし、移動はアイコンだけ
  const links = externalCorporateLinks(cn);
  if (!links) {
    return (
      <span className="tabular-nums text-[11px] lg:text-xs text-status-warn font-bold" title={`法人番号の形式が不正（誤記載の疑い）: ${cn}`}>
        {cn}<span className="ml-0.5">⚠ 形式不正</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 tabular-nums text-[11px] lg:text-xs leading-none text-mirai-text-subtle" title={cn}>
      <span className="select-text leading-none">{cn}</span>
      <a href={links.gbizinfo} target="_blank" rel="noopener noreferrer" title={`gBizINFO で法人番号を確認: ${cn}`}
        aria-label={`gBizINFO で法人番号 ${cn} を確認（新しいタブで開く）`}
        // 押しやすいよう見た目より広い当たり（24px 四方）を取る
        className="-m-1.5 inline-flex shrink-0 items-center rounded p-1.5 text-primary outline-none hover:text-primary-accent focus-visible:ring-2 focus-visible:ring-primary/50" onClick={e => e.stopPropagation()}>
        <Link2 className="block size-3" aria-hidden="true" />
      </a>
    </span>
  );
}

export type RecipientSort = 'amount' | 'chain';
/** 一度に並べる行数。残りは「残りを表示」で出す（数千件の事業で描画が重くならないように） */
const PAGE = 100;

const chainText = (row: RecipientRow) => (row.chain ? (row.chain.startsWith('組織→') ? row.chain.slice('組織→'.length) : row.chain) : row.b);

/** 委託の段を人が読める形に。再委託の無い行はブロック記号（A など）だけなので「ブロック A」と出す */
const chainLabel = (row: RecipientRow) => {
  const chain = chainText(row);
  if (!chain) return '';
  return chain.includes('→') ? `委託 ${chain}` : `ブロック ${chain}`;
};

function sortRows(rows: RecipientRow[], sort: RecipientSort): RecipientRow[] {
  const byAmount = (a: RecipientRow, b: RecipientRow) => (b.a2 ?? -1) - (a.a2 ?? -1);
  return [...rows].sort(sort === 'amount' ? byAmount : (a, b) => chainText(a).localeCompare(chainText(b), 'ja', { numeric: true }) || byAmount(a, b));
}

/** 支出比。1%未満は「<1%」、金額が無ければ空 */
function shareOf(amount: number | null, total: number): { label: string; ratio: number } | null {
  if (amount === null || amount <= 0 || total <= 0) return null;
  const ratio = amount / total;
  return { label: ratio >= 0.01 ? `${Math.round(ratio * 100)}%` : '<1%', ratio };
}

/** 行に出す確認状況のバッジ。OK・行政機関・補助辞書は大半の行に付くので行には出さず、開いた詳細に回す */
const OPAQUE_DESC = '支出先名が「その他」「〇〇等」など、相手を特定できない書き方にあたります（キーワードに一致）。';

function RowBadge({ row }: { row: RecipientRow }) {
  // 説明は行を開いた詳細（名称の確認）に出す。title を付けるとホバーカードとブラウザのツールチップが重なる
  if (row.o) return <span className="shrink-0 rounded-md bg-status-warn-bg px-1.5 py-0.5 text-[10px] font-bold text-status-warn-fg">個別記載なし</span>;
  if (row.s !== 'invalid' && row.s !== 'unknown') return null;
  const sm = STATUS_META[row.s];
  return <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${sm.cls}`}>{sm.label}</span>;
}

/** 行を開いたときの詳細（委託チェーン・役割・契約・法人番号・名称の確認） */
function RecipientFacts({ row, othersNote }: { row: RecipientRow; othersNote: string | null }) {
  const sm = STATUS_META[row.s];
  const facts: [string, React.ReactNode][] = [];
  if (othersNote) facts.push(['まとめた行', <span key="o" className="whitespace-pre-line">{othersNote}</span>]);
  if (chainText(row)) facts.push([chainText(row).includes('→') ? '委託チェーン' : 'ブロック', chainText(row)]);
  if (row.role) facts.push(['役割', row.role]);
  if (row.cc) facts.push(['契約概要', row.cc]);
  if (row.m) {
    facts.push(['契約方式', <span key="m" className="inline-flex flex-wrap items-center gap-x-2">
      <ContractMethodBadge method={row.m} text={row.mt} applicants={row.ap} bidRate={row.br} />
      {row.br !== undefined && <span className="tabular-nums text-mirai-text-muted">落札率 {row.br.toFixed(1)}%</span>}
    </span>]);
  }
  facts.push(['法人番号', <CorporateNumber key="c" value={row.cn} />]);
  facts.push(['名称の確認', row.o
    ? <span key="s"><span className="mr-1.5 rounded-md bg-status-warn-bg px-1.5 py-0.5 text-[10px] font-bold text-status-warn-fg">個別記載なし</span>{OPAQUE_DESC}</span>
    : <span key="s"><span className={`mr-1.5 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${sm.cls}`}>{sm.label}</span>{sm.desc}</span>]);
  return (
    <dl className="grid grid-cols-[5rem_minmax(0,1fr)] sm:grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs leading-relaxed">
      {facts.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-mirai-text-muted">{label}</dt>
          <dd className="min-w-0 break-words text-mirai-text-secondary">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * 事業詳細の支出先一覧。サンキー図の詳細パネルと同じく「支出先名｜金額」の1行を金額の大きい順に並べ、
 * マウスを載せると契約の概要をカードで出す。行を押すと委託チェーン・役割・契約・法人番号をその場で開く。
 * 絞り込み（ブロック・検索語）は親が済ませた行を受け取る。toolbar（検索欄・ブロックの切り替え）は
 * 列見出しと一緒に上へ貼りつけ、一覧を読み進めても絞り込みと並び替えに手が届くようにする。
 */
export function RecipientsList({ rows: filtered, rowId, total, spendNetTotal, showChain, sort, onSortChange, emptyMessage, toolbar, notes }: {
  rows: RecipientRow[];
  /** 行の安定した識別子（元の一覧での位置）。並び替え・絞り込みで開いた行がずれないように使う */
  rowId: (row: RecipientRow) => number;
  /** 絞り込む前の件数（見出しに「11 / 33件」と出す） */
  total: number;
  spendNetTotal: number;
  /** 行に委託の段（A、A→B など）を添える。複数ブロックを混ぜて並べるとき、同名の行を見分けるため */
  showChain?: boolean;
  /** 並び順は親が持つ（タブを行き来しても戻らないように） */
  sort: RecipientSort;
  onSortChange: (sort: RecipientSort) => void;
  /** 0件のときの文言（既定は「該当する支出先はありません。」） */
  emptyMessage?: string;
  toolbar?: React.ReactNode;
  /** 一覧の下に置く補足（絞り込んだブロックの委託元・差額）。見出しと行の間に挟むと表が分断されるため下に置く */
  notes?: React.ReactNode;
}) {
  const [openId, setOpenId] = useState<number | null>(null);
  const [limit, setLimit] = useState(PAGE);
  // カードの座標はカード側が持つ（ここで state にすると、マウスが動くたびに全行を描き直す）
  const hoverCard = useRef<RecipientHoverHandle>(null);

  const rows = useMemo(() => sortRows(filtered, sort), [filtered, sort]);
  // 絞り込みや並びが変わったら「残りを表示」で広げた件数を戻す
  const [limitFor, setLimitFor] = useState(rows);
  if (limitFor !== rows) { setLimitFor(rows); setLimit(PAGE); }
  // 絞り込みが変わったら開いた行を閉じる（並び替えだけなら開いたまま）。消えた行が開いたことになっていると、
  // ホバーカードが出ないままになる
  const [openFor, setOpenFor] = useState(filtered);
  if (openFor !== filtered) { setOpenFor(filtered); setOpenId(null); }
  const shown = rows.slice(0, limit);
  const anyOpen = openId !== null && shown.some(r => rowId(r) === openId);
  const remaining = rows.length - shown.length;

  // 並び順と列見出し。スマホでは貼りつく帯が画面を食うので、検索とブロックの切り替えだけを貼りつけ、これは流す
  const header = (cls: string) => (
    <div className={`items-center gap-2 px-1 py-1.5 text-[11px] lg:text-xs text-mirai-text-muted ${cls}`}>
      <span className="flex flex-1 items-center gap-1" role="group" aria-label="並び順">
        {([['amount', '金額順'], ['chain', '委託順']] as const).map(([key, label]) => (
          <Button key={key} variant="ghost" size="xs" aria-pressed={sort === key} onClick={() => onSortChange(key)}
            title={key === 'chain' ? '委託チェーン（A→B→C）の順。同じ段の中は金額の大きい順' : '金額の大きい順'}
            className={`h-auto min-h-7 px-2 py-1 text-[11px] lg:min-h-0 lg:py-0.5 lg:text-xs ${sort === key ? 'bg-mirai-surface font-bold text-mirai-text' : 'font-normal text-mirai-text-muted'}`}>
            {label}
          </Button>
        ))}
        <span className="ml-1 tabular-nums" aria-live="polite">{rows.length !== total ? `${rows.length.toLocaleString()} / ${total.toLocaleString()}件` : `${total.toLocaleString()}件`}</span>
      </span>
      <span className="hidden w-36 shrink-0 sm:block">契約方式</span>
      <span className="shrink-0 text-right sm:w-20 lg:w-24">金額</span>
      <span className="hidden w-[5.5rem] shrink-0 text-right sm:block" title="実質支出額（再委託を除く支出）に対する割合。棒の長さも同じ割合">支出比</span>
    </div>
  );

  return (
    // 横に広い画面で名前と金額が離れすぎないよう、行の幅を抑える
    <div className="max-w-4xl text-xs lg:text-sm">
      {/* 狭い画面では目次バー（高さは --detail-nav-h）の下に貼りつく */}
      <div className="sticky top-[var(--detail-nav-h,0px)] z-10 -mx-1 border-b border-mirai-border bg-card px-1 pt-1.5 max-sm:pb-1.5">
        {toolbar}
        {header('hidden sm:flex')}
      </div>
      {header('flex border-b border-border sm:hidden')}
      {rows.length === 0 && <p className="py-2 text-xs lg:text-sm text-mirai-text-muted">{emptyMessage ?? '該当する支出先はありません。'}</p>}
      <ul className="m-0 list-none p-0">
        {shown.map(row => {
          const id = rowId(row);
          const open = openId === id;
          const othersCount = row.oc !== undefined && row.ot !== undefined ? { n: row.oc, t: row.ot } : null;
          const isOthers = isOthersRowName(row.n);
          const label = isOthers ? othersLabel(row.n, othersCount) : row.n;
          const othersNote = isOthers ? othersTitle(othersCount) : null;
          const share = shareOf(row.a2, spendNetTotal);
          const hoverAt = (x: number, y: number): RecipientHover => ({
            x, y, name: row.n, title: label, subtitle: chainLabel(row) || undefined, amount: row.a2 ?? Number.NaN,
            note: othersNote ?? undefined, contracts: row.cc ? [row.cc] : [],
            lines: contractLines([{ text: row.cc, m: row.m, mt: row.mt, ap: row.ap }]), year: null, pids: [],
          });
          return (
            <li key={id} className={`border-b border-border ${open ? 'bg-mirai-surface' : ''}`}>
              <button type="button" aria-expanded={open}
                onClick={() => { hoverCard.current?.hide(); setOpenId(open ? null : id); }}
                // 開いた詳細を読んでいる間はカードを出さない（下の行のカードが詳細の上にかぶさるため）
                onPointerEnter={e => { if (e.pointerType === 'mouse' && !anyOpen) hoverCard.current?.show(hoverAt(e.clientX, e.clientY)); }}
                onPointerMove={e => { if (e.pointerType === 'mouse') hoverCard.current?.move(e.clientX, e.clientY); }}
                onPointerLeave={() => hoverCard.current?.hide()}
                className="flex w-full items-center gap-2 px-1 py-1.5 text-left transition-colors hover:bg-mirai-surface">
                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                  <span className={`shrink-0 text-[10px] text-mirai-text-placeholder transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden="true">▶</span>
                  <span className="truncate text-mirai-text-secondary">{label}</span>
                  {showChain && chainText(row) && (
                    <span className="shrink-0 rounded bg-card px-1 text-[10px] tabular-nums text-mirai-text-muted ring-1 ring-inset ring-mirai-border">{chainText(row)}</span>
                  )}
                  <RowBadge row={row} />
                </span>
                <span className="hidden w-36 shrink-0 sm:flex">
                  {row.m && <ContractMethodBadge method={row.m} text={row.mt} applicants={row.ap} bidRate={row.br} />}
                </span>
                <span className="shrink-0 text-right tabular-nums text-mirai-text sm:w-20 lg:w-24">
                  {row.a2 === null ? <span className="text-mirai-text-placeholder">—</span> : formatBudgetFromYen(row.a2)}
                </span>
                <span className="hidden w-[5.5rem] shrink-0 items-center justify-end gap-1.5 tabular-nums text-mirai-text-muted sm:flex">
                  {share && <>
                    {/* 棒の長さは右の数字と同じ割合（全体を 100%）。背景は行の地と別の色にして、開いた行でも読めるようにする */}
                    <span className="h-1.5 w-10 overflow-hidden rounded-full bg-mirai-border/60" aria-hidden="true">
                      <span className="block h-full rounded-full bg-primary/70" style={{ width: `${Math.max(3, Math.min(100, share.ratio * 100))}%` }} />
                    </span>
                    <span className="w-8 text-right">{share.label}</span>
                  </>}
                </span>
              </button>
              {open && <div className="px-1 pb-2.5 pt-0.5 sm:pl-5"><RecipientFacts row={row} othersNote={othersNote} /></div>}
            </li>
          );
        })}
      </ul>
      {remaining > 0 && (
        <Button variant="ghost" size="sm" onClick={() => setLimit(l => l + PAGE * 5)} className="mt-1 w-full text-xs text-primary-accent">
          {remaining <= PAGE * 5 ? `残り ${remaining.toLocaleString()}件を表示` : `さらに ${(PAGE * 5).toLocaleString()}件を表示（残り ${remaining.toLocaleString()}件）`}
        </Button>
      )}
      {notes && <div className="mt-2">{notes}</div>}
      <RecipientHoverLayer ref={hoverCard} />
    </div>
  );
}

/** 支出先の取得状態に応じた案内（読み込み中・失敗・0 件） */
export function RecipientsStatus({ recipients, error }: { recipients: RecipientRow[] | null; error: boolean }) {
  if (error) return <p className="py-2 text-xs lg:text-sm text-mirai-text-muted">支出先を取得できませんでした。時間をおいて詳細を開き直してください。</p>;
  if (recipients === null) {
    return (
      <p className="flex items-center gap-2 py-2 text-xs lg:text-sm text-mirai-text-muted">
        <Loader2 className="size-3 animate-spin" aria-hidden="true" />読み込み中...
      </p>
    );
  }
  if (recipients.length === 0) return <NoRecipientsNote className="py-2 text-xs" />;
  return null;
}
