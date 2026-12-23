/**
 * 段階 C で足したツール（支出先一覧・基金・事業者・概算要求）の応答整形。
 * サーバー実装（ローダ直呼び）とクライアント実装（公開 API fetch）の両方がここを通り、payload の形を揃える。
 * 純粋関数。fs・fetch・React を含めない。
 */
import type { RecipientRow } from '@/app/lib/api/quality-recipients-loader';
import type { Fund } from '@/types/funds';
import type { Vendor, VendorYear } from '@/types/vendors';
import type { BudgetRequestProjectReport } from '@/types/budget-request-links';
import { CONTRACT_METHOD_LABELS, isContractMethodCode } from '@/app/lib/contract-method';
import { FUND_SIGNAL_LABELS, fundSearchEntries, fundSignals, fundsOfProject, latestYear, matchFundSearch } from '@/app/lib/funds';
import { matchVendor, unpackVendorYear, type VendorRow } from '@/app/lib/vendors';
import { clampText } from '@/app/lib/ai/tool-shaping';

export const RECIPIENT_LIMIT = 20;
export const FUND_SEARCH_LIMIT = 10;
export const VENDOR_SEARCH_LIMIT = 10;
const FUND_RELATED_LIMIT = 10;
const VENDOR_REPEAT_LIMIT = 8;

const STATUS_LABELS: Record<RecipientRow['s'], string> = {
  valid: '法人番号あり（有効）', gov: '行政機関', supp: '補助的に特定', cn: '法人番号の形式不正', invalid: '特定不可', unknown: '不明',
};

/** 事業の支出先一覧（金額の大きい順・上位 N 件）。契約方式はラベルに直す */
export function shapeProjectRecipients(pid: string, rows: RecipientRow[]) {
  const sorted = [...rows].sort((a, b) => (b.a2 ?? -1) - (a.a2 ?? -1));
  const total = rows.reduce((sum, r) => sum + (r.a2 ?? 0), 0);
  const withMethod = rows.filter(r => r.m).length;
  const single = rows.filter(r => r.ap === 1).length;
  return {
    pid,
    recipientCount: rows.length,
    amountTotal: total,
    /** 契約方式を突き合わせできた行数と、そのうち応札者が 1 者だった行数 */
    contractMatched: withMethod,
    singleBidCount: single,
    notes: ['金額は 1 円単位。同じ支出先が複数ブロックに出ることがある（別行）。契約方式は RS 公開 API との突き合わせで、補助金等は「契約以外」'],
    items: sorted.slice(0, RECIPIENT_LIMIT).map(r => ({
      name: r.n,
      corporateNumber: r.cn || null,
      amount: r.a2,
      status: STATUS_LABELS[r.s],
      opaque: r.o,
      block: r.b,
      depth: r.d,
      chain: r.chain || null,
      contractMethod: r.m && isContractMethodCode(r.m) ? CONTRACT_METHOD_LABELS[r.m] : r.mt ?? null,
      applicants: r.ap ?? null,
      bidRate: r.br ?? null,
      role: clampText(r.role, 120),
      contractSummary: clampText(r.cc, 160),
    })),
  };
}

function shapeFundSummary(f: Fund) {
  const latest = latestYear(f);
  return {
    key: f.key,
    name: f.name,
    sheetTitle: f.sheetTitle,
    ministry: f.ministry,
    owner: f.owner,
    createdYear: f.createdYear,
    endDate: f.endDate,
    latestSheetYear: latest?.sheetYear ?? null,
    sheetType: latest?.sheetType ?? null,
    governmentInvestmentTotal: latest?.investments?.governmentTotal ?? null,
    privateInvestmentTotal: latest?.investments?.privateTotal ?? null,
    balance: latest?.balance ?? null,
    expense: latest?.expense ?? null,
    returned: latest?.returned ?? null,
    signals: fundSignals(f).map(s => FUND_SIGNAL_LABELS[s]),
    relatedProjects: f.relatedProjects.slice(0, 3),
  };
}

/** 基金の検索。q は名前・保有法人（通称を含む）・府省・関連事業・必要性・点検の記載などの部分一致（空白区切りは AND）。pid があればその事業に関連する基金に限る */
export function shapeFundSearch(funds: readonly Fund[], q: string, pid: string | null) {
  let candidates = pid ? fundsOfProject(funds, pid) : [...funds];
  if (q.trim()) candidates = candidates.filter(f => matchFundSearch(fundSearchEntries(f), q) !== null);
  candidates.sort((a, b) => (latestYear(b)?.balance ?? 0) - (latestYear(a)?.balance ?? 0));
  return {
    totalHits: candidates.length,
    notes: ['残高は最新シート年度の年度初め残高（円）。詳細は get_fund(key)',
      '出資状況表の出資累計は基金残高・損失額とは異なる。点検のnullは未記載・不明で非該当ではない。'],
    items: candidates.slice(0, FUND_SEARCH_LIMIT).map(shapeFundSummary),
  };
}

/** 基金 1 件の詳細 */
export function shapeFund(f: Fund) {
  return {
    ...shapeFundSummary(f),
    ownerForm: f.ownerForm,
    operationForms: f.operationForms,
    businessForms: f.businessForms,
    newApplicationEndDate: f.newApplicationEndDate,
    necessity: clampText(f.necessity, 600),
    ownershipBasis: clampText(f.ownershipBasis, 400),
    inspection: f.inspection,
    inspectionNote: clampText(f.inspectionNote, 600),
    overviewUrl: f.overviewUrl,
    compositions: f.compositions,
    relatedProjects: f.relatedProjects.slice(0, FUND_RELATED_LIMIT),
    years: f.years.map(y => ({
      sheetType: y.sheetType ?? null, investments: y.investments ?? null, remark: y.remark ?? null,
      sheetYear: y.sheetYear, balance: y.balance, nationalBalance: y.nationalBalance, granted: y.granted,
      income: y.income, expense: y.expense, businessExpense: y.businessExpense, adminExpense: y.adminExpense,
      adminRate: y.adminRate, returned: y.returned, divergence: y.divergence, ownership: y.ownership,
    })),
  };
}

function shapeVendorYear(y: VendorYear) {
  return {
    sheetYear: y.sheetYear, amount: y.amount, count: y.count, contractAmount: y.contractAmount, contractCount: y.contractCount,
    nonContractAmount: y.nonContractAmount, projects: y.projects, ministries: y.ministries,
    directGrantAmount: y.directGrantCount ? y.directGrantAmount : null, directGrantCount: y.directGrantCount,
    competitiveCount: y.competitiveCount, singleBidCount: y.singleCount, singleBidAmount: y.singleAmount,
    /** 競争入札のうち応札者数が分かる件数と、その平均 1者応札率（0〜1） */
    singleBidRate: y.singleBidRateN > 0 ? Number((y.singleBidRateSum / y.singleBidRateN).toFixed(3)) : null,
  };
}

const VENDOR_SCOPE_NOTE = 'directGrantAmount は国から直接の補助金等・運営費交付金で、記載なしは null。契約額は経由分も含む。両者を合算しない。amount と nonContractAmount には経由分やその他も含まれる。';

/** 事業者の検索結果（VendorRow = 公開 API の一覧形） */
export function shapeVendorSearch(rows: readonly VendorRow[], q: string) {
  const hits = rows.filter(v => matchVendor(v, q));
  return {
    totalHits: hits.length,
    notes: [VENDOR_SCOPE_NOTE, '合計は全年度。詳細（年度別・主な府省・複数年度で1者応札の事業）は get_vendor(key)'],
    items: hits.slice(0, VENDOR_SEARCH_LIMIT).map(v => {
      const total = unpackVendorYear(v.t);
      return {
        key: v.key, name: v.name, corporateNumber: v.corporateNumber, ministry: v.ministry ?? null,
        amount: total.amount, contractAmount: total.contractAmount, projects: total.projects,
        contractCount: total.contractCount, directGrantAmount: total.directGrantCount ? total.directGrantAmount : null,
        grantMinistry: v.grantMinistry ?? null,
        singleBidCount: total.singleCount, repeatSingleCount: v.repeatSingleCount, repeatSoleCount: v.repeatSoleCount,
      };
    }),
  };
}

/** 事業者 1 件の詳細 */
export function shapeVendor(v: Vendor) {
  return {
    key: v.key,
    name: v.name,
    corporateNumber: v.corporateNumber,
    total: shapeVendorYear(v.total),
    years: v.years.map(shapeVendorYear),
    ministries: v.ministries,
    grantMinistries: v.grantMinistries ?? [],
    /** 2 年度以上 1 者応札が続く事業（金額の大きい順・上位）と総数 */
    repeatSingle: v.repeatSingle.slice(0, VENDOR_REPEAT_LIMIT),
    repeatSingleCount: v.repeatSingleCount,
    repeatSoleCount: v.repeatSoleCount,
    notes: ['金額は円単位。contractCount が0なら該当契約なし。', VENDOR_SCOPE_NOTE],
  };
}

/** 事業の来年度概算要求（レビューシートの要求額と財務省明細表の突き合わせ） */
export function shapeBudgetRequest(links: BudgetRequestProjectReport) {
  const { pid, requestedFY, sheetYear, rsNextRequestFY, projectRequest } = links;
  const COVERAGE_NOTE: Record<BudgetRequestProjectReport['coverage'], string> = {
    linked: '明細表と対応する目がある',
    'no-match': '府省の明細表は取得済みだが、この事業の 目 に一致する行が無い',
    'not-crawled': 'この府省の原資料をまだ取得できていない',
    'no-line-items': 'この事業で科目の照合に使える当初予算の目がない',
    unavailable: '科目の対応表を取得できない',
  };
  return {
    pid, requestedFY, projectRequest, sheetYear, rsNextRequestFY,
    coverage: links.coverage,
    notes: [
      `${requestedFY}年度の事業全体の要求額は projectRequest.amountYen（円、RS 2-1）。成立予算・執行額とは区別する。`,
      'status は reported が金額の記載あり（0円を含む）、blank が要求欄の空欄、no-row が前年度行なし、unverified が未確認。null を0円や要求なしと扱わない。',
      `科目の照合状況（coverage）は事業の要求の有無を表さない。${COVERAGE_NOTE[links.coverage]}。`,
      ...(links.items.some(i => i.missingRequestRows || i.missingPreviousRows)
        ? ['明細表の missingRequestRows / missingPreviousRows は各年の金額を確認できない行数。1行でもあれば記載分として示し、前年比を出さない。']
        : []),
      ...(sheetYear === null ? [] : [
        `RS 2-2の科目別内訳は記載分のみ（全行空欄ならnull）。rsBudgetYen は${sheetYear}年度当初、rsNextRequestYen は${rsNextRequestFY}年度要求。明細表の requestYen / previousYen は複数事業で共有し得る目全体の${requestedFY}年度通常要求額 / ${requestedFY - 1}年度予算額。事業額に加算・代用しない。`,
      ]),
    ],
    items: links.items.map(i => ({
      ministry: i.ministry, organization: i.organization, kou: i.kou, moku: i.moku,
      rsBudgetYen: i.rsBudgetYen, rsNextRequestYen: i.rsNextRequestYen,
      requestYen: i.requestYen, previousYen: i.previousYen, rows: i.rows, matchedBy: i.matchedBy,
      missingRequestRows: i.missingRequestRows, missingPreviousRows: i.missingPreviousRows,
      source: { url: i.url, page: i.page, documentTitle: i.documentTitle },
    })),
    unmatched: links.unmatched,
  };
}
