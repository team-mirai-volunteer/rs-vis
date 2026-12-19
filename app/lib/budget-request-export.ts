import type { BudgetRequestDataset, RequestAmount } from '@/types/budget-requests';
import { BUDGET_REQUEST_NOTES, REQUESTED_FY } from './budget-requests';
import { isExternalExtraction, requestPublisher, REQUEST_ATTRIBUTION } from './budget-request-sources';

function amount({ valueYen, status }: RequestAmount) {
  return { valueYen, status };
}

/** 一括取得用。原文、検証メモ、取得エラー等を含めないよう、出力する項目を明示する。 */
export function buildBudgetRequestExport(data: BudgetRequestDataset) {
  if (data.schemaVersion !== 1 || data.requestedFY !== REQUESTED_FY) throw new Error('概算要求の年度・形式が一致しません');
  const used = new Set(data.records.map(row => row.documentId));
  const documents = data.documents.filter(doc => used.has(doc.id)).map(doc => {
    const publisher = requestPublisher(doc.url);
    const external = isExternalExtraction(doc);
    return {
      id: doc.id, url: doc.url, publisher: publisher?.name ?? null, termsUrl: publisher?.termsUrl ?? null,
      status: doc.status, sha256: doc.hash,
      retrievedAt: external ? null : doc.retrievedAt,
      externalRelease: external ? REQUEST_ATTRIBUTION.external.url : null,
      externalPublishedAt: external ? doc.retrievedAt : null,
    };
  });
  const sources = new Map(documents.map(doc => [doc.id, doc]));
  const records = data.records.map(row => {
    const doc = sources.get(row.documentId);
    if (!doc || doc.url !== row.provenance.url || doc.sha256 !== row.provenance.hash) {
      throw new Error(`概算要求の明細と原資料が一致しません（${row.id}）`);
    }
    return {
      id: row.id, parentId: row.parentId, documentId: row.documentId, page: row.provenance.page,
      ministry: row.ministry, department: row.department, account: row.account, subaccount: row.subaccount,
      itemCodes: row.itemCodes, requestNumber: row.requestNumber,
      // PDFの改ページ時に科目名の末尾に連結された表の罫線だけを除く。
      projectName: row.projectName.replace(/─{3,}[\u2500-\u257f]*$/u, ''),
      aggregationFlag: row.aggregationFlag, request: amount(row.amounts.request), previousYear: amount(row.previousYear),
      originalUnit: row.originalUnit, extractionMethod: row.provenance.extractionMethod,
      hasWarnings: row.provenance.validation.length > 0,
    };
  });
  return {
    schemaVersion: 1, requestedFY: data.requestedFY, generatedAt: data.generatedAt,
    metadata: {
      unit: 'JPY', stage: 'request', attribution: REQUEST_ATTRIBUTION,
      notes: [
        ...BUDGET_REQUEST_NOTES,
        '通常の要求額（request）と原表の前年度予算額（previousYear）を収録。要望額・特別投資枠は対象外です。科目名の末尾に混入した表の罫線は除きました。',
        '空欄の見出し・小計・総計を含みます。親行はparentId、原資料と利用条件はdocumentIdでdocumentsのidを参照します。',
        'partialは一部抽出、fetch_failed・extraction_failedは過去の取得分です。hasWarningsのある行は原資料で確認してください。',
      ],
    },
    documents, records,
  };
}
