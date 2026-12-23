'use client';

import type { AwardFiscalEvidence } from '@/types/unified-budget';

function KkjCredit() {
  return <a className="text-primary-accent underline" href="https://www.kkj.go.jp/s/" target="_blank" rel="noopener noreferrer">
    官公需情報ポータルサイトの検索APIを使用
  </a>;
}

export function RequestAwardEvidence({ evidence }: { evidence: AwardFiscalEvidence }) {
  return (
    <div className="mt-2 space-y-1.5 border-t border-mirai-border pt-2 text-xs leading-relaxed">
      <div className="font-bold text-primary-accent">2027年度向けと推定した根拠</div>
      <p>{evidence.note}</p>
      <p className="text-mirai-text-subtle">点線は発注機関と所管の対応を示します。会計・事業、支払年度と年度別の負担額は未確認です。{evidence.unitContract && '単価契約のため、価格は支払総額と異なる場合があります。'}</p>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-primary-accent underline">
        <a href={evidence.source.url} target="_blank" rel="noopener noreferrer">{evidence.source.label}</a>
        <a href={evidence.recordUrl} target="_blank" rel="noopener noreferrer">調達ポータルの落札実績（ZIP）</a>
      </div>
      <div className="text-[11px]"><KkjCredit /></div>
    </div>
  );
}
