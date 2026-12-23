/**
 * 統合グラフ（unified-budget-{予算年度}-{basis}-graph.json）の整合性検証。
 *
 * 使用法: tsx scripts/validate-unified-budget-graph.ts --budget-year 2024 [--basis initial|supplementary|settlement|request] [--max-unmatched-ratio 0.03]
 *
 * 検査:
 *   1. 全エッジの source/target がノードに存在し、列が左→右に並ぶ
 *   2. 中間列（所管・組織/勘定・項・目）は流入 = 流出（1円単位。概算要求は公表表の丸め差と終端を別途検証）
 *   3. 会計列は流出 = ノード値、目列も流出 = ノード値（残余は必ずどこかに落ちている）
 *   4. RS事業ノードは 流入 = ノード値（outside で釣り合わせている）
 *   5. 会計列合計 = MOF目（基準予算種別）の正の金額合計。
 *      補正基準は「当初予算 ＋ 補正が載せた項の差し替え」なので、同じ合体をしてから比べる
 *   6. 未突合の比率が閾値以下（既定: 予算モード 3%・要求モード 6%。設計 5.2 の置き換え判定基準）
 * いずれか失敗で非0終了。
 */

import { GENERAL_REQUEST } from '../app/lib/unified-budget/request-2027';
import { awardOffice } from '../app/lib/unified-budget/request-awards';
import { REQUEST_AWARDS_2027 } from '../app/lib/unified-budget/request-awards-2027';
import { isDeepStrictEqual } from 'node:util';
import { SPECIAL_ACCOUNTS } from '../app/lib/unified-budget/special-request-2027';
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import type { MOFKouMokuData, MOFKouMokuItem } from '@/types/mof-kou-moku';
import type { UnifiedGraph, UnifiedNode } from '@/types/unified-budget';
import { UNIFIED_COLUMNS, unifiedGraphFileName, type UnifiedBasis } from '@/types/unified-budget';

function argNum(name: string, def?: number): number | undefined {
  const i = process.argv.indexOf(name);
  if (i < 0) return def;
  const v = Number(process.argv[i + 1]);
  return isNaN(v) ? def : v;
}
const BUDGET_YEAR = argNum('--budget-year');
if (!BUDGET_YEAR) {
  console.error('使用法: tsx scripts/validate-unified-budget-graph.ts --budget-year <予算年度>');
  process.exit(1);
}
/**
 * 未突合比率の閾値。予算モードは 3%（設計 5.2 の置き換え判定基準）。
 * 要求モード（rsAmountKind = 'request'）は、要求時点の項・目名が当初予算で改称・新設されて
 * 同名キーが無くなる分が構造的に乗るため 6% にする。
 */
const MAX_UNMATCHED_RATIO_ARG = argNum('--max-unmatched-ratio');
const DATA_DIR = path.join(__dirname, '../public/data');

function readJsonMaybeGz<T>(file: string): T {
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf-8')) as T;
  if (fs.existsSync(`${file}.gz`)) return JSON.parse(zlib.gunzipSync(fs.readFileSync(`${file}.gz`)).toString('utf-8')) as T;
  throw new Error(`${file}(.gz) がありません`);
}

const basisArgIndex = process.argv.indexOf('--basis');
const BASIS_KEY = (basisArgIndex >= 0 ? process.argv[basisArgIndex + 1] : 'initial') as UnifiedBasis;
const graph = readJsonMaybeGz<UnifiedGraph>(path.join(DATA_DIR, unifiedGraphFileName(BUDGET_YEAR, BASIS_KEY)));
const isRequest = graph.metadata.basis === 'request';

let failures = 0;
const fail = (msg: string) => {
  failures++;
  console.error(`  ❌ ${msg}`);
};
const ok = (msg: string) => console.log(`  ✅ ${msg}`);

const nodeById = new Map<string, UnifiedNode>(graph.nodes.map(n => [n.id, n]));
const colIndex = (c: string) => UNIFIED_COLUMNS.indexOf(c as (typeof UNIFIED_COLUMNS)[number]);
const inflow = new Map<string, number>();
const outflow = new Map<string, number>();

console.log(`=== 統合グラフ検証 (予算年度${BUDGET_YEAR}) ===\n[1] エッジ参照と列順`);
let badRef = 0;
let badOrder = 0;
for (const e of graph.edges) {
  const s = nodeById.get(e.source);
  const t = nodeById.get(e.target);
  if (!s || !t) {
    badRef++;
    continue;
  }
  if (colIndex(s.col) >= colIndex(t.col)) badOrder++;
  if (e.inferred === 'award-office') {
    if (!isRequest || s.col !== 'ministry' || !t.award?.fiscalEvidence || t.ministry !== s.name ||
        awardOffice(t.award.ministry) !== s.name || e.value !== t.award.yen) fail(`所管と落札の対応が不正: ${e.target}`);
  } else outflow.set(e.source, (outflow.get(e.source) ?? 0) + e.value);
  inflow.set(e.target, (inflow.get(e.target) ?? 0) + e.value);
  if (e.value <= 0) fail(`非正のエッジ: ${e.source} → ${e.target} = ${e.value}`);
}
badRef ? fail(`存在しないノードを参照するエッジ ${badRef} 本`) : ok(`全 ${graph.edges.length.toLocaleString()} エッジがノードを参照`);
badOrder ? fail(`列順が左→右でないエッジ ${badOrder} 本`) : ok('全エッジが左→右');

console.log('\n[2] 中間列の流入 = 流出');
for (const col of ['ministry', 'organization', 'section', 'koumoku'] as const) {
  let bad = 0;
  let worst = 0;
  for (const n of graph.nodes) {
    if (n.col !== col || n.standalone) continue;
    const incoming = inflow.get(n.id) ?? 0;
    const outgoing = outflow.get(n.id) ?? 0;
    if (isRequest && ['request-demand', 'request-investment', 'request-unitemized'].includes(n.id)) {
      if (incoming !== (n.requestTotal?.itemized ?? n.value) || outgoing !== 0) bad++;
      continue;
    }
    const rounding = isRequest && n.col === 'ministry' && n.requestTotal
      ? n.requestTotal.published - n.requestTotal.itemized : 0;
    if (Math.abs(rounding) > 2e8) fail(`${n.name} の所管内訳差が2億円を超えています`);
    const diff = Math.abs(incoming - outgoing - rounding);
    if (diff > 0) {
      bad++;
      worst = Math.max(worst, diff);
    }
  }
  bad ? fail(`${col}: 流入≠流出のノード ${bad} 件（最大差 ${worst.toLocaleString()} 円）`) : ok(`${col}: 全ノードで流入 = 流出`);
}

console.log('\n[3] 会計・目・擬似ノードの流出 = ノード値');
for (const col of ['account', 'koumoku'] as const) {
  let bad = 0;
  for (const n of graph.nodes) {
    if (n.col !== col) continue;
    if ((outflow.get(n.id) ?? 0) !== (isRequest ? n.requestTotal?.itemized ?? n.value : n.value)) bad++;
  }
  bad ? fail(`${col}: 流出≠ノード値 ${bad} 件`) : ok(`${col}: 流出 = ノード値`);
}

console.log('\n[4] RS事業ノードの流入 = ノード値');
{
  let bad = 0;
  let worst = 0;
  for (const n of graph.nodes) {
    if (n.col !== 'program' || n.kind !== 'rs') continue;
    const diff = Math.abs((inflow.get(n.id) ?? 0) - n.value);
    if (diff > 0) {
      bad++;
      worst = Math.max(worst, diff);
    }
  }
  bad ? fail(`RS事業: 流入≠ノード値 ${bad} 件（最大差 ${worst.toLocaleString()} 円）`) : ok('RS事業: 全ノードで流入 = ノード値');
}

console.log('\n[5] 会計と原表の照合');
if (isRequest) {
  const accounts = graph.nodes.filter(n => n.col === 'account');
  if (accounts.length !== 1 + SPECIAL_ACCOUNTS.length || nodeById.get('acct-general')?.value !== GENERAL_REQUEST.total)
    fail('一般会計の公表額または会計数が不一致');
  for (const a of SPECIAL_ACCOUNTS) {
    if (nodeById.get('acct-sp-' + a.label)?.value !== a.total) fail(a.label + 'の総表と不一致');
  }
  const { gross, net, transfer } = graph.metadata.totals;
  if (gross !== accounts.reduce((n, a) => n + a.value, 0) || net !== null || transfer !== null) fail('概算要求の総計・純計が不正');
  if (BUDGET_YEAR === 2027) {
    const awards = graph.nodes.filter(n => n.col === 'award');
    const expected = REQUEST_AWARDS_2027.records;
    if (awards.length !== expected.length || graph.metadata.counts.award !== expected.length ||
        graph.edges.filter(e => e.inferred === 'award-office').length !== expected.length ||
        graph.nodes.some(n => n.col === 'recipient' || n.col === 'program-spending')) fail('対象年度を照合した落札の件数・列が不正');
    else if (expected.some(({ title, ...record }) => {
      const n = nodeById.get('aw-fy-' + record.caseNo);
      return n?.col !== 'award' || n.name !== title || n.value !== record.yen || inflow.get(n.id) !== n.value ||
        !isDeepStrictEqual(n.award, { ...record, tier: 'estimated', contracts: [] });
    })) fail('落札の原表・根拠と配布グラフが不一致');
    else ok(`2027年度向けの落札 ${awards.length} 件を既存の落札列に収録。要求額には加算しない`);
  }
} else {
  const kouMoku = readJsonMaybeGz<MOFKouMokuData>(path.join(DATA_DIR, `mof-kou-moku-${BUDGET_YEAR}.json`));
  const basis = graph.metadata.basisBudgetType;
  const inScope = (it: MOFKouMokuItem) => it.accountType === 'general' || it.accountType === 'special';
  // 補正基準は生成側と同じく「当初予算の目 ＋ 補正が載せた項の差し替え」で合体してから比べる
  const norm = (t: string) => (t ?? '').normalize('NFKC').replace(/\s+/g, '');
  const orgOf = (it: MOFKouMokuItem) => (it.accountType === 'special' ? it.specialAccount : it.organization);
  const sectionIdentity = (it: MOFKouMokuItem) =>
    [it.accountType, norm(it.ministry), norm(orgOf(it) ?? ''), norm(it.subAccount ?? ''), it.sectionCode].join('|');
  let basisItems: MOFKouMokuItem[];
  if (graph.metadata.basis === 'supplementary') {
    const sup = kouMoku.items.filter(it => inScope(it) && it.budgetType === basis);
    const touched = new Set(sup.map(sectionIdentity));
    basisItems = [...kouMoku.items.filter(it => inScope(it) && it.budgetType === '当初予算' && !touched.has(sectionIdentity(it))), ...sup];
  } else {
    basisItems = kouMoku.items.filter(it => inScope(it) && it.budgetType === basis);
  }
  const mofTotal = basisItems
    // 生成側と同じ流量（決算は支出済歳出額、それ以外は目金額）で合計する
    .map(it => ({ ...it, flow: graph.metadata.basis === 'settlement' ? it.spent ?? 0 : it.amount }))
    .filter(it => it.flow > 0)
    .reduce((s, it) => s + it.flow, 0);
  const gross = graph.nodes.filter(n => n.col === 'account').reduce((s, n) => s + n.value, 0);
  gross === mofTotal
    ? ok(`会計列合計 ${(gross / 1e12).toFixed(2)} 兆円 = MOF目（${basis}・正の金額）合計`)
    : fail(`会計列合計 ${gross.toLocaleString()} ≠ MOF目合計 ${mofTotal.toLocaleString()}`);
  if (graph.metadata.totals.gross !== gross) fail('metadata.totals.gross がノード合計と不一致');
  if (graph.metadata.totals.transfer == null || graph.metadata.totals.net !== gross - graph.metadata.totals.transfer) fail('metadata.totals.net ≠ gross − transfer');
}

console.log('\n[6] 未突合比率');
{
  const { unmatched } = graph.metadata.totals.byKind;
  // 決算は執行額ベース（RS側の目別リンクは予算額）、補正は「…外N目」に束ねられた目に RS 対応が無いため、当初予算より緩い閾値にする
  const defaultRatio = graph.metadata.rsAmountKind === 'request' || graph.metadata.basis === 'settlement' ? 0.06 : graph.metadata.basis === 'supplementary' ? 0.3 : 0.03;
  const MAX_UNMATCHED_RATIO = MAX_UNMATCHED_RATIO_ARG ?? defaultRatio;
  const base = graph.metadata.totals.net ?? graph.metadata.totals.gross;
  const ratio = unmatched / Math.max(1, base);
  const msg = `未突合 ${(unmatched / 1e12).toFixed(2)} 兆円 / ${isRequest ? '総計' : '純計'} ${(base / 1e12).toFixed(2)} 兆円 = ${(ratio * 100).toFixed(2)}%（閾値 ${(MAX_UNMATCHED_RATIO * 100).toFixed(0)}%）`;
  ratio <= MAX_UNMATCHED_RATIO ? ok(msg) : fail(msg);
}

console.log('\n[7] 歳入と会計の接続');
for (const n of graph.nodes.filter(n => n.col === 'revenue')) {
  const outgoing = graph.edges.filter(e => e.source === n.id);
  if (outgoing.length !== 1 || outgoing[0].value !== n.revenueAmount || nodeById.get(outgoing[0].target)?.col !== 'account') fail(`歳入の接続が不正: ${n.id}`);
  if (n.revenueBasis && n.revenueBasis !== graph.metadata.basis) fail(`歳入の基準が不一致: ${n.id}`);
}
for (const n of graph.nodes.filter(n => n.col === 'account' && n.revenueAmount !== undefined)) {
  if ((inflow.get(n.id) ?? 0) !== n.revenueAmount) fail(`会計の歳入額が不一致: ${n.id}`);
}

console.log(failures ? `\n❌ ${failures} 件の検査に失敗` : '\n✅ 全検査に合格');
process.exit(failures ? 1 : 0);
