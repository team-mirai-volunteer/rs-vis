import { NPO_KINDS, NPO_ROUTES, npoSearchField, parseNpoLocation } from './npo-spending';
import { LATEST_ACTUAL_FISCAL_YEAR, RS_SHEET_YEARS } from './rs-fiscal-year';
import {
  parseVendorFunding, VENDOR_KIND_GROUP_LABELS, VENDOR_SIGNALS, VENDOR_SORTS,
  type VendorFunding, type VendorKindGroup, type VendorSignal, type VendorSortKey,
} from './vendors';
import type { PaymentKind, PaymentRoute } from '@/types/vendor-payments';

export const VENDOR_PAGE_SIZE = 100;
export const PAYMENT_PAGE_SIZE = 30;
export const PAYMENT_ROUTES = NPO_ROUTES;
export const PAYMENT_KINDS = NPO_KINDS;
export const VENDOR_TYPES = {
  company: VENDOR_KIND_GROUP_LABELS.company, public: VENDOR_KIND_GROUP_LABELS.public,
  npo: 'NPO法人', other: '独法・公益法人など', unknown: VENDOR_KIND_GROUP_LABELS.unknown,
};
export interface VendorFilter {
  fiscalYear: number | null;
  kind: VendorKindGroup | 'npo' | '';
  route: PaymentRoute | '';
  payment: PaymentKind | '';
  funding: VendorFunding;
  ministry: string;
  q: string;
  project: string;
  /** 旧リンクの、事業者名と事業名を同時に検索する条件。 */
  keyword: string;
  searchAll: boolean;
  signal: VendorSignal | null;
  sort: VendorSortKey;
  desc: boolean;
  vendor: string;
  page: number;
  paymentPage: number;
}

export const initialVendorFilter: VendorFilter = {
  fiscalYear: LATEST_ACTUAL_FISCAL_YEAR, kind: '', route: '', payment: '', funding: 'all', ministry: '', q: '', project: '', keyword: '',
  searchAll: false, signal: null, sort: 'contractAmount', desc: true, vendor: '', page: 1, paymentPage: 1,
};

export function countsOnly(f: VendorFilter) {
  return f.route === 'onward' || f.route === 'unknown';
}

/** 事業者の受注・直接交付の有無は、明細を1種類に限定する前に判定する。 */
export function canFilterFunding(f: VendorFilter) {
  return !f.payment && !countsOnly(f);
}

export function contractColumns(f: VendorFilter) {
  return !countsOnly(f) && f.funding !== 'grantOnly' && (!f.payment || f.payment === 'contract');
}

export function grantColumn(f: VendorFilter) {
  return !countsOnly(f) && (!f.payment || f.payment === 'grant');
}

export function listMinimumApplies(f: VendorFilter) {
  return !f.searchAll && !f.kind && !f.project.trim() && !f.keyword.trim() && !f.ministry && !f.route && !f.payment;
}

export function displaySignals(f: VendorFilter) {
  if (!contractColumns(f)) return [];
  return f.fiscalYear ? VENDOR_SIGNALS.filter(s => s !== 'repeatSingle' && s !== 'repeatSole') : VENDOR_SIGNALS;
}

export function displaySorts(f: VendorFilter) {
  return VENDOR_SORTS.filter(s => {
    switch (s.key) {
      case 'name': case 'count': case 'projects': case 'ministries': return true;
      case 'directGrantAmount': return grantColumn(f);
      case 'amount': return f.route === 'direct';
      case 'repeatSingle': return !f.fiscalYear && contractColumns(f);
      default: return contractColumns(f);
    }
  });
}

export function defaultVendorSort(f: VendorFilter): VendorSortKey {
  if (countsOnly(f)) return 'count';
  if (f.payment === 'other' || f.payment === 'unspecified') return f.route === 'direct' ? 'amount' : 'count';
  if (f.payment === 'grant' || !['all', 'contract'].includes(f.funding)) return 'directGrantAmount';
  if (f.route === 'direct' && !f.payment) return 'amount';
  return 'contractAmount';
}

/** 手動操作・URL復元・APIで同じ条件を使う。画面に出ない論点や並び順は残さない。 */
export function normalizeVendorFilter(input: VendorFilter): VendorFilter {
  const f = { ...input };
  if (!canFilterFunding(f)) f.funding = 'all';
  if (f.signal && !displaySignals(f).includes(f.signal)) f.signal = null;
  if (!displaySorts(f).some(s => s.key === f.sort)) {
    f.sort = defaultVendorSort(f);
    f.desc = true;
  }
  if (!f.vendor) f.paymentPage = 1;
  return f;
}

const positivePage = (s: string | null) => s && /^[1-9]\d{0,5}$/.test(s) ? Number(s) : 1;
function option<T extends object>(values: T, key: string | null) {
  return key && Object.hasOwn(values, key) ? key as keyof T : '' as const;
}

export function readVendorFilter(p: URLSearchParams, defaultFiscalYear = initialVendorFilter.fiscalYear): VendorFilter {
  // 旧 NPO ページの kind は明細区分。既存の年度別リンクは実績年度、経路、選択行ごと復元する。
  const legacy = p.get('view') === 'npo' || (p.get('kind') === 'npo' && p.has('route') && !p.has('fiscalYear'));
  const old = legacy ? parseNpoLocation(p).filter : null;
  const period = p.get('fiscalYear');
  const fy = Number(period);
  // 年度指定がなかった旧リンクでも、複数年度が前提の論点・並び順を復元する。
  const repeat = p.get('signal') === 'repeatSingle' || p.get('signal') === 'repeatSole' || p.get('sort') === 'repeatSingle';
  const fiscalYear = period === 'all' || (!period && repeat) ? null
    : old?.fiscalYear ?? (RS_SHEET_YEARS.some(y => y - 1 === fy) ? fy : defaultFiscalYear);
  const q = (p.get('q') ?? '').slice(0, 200);
  const oldSearch = p.get('field') !== 'vendor' && !p.has('project') && !p.has('keyword') &&
    (legacy || (p.get('kind') === 'npo' && p.has('route') && p.get('fiscalYear') !== 'all'));
  const field = oldSearch ? npoSearchField(q) ?? 'combined' : 'vendor';
  const f: VendorFilter = {
    ...initialVendorFilter,
    fiscalYear,
    kind: old ? 'npo' : option(VENDOR_TYPES, p.get('kind')),
    route: old?.route ?? option(PAYMENT_ROUTES, p.get('route')),
    payment: old?.kind ?? option(PAYMENT_KINDS, p.get('payment')),
    funding: parseVendorFunding(p.get('funding')),
    ministry: (p.get('ministry') ?? '').slice(0, 100),
    q: field === 'vendor' || field === 'number' ? q : '',
    project: (p.get('project') ?? (field === 'projectId' ? q : '')).slice(0, 200),
    keyword: (p.get('keyword') ?? (field === 'combined' ? q : '')).trim().slice(0, 200),
    searchAll: p.get('search') === 'all',
    signal: VENDOR_SIGNALS.find(s => s === p.get('signal')) ?? null,
    vendor: (p.get('vendor') ?? p.get('cn') ?? '').slice(0, 220),
    page: positivePage(p.get('page')), paymentPage: positivePage(p.get('paymentPage')),
  };
  if (!canFilterFunding(f)) f.funding = 'all';
  const sort = displaySorts(f).find(s => s.key === p.get('sort'));
  f.sort = sort?.key ?? defaultVendorSort(f);
  f.desc = p.get('order') === 'asc' ? false : p.get('order') === 'desc' ? true : sort?.desc ?? true;
  return normalizeVendorFilter(f);
}

export function vendorParams(f: VendorFilter) {
  const p = new URLSearchParams();
  if (f.kind) p.set('kind', f.kind);
  p.set('fiscalYear', String(f.fiscalYear ?? 'all'));
  if (f.route) p.set('route', f.route);
  if (f.payment) p.set('payment', f.payment);
  if (f.funding !== 'all') p.set('funding', f.funding);
  if (f.ministry) p.set('ministry', f.ministry);
  if (f.q.trim()) p.set('q', f.q.trim());
  // 旧リンクの q は短い数字なら事業ID、文字なら事業者名と事業名の両方を検索する。
  if (f.kind === 'npo' && f.route && f.q.trim() && npoSearchField(f.q) !== 'number') p.set('field', 'vendor');
  if (f.project.trim()) p.set('project', f.project.trim());
  if (f.keyword) p.set('keyword', f.keyword);
  if (f.signal) p.set('signal', f.signal);
  if (f.searchAll) p.set('search', 'all');
  if (f.sort !== defaultVendorSort(f)) p.set('sort', f.sort);
  if (f.desc !== VENDOR_SORTS.find(s => s.key === f.sort)?.desc) p.set('order', f.desc ? 'desc' : 'asc');
  if (f.vendor) p.set('vendor', f.vendor);
  if (!f.vendor && f.page > 1) p.set('page', String(f.page));
  if (f.vendor && f.paymentPage > 1) p.set('paymentPage', String(f.paymentPage));
  return p.toString();
}
