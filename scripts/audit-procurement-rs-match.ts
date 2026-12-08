/**
 * 調達ポータルの落札実績と、RS の支出先・契約が、法人番号でどれだけつながるかを測る。
 * 画面に出す前の判断材料。データは書き換えない。仕様: docs/procurement.md
 *
 *   npx tsx scripts/audit-procurement-rs-match.ts > data/audit/procurement-rs-match.json
 *
 * 組み合わせ（RS の執行年度 y ↔ 落札決定年度 y-1〜y。前年度に落札した契約の支払いも y に載るため）:
 *   - RS 2025 年版（2024 年度の執行。data/year_2025/5-1 CSV） ↔ 落札 2023〜2024 年度
 *   - RS 2026 年版（2025 年度の執行。public/data/rs-api-2026-details.json.gz） ↔ 落札 2024〜2025 年度
 *
 * RS 側（契約の行）は、全体と「国（担当組織）から直接支出するブロック」の契約に分けて、次の 4 段で数える。
 * 府省は両側とも親府省にそろえて比べる（topMinistry）。
 *   L1 法人番号が落札実績にある
 *   L2 L1 に加え、親府省が同じ
 *   L3 L2 に加え、落札価格と RS の金額が 1 円単位で一致
 *   L4 L2 に加え、差が 1% 以内
 *   L5 L2 に加え、RS の契約概要と落札の案件名が似ている（文字 2-gram の Dice 係数 0.5 以上）
 *   L6 L2 に加え、落札価格 × 1.1（円未満切り捨て）が RS の金額と一致（落札価格は税抜、RS は税込とみられる）
 *   L7 同じ契約とみなせる: L6、または 落札価格が RS の金額と一致し件名も似ている
 * 落札側は、法人番号のある行のうち、その年度の RS の支出先（全事業）に法人番号がある行の割合。
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { ProcurementYearData } from '../types/procurement';
import { parseCsv } from './procurement-build';
import codeTables from './data/p-portal-code-tables.json';

const MINISTRY_NAME = new Map((codeTables.ministries as [string, string][]));
/** 外局・委員会の名前 → 親府省。RS と落札実績で、外局をどちらの名前で載せるかが揃っていないため、親府省の単位で比べる */
const PARENT_BY_NAME: Record<string, string> = {
  宮内庁: '内閣府', 公正取引委員会: '内閣府', 国家公安委員会: '内閣府', 警察庁: '内閣府', 金融庁: '内閣府', 消費者庁: '内閣府', 個人情報保護委員会: '内閣府',
  カジノ管理委員会: '内閣府', こども家庭庁: '内閣府', サイバー通信情報監理委員会: '内閣府', 防災庁: '内閣府',
  公害等調整委員会: '総務省', 消防庁: '総務省', 検察庁: '法務省', 公安審査委員会: '法務省', 公安調査庁: '法務省', 出入国在留管理庁: '法務省',
  国税庁: '財務省', 文化庁: '文部科学省', スポーツ庁: '文部科学省', 中央労働委員会: '厚生労働省', 林野庁: '農林水産省', 水産庁: '農林水産省',
  資源エネルギー庁: '経済産業省', 特許庁: '経済産業省', 中小企業庁: '経済産業省', 運輸安全委員会: '国土交通省', 観光庁: '国土交通省', 気象庁: '国土交通省',
  海上保安庁: '国土交通省', 原子力規制委員会: '環境省', 原子力安全庁: '環境省', 国家公務員倫理審査会: '人事院',
};
/** 府省名を親府省にそろえる。RS の「国土交通省　海上保安庁」のような全角空白区切りは先頭の語を使う */
export const topMinistry = (name: string): string => { const n = name.trim().split(/[\s　]+/)[0] ?? ''; return PARENT_BY_NAME[n] ?? n; };
const ministryNames = (code: string): string[] => [topMinistry(MINISTRY_NAME.get(code) ?? code)];

/** RS の契約方式（2025 年版は日本語、2026 年版 API は英語の列挙値）を共通の区分にする */
function methodCategory(s: string): string {
  const t = s.trim();
  if (/^open-tendering-lowest|一般競争.*最低/.test(t)) return '一般競争（最低価格）';
  if (/^open-tendering-comprehensive|一般競争.*総合/.test(t)) return '一般競争（総合評価）';
  if (/^selective-tendering|指名競争/.test(t)) return '指名競争';
  if (/competitive-bidding|企画競争/.test(t)) return '随意契約（企画競争）';
  if (/public-offering|随意契約（公募）/.test(t)) return '随意契約（公募）';
  if (/small-amount|少額/.test(t)) return '随意契約（少額）';
  if (/unsuccessful|不落|不調/.test(t)) return '随意契約（不落・不調）';
  if (/negotiated-contract-others|随意契約（その他）/.test(t)) return '随意契約（その他）';
  if (/treasury-liabilities|国庫債務負担/.test(t)) return '国庫債務負担行為等';
  if (/^subsidy|補助金/.test(t)) return '補助金等交付';
  if (/management-expense-grant|運営費交付金/.test(t)) return '運営費交付金';
  if (t === '') return '（空欄）';
  return 'その他';
}

interface RsContract { corp: string; ministries: string[]; yen: number; method: string; overview: string; /** 国（担当組織）から直接支出するブロックの契約 */ direct: boolean }
interface RsYear { contracts: RsContract[]; corps: Set<string>; contractRowsWithoutCorp: number }

function loadRs2025(): RsYear {
  const links = parseCsv(readFileSync('data/year_2025/5-2_RS_2025_支出先_支出ブロックのつながり.csv', 'utf8').replace(/^\uFEFF/, ''));
  const lh = links[0]!;
  const [lPid, lDirect, lTo] = ['予算事業ID', '担当組織からの支出', '支出先の支出先ブロック'].map(n => lh.indexOf(n)) as number[];
  const direct = new Set(links.slice(1).filter(r => r[lDirect] === 'TRUE').map(r => `${r[lPid]}\t${r[lTo]}`));
  const lines = parseCsv(readFileSync('data/year_2025/5-1_RS_2025_支出先_支出情報.csv', 'utf8').replace(/^﻿/, ''));
  const h = lines[0]!;
  const col = (n: string) => { const i = h.indexOf(n); if (i < 0) throw new Error(`列がない: ${n}`); return i; };
  const [cPid, cBlock, cCorp, cMin, cOverview, cYen, cMethod] = ['予算事業ID', '支出先ブロック番号', '法人番号', '府省庁', '契約概要', '金額', '契約方式等'].map(col) as number[];
  const out: RsYear = { contracts: [], corps: new Set(), contractRowsWithoutCorp: 0 };
  for (const r of lines.slice(1)) {
    if (r.length < h.length) continue;
    const corp = r[cCorp]!.trim();
    if (/^\d{13}$/.test(corp)) out.corps.add(corp);
    if (r[cOverview]!.trim() === '') continue;
    if (!/^\d{13}$/.test(corp)) { out.contractRowsWithoutCorp++; continue; }
    out.contracts.push({ corp, ministries: [topMinistry(r[cMin]!)], yen: Number(r[cYen]!.trim()) || 0, overview: r[cOverview]!, method: methodCategory(r[cMethod]!), direct: direct.has(`${r[cPid]}\t${r[cBlock]}`) });
  }
  return out;
}

interface ApiProject { ministry: string; edges?: { source_node_id: string | null; target_node_id: string }[]; groups?: { id: string; payments?: { corporate_number?: string | null; contracts?: { overview?: string | null; amount?: number | null; contract_method?: string | null }[] }[] }[] }
function loadRs2026(): RsYear {
  const d = JSON.parse(gunzipSync(readFileSync('public/data/rs-api-2026-details.json.gz')).toString('utf8')) as Record<string, ApiProject>;
  const out: RsYear = { contracts: [], corps: new Set(), contractRowsWithoutCorp: 0 };
  for (const p of Object.values(d)) for (const g of p.groups ?? []) for (const pay of g.payments ?? []) {
    const direct = (p.edges ?? []).some(e => e.source_node_id === null && e.target_node_id === g.id);
    const corp = (pay.corporate_number ?? '').trim();
    const ok = /^\d{13}$/.test(corp);
    if (ok) out.corps.add(corp);
    for (const c of pay.contracts ?? []) {
      if (!ok) { out.contractRowsWithoutCorp++; continue; }
      out.contracts.push({ corp, ministries: [topMinistry(p.ministry)], yen: c.amount ?? 0, overview: c.overview ?? '', method: methodCategory(c.contract_method ?? ''), direct });
    }
  }
  return out;
}

interface Award { ministries: string[]; cents: number; grams: Set<string> }

/** 件名の比較用: NFKC・空白除去のうえ、年度の前置き（令和６年度 など）を除いた文字 2-gram */
const bigrams = (s: string): Set<string> => {
  const t = s.normalize('NFKC').replace(/\s+/g, '').replace(/^(令和|平成)?(\d+|元)年度(分)?/, '');
  const g = new Set<string>();
  for (let i = 0; i + 1 < t.length; i++) g.add(t.slice(i, i + 2));
  return g;
};
/** Dice 係数 */
const dice = (a: Set<string>, b: Set<string>): number => {
  if (a.size === 0 || b.size === 0) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return (2 * n) / (a.size + b.size);
};
export const NAME_SIMILARITY = 0.5;
/** 落札価格は税抜、RS の金額は税込（10%）とみられる。円未満は切り捨て */
const withTax = (cents: number): number => Math.floor((cents * 11) / 1000);
function loadAwards(years: number[]): { byCorp: Map<string, Award[]>; perYear: Map<number, ProcurementYearData> } {
  const byCorp = new Map<string, Award[]>();
  const perYear = new Map<number, ProcurementYearData>();
  for (const y of years) {
    const d = JSON.parse(gunzipSync(readFileSync(`public/data/procurement-${y}.json.gz`)).toString('utf8')) as ProcurementYearData;
    perYear.set(y, d);
    for (const r of d.rows) {
      const corp = d.vendors[r[6]]![1];
      if (!corp) continue;
      (byCorp.get(corp) ?? byCorp.set(corp, []).get(corp)!).push({ ministries: ministryNames(r[4]), cents: Math.round(r[3] * 100), grams: bigrams(r[1]) });
    }
  }
  return { byCorp, perYear };
}

const pct = (n: number, d: number) => (d === 0 ? null : Math.round((n / d) * 1000) / 10);

function measure(label: string, rs: RsYear, awardYears: number[], execYear: number) {
  const { byCorp, perYear } = loadAwards(awardYears);
  type Acc = { n: number; yen: number; l: number[]; lYen: number[] };
  const blank = (): Acc => ({ n: 0, yen: 0, l: [0, 0, 0, 0, 0, 0, 0], lYen: [0, 0, 0, 0, 0, 0, 0] });
  const byMethod = new Map<string, Acc>();
  const byMinistry = new Map<string, Acc>();
  const total = blank();
  const directTotal = blank();
  const directByMethod = new Map<string, Acc>();
  for (const c of rs.contracts) {
    const awards = byCorp.get(c.corp) ?? [];
    const sameMin = awards.filter(a => a.ministries.some(m => c.ministries.includes(m)));
    const levels = [
      awards.length > 0,
      sameMin.length > 0,
      sameMin.some(a => a.cents === c.yen * 100),
      sameMin.some(a => c.yen > 0 && Math.abs(a.cents / 100 - c.yen) <= c.yen * 0.01),
      (() => { const g = bigrams(c.overview); return sameMin.some(a => dice(g, a.grams) >= NAME_SIMILARITY); })(),
      sameMin.some(a => withTax(a.cents) === c.yen),
      (() => { const g = bigrams(c.overview); return sameMin.some(a => withTax(a.cents) === c.yen || (a.cents === c.yen * 100 && dice(g, a.grams) >= NAME_SIMILARITY)); })(),
    ];
    const accs = [total, byMethod.get(c.method) ?? byMethod.set(c.method, blank()).get(c.method)!];
    if (c.direct) accs.push(directTotal, directByMethod.get(c.method) ?? directByMethod.set(c.method, blank()).get(c.method)!);
    if (c.direct && c.method.startsWith('一般競争')) accs.push(byMinistry.get(c.ministries[0]!) ?? byMinistry.set(c.ministries[0]!, blank()).get(c.ministries[0]!)!);
    for (const a of accs) {
      a.n++; a.yen += c.yen;
      levels.forEach((hit, i) => { if (hit) { a.l[i]!++; a.lYen[i]! += c.yen; } });
    }
  }
  const view = (a: Acc) => ({
    contracts: a.n, yen: a.yen,
    rate: { corp: pct(a.l[0]!, a.n), corpMinistry: pct(a.l[1]!, a.n), exactAmount: pct(a.l[2]!, a.n), amountWithin1pct: pct(a.l[3]!, a.n), similarName: pct(a.l[4]!, a.n), amountWithTax: pct(a.l[5]!, a.n), sameContract: pct(a.l[6]!, a.n) },
    yenRate: { corp: pct(a.lYen[0]!, a.yen), corpMinistry: pct(a.lYen[1]!, a.yen), exactAmount: pct(a.lYen[2]!, a.yen), amountWithin1pct: pct(a.lYen[3]!, a.yen), similarName: pct(a.lYen[4]!, a.yen), amountWithTax: pct(a.lYen[5]!, a.yen), sameContract: pct(a.lYen[6]!, a.yen) },
  });

  // 落札側: 執行年度と同じ年度の落札のうち、RS の支出先に法人番号がある割合
  const p = perYear.get(execYear)!;
  let rows = 0, rowsHit = 0, cents = 0, centsHit = 0, noCorp = 0;
  const vendors = new Set<string>(), vendorsHit = new Set<string>();
  for (const r of p.rows) {
    const corp = p.vendors[r[6]]![1];
    if (!corp) { noCorp++; continue; }
    const c = Math.round(r[3] * 100);
    rows++; cents += c; vendors.add(corp);
    if (rs.corps.has(corp)) { rowsHit++; centsHit += c; vendorsHit.add(corp); }
  }
  return {
    label, execYear, awardYears,
    rsSide: {
      contractRowsWithoutCorp: rs.contractRowsWithoutCorp,
      total: view(total),
      direct: view(directTotal),
      directByMethod: Object.fromEntries([...directByMethod].sort((a, b) => b[1].n - a[1].n).map(([k, v]) => [k, view(v)])),
      byMethod: Object.fromEntries([...byMethod].sort((a, b) => b[1].n - a[1].n).map(([k, v]) => [k, view(v)])),
      directOpenTenderingByMinistry: Object.fromEntries([...byMinistry].filter(([, v]) => v.n >= 100).sort((a, b) => b[1].n - a[1].n).map(([k, v]) => [k, view(v)])),
    },
    procurementSide: {
      year: execYear, rowsWithoutCorp: noCorp,
      rows, rowsInRs: rowsHit, rowRate: pct(rowsHit, rows),
      vendors: vendors.size, vendorsInRs: vendorsHit.size, vendorRate: pct(vendorsHit.size, vendors.size),
      yenRate: pct(centsHit, cents),
    },
  };
}

const report = [
  measure('RS 2025年版 × 落札 2023〜2024', loadRs2025(), [2023, 2024], 2024),
  measure('RS 2026年版 × 落札 2024〜2025', loadRs2026(), [2024, 2025], 2025),
];
console.log(JSON.stringify(report, null, 1));
