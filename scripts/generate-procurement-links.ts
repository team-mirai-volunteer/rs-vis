/**
 * RS の契約と調達ポータルの落札を照合し、統合ビューの「落札」列の材料を作る。
 * 照合の規則は app/lib/procurement-match.ts（一致 / 推定）。設計: docs/tasks/20261209_0344_サンキー図の落札列.md
 *
 *   npx tsx scripts/generate-procurement-links.ts --sheet 2026
 *
 * 入力:
 *   data/year_{N}/5-1_RS_{N}_支出先_支出情報.csv / 5-2_..._支出ブロックのつながり.csv
 *   public/data/recipient-resolution-{N}.json(.gz)   … 法人番号の欠落・誤記載を名寄せで補う（無ければ補わない）
 *   public/data/procurement-{N-4..N-1}.json.gz       … 落札実績（無い年度は飛ばす）
 * 出力: public/data/procurement-links-{N}.json（.gz で Git 管理）
 *
 * RS 側は sankey-svg-{N}-graph.json の支出先と同じ範囲（国から直接出すブロック）の行のうち、
 * 補助金等交付・運営費交付金を除き、法人番号が分かる行を照合する。府省は親府省にそろえる（topMinistry）。
 */
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { readShiftJISCSV, parseAmount } from '@/scripts/csv-reader';
import { resolveRecipientKey, type RecipientResolution } from '@/app/lib/recipient-key';
import { topMinistry } from '@/app/lib/procurement';
import { bigrams, matchContracts, titleYears, ESTIMATED_YEARS_BACK, type MatchableAward, type MatchableContract } from '@/app/lib/procurement-match';
import type { ProcurementYearData } from '@/types/procurement';
import type { ProcurementLinkAward, ProcurementLinkMatch, ProcurementLinksFile } from '@/types/procurement-links';
import codeTables from './data/p-portal-code-tables.json';

const sheetArg = process.argv.indexOf('--sheet');
const SHEET_YEAR = Number(sheetArg >= 0 ? process.argv[sheetArg + 1] : NaN);
if (!Number.isInteger(SHEET_YEAR)) {
  console.error('使用法: tsx scripts/generate-procurement-links.ts --sheet 2026');
  process.exit(1);
}
const EXEC_YEAR = SHEET_YEAR - 1;
const DATA_DIR = path.join(__dirname, `../data/year_${SHEET_YEAR}`);
const OUT_DIR = path.join(__dirname, '../public/data');
const OUTPUT_FILE = path.join(OUT_DIR, `procurement-links-${SHEET_YEAR}.json`);

function readJsonMaybeGz<T>(file: string): T | null {
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf-8')) as T;
  if (fs.existsSync(`${file}.gz`)) return JSON.parse(zlib.gunzipSync(fs.readFileSync(`${file}.gz`)).toString('utf-8')) as T;
  return null;
}

const MINISTRY_NAME = new Map(codeTables.ministries as [string, string][]);
const METHOD_NAME = new Map(codeTables.methods as [string, string][]);
/** 照合しない契約方式（お金の流れが落札ではないもの） */
const NOT_PROCUREMENT = /^subsidy|補助金|management-expense-grant|運営費交付金/;

function main() {
  console.log(`落札との照合: RS ${SHEET_YEAR}年版（${EXEC_YEAR}年度の執行）`);
  const resolution = readJsonMaybeGz<RecipientResolution>(path.join(OUT_DIR, `recipient-resolution-${SHEET_YEAR}.json`)) ?? undefined;
  if (!resolution) console.warn(`  ! recipient-resolution-${SHEET_YEAR} が無いため、法人番号の補完をしない`);

  // 落札: 法人番号 → 親府省 → 落札
  const awardYears: number[] = [];
  const awards = new Map<string, ProcurementLinkAward>();
  const byCorpMinistry = new Map<string, MatchableAward[]>();
  for (let y = EXEC_YEAR - ESTIMATED_YEARS_BACK; y <= EXEC_YEAR; y++) {
    const d = readJsonMaybeGz<ProcurementYearData>(path.join(OUT_DIR, `procurement-${y}.json`));
    if (!d) continue;
    awardYears.push(y);
    d.rows.forEach((r, i) => {
      const [vendor, cn] = d.vendors[r[6]]!;
      if (!cn) return;
      const id = `${y}-${i}`;
      const ministry = MINISTRY_NAME.get(r[4]) ?? r[4];
      awards.set(id, { id, caseNo: r[0], name: r[1], date: r[2], year: y, yen: r[3], ministry, method: METHOD_NAME.get(r[5]) ?? r[5], vendor, corporateNumber: cn });
      const key = `${cn}\t${topMinistry(ministry)}`;
      (byCorpMinistry.get(key) ?? byCorpMinistry.set(key, []).get(key)!).push({ id, year: y, yen: r[3], grams: bigrams(r[1]), titleYears: titleYears(r[1]) });
    });
  }
  console.log(`  落札 ${awards.size.toLocaleString()} 件（${awardYears.join('・')}年度、法人番号あり）`);
  if (!awardYears.includes(EXEC_YEAR) && !awardYears.includes(EXEC_YEAR - 1)) console.warn('  ! 執行年度・前年度の落札が無いため、一致は出ない');

  // 直接支出ブロック（sankey-svg と同じ判定: FALSE だけのブロックは再委託）
  const directBlocks = new Set<string>();
  const indirectOnly = new Set<string>();
  for (const row of readShiftJISCSV(path.join(DATA_DIR, `5-2_RS_${SHEET_YEAR}_支出先_支出ブロックのつながり.csv`))) {
    const block = (row['支出先の支出先ブロック'] || '').trim();
    if (!row['予算事業ID'] || !block) continue;
    const key = `${row['予算事業ID']}:${block}`;
    if (row['担当組織からの支出'] === 'TRUE') { directBlocks.add(key); indirectOnly.delete(key); }
    else if (row['担当組織からの支出'] === 'FALSE' && !directBlocks.has(key)) indirectOnly.add(key);
  }

  let contracts = 0, supplemented = 0, noCorp = 0;
  // 法人 × 親府省ごとに契約を集め、まとめて照合する（1 件の落札に税込の落札価格を超えて割り当てないため）
  type Row = MatchableContract & { pid: number; cn: string; name: string; overview: string };
  const buckets = new Map<string, Row[]>();
  for (const row of readShiftJISCSV(path.join(DATA_DIR, `5-1_RS_${SHEET_YEAR}_支出先_支出情報.csv`))) {
    const pid = parseInt(row['予算事業ID'], 10);
    const name = (row['支出先名'] || '').trim();
    const amount = parseAmount(row['金額']);
    const block = (row['支出先ブロック番号'] || '').trim();
    if (isNaN(pid) || !name || amount <= 0 || !block || indirectOnly.has(`${pid}:${block}`)) continue;
    if (NOT_PROCUREMENT.test((row['契約方式等'] || '').trim())) continue;
    contracts++;
    const raw = (row['法人番号'] || '').trim();
    const cn = resolveRecipientKey(name, raw, resolution);
    if (!/^\d{13}$/.test(cn)) { noCorp++; continue; }
    if (cn !== raw) supplemented++;
    const key = `${cn}\t${topMinistry(row['府省庁'] || '')}`;
    if (!byCorpMinistry.has(key)) continue;
    const overview = (row['契約概要'] || '').trim();
    (buckets.get(key) ?? buckets.set(key, []).get(key)!).push({ pid, cn, name, overview, amount, grams: bigrams(overview), titleYears: titleYears(overview) });
  }
  const matches: ProcurementLinkMatch[] = [];
  const used = new Set<string>();
  for (const [key, rows] of buckets) {
    matchContracts(rows, byCorpMinistry.get(key)!, EXEC_YEAR).forEach((m, i) => {
      if (!m) return;
      const r = rows[i]!;
      for (const a of m.awards) used.add(a.id);
      matches.push({ projectId: r.pid, corporateNumber: r.cn, recipientName: r.name, overview: r.overview, amount: r.amount, tier: m.tier, rule: m.rule, awards: m.awards });
    });
  }

  const count = (tier: string) => matches.filter(m => m.tier === tier).length;
  const yen = (tier: string) => matches.filter(m => m.tier === tier).reduce((s, m) => s + m.amount, 0);
  const file: ProcurementLinksFile = {
    metadata: {
      sheetYear: SHEET_YEAR,
      execYear: EXEC_YEAR,
      awardYears,
      generatedAt: new Date().toISOString(),
      contracts,
      matched: { exact: count('exact'), estimated: count('estimated') },
      supplementedCorporateNumbers: supplemented,
    },
    awards: Object.fromEntries([...awards].filter(([id]) => used.has(id))),
    matches,
  };
  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(file));
  console.log(`  照合した契約 ${contracts.toLocaleString()} 行（法人番号が分からない ${noCorp.toLocaleString()} 行、名寄せで補完 ${supplemented.toLocaleString()} 行）`);
  console.log(`  一致 ${count('exact').toLocaleString()} 行 / ${(yen('exact') / 1e8).toFixed(0)} 億円、推定 ${count('estimated').toLocaleString()} 行 / ${(yen('estimated') / 1e8).toFixed(0)} 億円`);
  const byRule = new Map<string, number>();
  for (const m of matches) byRule.set(m.rule, (byRule.get(m.rule) ?? 0) + 1);
  console.log(`  規則別 ${[...byRule].map(([k, v]) => `${k} ${v}`).join(' / ')}`);
  console.log(`  ✅ ${path.basename(OUTPUT_FILE)}（落札 ${used.size.toLocaleString()} 件、${(fs.statSync(OUTPUT_FILE).size / 1024).toFixed(0)} KB）`);
}

main();
