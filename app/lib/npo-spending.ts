import { fiscalYear, sheetYearFromParams } from './rs-fiscal-year';
import { isValidCorporateNumber } from './recipient-key';
import type { NpoBlock, NpoExclusion, NpoKind, NpoOrganization, NpoReport, NpoRoute } from '@/types/npo-spending';
import type { Vendor } from '@/types/vendors';

export const NPO_ROUTES = { direct: '国から直接', onward: '他の支出先を経由', unknown: '経路未確認' } as const;
export const NPO_KINDS = { grant: '補助金・交付金', contract: '契約', other: 'その他', unspecified: '方式未記載' } as const;
export const NPO_EXCLUSIONS: Record<NpoExclusion, string> = {
  missing: '法人番号なし', invalid: '番号が無効', unmatched: '名簿に一致なし', duplicate: '名簿内の番号重複',
  identity: '名称・法人情報等を確認できず', period: '対象年度の法人状態を確認できず',
  unreported: '金額の記載不足', amount: '明細と合計の不整合等',
};

export interface NpoFilter {
  fiscalYear: number;
  route: NpoRoute;
  kind: NpoKind | '';
  ministry: string;
  q: string;
}

export interface NpoRow {
  number: string;
  org: NpoOrganization;
  blocks: NpoBlock[];
  kinds: NpoKind[];
  count: number;
  /** 経由分や経路不明分は異なる段階の額を含み得るため、合算値を作らない。 */
  amount: number | null;
}

const own = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);
const present = (s: string) => typeof s === 'string' && s.trim().length > 0;
const iso = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s));

/** 未対応の形式や取りこぼした参照を「0円」として見せない。 */
export function validateNpoReport(data: NpoReport) {
  if (data?.schemaVersion !== 1 || !Array.isArray(data.years) || !data.years.length ||
      !iso(data.portal?.asOf) || !iso(data.taxListAsOf)) {
    throw new Error('Invalid NPO data');
  }
  const portalIds = new Set<string>();
  const fiscalYears = new Set(data.years.map(y => y.fiscalYear));
  for (const [number, org] of Object.entries(data.organizations)) {
    if (!/^\d{13}$/.test(number) || !isValidCorporateNumber(number) || !present(org.name) ||
        !present(org.portalName) || typeof org.prefecture !== 'string' ||
        !Array.isArray(org.activeFiscalYears) || !org.activeFiscalYears.length ||
        org.activeFiscalYears.some(y => !fiscalYears.has(y)) ||
        !/^\d{9}$/.test(org.portalId) || portalIds.has(org.portalId)) {
      throw new Error('Invalid NPO organization');
    }
    portalIds.add(org.portalId);
  }
  const years = new Set<number>();
  for (const period of data.years) {
    const records = new Set<number>();
    const groups = new Set<string>();
    let directAmount = 0;
    if (!Number.isInteger(period.fiscalYear) || years.has(period.fiscalYear) ||
        !Array.isArray(period.items) || !period.items.some(item => item.route === 'direct')) {
      throw new Error('Invalid NPO year');
    }
    for (const route of Object.keys(NPO_ROUTES) as NpoRoute[]) {
      for (const [reason, entry] of Object.entries(period.excluded[route])) {
        if (!own(NPO_EXCLUSIONS, reason) || !Number.isSafeInteger(entry.count) || entry.count <= 0 ||
            !Number.isSafeInteger(entry.amount) || !Number.isSafeInteger(entry.unreported) ||
            entry.unreported < 0 || entry.unreported > entry.count) {
          throw new Error('Invalid NPO exclusion');
        }
      }
    }
    years.add(period.fiscalYear);
    for (const b of period.items) {
      const group = JSON.stringify([b.projectId, b.block, b.number]);
      if (!own(data.organizations, b.number) || !data.organizations[b.number].activeFiscalYears.includes(period.fiscalYear) ||
          !present(b.number) || !present(b.projectId) ||
          !/^\d+$/.test(b.projectId) || !present(b.block) || !present(b.recipient) || !present(b.ministry) ||
          !present(b.project) || !own(NPO_ROUTES, b.route) || !Array.isArray(b.details) ||
          !b.details.length || groups.has(group)) {
        throw new Error('Invalid NPO reference');
      }
      groups.add(group);
      for (const payment of b.details) {
        if (!own(NPO_KINDS, payment.kind) || !Number.isSafeInteger(payment.amount) || payment.amount < 0 ||
            typeof payment.method !== 'string' || typeof payment.purpose !== 'string' ||
            !Number.isSafeInteger(payment.row) || payment.row < 1 || records.has(payment.row)) {
          throw new Error('Invalid or repeated NPO payment');
        }
        records.add(payment.row);
        if (b.route === 'direct') directAmount += payment.amount;
      }
    }
    if (!Number.isSafeInteger(directAmount)) throw new Error('NPO amount exceeds integer precision');
  }
  return data;
}

export type NpoLocation = { filter: NpoFilter; selected: string };

/** 旧リンクの kind は支出区分。事業者別では kind は法人種別に統一する。 */
export function parseNpoLocation(params: URLSearchParams): NpoLocation {
  const route = params.get('route') ?? '';
  const kind = params.get('payment') ?? (params.get('view') === 'npo' ? params.get('kind') : null) ?? '';
  const filter: NpoFilter = {
    fiscalYear: fiscalYear(sheetYearFromParams(params)),
    route: own(NPO_ROUTES, route) ? route as NpoRoute : 'direct',
    kind: own(NPO_KINDS, kind) ? kind as NpoKind : '',
    ministry: params.get('ministry') ?? '',
    q: (params.get('q') ?? '').slice(0, 150),
  };
  return { filter, selected: params.get('cn') ?? '' };
}

export function npoUrl(filter: NpoFilter, selected = '') {
  const p = new URLSearchParams({ kind: 'npo', route: filter.route, fiscalYear: String(filter.fiscalYear) });
  if (filter.kind) p.set('payment', filter.kind);
  if (filter.ministry) p.set('ministry', filter.ministry);
  if (filter.q.trim()) p.set('q', filter.q.trim());
  if (selected) p.set('cn', selected);
  return '/vendors?' + p;
}

const normalize = (s: string) => s.normalize('NFKC').toUpperCase().replace(/\s+/g, '').replace(/特定非営利活動法人/g, 'NPO法人');

/** 法人番号と名称を照合し、一覧に載せる契約・直接交付があった全年度の活動を確認する。 */
export function verifiedNpoVendor(v: Vendor, organizations: NpoReport['organizations']): boolean {
  if (!v.corporateNumber || !own(organizations, v.corporateNumber)) return false;
  const org = organizations[v.corporateNumber];
  const shortName = (s: string) => normalize(s).replace(/^(?:(?:特例|仮)?認定)?NPO法人|(?:(?:特例|仮)?認定)?NPO法人$/g, '');
  const name = shortName(v.name);
  if (!name || (name !== shortName(org.name) && name !== shortName(org.portalName))) return false;
  const years = v.years.filter(y => y.contractCount > 0 || y.directGrantCount > 0);
  return years.length > 0 && years.every(y => org.activeFiscalYears.includes(y.sheetYear - 1));
}

/** 事業IDが別の法人番号の途中に現れても、その法人の支出を含めない。 */
export function npoSearchField(text: string): 'number' | 'projectId' | null {
  const q = normalize(text);
  if (!/^\d+$/.test(q)) return null;
  return q.length === 13 ? 'number' : 'projectId';
}

/** 支出区分は明細に、府省や事業名はブロックに適用してから法人番号でまとめる。 */
export function npoRows(data: NpoReport, filter: NpoFilter) {
  const period = data.years.find(y => y.fiscalYear === filter.fiscalYear);
  if (!period) throw new Error('Missing NPO year');
  const q = normalize(filter.q);
  const field = npoSearchField(q);
  const byNumber = new Map<string, NpoRow>();
  for (const item of period.items) {
    if (item.route !== filter.route || (filter.ministry && item.ministry !== filter.ministry)) continue;
    const org = data.organizations[item.number];
    if (field && item[field] !== q) continue;
    if (q && !field && ![org.name, org.portalName, item.recipient, item.project]
      .some(name => normalize(name).includes(q))) continue;
    const details = filter.kind ? item.details.filter(d => d.kind === filter.kind) : item.details;
    if (!details.length) continue;
    const row: NpoRow = byNumber.get(item.number) ?? {
      number: item.number, org, blocks: [], kinds: [], count: 0, amount: filter.route === 'direct' ? 0 : null,
    };
    row.blocks.push({ ...item, details });
    for (const d of details) {
      if (!row.kinds.includes(d.kind)) row.kinds.push(d.kind);
      row.count++;
      if (row.amount !== null) row.amount += d.amount;
    }
    byNumber.set(row.number, row);
  }
  const rows = [...byNumber.values()].sort((a, b) =>
    (b.amount ?? 0) - (a.amount ?? 0) || a.org.name.localeCompare(b.org.name, 'ja') || a.number.localeCompare(b.number));
  const count = rows.reduce((n, row) => n + row.count, 0);
  const amount = filter.route === 'direct' && count ? rows.reduce((sum, row) => sum + row.amount!, 0) : null;
  return { rows, count, amount, excluded: period.excluded[filter.route] };
}
