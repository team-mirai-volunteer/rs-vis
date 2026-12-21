import { NextResponse } from 'next/server';
import { API_CACHE_CONTROL, RECIPIENT_NOTES } from '@/app/lib/api/api-notes';
import { readDataJson } from '@/app/lib/api/data-file';
import { validateNpoReport } from '@/app/lib/npo-spending';
import type { NpoReport } from '@/types/npo-spending';

// 契約事業者の金額下限や件数制限を介さず、補助金だけの法人も含める。
export const dynamic = 'force-static';

export function GET() {
  // 静的生成なので、欠落・破損時は失敗応答を固定せずビルドを止める。
  const report = readDataJson<NpoReport>('npo-spending.json', 'docs/npo-spending.md の生成手順を参照してください。');
  const notes = [
    'fiscalYear は実績年度です。金額は円単位です。',
    '行政事業レビューで法人番号・年度等を照合できた明細のみを収録しています。',
    '合計の対象は同じ年度の direct のみです。onward、unknown、excluded は加算しないでください。',
    ...RECIPIENT_NOTES,
  ];
  return NextResponse.json({ ...validateNpoReport(report), metadata: { notes } },
    { headers: { 'Cache-Control': API_CACHE_CONTROL } });
}
