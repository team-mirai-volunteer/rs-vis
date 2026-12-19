/**
 * 調達ポータルの落札実績を、支出先（法人番号）の単位でまとめる（Pure 層）。仕様: docs/procurement.md
 *
 * RS の契約と「同じ契約」とみなすのは、次の 3 つがそろう場合だけ。
 *   - 法人番号が同じ
 *   - 親府省が同じ
 *   - 落札価格 × 1.1（円未満切り捨て）が RS の契約金額と 1 円単位で一致する
 * 落札価格は税抜、RS の金額は税込とみられる。根拠は docs/tasks/20261208_1451_調達ポータルとRS支出先の一致率.md。
 * 件名が似ているだけの候補は、別の契約を拾うので出さない。
 */
import type { ProcurementMeta, ProcurementYearData } from '@/types/procurement';

/** 外局・委員会の名前 → 親府省。RS と落札実績で、外局をどちらの名前で載せるかがそろっていないため、親府省の単位で比べる */
const PARENT_BY_NAME: Record<string, string> = {
  宮内庁: '内閣府', 公正取引委員会: '内閣府', 国家公安委員会: '内閣府', 警察庁: '内閣府', 金融庁: '内閣府', 消費者庁: '内閣府', 個人情報保護委員会: '内閣府',
  カジノ管理委員会: '内閣府', こども家庭庁: '内閣府', サイバー通信情報監理委員会: '内閣府', 防災庁: '内閣府',
  公害等調整委員会: '総務省', 消防庁: '総務省', 検察庁: '法務省', 公安審査委員会: '法務省', 公安調査庁: '法務省', 出入国在留管理庁: '法務省',
  国税庁: '財務省', 文化庁: '文部科学省', スポーツ庁: '文部科学省', 中央労働委員会: '厚生労働省', 林野庁: '農林水産省', 水産庁: '農林水産省',
  資源エネルギー庁: '経済産業省', 特許庁: '経済産業省', 中小企業庁: '経済産業省', 運輸安全委員会: '国土交通省', 観光庁: '国土交通省', 気象庁: '国土交通省',
  海上保安庁: '国土交通省', 原子力規制委員会: '環境省', 原子力安全庁: '環境省', 国家公務員倫理審査会: '人事院',
};

/** 府省名を親府省にそろえる。RS の「国土交通省　海上保安庁」のような空白区切りは先頭の語を使う */
export function topMinistry(name: string): string {
  const head = name.trim().split(/[\s　]+/)[0] ?? '';
  return PARENT_BY_NAME[head] ?? head;
}

/** 税抜の落札価格（円。小数 2 桁まで）を税込（10%）にする。円未満は切り捨て */
export function withConsumptionTax(yen: number): number {
  return Math.floor((Math.round(yen * 100) * 11) / 1000);
}

/** 落札 1 件の表示用 */
export interface ProcurementAwardView {
  /** 落札決定日の会計年度 */
  year: number;
  caseNo: string;
  name: string;
  date: string;
  /** 落札価格（円、税抜とみられる。単価契約では単価） */
  yen: number;
  ministry: string;
  method: string;
  /** 同じ契約とみなせる RS の契約（法人番号・親府省・税込額が一致） */
  rs?: ProcurementRsMatch[];
}

export interface ProcurementRsMatch {
  /** RS のシート年度（執行年度 + 1） */
  sheetYear: number;
  pid: string;
  projectName?: string;
  /** RS の契約金額（円、税込） */
  amount: number;
}

/** RS の契約 1 件（照合の入力） */
export interface RsContractForMatch {
  sheetYear: number;
  pid: string;
  amount: number;
  /** 事業の府省。分からなければ照合しない */
  ministry?: string;
  projectName?: string;
  /** 以下は事業側の表示用（法人番号・支出先名・RS の契約方式コード） */
  cn?: string;
  recipientName?: string;
  method?: string;
}

/** 照合・表示に使う落札 1 件（府省・入札方式は名前にしたもの） */
export interface ProcurementAward {
  year: number;
  caseNo: string;
  name: string;
  date: string;
  yen: number;
  vendorName: string;
  ministry: string;
  method: string;
}

/**
 * 落札と RS の契約が「同じ契約」とみなせるか。法人番号は呼び出し側でそろえておく。
 *   - 落札年度 Y の落札は、RS の執行年度 Y・Y+1（シート年度 Y+1・Y+2）とだけ照合する
 *   - 親府省が同じ（RS 側の府省が分からなければ照合しない）
 *   - 落札価格 × 1.1（円未満切り捨て）が RS の契約金額と 1 円単位で一致する
 */
export function isSameContract(award: Pick<ProcurementAward, 'year' | 'yen' | 'ministry'>, rs: Pick<RsContractForMatch, 'sheetYear' | 'amount' | 'ministry'>): boolean {
  return (rs.sheetYear === award.year + 1 || rs.sheetYear === award.year + 2)
    && !!rs.ministry && topMinistry(rs.ministry) === topMinistry(award.ministry)
    && withConsumptionTax(award.yen) === rs.amount;
}

export interface ProcurementYearSummary {
  year: number;
  count: number;
  /** 落札価格の単純合計（円）。総額でない値を含みうる */
  yen: number;
  /** その年度のデータの落札決定日の最大（年度途中なら「いつまでの分か」） */
  dateMax: string;
}

export interface ProcurementVendorResponse {
  cn: string;
  /** 落札実績に出てくる商号又は名称（新しい年度の順）。過去の行も現在の商号に書き換わっていることがある */
  names: string[];
  years: ProcurementYearSummary[];
  /** 落札決定日の新しい順。最大 PROCUREMENT_VENDOR_MAX_AWARDS 件 */
  awards: ProcurementAwardView[];
  totalCount: number;
  /** RS の契約と同じ契約とみなせた落札の件数（全件のうち） */
  matchedCount: number;
  /** RS の契約と同じ契約とみなせた落札（新しい順。最大 PROCUREMENT_VENDOR_MAX_AWARDS 件）。新しい落札は RS に未掲載なので、awards とは別に返す */
  matchedAwards: ProcurementAwardView[];
  retrievedAt: string;
  specEdition: string;
  credit: string;
  notes: string[];
}

export const PROCUREMENT_VENDOR_MAX_AWARDS = 30;

/**
 * 法人番号 1 つの落札実績をまとめ、RS の契約と照合する。
 * 落札年度 Y の契約は、RS の執行年度 Y と Y+1（シート年度 Y+1・Y+2）に載りうるので、その範囲だけと照合する。
 */
export function buildVendorProcurement(cn: string, years: readonly ProcurementYearData[], meta: ProcurementMeta,
  rsContracts: readonly RsContractForMatch[]): ProcurementVendorResponse {
  const ministryName = new Map(meta.ministries);
  const methodName = new Map(meta.methods);
  const byAmount = new Map<number, RsContractForMatch[]>();
  for (const c of rsContracts) if (c.ministry) (byAmount.get(c.amount) ?? byAmount.set(c.amount, []).get(c.amount)!).push(c);

  const all: ProcurementAwardView[] = [];
  const summaries: ProcurementYearSummary[] = [];
  const names: string[] = [];
  for (const d of [...years].sort((a, b) => b.year - a.year)) {
    const vendorIdx = new Set<number>();
    d.vendors.forEach(([name, corp], i) => { if (corp === cn) { vendorIdx.add(i); if (!names.includes(name)) names.push(name); } });
    let count = 0, cents = 0;
    for (const [caseNo, name, date, yen, ministry, method, v] of d.rows) {
      if (!vendorIdx.has(v)) continue;
      count++; cents += Math.round(yen * 100);
      const mName = ministryName.get(ministry) ?? ministry;
      const seen = new Set<string>();
      const rs = (byAmount.get(withConsumptionTax(yen)) ?? [])
        .filter(c => isSameContract({ year: d.year, yen, ministry: mName }, c))
        .filter(c => { const k = `${c.sheetYear}|${c.pid}`; if (seen.has(k)) return false; seen.add(k); return true; })
        .map(c => ({ sheetYear: c.sheetYear, pid: c.pid, projectName: c.projectName, amount: c.amount }));
      all.push({ year: d.year, caseNo, name, date, yen, ministry: mName, method: methodName.get(method) ?? method, ...(rs.length ? { rs } : {}) });
    }
    const info = meta.years.find(y => y.year === d.year);
    summaries.push({ year: d.year, count, yen: cents / 100, dateMax: info?.dateMax ?? '' });
  }
  all.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.yen - a.yen));
  return {
    cn, names, years: summaries,
    awards: all.slice(0, PROCUREMENT_VENDOR_MAX_AWARDS),
    totalCount: all.length,
    matchedCount: all.filter(a => a.rs).length,
    matchedAwards: all.filter(a => a.rs).slice(0, PROCUREMENT_VENDOR_MAX_AWARDS),
    retrievedAt: meta.retrievedAt, specEdition: meta.specEdition, credit: meta.source.credit, notes: meta.notes,
  };
}

/** 事業の RS の契約 1 件と、同じ契約とみなせた落札 */
export interface ProjectProcurementMatch {
  sheetYear: number;
  recipientName: string;
  cn: string;
  /** RS の契約金額（円、税込） */
  amount: number;
  /** RS の契約方式コード */
  method?: string;
  /** 同じ契約とみなせた落札。ふつうは 1 件。複数あるときは同額・同府省の落札が重なっている */
  awards: ProcurementAward[];
}

export interface ProjectProcurementResponse {
  pid: string;
  /** 照合した RS の契約（法人番号と金額があり、府省が分かるもの）の件数 */
  checked: number;
  /** シート年度の新しい順、同じ年度の中は金額の大きい順 */
  matches: ProjectProcurementMatch[];
  credit: string;
}

/** 事業の RS の契約を、落札実績と照合する（基準は isSameContract） */
export function buildProjectProcurement(pid: string, contracts: readonly RsContractForMatch[],
  awardsByCn: ReadonlyMap<string, readonly ProcurementAward[]>, credit: string): ProjectProcurementResponse {
  const matches: ProjectProcurementMatch[] = [];
  let checked = 0;
  for (const c of contracts) {
    if (!c.cn || !c.ministry) continue;
    checked++;
    const awards = (awardsByCn.get(c.cn) ?? []).filter(a => isSameContract(a, c));
    if (awards.length) matches.push({ sheetYear: c.sheetYear, recipientName: c.recipientName ?? '', cn: c.cn, amount: c.amount, method: c.method, awards: [...awards] });
  }
  matches.sort((a, b) => b.sheetYear - a.sheetYear || b.amount - a.amount);
  return { pid, checked, matches, credit };
}
