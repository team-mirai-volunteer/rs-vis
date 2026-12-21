/**
 * /sankey-svg 用グラフデータ生成スクリプト
 *
 * 5-1 CSV（支出情報）+ 5-2 CSV（ブロックのつながり）から、
 * 直接支出先のみのサンキー図用データを生成する。
 *
 * 直接支出の判定: 5-2 CSVの「担当組織からの支出」フラグに基づく
 *   - FALSE: 明示的な再委託（間接支出）→ 除外
 *   - TRUE: 担当組織からの直接支出 → 採用
 *   - 支出元にのみ登場し、別の支出元と合流するもの: 別財源 → 除外
 *   - その他の 5-2 に未登録 / 空欄のブロック → 採用
 *   - FALSE と TRUE の両方: TRUE（直接）を優先
 *
 * 使用法:
 *   tsx scripts/generate-sankey-svg-data.ts [YEAR]
 *   例: tsx scripts/generate-sankey-svg-data.ts 2025
 *   デフォルト: 2024
 *
 * 出力: public/data/sankey-svg-{YEAR}-graph.json
 *
 * 使用CSV:
 *   1-1: 組織情報（府省庁階層）
 *   2-1: 予算・執行サマリ（事業別予算額・執行額）
 *   2-2: 予算・執行 予算種別・歳出予算項目（会計区分別の予算内訳）
 *   5-1: 支出先・支出情報（支出先名・金額）
 *   5-2: 支出先・支出ブロックのつながり（直接支出判定用）
 */

import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { readShiftJISCSV, parseAmount, parseOptionalAmount } from '@/scripts/csv-reader';
import { classifySpendingBlocks } from '@/scripts/spending-blocks';
import { resolveRecipientKey } from '@/app/lib/recipient-key';
import type { RecipientResolution } from '@/app/lib/recipient-key';
import type { CSVRow } from '@/types/rs-system';
import type { BudgetBreakdownItem, BudgetSummary } from '@/types/sankey-svg';

// ─── 年度設定 ──────────────────────────────────────────────
const YEAR = parseInt(process.argv[2] || '2024', 10);
if (isNaN(YEAR) || YEAR < 2000 || YEAR > 2100) {
  console.error(`Invalid year: ${process.argv[2]}`);
  process.exit(1);
}

// ─── 定数 ──────────────────────────────────────────────
const DATA_DIR = path.join(__dirname, `../data/year_${YEAR}`);
const OUTPUT_DIR = path.join(__dirname, '../public/data');
const OUTPUT_FILE = `sankey-svg-${YEAR}-graph.json`;
const TARGET_BUDGET_YEAR = YEAR - 1; // 例: 2025年度事業 → 2024年度予算データを使用

// 法人番号解決マッピング（houjin.db裏取り。無ければ解決なし）
const RESOLUTION_PATH = path.join(OUTPUT_DIR, `recipient-resolution-${YEAR}.json`);
const resolution: RecipientResolution | undefined = fs.existsSync(RESOLUTION_PATH)
  ? JSON.parse(fs.readFileSync(RESOLUTION_PATH, 'utf-8'))
  : fs.existsSync(RESOLUTION_PATH + '.gz')
    ? JSON.parse(zlib.gunzipSync(fs.readFileSync(RESOLUTION_PATH + '.gz')).toString('utf-8'))
    : undefined;

// ─── 型定義 ──────────────────────────────────────────────

type NodeType = 'total' | 'ministry' | 'project-budget' | 'project-spending' | 'recipient';

interface SankeyNode {
  id: string;
  name: string;
  type: NodeType;
  value: number;       // 1円単位
  aggregated?: boolean; // TopN以外の集約ノード（クライアント側で付与）
  skipLinkOverride?: boolean; // レイアウトエンジンによるリンク合計上書きを抑制
  projectId?: number;   // project-budget/project-spending のみ
  ministry?: string;    // ministry / project のみ
  accountCategory?: 'general' | 'special' | 'both'; // project-budget のみ
  budgetSummary?: BudgetSummary; // project-budget のみ
  budgetBreakdown?: BudgetBreakdownItem[]; // project-budget のみ
  subcontractDepth?: number; // project-budget のみ・再委託あり（階層2以上）のみ付与
  subcontractRecipients?: string[]; // project-budget のみ・再委託ブロックの支出先名（filter.subcontract.recipientName 用）

  representativeCorporateNumber?: string; // recipient のみ: 内包する有効法人番号のうち最大金額のもの
  corporateNumberCount?: number; // recipient のみ: 内包する相異なる有効法人番号の件数
}

interface SankeyEdge {
  source: string;
  target: string;
  value: number;        // 1円単位
}

interface SankeyGraphData {
  metadata: {
    generatedAt: string;
    year: number;
    totalBudget: number;
    totalSpending: number;
    directSpending: number;
    indirectSpending: number;
    ministryCount: number;
    projectCount: number;
    recipientCount: number;
    edgeCount: number;
  };
  nodes: SankeyNode[];
  edges: SankeyEdge[];
}

// ─── CSV読み込み ──────────────────────────────────────────

interface SubcontractInfo {
  /** 再委託ブロック階層数（maxDepth。2以上のみ） */
  depth: number;
  /** 再委託ブロックの支出先名（重複排除。filter.subcontract.recipientName 用） */
  names: string[];
}

/**
 * subcontracts-{YEAR}.json から pid → 再委託情報（階層数・再委託先名）を読む。
 * 階層2以上（=再委託あり）のみを保持する（1=直接のみはノード未付与で表現し、サイズ増を避ける）。
 * raw が無ければ .gz をその場で展開。どちらも無ければ警告して空マップ（付与スキップ）。
 */
function loadSubcontractInfo(): Map<number, SubcontractInfo> {
  const base = path.join(__dirname, '../public/data', `subcontracts-${YEAR}.json`);
  let raw: string | null = null;
  if (fs.existsSync(base)) raw = fs.readFileSync(base, 'utf-8');
  else if (fs.existsSync(`${base}.gz`)) raw = zlib.gunzipSync(fs.readFileSync(`${base}.gz`)).toString('utf-8');
  const map = new Map<number, SubcontractInfo>();
  if (raw === null) {
    console.warn(`  ⚠ subcontracts-${YEAR}.json(.gz) が見つかりません。subcontractDepth は未付与になります（npm run generate-subcontracts を先に実行してください）`);
    return map;
  }
  const index = JSON.parse(raw) as Record<string, { maxDepth?: number; blocks?: { originKind?: string; recipients?: { name?: string }[] }[] }>;
  let nameTotal = 0;
  for (const [pid, g] of Object.entries(index)) {
    const n = parseInt(pid, 10);
    if (isNaN(n) || typeof g.maxDepth !== 'number' || g.maxDepth < 2) continue;
    const names = new Set<string>();
    for (const b of g.blocks ?? []) {
      if (b.originKind !== 'subcontract') continue;
      for (const r of b.recipients ?? []) {
        if (r.name) names.add(r.name);
      }
    }
    nameTotal += names.size;
    map.set(n, { depth: g.maxDepth, names: [...names] });
  }
  console.log(`  再委託階層データ: ${map.size.toLocaleString()} 事業（階層2以上）/ 再委託先名 ${nameTotal.toLocaleString()} 件`);
  return map;
}

function loadCSV(filename: string): CSVRow[] {
  const filePath = path.join(DATA_DIR, filename);
  console.log(`  読み込み中: ${filename}`);
  const rows = readShiftJISCSV(filePath);
  console.log(`    → ${rows.length.toLocaleString()} 行`);
  return rows;
}

// ─── メイン処理 ──────────────────────────────────────────

function main() {
  console.log(`=== sankey-svg グラフデータ生成 (${YEAR}年度) ===\n`);
  console.log(`  データディレクトリ: ${DATA_DIR}`);
  console.log(`  出力ファイル: ${OUTPUT_FILE}`);
  console.log(`  予算年度フィルタ: ${TARGET_BUDGET_YEAR}\n`);

  // 1. CSV読み込み
  console.log('[1/5] CSV読み込み');
  const orgRows = loadCSV(`1-1_RS_${YEAR}_基本情報_組織情報.csv`);
  const budgetRows = loadCSV(`2-1_RS_${YEAR}_予算・執行_サマリ.csv`);
  const budgetItemRows = loadCSV(`2-2_RS_${YEAR}_予算・執行_予算種別・歳出予算項目.csv`);
  const spendingRows = loadCSV(`5-1_RS_${YEAR}_支出先_支出情報.csv`);
  const blockRows = loadCSV(`5-2_RS_${YEAR}_支出先_支出ブロックのつながり.csv`);

  // 2. 組織情報マップ（予算事業ID → 府省庁名・事業名）
  console.log('\n[2/5] 組織・予算データ構築');
  const orgMap = new Map<number, { ministry: string; projectName: string }>();
  for (const row of orgRows) {
    const pid = parseInt(row['予算事業ID'], 10);
    if (isNaN(pid)) continue;
    orgMap.set(pid, {
      ministry: row['府省庁'] || row['所管府省庁'] || '',
      projectName: row['事業名'] || '',
    });
  }
  console.log(`  組織情報: ${orgMap.size.toLocaleString()} 事業`);

  // 3. 予算データ集計（予算年度=TARGET_BUDGET_YEAR のみ）& 会計区分マップ構築
  const budgetMap = new Map<number, BudgetSummary>();
  const accountCategoryMap = new Map<number, 'general' | 'special' | 'both'>();
  for (const row of budgetRows) {
    const pid = parseInt(row['予算事業ID'], 10);
    if (isNaN(pid)) continue;
    if (!orgMap.has(pid)) continue;

    const fiscalYear = parseInt(row['予算年度'], 10);
    if (fiscalYear !== TARGET_BUDGET_YEAR) continue;

    // 会計区分マップ（表示対象の予算年度のみから収集）
    const cat = (row['会計区分'] || '').trim();
    if (cat === '一般会計') {
      const existing = accountCategoryMap.get(pid);
      accountCategoryMap.set(pid, existing === 'special' ? 'both' : existing ?? 'general');
    } else if (cat === '特別会計') {
      const existing = accountCategoryMap.get(pid);
      accountCategoryMap.set(pid, existing === 'general' ? 'both' : existing ?? 'special');
    }

    const existing = budgetMap.get(pid) || {
      fiscalYear: TARGET_BUDGET_YEAR,
      initialBudget: 0,
      supplementaryBudget: 0,
      carryoverBudget: 0,
      reserveFund: 0,
      totalBudget: 0,
      executedAmount: 0,
      executionRate: null,
      carryoverToNext: row['翌年度への繰越し(合計)'] === undefined ? null : 0,
      nextYearRequest: 0,
      accountSummaries: [],
    };
    const totalBudget = parseAmount(row['計(歳出予算現額合計)']);
    const executedAmount = parseAmount(row['執行額(合計)']);
    existing.initialBudget += parseAmount(row['当初予算(合計)']);
    existing.supplementaryBudget += parseAmount(row['補正予算(合計)']);
    existing.carryoverBudget += parseAmount(row['前年度からの繰越し(合計)']);
    existing.reserveFund += parseAmount(row['予備費等(合計)']);
    existing.totalBudget += totalBudget;
    existing.executedAmount += executedAmount;
    // 2026年版以降の 2-1 には「翌年度への繰越し」列が無い。0 にすると不用額を過大に見せるので null のままにする
    const carryoverToNext = row['翌年度への繰越し(合計)'];
    if (carryoverToNext !== undefined) existing.carryoverToNext = (existing.carryoverToNext ?? 0) + parseAmount(carryoverToNext);
    existing.nextYearRequest += parseAmount(row['翌年度要求額(合計)']);
    if (cat === '一般会計' || cat === '特別会計') {
      const accountTotalBudget = parseAmount(row['歳出予算現額']);
      const accountExecutedAmount = parseAmount(row['執行額']);
      let accountSummary = existing.accountSummaries.find(item => item.accountCategory === cat);
      if (!accountSummary) {
        accountSummary = { accountCategory: cat, totalBudget: 0, executedAmount: 0 };
        existing.accountSummaries.push(accountSummary);
      }
      accountSummary.totalBudget += accountTotalBudget;
      accountSummary.executedAmount += accountExecutedAmount;
    }
    budgetMap.set(pid, existing);
  }
  for (const summary of budgetMap.values()) {
    summary.executionRate = summary.totalBudget > 0
      ? (summary.executedAmount / summary.totalBudget) * 100
      : null;
    summary.accountSummaries.sort((a, b) => b.totalBudget - a.totalBudget);
  }
  console.log(`  予算データ: ${budgetMap.size.toLocaleString()} 事業`);

  // 3b. 会計区分・歳出項目ごとの予算内訳（2-2 CSV、予算年度=TARGET_BUDGET_YEAR のみ）
  const budgetBreakdownMap = new Map<number, BudgetBreakdownItem[]>();
  let budgetItemTargetRows = 0;
  let budgetItemAmountTotal = 0;
  for (const row of budgetItemRows) {
    const pid = parseInt(row['予算事業ID'], 10);
    if (isNaN(pid)) continue;
    if (!orgMap.has(pid)) continue;

    const fiscalYear = parseInt(row['予算年度'], 10);
    if (fiscalYear !== TARGET_BUDGET_YEAR) continue;

    budgetItemTargetRows++;
    const amount = parseOptionalAmount(row['予算額(歳出予算項目ごと)']);
    const nextYearRequestAmount = parseOptionalAmount(row['翌年度要求額(歳出予算項目ごと)']);
    budgetItemAmountTotal += amount ?? 0;

    const item: BudgetBreakdownItem = {
      fiscalYear,
      accountCategory: row['会計区分'] || '',
      account: row['会計'] || '',
      subAccount: row['勘定'] || '',
      budgetType: row['予算種別'] || '',
      jurisdiction: row['所管'] || '',
      organizationAccount: row['組織・勘定'] || '',
      item: row['項'] || '',
      subItem: row['目'] || '',
      note: row['歳出予算項目の補足情報'] || row['備考(歳出予算項目ごと)'] || '',
      amount,
      nextYearRequestAmount,
    };

    if (!budgetBreakdownMap.has(pid)) budgetBreakdownMap.set(pid, []);
    budgetBreakdownMap.get(pid)!.push(item);
  }
  for (const entries of budgetBreakdownMap.values()) {
    entries.sort((a, b) => (b.amount ?? -Infinity) - (a.amount ?? -Infinity));
  }
  console.log(`  予算内訳データ: ${budgetBreakdownMap.size.toLocaleString()} 事業 / ${budgetItemTargetRows.toLocaleString()} 行 / ${(budgetItemAmountTotal / 1e12).toFixed(2)} 兆円`);

  // 3.5. 再委託ブロック階層数（subcontracts-{YEAR}.json の maxDepth）
  // filter.subcontract（Issue #270）用に project-budget ノードへ埋め込む。
  // 生成順の依存: 先に npm run generate-subcontracts を実行しておくこと（無ければ警告して未付与）
  const subcontractInfoMap = loadSubcontractInfo();

  // 4. 5-2 の支出元と支出先を突き合わせる。
  console.log('\n[3/5] 直接支出ブロック判定（5-2 CSV）');
  const { indirectOnlyBlocks, separateOriginBlocks } = classifySpendingBlocks(blockRows);
  console.log(`  5-2 CSV: ${blockRows.length.toLocaleString()} 行`);
  console.log(`  再委託ブロック（間接）: ${indirectOnlyBlocks.size.toLocaleString()} ペア`);

  // 5. 支出データ集計（直接支出先のみ）
  console.log('\n[4/5] 支出データ集計（直接支出先のみ）');

  interface RecipientAgg {
    name: string;
    totalAmount: number;
    projectAmounts: Map<number, number>; // projectId → amount
    corpAmounts: Map<string, number>; // 有効法人番号 → amount（名前集約ノードが内包する実体の内訳）
  }
  const recipientMap = new Map<string, RecipientAgg>();
  // 共有 URL の r-N は従来の金額順。別財源の除外で別の支出先を指さないよう採番時だけ旧順位を使う。
  const legacyIdTotals = new Map<string, number>();
  const projectSpendingMap = new Map<number, number>(); // 事業ごとの直接支出合計

  let totalSpendingRows = 0;
  let directRows = 0;
  let indirectRows = 0;
  let skippedNoName = 0;
  let skippedNoAmount = 0;
  let skippedNoBlock = 0;
  let directTotalAmount = 0;
  let indirectTotalAmount = 0;
  let separateOriginRows = 0;
  let separateOriginAmount = 0;

  for (const row of spendingRows) {
    const pid = parseInt(row['予算事業ID'], 10);
    if (isNaN(pid)) continue;
    if (!orgMap.has(pid)) continue;

    const spendingName = (row['支出先名'] || '').trim();
    if (!spendingName) { skippedNoName++; continue; }

    const amount = parseAmount(row['金額']);
    if (amount <= 0) { skippedNoAmount++; continue; }

    totalSpendingRows++;

    const block = (row['支出先ブロック番号'] || '').trim();
    if (!block) { skippedNoBlock++; continue; }

    // 直接支出ブロック判定: 明示的に再委託（FALSE のみ）のブロックを除外
    const key = `${pid}:${block}`;
    if (indirectOnlyBlocks.has(key)) {
      indirectRows++;
      indirectTotalAmount += amount;
      continue;
    }

    legacyIdTotals.set(spendingName, (legacyIdTotals.get(spendingName) ?? 0) + amount);
    if (separateOriginBlocks.has(key)) {
      separateOriginRows++;
      separateOriginAmount += amount;
      continue;
    }

    // 直接支出先として集計
    directRows++;
    directTotalAmount += amount;

    const recipientKey = spendingName;
    let recipient = recipientMap.get(recipientKey);
    if (!recipient) {
      recipient = { name: spendingName, totalAmount: 0, projectAmounts: new Map(), corpAmounts: new Map() };
      recipientMap.set(recipientKey, recipient);
    }
    recipient.totalAmount += amount;
    recipient.projectAmounts.set(pid, (recipient.projectAmounts.get(pid) || 0) + amount);
    // 名前集約ノードが内包する法人番号（有効なもののみ）を金額付きで蓄積
    // 解決（誤記載統合・番号補完）を適用した法人番号で集計。
    // 13桁cnに解決されたもののみ内訳に加える（name:キーは法人番号なし）。
    const resolvedKey = resolveRecipientKey(spendingName, row['法人番号'] || '', resolution);
    if (/^\d{13}$/.test(resolvedKey)) {
      recipient.corpAmounts.set(resolvedKey, (recipient.corpAmounts.get(resolvedKey) || 0) + amount);
    }

    projectSpendingMap.set(pid, (projectSpendingMap.get(pid) || 0) + amount);
  }

  console.log(`  全支出行: ${totalSpendingRows.toLocaleString()}`);
  console.log(`  直接支出: ${directRows.toLocaleString()} 行 / ${(directTotalAmount / 1e12).toFixed(2)} 兆円`);
  console.log(`  間接支出: ${indirectRows.toLocaleString()} 行 / ${(indirectTotalAmount / 1e12).toFixed(2)} 兆円`);
  console.log(`  別財源（集計対象外）: ${separateOriginRows.toLocaleString()} 行 / ${separateOriginAmount.toLocaleString()} 円`);
  console.log(`  スキップ: 名前なし=${skippedNoName.toLocaleString()}, 金額0=${skippedNoAmount.toLocaleString()}, ブロック空=${skippedNoBlock.toLocaleString()}`);
  console.log(`  直接支出先ユニーク数: ${recipientMap.size.toLocaleString()}`);

  // 6. グラフ構築
  console.log('\n[5/5] グラフ構築');
  const nodes: SankeyNode[] = [];
  const edges: SankeyEdge[] = [];

  // 6a. 全体ノード
  let totalBudget = 0;
  for (const [, b] of budgetMap) totalBudget += b.totalBudget;

  nodes.push({
    id: 'total',
    name: '予算総計',
    type: 'total',
    value: totalBudget,
  });

  // 6b. 府省庁ノード
  const ministryBudgets = new Map<string, number>();
  for (const [pid, org] of orgMap) {
    const budget = budgetMap.get(pid);
    if (budget) {
      ministryBudgets.set(org.ministry, (ministryBudgets.get(org.ministry) || 0) + budget.totalBudget);
    }
  }

  for (const [ministry, budget] of ministryBudgets) {
    if (!ministry || !ministry.trim()) {
      console.warn('  !! 空の省庁名を検出、スキップします');
      continue;
    }
    const ministryId = `ministry-${ministry}`;
    nodes.push({
      id: ministryId,
      name: ministry,
      type: 'ministry',
      value: budget,
      ministry,
    });
    if (budget > 0) {
      edges.push({ source: 'total', target: ministryId, value: budget });
    }
  }
  console.log(`  府省庁: ${ministryBudgets.size}`);

  // 6c. 事業ノード
  let projectCount = 0;
  for (const [pid, org] of orgMap) {
    projectCount++;
    const budget = budgetMap.get(pid);
    const budgetAmount = budget?.totalBudget || 0;
    const spendingAmount = projectSpendingMap.get(pid) || 0;
    const budgetNodeId = `project-budget-${pid}`;
    const spendingNodeId = `project-spending-${pid}`;

    // 事業(予算)ノード
    const ac = accountCategoryMap.get(pid);
    nodes.push({
      id: budgetNodeId,
      name: org.projectName,
      type: 'project-budget',
      value: budgetAmount,
      projectId: pid,
      ministry: org.ministry,
      ...(ac !== undefined ? { accountCategory: ac } : {}),
      ...(budget !== undefined ? { budgetSummary: budget } : {}),
      ...(budgetBreakdownMap.has(pid) ? { budgetBreakdown: budgetBreakdownMap.get(pid) } : {}),
      ...(subcontractInfoMap.has(pid) ? {
        subcontractDepth: subcontractInfoMap.get(pid)!.depth,
        ...(subcontractInfoMap.get(pid)!.names.length > 0 ? { subcontractRecipients: subcontractInfoMap.get(pid)!.names } : {}),
      } : {}),
    });

    // 事業(支出)ノード — 直接支出額のみ
    nodes.push({
      id: spendingNodeId,
      name: org.projectName,
      type: 'project-spending',
      value: spendingAmount,
      projectId: pid,
      ministry: org.ministry,
    });

    // 府省庁 → 事業(予算)
    if (budgetAmount > 0) {
      edges.push({
        source: `ministry-${org.ministry}`,
        target: budgetNodeId,
        value: budgetAmount,
      });
    }

    // 事業(予算) → 事業(支出)
    const flowValue = Math.min(budgetAmount, spendingAmount);
    if (flowValue > 0) {
      edges.push({
        source: budgetNodeId,
        target: spendingNodeId,
        value: flowValue,
      });
    }

    // 予算あり・直接支出先なし → 支出先なしエントリに追加
    if (budgetAmount > 0 && spendingAmount === 0) {
      let noSpending = recipientMap.get('__no-spending__');
      if (!noSpending) {
        noSpending = { name: '支出先なし', totalAmount: 0, projectAmounts: new Map(), corpAmounts: new Map() };
        recipientMap.set('__no-spending__', noSpending);
      }
      noSpending.projectAmounts.set(pid, 0);
    }
  }
  const noSpendingCount = recipientMap.get('__no-spending__')?.projectAmounts.size ?? 0;
  console.log(`  事業: ${projectCount.toLocaleString()}`);
  console.log(`  直接支出先なし事業: ${noSpendingCount.toLocaleString()}`);

  // 6d. 表示順は修正後の直接支出額順。別財源だけの支出先の旧 ID は欠番にする。
  const recipientIds = new Map(
    [...legacyIdTotals].sort((a, b) => b[1] - a[1]).map(([name], i) => [name, `r-${i + 1}`]),
  );
  const sortedRecipients = Array.from(recipientMap.entries()).sort(([, a], [, b]) => b.totalAmount - a.totalAmount);
  for (const [key, recipient] of sortedRecipients) {
    const isNoSpending = key === '__no-spending__';
    const recipientId = isNoSpending ? 'r-no-spending' : recipientIds.get(key)!;
    // 代表法人番号（最大金額の有効番号）と内包件数。内包0件なら未設定（集約行・法人番号なし）
    let representativeCorporateNumber: string | undefined;
    let maxCorpAmount = -1;
    for (const [cn, amt] of recipient.corpAmounts) {
      if (amt > maxCorpAmount) { maxCorpAmount = amt; representativeCorporateNumber = cn; }
    }
    const corporateNumberCount = recipient.corpAmounts.size;
    nodes.push({
      id: recipientId,
      name: recipient.name,
      type: 'recipient',
      value: recipient.totalAmount,
      ...(isNoSpending ? { skipLinkOverride: true } : {}),
      ...(representativeCorporateNumber ? { representativeCorporateNumber } : {}),
      ...(corporateNumberCount > 0 ? { corporateNumberCount } : {}),
    });

    for (const [pid, amount] of recipient.projectAmounts) {
      edges.push({
        source: `project-spending-${pid}`,
        target: recipientId,
        value: amount,
      });
    }
  }
  const realRecipientCount = recipientMap.size - (recipientMap.has('__no-spending__') ? 1 : 0);
  console.log(`  支出先: ${realRecipientCount.toLocaleString()}`);
  console.log(`  エッジ: ${edges.length.toLocaleString()}`);

  // 7. 出力
  const graph: SankeyGraphData = {
    metadata: {
      generatedAt: new Date().toISOString(),
      year: YEAR,
      totalBudget,
      totalSpending: directTotalAmount + indirectTotalAmount,
      directSpending: directTotalAmount,
      indirectSpending: indirectTotalAmount,
      ministryCount: ministryBudgets.size,
      projectCount,
      recipientCount: realRecipientCount,
      edgeCount: edges.length,
    },
    nodes,
    edges,
  };

  const outputPath = path.join(OUTPUT_DIR, OUTPUT_FILE);
  fs.writeFileSync(outputPath, JSON.stringify(graph));

  const stats = fs.statSync(outputPath);
  const sizeMB = (stats.size / 1024 / 1024).toFixed(1);

  console.log(`\n=== 出力 ===`);
  console.log(`  ファイル: ${outputPath}`);
  console.log(`  サイズ: ${sizeMB} MB`);

  // セルフチェック
  console.log(`\n=== セルフチェック ===`);
  console.log(`  総予算:     ${(totalBudget / 1e12).toFixed(2)} 兆円`);
  console.log(`  総支出:     ${((directTotalAmount + indirectTotalAmount) / 1e12).toFixed(2)} 兆円`);
  console.log(`  直接支出:   ${(directTotalAmount / 1e12).toFixed(2)} 兆円 (${(directTotalAmount * 100 / (directTotalAmount + indirectTotalAmount)).toFixed(1)}%)`);
  console.log(`  間接支出:   ${(indirectTotalAmount / 1e12).toFixed(2)} 兆円 (${(indirectTotalAmount * 100 / (directTotalAmount + indirectTotalAmount)).toFixed(1)}%)`);
  console.log(`  府省庁:     ${ministryBudgets.size}`);
  console.log(`  事業:       ${projectCount.toLocaleString()}`);
  console.log(`  直接支出先: ${realRecipientCount.toLocaleString()}`);

  // ノード・エッジの整合性チェック
  const nodeIds = new Set(nodes.map(n => n.id));
  let danglingEdges = 0;
  for (const e of edges) {
    if (!nodeIds.has(e.source)) { danglingEdges++; console.log(`  !! 不正エッジ source: ${e.source}`); }
    if (!nodeIds.has(e.target)) { danglingEdges++; console.log(`  !! 不正エッジ target: ${e.target}`); }
  }
  console.log(`  不正エッジ: ${danglingEdges}`);

  // フロー整合性: total → ministry の合計 = totalBudget
  const totalToMinistry = edges.filter(e => e.source === 'total').reduce((s, e) => s + e.value, 0);
  console.log(`  total→ministry合計: ${(totalToMinistry / 1e12).toFixed(2)} 兆円 (totalBudget: ${(totalBudget / 1e12).toFixed(2)} 兆円) ${totalToMinistry === totalBudget ? '✓' : '✗'}`);

  // spending→recipient の合計 = directTotalAmount
  const spendingToRecipient = edges.filter(e => e.source.startsWith('project-spending-') && e.target.startsWith('r-')).reduce((s, e) => s + e.value, 0);
  console.log(`  spending→recipient合計: ${(spendingToRecipient / 1e12).toFixed(2)} 兆円 (直接支出: ${(directTotalAmount / 1e12).toFixed(2)} 兆円) ${spendingToRecipient === directTotalAmount ? '✓' : '✗'}`);

  // ノードタイプ別カウント
  const typeCounts: Record<string, number> = {};
  for (const n of nodes) {
    typeCounts[n.type] = (typeCounts[n.type] || 0) + 1;
  }
  console.log(`  ノードタイプ別: ${JSON.stringify(typeCounts)}`);

  // value=0 のノード数
  const zeroValueNodes = nodes.filter(n => n.value === 0);
  console.log(`  value=0 ノード: ${zeroValueNodes.length} (${zeroValueNodes.filter(n => n.type === 'project-budget').length} project-budget, ${zeroValueNodes.filter(n => n.type === 'project-spending').length} project-spending)`);
}

main();
