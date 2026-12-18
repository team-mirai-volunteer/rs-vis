/**
 * project-quality-scores-{YEAR}.json の読み込み・集計・メモリキャッシュ。
 * /api/quality-scores（全件・pids絞り込み）、/api/quality-scores/[pid]、/api/search/projects が共用する。
 * 型・読み込みロジックの正典はこのファイル（route.ts 側に重複定義を置かないこと）。
 */
import { readDataJson, tryReadDataJson } from '@/app/lib/api/data-file';
import { isRequestYear, qualitySourceYear, type QualityYear } from './quality-year';
import { loadRequestAmounts, projectBudgetHistory } from './budget-history-loader';
import { fiscalYear, LATEST_SHEET_YEAR } from '@/app/lib/rs-fiscal-year';
import { yearsRunning, type ProjectPeriod } from '@/app/lib/project-period';
import type { GraphData } from '@/types/sankey-svg';
import { amountRevision, type AmountRevision, type AmountStatus, type QualityAmounts, type SpendingCheck } from '@/app/lib/quality-amounts';
import { BUDGET_MISMATCH_THRESHOLD, type OutcomeReview, type PolicyQualityInput } from '@/app/lib/policy-evaluation';
import { reviewAmountFinding } from './review-amount-finding';

export interface QualityScoreItem extends QualityAmounts {
  pid: string;
  name: string;
  ministry: string;
  bureau: string;
  division: string;
  section: string;
  office: string;
  team: string;
  unit: string;
  rowCount: number;
  recipientCount?: number;
  validCount: number;
  govAgencyCount: number;
  suppValidCount: number;
  invalidCount: number;
  validRatio: number | null;
  cnFilled: number;
  cnEmpty: number;
  cnFillRatio: number | null;
  carryoverToNext?: number | null;
  policyFindings?: PolicyQualityInput['policyFindings'];
  budgetProportionality?: number | null;
  /** 採点時の説明と公表額が矛盾する場合、該当する所見だけを保留する。 */
  amountFindingWithheld?: boolean;
  activityFindingWithheld?: boolean;
  outcomeSchema?: number;
  outcomeReview?: OutcomeReview;
  amountRevision?: AmountRevision;
  spendTotal: number;
  spendNetTotal: number;
  gapRatio: number | null;
  blockCount: number;
  orphanBlockCount: number;
  hasRedelegation: boolean;
  redelegationDepth: number;
  opaqueRatio: number | null;
  axis1: number | null;
  axis2: number | null;
  axis3: number | null;
  axis4: number | null;
  axis5: number | null;
  // 新軸（score-project-quality-ai.py が付与）
  axisIdentify?: number | null;    // A 支出先の特定可能性 (AI判定 28%)
  axisPurpose?: number | null;     // B 使途の説明性 (AI判定 22%)
  axisBudget?: number | null;      // C 収支の整合性 (機械計算 15%)
  axisStructure?: number | null;   // D 構造の整合性 (機械計算・参考表示のみ/総合に不算入)
  axisEffective?: number | null;   // E 有効性/成果設計の明確さ (AI判定 35%・0-10の11段階・意図ベース)
  identifyLevelAvg?: number | null; // 0-3 平均（金額加重）
  purposeLevelAvg?: number | null;  // 0-3 平均（金額加重）
  effectiveLevel?: number | null;  // 0-10 有効性レベル
  effectiveReason?: string;        // 有効性判定の根拠（AI時）
  aiSource?: string;               // "openrouter:<model>" | "heuristic"
  totalScore: number | null;
  /** 政策類型の id（policy-evaluation.ts の POLICY_CATEGORY_GROUPS の32分類。score-project-quality-ai.py が付与） */
  policyCategory?: string | null;
  // 事業期間（rs<year>-project-details.json から結合）。長期化した事業の洗い出しに使う
  startYear?: number | null;
  endYear?: number | null;
  noEndDate?: boolean;
  /** 継続年数。終了予定を考慮し、開始前や年数を特定できない場合は null */
  yearsRunning?: number | null;
}

export interface QualityScoresResponse {
  items: QualityScoreItem[];
  summary: {
    total: number;
    avgScore: number;
    medianScore: number;
    stddevScore: number;
    modeScore: number;
    ministries: string[];
  };
}

/**
 * pid単体API・pids絞り込みで返す軽量プロジェクション（サイドパネル表示用の最小セット）。
 * 全44フィールドは返さない（ペイロード削減）。
 */
export interface QualityScoreProjection extends QualityAmounts {
  pid: string;
  name: string;
  ministry: string;
  bureau: string;
  // 予算・執行系（BYOKクライアントの get_project_detail がサーバ実装と同形の応答を
  // 組み立てるために追加。サイドパネル等の既存利用には影響しない追加的フィールド）
  spendTotal: number;
  totalScore: number | null;
  axisIdentify: number | null;
  axisPurpose: number | null;
  axisBudget: number | null;
  axisStructure: number | null;
  axisEffective: number | null;
  identifyLevelAvg: number | null;
  purposeLevelAvg: number | null;
  effectiveLevel: number | null;
  effectiveReason: string | null;
  outcomeReview?: OutcomeReview;
  aiSource: string | null;
}

export function toQualityScoreProjection(i: QualityScoreItem): QualityScoreProjection {
  return {
    pid: i.pid,
    name: i.name,
    ministry: i.ministry,
    bureau: i.bureau,
    budgetAmount: i.budgetAmount,
    execAmount: i.execAmount,
    requestAmountMissing: i.requestAmountMissing,
    budgetAmountStatus: i.budgetAmountStatus,
    execAmountStatus: i.execAmountStatus,
    spendingCheck: i.spendingCheck,
    spendTotal: i.spendTotal,
    spendTotalStatus: i.spendTotalStatus,
    spendNetTotal: i.spendNetTotal,
    spendNetTotalStatus: i.spendNetTotalStatus,
    totalScore: i.totalScore,
    axisIdentify: i.axisIdentify ?? null,
    axisPurpose: i.axisPurpose ?? null,
    axisBudget: i.axisBudget ?? null,
    axisStructure: i.axisStructure ?? null,
    axisEffective: i.axisEffective ?? null,
    identifyLevelAvg: i.identifyLevelAvg ?? null,
    purposeLevelAvg: i.purposeLevelAvg ?? null,
    effectiveLevel: i.effectiveLevel ?? null,
    effectiveReason: i.effectiveReason ?? null,
    outcomeReview: i.outcomeReview,
    aiSource: i.aiSource ?? null,
  };
}

const cache = new Map<string, QualityScoresResponse>();
const pidIndexCache = new Map<string, Map<string, QualityScoreItem>>();

// tools/audit-project-outcomes.py で旧採点入力との相違を軸別に照合。要求年度にも参照元の判定を使う。
type OutcomeReviews = Record<string, Record<string, OutcomeReview>>;
let outcomeReviews: OutcomeReviews | undefined;

// 3-1の活動量と照合済みの旧所見。支出実績・対象者数など別の数量を一律に置換しない。
// 年度・事業・文面のいずれかが変われば適用しない。
const staleUnitCosts: Record<string, string> = {
  '2024/3992': '単価換算せず：採択目標100件に対し実績0件', // 出願30件。0は登録率
  '2024/6849': '単価換算せず：利用実績未計測、委託先配分も粗い', // 利活用した人数9人
  '2025/2817': '単価換算せず：実績0件で執行額との対応不明', // モデル事業実施401件
  '2026/836': '単価換算せず：研修人数・コース数の実績なし', // 対面1・25、オンライン14コース
};
export function reviewOutcomeFindings(item: QualityScoreItem, sourceYear: string, flag?: OutcomeReview): void {
  // 成果設計・検証可能性だけを再採点しても、元の費用対内容の説明は残る。
  const cost = item.policyFindings?.proportionality;
  if (cost && cost === staleUnitCosts[`${sourceYear}/${item.pid}`]) {
    item.activityFindingWithheld = true;
    item.policyFindings = {
      ...item.policyFindings,
      proportionality: '原票の活動実績と評価時の説明が一致しないため、所見を保留しています。',
    };
  }
  if (!flag || (item.outcomeSchema ?? 0) >= 2 || !item.aiSource?.startsWith('openrouter:')) return;
  item.outcomeReview = flag;
  const findings = { ...item.policyFindings };
  if (flag !== 'evidence') {
    findings.design = '採点時に目標のつながりを正しく参照できなかったため、所見を保留しています。';
    item.effectiveReason = findings.design;
  }
  if (flag !== 'design') {
    findings.evidence = '採点時の成果指標に取り込み誤りがあったため、所見を保留しています。';
  }
  item.policyFindings = findings;
}

/**
 * 事業期間を品質スコアへ結合する。
 * 開始年度は事業詳細（rs<year>-project-details.json）にしか無く、品質スコア側には入っていない。
 * 「何年続いているか」は見直しの判断材料になるので、一覧で並べ替えできるようにする。
 */
function attachDuration(items: QualityScoreItem[], year: QualityYear): void {
  // 詳細が無い年度は継続年数を出さないだけで、一覧自体は表示する
  const details = tryReadDataJson<Record<string, ProjectPeriod>>(`rs${qualitySourceYear(year)}-project-details.json`);
  if (!details) return;

  for (const it of items) {
    const d = details[it.pid] ?? details[String(it.pid)];
    if (!d) continue;
    it.startYear = d.startYear ?? null;
    it.endYear = d.endYear ?? null;
    it.noEndDate = d.noEndDate ?? false;
    it.yearsRunning = yearsRunning(d, year);
  }
}

export function loadQualityScores(year: QualityYear): QualityScoresResponse {
  if (cache.has(year)) return cache.get(year)!;

  const sourceYear = qualitySourceYear(year);
  let items = readDataJson<QualityScoreItem[]>(
    `project-quality-scores-${sourceYear}.json`,
    `python3 scripts/score-project-quality-ai.py --year ${sourceYear} を実行してください。`
  );
  // 原票との照合は、予算を要求額に置き換える前に実施する。
  const status = readDataJson<{
    budget: Record<string, AmountStatus>;
    execution: Record<string, AmountStatus>;
    spendTotal: Record<string, AmountStatus>;
    spendNetTotal: Record<string, AmountStatus | 'no-route'>;
    spendingCheck: Record<string, SpendingCheck>;
    indirectExpenses?: Record<string, number>;
  }>(
    `rs${sourceYear}-quality-amount-status.json`,
    `python scripts/rs_budget_totals.py --year ${sourceYear} を実行してください。`
  );
  outcomeReviews ??= readDataJson<OutcomeReviews>('outcome-review.json', '旧評価と成果指標の照合結果が必要です。');
  const reviews = outcomeReviews[sourceYear];
  for (const item of items) {
    reviewOutcomeFindings(item, sourceYear, reviews?.[item.pid]);
    const budget = item.budgetAmount === 0 ? status.budget[item.pid] ?? 'unverified' : 'reported';
    const execution = item.execAmount === 0 ? status.execution[item.pid] ?? 'unverified'
      : item.execAmount === null ? 'unverified' : 'reported';
    reviewAmountFinding(item, budget, execution);
    // 支出先と採点は要求年度の表示でも参照元の年版を使う。
    item.spendTotalStatus = item.spendTotal === 0 ? status.spendTotal?.[item.pid] ?? 'unverified' : 'reported';
    item.spendNetTotalStatus = item.spendNetTotal === 0 ? status.spendNetTotal?.[item.pid] ?? 'unverified' : 'reported';
    const indirect = status.indirectExpenses?.[item.pid];
    if (indirect != null) item.indirectExpenses = indirect;
    // 下流の額と一致しても、直接支出との差が小さい場合まで要確認とはしない。
    const check = status.spendingCheck?.[item.pid];
    if (check && (check !== 'matches-next-level' || (item.axisBudget ?? 100) < BUDGET_MISMATCH_THRESHOLD)) {
      item.spendingCheck = check;
    }
    if (isRequestYear(year)) {
      if (item.axisIdentify == null && item.axisPurpose == null) {
        item.transparencyExecution = execution === 'reported' ? item.execAmount : null;
      }
    } else {
      item.budgetAmountStatus = budget;
      item.execAmountStatus = execution;
      if (Number(sourceYear) < LATEST_SHEET_YEAR) {
        item.amountRevision = amountRevision(item, Number(sourceYear), projectBudgetHistory(item.pid));
      }
    }
  }
  if (isRequestYear(year)) {
    // 要求ベースの仮想年度: 採点はシート年度のまま、予算額だけ翌年度要求額に置き換える。
    // 執行額は存在しないので null（執行率・不用の判定は「判定不能」になる）
    // 要求額は採点したシートの予算推移（前年度の行の翌年度要求額）から引く
    const requests = loadRequestAmounts(fiscalYear(year), Number(sourceYear));
    items = items.map(i => {
      const amount = requests.get(i.pid);
      return { ...i, budgetAmount: amount ?? 0, requestAmountMissing: amount === undefined, execAmount: null };
    });
  }
  attachDuration(items, year);
  const graph = isRequestYear(year) ? null : tryReadDataJson<GraphData>(`sankey-svg-${sourceYear}-graph.json`);
  const budgets = new Map(graph?.nodes.filter(n => n.type === 'project-budget').map(n => [String(n.projectId), n.budgetSummary]));
  items = items.map(i => ({ ...i, carryoverToNext: budgets.get(i.pid)?.carryoverToNext ?? null }));

  const ministries = [...new Set(items.map(i => i.ministry))].sort();
  const scored = items.filter(i => i.totalScore !== null);
  const scores = scored.map(i => i.totalScore as number).sort((a, b) => a - b);
  const avgScore = scores.length > 0
    ? scores.reduce((sum, s) => sum + s, 0) / scores.length
    : 0;

  // 中央値
  let medianScore = 0;
  if (scores.length > 0) {
    const mid = Math.floor(scores.length / 2);
    medianScore = scores.length % 2 === 0
      ? (scores[mid - 1] + scores[mid]) / 2
      : scores[mid];
  }

  // 標準偏差
  let stddevScore = 0;
  if (scores.length > 0) {
    const variance = scores.reduce((sum, s) => sum + (s - avgScore) ** 2, 0) / scores.length;
    stddevScore = Math.sqrt(variance);
  }

  // 最頻値（1点刻みでビン化）
  let modeScore = 0;
  if (scores.length > 0) {
    const bins = new Map<number, number>();
    for (const s of scores) {
      const bin = Math.round(s);
      bins.set(bin, (bins.get(bin) ?? 0) + 1);
    }
    let maxCount = 0;
    for (const [bin, count] of bins) {
      if (count > maxCount) {
        maxCount = count;
        modeScore = bin;
      }
    }
  }

  const result: QualityScoresResponse = {
    items,
    summary: { total: items.length, avgScore, medianScore, stddevScore, modeScore, ministries },
  };
  cache.set(year, result);
  return result;
}

/** pid → item の O(1) 取得（全件キャッシュと索引を共有。見つからなければ undefined） */
export function getQualityScore(year: QualityYear, pid: string): QualityScoreItem | undefined {
  let index = pidIndexCache.get(year);
  if (!index) {
    index = new Map(loadQualityScores(year).items.map(i => [i.pid, i]));
    pidIndexCache.set(year, index);
  }
  return index.get(pid);
}
