'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Link2, Loader2 } from 'lucide-react';
import type { RecipientRow } from '@/app/lib/api/quality-recipients-loader';
import { externalCorporateLinks } from '@/app/lib/api/links';
import { isOthersRowName, othersLabel, othersTitle } from '@/app/lib/others-count';
import { NoRecipientsNote } from '@/client/components/unified-budget/UnifiedProjectBlocks';
import { formatAmount } from '@/client/components/quality/score-format';
import { STATUS_META } from '@/client/components/quality/score-meta';
import { ContractMethodBadge } from '../ContractMethodBadge';

type SortField = 'chain' | 'b' | 's' | 'c' | 'o' | 'a2' | 'pct';

const COL_MAX_WIDTHS = [undefined, 140, 130, 100, 70, 160, undefined, undefined];
// 法人番号列（index 2）は13桁＋gBizINFOアイコンが入るため 130 まで広げる
const COL_DEFAULT_WIDTHS = [200, 100, 130, 84, 68, 130, 160, 160];

const COLUMNS = [
  { label: '支出先名', align: 'left', sort: null, title: undefined },
  { label: '委託チェーン', align: 'left', sort: 'chain', title: '委託チェーン（A→B→C）でソート' },
  { label: '法人番号', align: 'center', sort: 'c', title: '法人番号。番号順でソート（未記入は末尾）。⚠は形式不正（誤記載の疑い）。支出先名の横の OK・未登録などのバッジにカーソルを合わせると判定の意味を表示' },
  { label: '金額', align: 'right', sort: 'a2', title: '個別支出額（CSVの「金額」列）' },
  { label: '支出比', align: 'right', sort: 'pct', title: '実質支出額に対する割合' },
  { label: '契約方式', align: 'left', sort: null, title: '入札・随意契約などの契約方式と応札・応募者数（RS公開APIから突き合わせ。補助金等は「契約以外」）。バッジにカーソルを合わせると補足・落札率を表示' },
  { label: '役割', align: 'left', sort: null, title: '事業を行う上での役割（ブロック単位）' },
  { label: '契約概要', align: 'left', sort: null, title: undefined },
] as const satisfies readonly { label: string; align: string; sort: SortField | null; title: string | undefined }[];

function sortRows(rows: RecipientRow[], field: SortField, dir: 'asc' | 'desc', spendNetTotal: number): RecipientRow[] {
  return [...rows].sort((a, b) => {
    let cmp = 0;
    if (field === 'chain') cmp = (a.chain ?? a.b).localeCompare(b.chain ?? b.b) || (b.a2 ?? -1) - (a.a2 ?? -1);
    else if (field === 'b') cmp = a.b.localeCompare(b.b) || (b.a2 ?? -1) - (a.a2 ?? -1);
    else if (field === 's') cmp = a.s.localeCompare(b.s);
    else if (field === 'c') {
      // 法人番号そのもので並べる（有効な番号は13桁固定なので文字列比較＝数値順）。
      // 番号の大小だけを方向に従わせ、それ以外は方向で反転させたくないので、最後の一括反転を通さず自前で return する。
      const acn = (a.cn ?? '').trim();
      const bcn = (b.cn ?? '').trim();
      // 未記入は値が無いだけで大小を持たないため、昇順・降順どちらでも末尾に固定する
      if (!acn || !bcn) return (acn ? 0 : 1) - (bcn ? 0 : 1) || (b.a2 ?? -1) - (a.a2 ?? -1);
      const cnCmp = acn.localeCompare(bcn);
      if (cnCmp !== 0) return dir === 'desc' ? -cnCmp : cnCmp;
      // 同一番号内は常に金額降順
      return (b.a2 ?? -1) - (a.a2 ?? -1);
    }
    else if (field === 'o') cmp = (b.o ? 1 : 0) - (a.o ? 1 : 0);
    else if (field === 'a2') cmp = (b.a2 ?? -1) - (a.a2 ?? -1);
    else if (field === 'pct') {
      const net = spendNetTotal || 1;
      const ap = a.a2 !== null && a.a2 > 0 ? a.a2 / net : -1;
      const bp = b.a2 !== null && b.a2 > 0 ? b.a2 / net : -1;
      cmp = bp - ap;
    }
    return dir === 'desc' ? -cmp : cmp;
  });
}

function CorporateNumber({ value }: { value: string | undefined }) {
  const cn = value?.trim() ?? '';
  if (!cn) return <span className="text-mirai-text-placeholder">—</span>;
  // 有効な法人番号のみ gBizINFO へリンク。番号はコピペ用に選択可能なテキストのままにし、移動はアイコンだけ
  const links = externalCorporateLinks(cn);
  if (!links) {
    return (
      <span className="tabular-nums text-[11px] lg:text-xs text-status-warn font-bold" title={`法人番号の形式が不正（誤記載の疑い）: ${cn}`}>
        {cn}<span className="ml-0.5">⚠</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 tabular-nums text-[11px] lg:text-xs leading-none text-mirai-text-subtle" title={cn}>
      <span className="select-text leading-none">{cn}</span>
      <a href={links.gbizinfo} target="_blank" rel="noopener noreferrer" title={`gBizINFO で法人番号を確認: ${cn}`}
        className="shrink-0 inline-flex items-center -mt-0.5 text-primary hover:text-primary-accent" onClick={e => e.stopPropagation()}>
        <Link2 className="block size-3" aria-hidden="true" />
      </a>
    </span>
  );
}

/**
 * 事業詳細の支出先一覧（検索・列ソート・列幅変更）。
 * 絞り込み（ブロック）は親が持ち、ここでは渡された行を並べるだけ。
 */
export function RecipientsTable({ recipients, spendNetTotal, search }: {
  recipients: RecipientRow[];
  spendNetTotal: number;
  search: string;
}) {
  const [sortField, setSortField] = useState<SortField>('chain');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [colWidths, setColWidths] = useState<number[]>(COL_DEFAULT_WIDTHS);
  const resizingCol = useRef<{ index: number; startX: number; startW: number } | null>(null);

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!resizingCol.current) return;
      const { index, startX, startW } = resizingCol.current;
      const newW = Math.min(COL_MAX_WIDTHS[index] ?? Infinity, Math.max(40, startW + e.clientX - startX));
      setColWidths(prev => { const next = [...prev]; next[index] = newW; return next; });
    };
    const onMouseUp = () => { resizingCol.current = null; };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => { window.removeEventListener('mousemove', onMouseMove); window.removeEventListener('mouseup', onMouseUp); };
  }, []);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const hit = q ? recipients.filter(r => r.n.toLowerCase().includes(q)) : recipients;
    return sortRows(hit, sortField, sortDir, spendNetTotal);
  }, [recipients, search, sortField, sortDir, spendNetTotal]);

  function handleSort(field: SortField) {
    if (sortField === field) setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortField(field); setSortDir(field === 'a2' || field === 'pct' ? 'desc' : 'asc'); }
  }

  return (
    // 列の合計幅が本文の幅を超えるときは表だけ横にスクロールする
    <div className="-mx-6 overflow-x-auto lg:-mx-8">
      <table className="w-full min-w-[56rem] text-xs lg:text-[13px] table-fixed lg:[&_td]:py-2.5 lg:[&_th]:py-2.5 [&_td:first-child]:pl-6 [&_th:first-child]:pl-6 lg:[&_td:first-child]:pl-8 lg:[&_th:first-child]:pl-8">
        <colgroup>
          {colWidths.map((w, i) => <col key={i} style={{ width: w, maxWidth: COL_MAX_WIDTHS[i] }} />)}
        </colgroup>
        <thead className="bg-mirai-surface">
          <tr className="text-mirai-text-muted border-b border-mirai-border">
            {COLUMNS.map((col, ci) => (
              <th key={ci} title={col.title}
                className={`px-3 py-2 font-bold whitespace-nowrap select-none relative ${col.sort ? 'cursor-pointer hover:text-mirai-text' : ''} text-${col.align}`}
                onClick={col.sort ? () => handleSort(col.sort) : undefined}>
                <span className="truncate block overflow-hidden">
                  {col.label}
                  {col.sort && (sortField !== col.sort
                    ? <span className="text-mirai-text-placeholder ml-0.5">↕</span>
                    : <span className="text-primary ml-0.5">{sortDir === 'desc' ? '↓' : '↑'}</span>)}
                </span>
                <div className="absolute right-0 top-0 h-full w-1 cursor-col-resize hover:bg-primary z-20"
                  onMouseDown={e => { e.preventDefault(); resizingCol.current = { index: ci, startX: e.clientX, startW: colWidths[ci] }; }} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row, i) => {
            const sm = STATUS_META[row.s];
            // 「その他」行は、まとめられた件数（分かる場合）と出どころをツールチップに出す
            const othersCount = row.oc !== undefined && row.ot !== undefined ? { n: row.oc, t: row.ot } : null;
            const isOthers = isOthersRowName(row.n);
            return (
              <tr key={i} className="hover:bg-mirai-surface-teal/60 transition-colors">
                <td className="px-4 py-1.5 text-mirai-text font-medium" title={isOthers ? `${othersLabel(row.n, othersCount)}\n${othersTitle(othersCount)}` : row.n}>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="truncate flex-1">{isOthers ? othersLabel(row.n, othersCount) : row.n}</span>
                    {!row.o && <span title={sm.desc} className={`shrink-0 inline-block cursor-help px-1.5 py-0.5 rounded-md text-[11px] font-bold ${sm.cls}`}>{sm.label}</span>}
                    {row.o && <span className="shrink-0 inline-block px-1.5 py-0.5 rounded-md text-[11px] font-bold bg-status-warn-bg text-status-warn-fg" title="支出先名が「その他」「〇〇等」など、相手を特定できない書き方にあたります（キーワードに一致）">個別記載なし</span>}
                  </div>
                </td>
                <td className="px-3 py-1.5 tabular-nums text-mirai-text-muted truncate" title={row.chain}>
                  {row.chain ? (row.chain.startsWith('組織→') ? row.chain.slice('組織→'.length) : row.chain) : (row.b || '-')}
                </td>
                <td className="px-2 py-1.5 text-center"><CorporateNumber value={row.cn} /></td>
                <td className="px-3 py-1.5 text-right tabular-nums text-mirai-text-secondary whitespace-nowrap">
                  {row.a2 === null ? <span className="text-mirai-text-placeholder">—</span> : formatAmount(row.a2)}
                </td>
                <td className="px-3 py-1.5 text-right tabular-nums text-mirai-text-muted whitespace-nowrap">
                  {row.a2 !== null && row.a2 > 0 && spendNetTotal > 0
                    ? (() => { const p = row.a2 / spendNetTotal * 100; return p >= 1 ? `${p.toFixed(0)}%` : '<1%'; })()
                    : <span className="text-mirai-text-placeholder">—</span>}
                </td>
                <td className="px-3 py-1.5 min-w-0">
                  {row.m ? <ContractMethodBadge method={row.m} text={row.mt} applicants={row.ap} bidRate={row.br} /> : <span className="text-mirai-text-placeholder">—</span>}
                </td>
                <td className="px-3 py-1.5 text-mirai-text-muted truncate" title={row.role || undefined}>
                  {row.role || <span className="text-mirai-text-placeholder">—</span>}
                </td>
                <td className="px-3 py-1.5 text-mirai-text-subtle truncate" title={row.cc || undefined}>
                  {row.cc || <span className="text-mirai-text-placeholder">—</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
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
