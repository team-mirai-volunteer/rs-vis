/**
 * SankeyQuery のドメインロジック（Pure関数のみ。HTTP・React禁止）。
 *
 * - resolveSankeyQuery: 既定値補完・クランプ・検証
 * - buildFilterExcludedIds: プレフィルタ条件から除外ノード集合を構築
 *   （/sankey-svg page.tsx の filterExcludedIds useMemo から移設。挙動は同一）
 * - summarizeFilteredGraph: フィルタ適用後グラフの件数・金額サマリ
 * - sankeyQueryToUrlParams / sankeyQueryFromUrlParams: /sankey-svg URLパラメータとの相互変換
 *   （page.tsx parseSearchParams / URL同期エフェクトの短縮キーと1対1。キーを変更する場合は両方を更新すること）
 */
import type { RawNode, RawEdge } from '@/types/sankey-svg';
import { buildNameMatcher, compileSearchPattern, MAX_REGEX_PATTERN_LENGTH } from './search-pattern';
import { isExcludedRecipientName, normalizeRecipientName } from './recipient-key';
import type {
  SankeyQuery,
  SankeyQueryFilter,
  ResolvedSankeyQuery,
  AccountCategoryKey,
} from '@/types/sankey-query';
import { OUTCOME_INDICATOR_CONDITIONS, SANKEY_SCORE_KEYS, type OutcomeIndicatorCondition, type SankeyScoreKey, type SankeyScoreRange } from '@/types/sankey-query';
import { parseAmountToYen } from '@/app/lib/format/yen';
import { DEFAULT_API_SHEET_YEAR, SUPPORTED_YEARS, type SupportedYear } from '@/types/rs-year';

const isSupportedYear = (v: unknown): v is SupportedYear => (SUPPORTED_YEARS as readonly unknown[]).includes(v);

// /sankey-svg の初期状態と一致させる（page.tsx の useState 初期値・URLクランプと同値）
export const SANKEY_QUERY_DEFAULTS = {
  year: DEFAULT_API_SHEET_YEAR,
  topMinistry: 37,
  topProject: 50,
  topRecipient: 50,
  offsetTarget: 'project' as const,
  projectSortBy: 'budget' as const,
} as const;

export const TOP_MINISTRY_MAX = 37;
export const TOP_PROJECT_MAX = 300;
export const TOP_RECIPIENT_MAX = 300;
export { MAX_REGEX_PATTERN_LENGTH } from './search-pattern';

const ACCOUNT_CATEGORY_KEYS: readonly AccountCategoryKey[] = ['general', 'special', 'both', 'none'];

// ── クエリの正規化・検証 ──

/**
 * SankeyQuery に既定値を補完し、範囲をクランプして確定形にする。
 * 機械可読なエラー（AIが自己修正できる文言）を errors に集める。errors が空でない場合、query は使用しないこと。
 */
export function resolveSankeyQuery(input: SankeyQuery): { query: ResolvedSankeyQuery; errors: string[] } {
  const errors: string[] = [];

  const year = input.year ?? SANKEY_QUERY_DEFAULTS.year;
  if (!isSupportedYear(year)) {
    errors.push(`year は ${SUPPORTED_YEARS.map(y => `"${y}"`).join('・')} のいずれかを指定してください（受領値: ${JSON.stringify(input.year)}）`);
  }

  const normalizeName = (
    label: string,
    nf: SankeyQueryFilter['projectName'],
  ): { query: string; regex: boolean } | null => {
    if (!nf || typeof nf.query !== 'string') return null;
    const q = nf.query.trim();
    if (q.length === 0) return null;
    const regex = nf.regex === true;
    if (regex) {
      if (q.length > MAX_REGEX_PATTERN_LENGTH) {
        errors.push(`${label}.query が長すぎます（正規表現は${MAX_REGEX_PATTERN_LENGTH}文字以内）`);
        return null;
      }
      try {
        compileSearchPattern(q);
      } catch (e) {
        errors.push(`${label}.query が正規表現として不正です: ${e instanceof Error ? e.message : String(e)}`);
        return null;
      }
    }
    return { query: q, regex };
  };

  const normalizeRange = (
    label: string,
    r: SankeyQueryFilter['budget'],
  ): { min: number | null; max: number | null } => {
    const toNum = (v: number | null | undefined, field: string): number | null => {
      if (v == null) return null;
      if (typeof v !== 'number' || !isFinite(v)) {
        errors.push(`${label}.${field} は1円単位の数値で指定してください（受領値: ${JSON.stringify(v)}）`);
        return null;
      }
      return v;
    };
    const min = toNum(r?.min, 'min');
    const max = toNum(r?.max, 'max');
    if (min != null && max != null && min > max) {
      errors.push(`${label} の min（${min}）が max（${max}）を超えています`);
    }
    return { min, max };
  };

  const accountCategories = (() => {
    const input_ = input.filter?.accountCategories;
    // 省略・null・空配列はいずれも「会計区分で絞らない」。スキーマの全項目を埋めて送るモデルは
    // 空配列を渡してくるため、これを「該当なし」と解釈すると全事業が消える
    if (input_ == null || input_.length === 0) return [...ACCOUNT_CATEGORY_KEYS];
    const unknown = input_.filter(c => !ACCOUNT_CATEGORY_KEYS.includes(c));
    if (unknown.length > 0) {
      errors.push(`filter.accountCategories に未知の値があります: ${unknown.join(', ')}（有効値: ${ACCOUNT_CATEGORY_KEYS.join(' | ')}）`);
    }
    return [...new Set(input_.filter(c => ACCOUNT_CATEGORY_KEYS.includes(c)))];
  })();

  const clampInt = (v: number | undefined, def: number, min: number, max: number): number => {
    if (v == null) return def;
    if (typeof v !== 'number' || !isFinite(v)) return def;
    return Math.max(min, Math.min(max, Math.floor(v)));
  };

  const subcontract = (() => {
    const s = input.filter?.subcontract;
    const hasRedelegation = s?.hasRedelegation === true;
    let minDepth: number | null = null;
    if (s?.minDepth != null) {
      if (typeof s.minDepth !== 'number' || !isFinite(s.minDepth) || Math.floor(s.minDepth) < 2) {
        errors.push(`filter.subcontract.minDepth は2以上の整数で指定してください（2=再委託あり、3=再々委託以上。受領値: ${JSON.stringify(s.minDepth)}）`);
      } else {
        minDepth = Math.floor(s.minDepth);
      }
    }
    return { hasRedelegation, minDepth };
  })();

  const scores = (() => {
    const out = Object.fromEntries(SANKEY_SCORE_KEYS.map(k => [k, { min: null, max: null }])) as Record<SankeyScoreKey, SankeyScoreRange>;
    const s = input.filter?.scores;
    if (s == null || typeof s !== 'object') return out;
    for (const key of Object.keys(s)) {
      if (!(SANKEY_SCORE_KEYS as readonly string[]).includes(key)) { errors.push(`filter.scores に未知の項目があります: ${key}（有効値: ${SANKEY_SCORE_KEYS.join(' | ')}）`); continue; }
      const r = (s as Record<string, { min?: unknown; max?: unknown } | null | undefined>)[key];
      if (r == null || typeof r !== 'object') continue;
      for (const b of ['min', 'max'] as const) {
        const value = r[b];
        if (value == null) continue;
        if (typeof value !== 'number' || !isFinite(value) || value < 0 || value > 100) errors.push(`filter.scores.${key}.${b} は 0〜100 の数値で指定してください（受領値: ${JSON.stringify(value)}）`);
        else out[key as SankeyScoreKey][b] = value;
      }
      const o = out[key as SankeyScoreKey];
      if (o.min != null && o.max != null && o.min > o.max) errors.push(`filter.scores.${key} は min <= max で指定してください`);
    }
    return out;
  })();

  const yearsRunning = (() => {
    const out: SankeyScoreRange = { min: null, max: null };
    const r = input.filter?.yearsRunning as { min?: unknown; max?: unknown } | null | undefined;
    if (r == null || typeof r !== 'object') return out;
    for (const b of ['min', 'max'] as const) {
      const value = r[b];
      if (value == null) continue;
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 200) errors.push(`filter.yearsRunning.${b} は 0〜200 の整数で指定してください（受領値: ${JSON.stringify(value)}）`);
      else out[b] = value;
    }
    if (out.min != null && out.max != null && out.min > out.max) errors.push('filter.yearsRunning は min <= max で指定してください');
    return out;
  })();

  const outcomeIndicators = ((): OutcomeIndicatorCondition | null => {
    const v = input.filter?.outcomeIndicators;
    if (v == null) return null;
    if ((OUTCOME_INDICATOR_CONDITIONS as readonly string[]).includes(String(v))) return v as OutcomeIndicatorCondition;
    errors.push(`filter.outcomeIndicators は ${OUTCOME_INDICATOR_CONDITIONS.join(' | ')} のいずれかで指定してください（受領値: ${JSON.stringify(v)}）`);
    return null;
  })();

  const v = input.view;
  const query: ResolvedSankeyQuery = {
    year: isSupportedYear(year) ? year : SANKEY_QUERY_DEFAULTS.year,
    filter: {
      projectName: normalizeName('filter.projectName', input.filter?.projectName),
      recipientName: (() => {
        const nf = normalizeName('filter.recipientName', input.filter?.recipientName);
        if (nf === null) return null;
        return input.filter?.recipientName?.includeSubcontract === true ? { ...nf, includeSubcontract: true } : nf;
      })(),
      ministries: [...new Set((input.filter?.ministries ?? []).map(m => String(m).trim()).filter(Boolean))],
      budget: normalizeRange('filter.budget', input.filter?.budget),
      spending: normalizeRange('filter.spending', input.filter?.spending),
      accountCategories,
      subcontract,
      // "project-budget-123" のようなノード ID で渡されても pid に正規化する。件数は URL 長のため上限を置く
      projectIds: [...new Set((Array.isArray(input.filter?.projectIds) ? input.filter!.projectIds! : [])
        .map(v => String(v).trim().replace(/^project-(?:budget|spending)-/, '')).filter(v => /^\d{1,10}$/.test(v)))].slice(0, MAX_PROJECT_IDS),
      scores,
      yearsRunning,
      outcomeIndicators,
    },
    view: {
      topMinistry: clampInt(v?.topMinistry, SANKEY_QUERY_DEFAULTS.topMinistry, 1, TOP_MINISTRY_MAX),
      topProject: clampInt(v?.topProject, SANKEY_QUERY_DEFAULTS.topProject, 1, TOP_PROJECT_MAX),
      topRecipient: clampInt(v?.topRecipient, SANKEY_QUERY_DEFAULTS.topRecipient, 1, TOP_RECIPIENT_MAX),
      pin: {
        projectId: v?.pin?.projectId ?? null,
        recipientId: v?.pin?.recipientId ?? null,
        ministryName: v?.pin?.ministryName ?? null,
      },
      focusRelated: v?.focusRelated === true,
      offset: {
        target: v?.offset?.target === 'recipient' ? 'recipient' : SANKEY_QUERY_DEFAULTS.offsetTarget,
        recipient: clampInt(v?.offset?.recipient, 0, 0, Number.MAX_SAFE_INTEGER),
        project: clampInt(v?.offset?.project, 0, 0, Number.MAX_SAFE_INTEGER),
      },
      projectSortBy: v?.projectSortBy === 'spending' ? 'spending' : SANKEY_QUERY_DEFAULTS.projectSortBy,
      showAggProject: v?.showAggProject !== false,
      showAggRecipient: v?.showAggRecipient !== false,
      scaleBudgetToVisible: v?.scaleBudgetToVisible !== false,
    },
  };

  return { query, errors };
}

/** filter.projectIds の上限（URL 長・ツール引数の肥大を防ぐ） */
export const MAX_PROJECT_IDS = 300;

/** 評価データが要る条件（政策評価スコア・継続年数・成果指標の有無）が 1 つでも指定されているか */
export function hasScoreFilter(filter: Pick<ResolvedSankeyQuery['filter'], 'scores' | 'yearsRunning' | 'outcomeIndicators'>): boolean {
  return SANKEY_SCORE_KEYS.some(k => filter.scores[k].min != null || filter.scores[k].max != null)
    || filter.yearsRunning.min != null || filter.yearsRunning.max != null
    || filter.outcomeIndicators != null;
}

/** 事業 1 件の政策評価スコア・継続年数と、成果指標の件数（outcome = アウトカム指標数、outcomeActual = うち実績値のある数） */
export type SankeyPolicyScoreEntry = Partial<Record<SankeyScoreKey | 'years', number | null>> & { outcome?: number; outcomeActual?: number };

/** 事業 ID（文字列）→ 政策評価スコア・継続年数・成果指標の件数。/api/policy-summary の o・d・e・t・x・n・y・oi・oa を項目名に読み替えたもの */
export type SankeyPolicyScores = ReadonlyMap<string, SankeyPolicyScoreEntry>;

/**
 * 成果指標の有無の判定。指標の件数が無い（データに載っていない）事業は「指標 0 件」として扱う
 * （rs{YEAR}-project-indicators.json は指標のある事業だけを載せるため、載っていない = 指標なし）
 */
export function matchesOutcomeCondition(cond: OutcomeIndicatorCondition, entry: { outcome?: number; outcomeActual?: number } | undefined): boolean {
  const outcome = entry?.outcome ?? 0;
  const actual = entry?.outcomeActual ?? 0;
  if (cond === 'none') return outcome === 0;
  if (cond === 'noActual') return outcome > 0 && actual === 0;
  return actual > 0;
}

/**
 * filter.scores を buildFilterExcludedIds の excludeProject（事業単位の追加除外）にする。
 * 範囲を指定した項目で評価が無い事業は落とす（/budget-sankey の applyProgramFilters と同じ）。条件が無ければ null。
 */
export function scoreExcluder(filter: Pick<ResolvedSankeyQuery['filter'], 'scores' | 'yearsRunning' | 'outcomeIndicators'>, scores: SankeyPolicyScores): ((projectId: number) => boolean) | null {
  const active: { key: SankeyScoreKey | 'years'; min: number | null; max: number | null }[] = SANKEY_SCORE_KEYS
    .filter(k => filter.scores[k].min != null || filter.scores[k].max != null).map(k => ({ key: k, ...filter.scores[k] }));
  if (filter.yearsRunning.min != null || filter.yearsRunning.max != null) active.push({ key: 'years', ...filter.yearsRunning });
  const outcome = filter.outcomeIndicators;
  if (active.length === 0 && outcome == null) return null;
  return (projectId: number) => {
    const entry = scores.get(String(projectId));
    for (const f of active) {
      const v = entry?.[f.key];
      if (v == null || (f.min != null && v < f.min) || (f.max != null && v > f.max)) return true;
    }
    if (outcome != null && !matchesOutcomeCondition(outcome, entry)) return true;
    return false;
  };
}

/** フィルタ条件が1つでも指定されているか */
export function hasActiveFilter(filter: ResolvedSankeyQuery['filter']): boolean {
  return (
    filter.projectIds.length > 0 ||
    hasScoreFilter(filter) ||
    filter.projectName != null ||
    filter.recipientName != null ||
    filter.ministries.length > 0 ||
    filter.budget.min != null || filter.budget.max != null ||
    filter.spending.min != null || filter.spending.max != null ||
    filter.accountCategories.length < ACCOUNT_CATEGORY_KEYS.length ||
    filter.subcontract.hasRedelegation ||
    filter.subcontract.minDepth != null
  );
}

// ── プレフィルタ: 除外ノード集合の構築 ──

function reportedProjectBudget(node: RawNode): number | null {
  return node.value === 0 && node.budgetAmountStatus !== 'reported' ? null : node.value;
}

/**
 * フィルタ条件から除外ノードID集合を構築する。条件が無効（すべて未指定）なら null。
 *
 * /sankey-svg page.tsx の filterExcludedIds useMemo からの移設。Pass 構成:
 * - Pass 1: 事業（予算・事業名・府省庁・会計区分）と支出先（受領額・支出先名）の単体判定
 * - Pass 2: 支出先系フィルタ有効時、残存支出先が1つもない事業をカスケード除外
 * - Pass 3: 残存事業が1つもない省庁をカスケード除外（ゼロ予算事業は spending ノード経由で保護）
 *
 * @param protectedNodeIds 除外から保護するノードID（選択中・ピン中の事業）。
 *   project-budget/-spending のペアは自動展開される。
 */
export function buildFilterExcludedIds(
  nodes: RawNode[],
  edges: RawEdge[],
  filter: ResolvedSankeyQuery['filter'],
  protectedNodeIds: readonly (string | null)[] = [],
  /**
   * 事業単位の追加除外。true を返した事業は予算・執行ノードごと落ちる。
   * 政策評価スコアの足きりのように、クエリスキーマに載せず画面側でしか
   * 材料を持てない条件を差し込むための口。
   */
  excludeProject?: ((projectId: number) => boolean) | null,
): Set<string> | null {
  const protectedProjectIds = new Set<string>();
  for (const nodeId of protectedNodeIds) {
    if (!nodeId) continue;
    if (nodeId.startsWith('project-spending-')) {
      protectedProjectIds.add(nodeId);
      protectedProjectIds.add(nodeId.replace('project-spending-', 'project-budget-'));
    } else if (nodeId.startsWith('project-budget-')) {
      protectedProjectIds.add(nodeId);
      protectedProjectIds.add(nodeId.replace('project-budget-', 'project-spending-'));
    }
  }

  const minBudgetYen = filter.budget.min;
  const maxBudgetYen = filter.budget.max;
  const minSpendingYen = filter.spending.min;
  const maxSpendingYen = filter.spending.max;
  const hasBudget = minBudgetYen !== null || maxBudgetYen !== null;
  const hasSpending = minSpendingYen !== null || maxSpendingYen !== null;
  const hasProjectName = filter.projectName != null;
  const hasRecipientName = filter.recipientName != null;
  const hasMinistry = filter.ministries.length > 0;
  const accountSet = new Set(filter.accountCategories);
  const hasAccountFilter = accountSet.size < ACCOUNT_CATEGORY_KEYS.length;
  // 再委託フィルタ: 実効下限（hasRedelegation=2、minDepth 指定時はそちらを優先）
  const subMinDepth = filter.subcontract.minDepth ?? (filter.subcontract.hasRedelegation ? 2 : null);
  const hasSubcontract = subMinDepth != null;
  const hasExtraProject = excludeProject != null;
  const projectIdSet = new Set(filter.projectIds);
  const hasProjectIds = projectIdSet.size > 0;
  if (!hasBudget && !hasSpending && !hasProjectName && !hasRecipientName && !hasMinistry && !hasAccountFilter && !hasSubcontract && !hasExtraProject && !hasProjectIds) return null;

  const selectedMinistrySet = new Set(filter.ministries);
  const minBudget = minBudgetYen ?? -Infinity;
  const maxBudget = maxBudgetYen ?? Infinity;
  const minSpending = minSpendingYen ?? 0;
  const maxSpending = maxSpendingYen ?? Infinity;
  const buildMatcher = (query: string, useRegex: boolean) => buildNameMatcher(query, useRegex) ?? (() => false);
  const matchesProject = filter.projectName ? buildMatcher(filter.projectName.query, filter.projectName.regex === true) : null;
  const matchesRecipient = filter.recipientName ? buildMatcher(filter.recipientName.query, filter.recipientName.regex === true) : null;
  // 支出先名フィルタの「再委託先を含む」モード（OR判定・事業単位。支出先ノードは隠さない）
  const recipientIncludeSub = filter.recipientName?.includeSubcontract === true;
  let projectsWithDirectNameMatch: Set<string> | null = null;
  if (matchesRecipient !== null && recipientIncludeSub) {
    const recipientNameById = new Map(nodes.filter(n => n.type === 'recipient' && !n.aggregated).map(n => [n.id, n.name] as const));
    projectsWithDirectNameMatch = new Set<string>();
    for (const e of edges) {
      const name = recipientNameById.get(e.target);
      if (name !== undefined && matchesRecipient(name)) projectsWithDirectNameMatch.add(e.source);
    }
  }

  const excluded = new Set<string>();
  const spendingByPid = new Map(
    nodes.filter(n => n.type === 'project-spending' && n.projectId != null).map(n => [n.projectId!, n])
  );
  const budgetNodeByPid = new Map(
    nodes.filter(n => n.type === 'project-budget' && n.projectId != null).map(n => [n.projectId!, n])
  );
  for (const n of nodes) {
    if (n.aggregated) continue;
    if (n.type === 'project-budget' && n.projectId != null) {
      const sn = spendingByPid.get(n.projectId);
      const budget = reportedProjectBudget(n);
      const failBudget = hasBudget && (budget == null || budget < minBudget || budget > maxBudget);
      const failProjectName = matchesProject !== null && !matchesProject(n.name);
      const failMinistry = hasMinistry && !selectedMinistrySet.has(n.ministry ?? '');
      const failAccount = hasAccountFilter && !accountSet.has((n.accountCategory ?? 'none') as AccountCategoryKey);
      // subcontractDepth 未設定 = 再委託の記載なし（階層1相当）
      const failSubcontract = hasSubcontract && (n.subcontractDepth ?? 1) < subMinDepth!;
      // 「再委託先を含む」モード: 直接支出先 OR 再委託先のどちらかに名前マッチすれば残す
      const failAnyRecipient = projectsWithDirectNameMatch !== null && !(
        (sn != null && projectsWithDirectNameMatch.has(sn.id)) ||
        (n.subcontractRecipients ?? []).some(matchesRecipient!)
      );
      const failExtra = hasExtraProject && excludeProject!(n.projectId);
      const failProjectIds = hasProjectIds && !projectIdSet.has(String(n.projectId));
      if (failBudget || failProjectName || failMinistry || failAccount || failSubcontract || failAnyRecipient || failExtra || failProjectIds) { excluded.add(n.id); if (sn) excluded.add(sn.id); }
    } else if (n.type === 'recipient') {
      const failSpending = hasSpending && (n.value < minSpending || n.value > maxSpending);
      // includeSubcontract モードでは支出先ノードを名前で隠さない（事業単位判定のみ）
      const failRecipientName = matchesRecipient !== null && !recipientIncludeSub && !matchesRecipient(n.name);
      if (failSpending || failRecipientName) excluded.add(n.id);
    }
  }
  // Pass 2: 直接支出先を条件にしたときだけ接続を必須にする。
  // 事業自体の予算や評価は、支出先の明細がなくても検索できる。
  if (hasSpending || (hasRecipientName && !recipientIncludeSub)) {
    const projectsWithSurvivingRecipients = new Set(
      edges
        .filter(e => e.target.startsWith('r-') && !excluded.has(e.target))
        .map(e => e.source)
    );
    for (const [pid, sn] of spendingByPid) {
      const bn = budgetNodeByPid.get(pid);
      if (protectedProjectIds.has(sn.id) || (bn != null && protectedProjectIds.has(bn.id))) continue;
      if (!excluded.has(sn.id) && !projectsWithSurvivingRecipients.has(sn.id)) {
        excluded.add(sn.id);
        if (bn) excluded.add(bn.id);
      }
    }
  }
  // ゼロ予算事業は graph 生成時に ministry→project-budget エッジを持たないため Pass 3 で
  // 省庁保護ロジックを切り替える必要がある。minBudget > 0 の場合は failBudget が除外済み。
  const excludeZeroBudget = hasBudget && minBudget > 0;
  // Pass 3: 残存事業のない省庁を除外（project → ministry のカスケード）
  const ministriesWithSurvivingProjects = new Set(
    edges
      .filter(e => !excluded.has(e.source) && !excluded.has(e.target) && e.target.startsWith('project-budget-'))
      .map(e => e.source)
  );
  // ゼロ予算事業がいる可能性がある場合（excludeZeroBudget=false）は、
  // ministry→project-budgetエッジが存在しないため、生き残ったproject-spendingノードから省庁を保護する。
  if (!excludeZeroBudget) {
    for (const n of nodes) {
      if (n.type === 'project-spending' && !excluded.has(n.id) && n.value > 0 && n.ministry) {
        ministriesWithSurvivingProjects.add(`ministry-${n.ministry}`);
      }
    }
  }
  for (const n of nodes) {
    if (n.type === 'ministry' && !n.aggregated && !excluded.has(n.id)) {
      if (!ministriesWithSurvivingProjects.has(n.id)) excluded.add(n.id);
    }
  }
  return excluded.size > 0 ? excluded : null;
}

// ── フィルタ適用後グラフのサマリ ──

export interface SankeyQuerySummary {
  projects: {
    count: number;
    /** 記載された予算だけの合計（円）。該当事業が全件未記載なら null。 */
    budgetTotal: number | null;
    /** 予算が未記載または確認できないため、合計に含めなかった件数 */
    budgetMissingCount: number;
    /** 残存事業 → 残存支出先 への支出合計（1円単位） */
    spendingTotal: number;
    top: { id: string; projectId: number | null; name: string; ministry: string | null; budget: number | null; spending: number }[];
  };
  recipients: {
    /** 残存事業から1円以上の流入がある残存支出先の数 */
    count: number;
    top: { id: string; name: string; inflow: number }[];
    /**
     * 上位1件の受領額 ÷ 非集約支出先の受領額合計（0〜1、小数4桁）。
     * 「その他の支出先」（表示件数制限からの集計ノード）は分母・分子から除外するが、
     * 支出先名「その他」（報告書にそのまま記載された実データ）は1支出先として含む。
     * 非集約支出先の合計が0の場合は null。
     */
    topShare1: number | null;
    /** 上位3件合計 ÷ 非集約支出先の受領額合計（topShare1 と同じ対象・丸め・null条件） */
    topShare3: number | null;
  };
  ministries: {
    count: number;
    names: string[];
  };
}

/** summarizeFilteredGraph / compareYearsSummary が共有する中間集計結果 */
interface CollectedFilteredGraph {
  budgetTotal: number;
  spendingTotal: number;
  survivingProjects: RawNode[];
  budgetByPid: Map<number, number>;
  spendingByProject: Map<string, number>;
  inflowByRecipient: Map<string, number>;
  nodeById: Map<string, RawNode>;
}

/** フィルタ適用後グラフの中間集計（TopN集約前）。summarizeFilteredGraph / compareYearsSummary の共通処理 */
function collectFilteredGraph(
  nodes: RawNode[],
  edges: RawEdge[],
  excludedIds: Set<string> | null,
): CollectedFilteredGraph {
  const isExcluded = (id: string) => excludedIds?.has(id) ?? false;

  const budgetByPid = new Map<number, number>();
  const survivingProjects: RawNode[] = [];
  let budgetTotal = 0;
  for (const n of nodes) {
    if (n.aggregated || isExcluded(n.id)) continue;
    if (n.type === 'project-budget' && n.projectId != null) {
      const budget = reportedProjectBudget(n);
      if (budget != null) {
        budgetByPid.set(n.projectId, budget);
        budgetTotal += budget;
      }
    } else if (n.type === 'project-spending') {
      survivingProjects.push(n);
    }
  }

  // 残存エッジ（事業 → 支出先）から支出と流入を集計
  const spendingByProject = new Map<string, number>();
  const inflowByRecipient = new Map<string, number>();
  let spendingTotal = 0;
  for (const e of edges) {
    if (!e.target.startsWith('r-')) continue;
    if (isExcluded(e.source) || isExcluded(e.target)) continue;
    spendingByProject.set(e.source, (spendingByProject.get(e.source) || 0) + e.value);
    inflowByRecipient.set(e.target, (inflowByRecipient.get(e.target) || 0) + e.value);
    spendingTotal += e.value;
  }

  const nodeById = new Map(nodes.map(n => [n.id, n]));
  return { budgetTotal, spendingTotal, survivingProjects, budgetByPid, spendingByProject, inflowByRecipient, nodeById };
}

/**
 * プレフィルタ適用後のグラフを集計する（TopN集約前の「マッチ全体」のサマリ）。
 * AIエージェントが条件の絞り込み過不足を検証するための情報。
 */
export function summarizeFilteredGraph(
  nodes: RawNode[],
  edges: RawEdge[],
  excludedIds: Set<string> | null,
  topN: number = 10,
): SankeyQuerySummary {
  const {
    budgetTotal, spendingTotal, survivingProjects, budgetByPid, spendingByProject, inflowByRecipient, nodeById,
  } = collectFilteredGraph(nodes, edges, excludedIds);

  const topProjects = [...survivingProjects]
    .map(n => ({
      id: n.id,
      projectId: n.projectId ?? null,
      name: n.name,
      ministry: n.ministry ?? null,
      budget: n.projectId != null ? (budgetByPid.get(n.projectId) ?? null) : null,
      spending: spendingByProject.get(n.id) || 0,
    }))
    .sort((a, b) => b.spending - a.spending || (b.budget ?? -Infinity) - (a.budget ?? -Infinity))
    .slice(0, topN);

  const topRecipients = [...inflowByRecipient.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([id, inflow]) => ({ id, name: nodeById.get(id)?.name ?? id, inflow }));

  // topShare1/3: 「その他の支出先」（aggregated 集計ノード）を除いた非集約支出先のみを対象にする。
  // 支出先名「その他」（実データ）は非集約ノードなので対象に含まれる。
  const nonAggregatedInflows = [...inflowByRecipient.entries()]
    .filter(([id]) => !(nodeById.get(id)?.aggregated))
    .map(([, inflow]) => inflow)
    .sort((a, b) => b - a);
  const nonAggregatedTotal = nonAggregatedInflows.reduce((sum, v) => sum + v, 0);
  const round4 = (v: number): number => Math.round(v * 10000) / 10000;
  const topShare1 = nonAggregatedTotal > 0 ? round4((nonAggregatedInflows[0] ?? 0) / nonAggregatedTotal) : null;
  const topShare3 = nonAggregatedTotal > 0
    ? round4(nonAggregatedInflows.slice(0, 3).reduce((sum, v) => sum + v, 0) / nonAggregatedTotal)
    : null;

  const ministryNames = [...new Set(survivingProjects.map(n => n.ministry).filter((m): m is string => !!m))].sort();

  return {
    projects: {
      count: survivingProjects.length,
      budgetTotal: survivingProjects.length > 0 && budgetByPid.size === 0 ? null : budgetTotal,
      budgetMissingCount: survivingProjects.length - budgetByPid.size,
      spendingTotal,
      top: topProjects,
    },
    recipients: {
      count: inflowByRecipient.size,
      top: topRecipients,
      topShare1,
      topShare3,
    },
    ministries: {
      count: ministryNames.length,
      names: ministryNames,
    },
  };
}

// ── 年度間比較 ──

const COMPARE_TOP_N = 10;

/**
 * 両年度に存在する事業の予算・支出比較。
 *
 * increased/decreased のランキングは spendingDiff（残存支出先への実支出の差分）で行う。
 * budgetDiff も同梱するが、デジタル庁一括計上（例: 各府省庁のシステムがデジタル庁予算に計上される）
 * のように事業単体の project-budget ノードが0円のまま執行額だけ変動するケースがあるため、
 * budgetDiff だけでは「事業年度Nのデータ内でこの事業が実際にどう動いたか」を見誤る
 * （20260705_1544 の KSKシステム発見はこのパターン）。
 */
export interface SankeyProjectDiffEntry {
  projectId: number | null;
  name: string;
  ministry: string | null;
  budgetBase: number | null;
  budgetCompare: number | null;
  budgetDiff: number | null;
  /** (budgetCompare - budgetBase) / budgetBase（小数4桁）。budgetBase が0の場合は null */
  budgetDiffRate: number | null;
  spendingBase: number;
  spendingCompare: number;
  spendingDiff: number;
  /** (spendingCompare - spendingBase) / spendingBase（小数4桁）。spendingBase が0の場合は null */
  spendingDiffRate: number | null;
}

/** 片年度のみに存在する事業（新規/消滅） */
export interface SankeyProjectPresenceEntry {
  projectId: number | null;
  name: string;
  ministry: string | null;
  /** 存在した年度の予算額 */
  budget: number | null;
  /** 存在した年度の残存支出先への支出額 */
  spending: number;
}

/** 両年度に存在する支出先の受領額比較（増減上位） */
export interface SankeyRecipientInflowDiffEntry {
  /** compare 年度のノードID。ノードIDは年度ごとに受領額順で採番されるため、base 年度では baseId を使う */
  id: string;
  /** base 年度のノードID */
  baseId: string;
  /** compare 年度の支出先名（同じ支出先キーのノードが複数あれば、受領額が最大のノードの名前） */
  name: string;
  /** name 以外に同じ支出先キーへまとめたノードの名前（両年度分、受領額降順、最大5件）。金額はこれらを含む合計 */
  otherNames: string[];
  /** base 年度でまとめたノード数 */
  nodeCountBase: number;
  /** compare 年度でまとめたノード数 */
  nodeCountCompare: number;
  inflowBase: number;
  inflowCompare: number;
  diff: number;
  /** (inflowCompare - inflowBase) / inflowBase（小数4桁）。inflowBase が0の場合は null */
  diffRate: number | null;
}

/** 片年度のみに存在する支出先（新規/消滅） */
export interface SankeyRecipientPresenceEntry {
  /** 存在した年度のノードID */
  id: string;
  /** 支出先名（同じ支出先キーのノードが複数あれば、受領額が最大のノードの名前） */
  name: string;
  /** name 以外に同じ支出先キーへまとめたノードの名前（受領額降順、最大5件）。金額はこれらを含む合計 */
  otherNames: string[];
  /** まとめたノード数 */
  nodeCount: number;
  /** 存在した年度の受領額 */
  inflow: number;
}

export interface SankeyYearsCompareDiff {
  projects: {
    /** 支出増加額（spendingDiff）の上位（最大10件） */
    increased: SankeyProjectDiffEntry[];
    /** 支出減少額（spendingDiff）の上位（最大10件） */
    decreased: SankeyProjectDiffEntry[];
    /** compare 年度のみに存在（支出額降順、最大10件） */
    added: SankeyProjectPresenceEntry[];
    /** base 年度のみに存在（支出額降順、最大10件） */
    removed: SankeyProjectPresenceEntry[];
  };
  recipients: {
    /** 受領額増加の上位（最大10件） */
    increased: SankeyRecipientInflowDiffEntry[];
    /** 受領額減少の上位（最大10件） */
    decreased: SankeyRecipientInflowDiffEntry[];
    /** compare 年度のみに存在（受領額降順、最大10件） */
    added: SankeyRecipientPresenceEntry[];
    /** base 年度のみに存在（受領額降順、最大10件） */
    removed: SankeyRecipientPresenceEntry[];
  };
}

/** compareYearsSummary への入力（1年度分。既に loadSankeyGraph + buildFilterExcludedIds を適用済みのもの） */
export interface SankeyYearGraphInput {
  nodes: RawNode[];
  edges: RawEdge[];
  excludedIds: Set<string> | null;
}

/** 単年・年度比較とも同じ条件で、各年版の評価・継続年数・成果指標を使う。 */
export function filterSankeyYear(
  { nodes, edges }: Pick<SankeyYearGraphInput, 'nodes' | 'edges'>,
  query: ResolvedSankeyQuery,
  scores?: SankeyPolicyScores,
): SankeyYearGraphInput {
  if (!scores && hasScoreFilter(query.filter)) throw new Error('評価データを取得できませんでした');
  const exclude = scores ? scoreExcluder(query.filter, scores) : null;
  const excludedIds = buildFilterExcludedIds(nodes, edges, query.filter, [query.view.pin.projectId], exclude);
  return { nodes, edges, excludedIds };
}

export interface SankeyCompareYearsResult {
  /** base 年度の summary（summarizeFilteredGraph と同一の計算） */
  base: SankeyQuerySummary;
  /** compare 年度の summary（summarizeFilteredGraph と同一の計算） */
  compare: SankeyQuerySummary;
  diff: SankeyYearsCompareDiff;
}

/** 支出先差分の otherNames に載せる名前の上限 */
const RECIPIENT_OTHER_NAMES_LIMIT = 5;

function calcDiffRate(base: number, compare: number): number | null {
  if (base === 0) return null;
  return Math.round(((compare - base) / base) * 10000) / 10000;
}

/**
 * 同一フィルタ条件を2年度に適用した summary + 差分をまとめて返す。
 * 突き合わせ（pid・支出先キーでのマッチング）はここで行い、呼び出し側（AIエージェント含む）に
 * 手動突合をさせない（20260705_1544 §3-1・§5-1 の推奨案）。
 *
 * - 事業差分は projectId でマッチング。budget（project-budget ノードの value）を比較する
 * - 支出先差分は支出先キー（代表法人番号。無ければ正規化した支出先名）でマッチング。ノードID（r-1, r-2, ...）は
 *   その年度の受領額順の連番なので、年度をまたぐ照合には使えない。同じキーのノードが年度内に複数あれば受領額を合算し、
 *   ID・名前は受領額が最大のノードのものを、残りのノードの名前は otherNames に返す
 *   （本省の法人番号で記載された地方機関は、本省とまとめて1行になる）
 * - 法人番号の無い支出先は、正規化した名前が一致するときだけ同じ支出先として扱う。片方の年度にだけ法人番号の
 *   記載がある名前は、その法人番号のキーへ寄せる
 * - 「その他の支出先」等の集計ノード（aggregated）と、支出先名「その他」（個社として扱えない集約行）は除外する
 * - increased/decreased は差分額の絶対値降順で最大 topN 件、added/removed は存在年度の金額降順で最大 topN 件
 */
export function compareYearsSummary(
  base: SankeyYearGraphInput,
  compare: SankeyYearGraphInput,
  topN: number = COMPARE_TOP_N,
): SankeyCompareYearsResult {
  const baseSummary = summarizeFilteredGraph(base.nodes, base.edges, base.excludedIds, topN);
  const compareSummary = summarizeFilteredGraph(compare.nodes, compare.edges, compare.excludedIds, topN);

  const baseData = collectFilteredGraph(base.nodes, base.edges, base.excludedIds);
  const compareData = collectFilteredGraph(compare.nodes, compare.edges, compare.excludedIds);

  // ── 事業差分（projectId マッチング） ──
  const baseProjectByPid = new Map(
    baseData.survivingProjects.filter((n): n is RawNode & { projectId: number } => n.projectId != null)
      .map(n => [n.projectId, n]),
  );
  const compareProjectByPid = new Map(
    compareData.survivingProjects.filter((n): n is RawNode & { projectId: number } => n.projectId != null)
      .map(n => [n.projectId, n]),
  );
  const allPids = new Set([...baseProjectByPid.keys(), ...compareProjectByPid.keys()]);

  const matchedProjects: SankeyProjectDiffEntry[] = [];
  const addedProjects: SankeyProjectPresenceEntry[] = [];
  const removedProjects: SankeyProjectPresenceEntry[] = [];
  for (const pid of allPids) {
    const bn = baseProjectByPid.get(pid);
    const cn = compareProjectByPid.get(pid);
    if (bn && cn) {
      const budgetBase = baseData.budgetByPid.get(pid) ?? null;
      const budgetCompare = compareData.budgetByPid.get(pid) ?? null;
      const spendingBase = baseData.spendingByProject.get(bn.id) ?? 0;
      const spendingCompare = compareData.spendingByProject.get(cn.id) ?? 0;
      matchedProjects.push({
        projectId: pid,
        name: cn.name,
        ministry: cn.ministry ?? bn.ministry ?? null,
        budgetBase,
        budgetCompare,
        budgetDiff: budgetBase == null || budgetCompare == null ? null : budgetCompare - budgetBase,
        budgetDiffRate: budgetBase == null || budgetCompare == null ? null : calcDiffRate(budgetBase, budgetCompare),
        spendingBase,
        spendingCompare,
        spendingDiff: spendingCompare - spendingBase,
        spendingDiffRate: calcDiffRate(spendingBase, spendingCompare),
      });
    } else if (cn) {
      addedProjects.push({
        projectId: pid,
        name: cn.name,
        ministry: cn.ministry ?? null,
        budget: compareData.budgetByPid.get(pid) ?? null,
        spending: compareData.spendingByProject.get(cn.id) ?? 0,
      });
    } else if (bn) {
      removedProjects.push({
        projectId: pid,
        name: bn.name,
        ministry: bn.ministry ?? null,
        budget: baseData.budgetByPid.get(pid) ?? null,
        spending: baseData.spendingByProject.get(bn.id) ?? 0,
      });
    }
  }
  const projectsIncreased = matchedProjects.filter(m => m.spendingDiff > 0).sort((a, b) => b.spendingDiff - a.spendingDiff).slice(0, topN);
  const projectsDecreased = matchedProjects.filter(m => m.spendingDiff < 0).sort((a, b) => a.spendingDiff - b.spendingDiff).slice(0, topN);
  const projectsAdded = [...addedProjects].sort((a, b) => b.spending - a.spending).slice(0, topN);
  const projectsRemoved = [...removedProjects].sort((a, b) => b.spending - a.spending).slice(0, topN);

  // ── 支出先差分（受領額ベース、支出先キーでマッチング） ──
  // 片方の年度にしか法人番号の記載が無い支出先を同じキーへ寄せるため、どちらかの年度で法人番号の分かる名前を引けるようにする。
  // 年度によって法人番号が異なる名前は、番号の無いノードをどちらにも寄せない
  const corporateNumberByName = new Map<string, string | null>();
  for (const data of [baseData, compareData]) {
    for (const id of data.inflowByRecipient.keys()) {
      const node = data.nodeById.get(id);
      if (!node?.representativeCorporateNumber || node.aggregated) continue;
      const name = normalizeRecipientName(node.name);
      const known = corporateNumberByName.get(name);
      corporateNumberByName.set(name, known === undefined || known === node.representativeCorporateNumber ? node.representativeCorporateNumber : null);
    }
  }
  const recipientKey = (node: RawNode) => {
    const name = normalizeRecipientName(node.name);
    return node.representativeCorporateNumber ?? corporateNumberByName.get(name) ?? `name:${name}`;
  };
  type RecipientGroup = { inflow: number; members: Array<{ id: string; name: string; inflow: number }> };
  const recipientsByKey = (data: CollectedFilteredGraph) => {
    const byKey = new Map<string, RecipientGroup>();
    for (const [id, inflow] of data.inflowByRecipient) {
      const node = data.nodeById.get(id);
      if (!node || node.aggregated || isExcludedRecipientName(node.name)) continue;
      const key = recipientKey(node);
      const group = byKey.get(key) ?? { inflow: 0, members: [] };
      group.inflow += inflow;
      group.members.push({ id, name: node.name, inflow });
      byKey.set(key, group);
    }
    for (const group of byKey.values()) group.members.sort((a, b) => b.inflow - a.inflow);
    return byKey;
  };
  /** 代表（先頭）以外のノードの名前。受領額降順、重複なし、最大 RECIPIENT_OTHER_NAMES_LIMIT 件 */
  const otherNamesOf = (representativeName: string, ...groups: RecipientGroup[]) => {
    const members = groups.flatMap(g => g.members).sort((a, b) => b.inflow - a.inflow);
    return [...new Set(members.map(m => m.name))].filter(n => n !== representativeName).slice(0, RECIPIENT_OTHER_NAMES_LIMIT);
  };
  const presenceEntry = (group: RecipientGroup): SankeyRecipientPresenceEntry => ({
    id: group.members[0].id,
    name: group.members[0].name,
    otherNames: otherNamesOf(group.members[0].name, group),
    nodeCount: group.members.length,
    inflow: group.inflow,
  });
  const baseRecipientByKey = recipientsByKey(baseData);
  const compareRecipientByKey = recipientsByKey(compareData);
  const allRecipientKeys = new Set([...baseRecipientByKey.keys(), ...compareRecipientByKey.keys()]);

  const matchedRecipients: SankeyRecipientInflowDiffEntry[] = [];
  const addedRecipients: SankeyRecipientPresenceEntry[] = [];
  const removedRecipients: SankeyRecipientPresenceEntry[] = [];
  for (const key of allRecipientKeys) {
    const b = baseRecipientByKey.get(key);
    const c = compareRecipientByKey.get(key);
    if (b && c) {
      matchedRecipients.push({
        id: c.members[0].id,
        baseId: b.members[0].id,
        name: c.members[0].name,
        otherNames: otherNamesOf(c.members[0].name, c, b),
        nodeCountBase: b.members.length,
        nodeCountCompare: c.members.length,
        inflowBase: b.inflow,
        inflowCompare: c.inflow,
        diff: c.inflow - b.inflow,
        diffRate: calcDiffRate(b.inflow, c.inflow),
      });
    } else if (c) {
      addedRecipients.push(presenceEntry(c));
    } else if (b) {
      removedRecipients.push(presenceEntry(b));
    }
  }
  const recipientsIncreased = matchedRecipients.filter(m => m.diff > 0).sort((a, b) => b.diff - a.diff).slice(0, topN);
  const recipientsDecreased = matchedRecipients.filter(m => m.diff < 0).sort((a, b) => a.diff - b.diff).slice(0, topN);
  const recipientsAdded = [...addedRecipients].sort((a, b) => b.inflow - a.inflow).slice(0, topN);
  const recipientsRemoved = [...removedRecipients].sort((a, b) => b.inflow - a.inflow).slice(0, topN);

  return {
    base: baseSummary,
    compare: compareSummary,
    diff: {
      projects: { increased: projectsIncreased, decreased: projectsDecreased, added: projectsAdded, removed: projectsRemoved },
      recipients: { increased: recipientsIncreased, decreased: recipientsDecreased, added: recipientsAdded, removed: recipientsRemoved },
    },
  };
}

// ── URLパラメータとの相互変換 ──

/** 1円単位の金額をURLパラメータ用テキストに変換（parseAmountToYen で往復可能な表記） */
function formatYenForUrlParam(yen: number): string {
  if (yen > 0 && Number.isInteger(yen)) {
    if (yen % 1e12 === 0) return `${yen / 1e12}兆`;
    if (yen % 1e8 === 0) return `${yen / 1e8}億`;
    if (yen % 1e4 === 0) return `${yen / 1e4}万`;
  }
  return String(yen);
}

/**
 * ResolvedSankeyQuery を /sankey-svg のURLパラメータに変換する。
 * 短縮キーと省略規則は page.tsx のURL同期エフェクトと1対1（既定値は省略。yr のみ常に明示）。
 */
export function sankeyQueryToUrlParams(query: ResolvedSankeyQuery): URLSearchParams {
  const p = new URLSearchParams();
  const { filter, view } = query;

  if (view.pin.projectId) p.set('pp', view.pin.projectId);
  if (view.pin.recipientId) p.set('pr', view.pin.recipientId);
  if (view.pin.ministryName) p.set('pm', view.pin.ministryName);
  if (view.offset.recipient !== 0) p.set('ro', String(view.offset.recipient));
  if (view.offset.target === 'recipient') p.set('ot', 'r');
  if (view.offset.project !== 0) p.set('po', String(view.offset.project));
  if (view.topMinistry !== SANKEY_QUERY_DEFAULTS.topMinistry) p.set('tm', String(view.topMinistry));
  if (view.topProject !== SANKEY_QUERY_DEFAULTS.topProject) p.set('tp', String(view.topProject));
  if (view.topRecipient !== SANKEY_QUERY_DEFAULTS.topRecipient) p.set('tr', String(view.topRecipient));
  if (!view.showAggRecipient) p.set('ar', '0');
  if (!view.showAggProject) p.set('ap', '0');
  if (view.projectSortBy === 'spending') p.set('ps', 's');
  if (!view.scaleBudgetToVisible) p.set('sb', '0');
  if (view.focusRelated) p.set('fr', '1');
  // 年度はリンクの曖昧さを避けるため常に明示（page.tsx は既定 2025 を省略するが、明示指定も受理する）
  p.set('yr', query.year);

  if (hasActiveFilter(filter)) p.set('fp', '1'); // フィルタパネルを開いて条件を可視化
  if (filter.projectName) {
    p.set('fnp', filter.projectName.query);
    if (filter.projectName.regex) p.set('fnpr', '1');
  }
  if (filter.recipientName) {
    p.set('fnr', filter.recipientName.query);
    if (filter.recipientName.regex) p.set('fnrr', '1');
    if (filter.recipientName.includeSubcontract) p.set('fnrs', '1');
  }
  for (const name of filter.ministries) p.append('fm', name);
  if (filter.budget.min != null) p.set('fmb', formatYenForUrlParam(filter.budget.min));
  if (filter.budget.max != null) p.set('fxb', formatYenForUrlParam(filter.budget.max));
  if (filter.spending.min != null) p.set('fms', formatYenForUrlParam(filter.spending.min));
  if (filter.spending.max != null) p.set('fxs', formatYenForUrlParam(filter.spending.max));
  const acSet = new Set(filter.accountCategories);
  if (acSet.size < ACCOUNT_CATEGORY_KEYS.length) {
    p.set('ac', `${acSet.has('general') ? 'g' : ''}${acSet.has('special') ? 's' : ''}${acSet.has('both') ? 'b' : ''}${acSet.has('none') ? 'n' : ''}`);
  }
  // 再委託条件: 深さ下限指定は fsd、有無のみは fsr
  if (filter.subcontract.minDepth != null) p.set('fsd', String(filter.subcontract.minDepth));
  else if (filter.subcontract.hasRedelegation) p.set('fsr', '1');
  if (filter.projectIds.length > 0) p.set('fpid', filter.projectIds.join(','));
  for (const k of SANKEY_SCORE_KEYS) {
    const r = filter.scores[k];
    if (r.min != null || r.max != null) p.set(`fsc_${k}`, `${r.min ?? ''}-${r.max ?? ''}`);
  }
  if (filter.yearsRunning.min != null || filter.yearsRunning.max != null) p.set('fyr', `${filter.yearsRunning.min ?? ''}-${filter.yearsRunning.max ?? ''}`);
  if (filter.outcomeIndicators != null) p.set('fout', filter.outcomeIndicators);
  return p;
}

/**
 * /sankey-svg のURLパラメータ（短縮キー）から SankeyQuery を構築する。
 * 金額テキスト（fmb 等）は parseAmountToYen で1円単位に変換する。
 */
export function sankeyQueryFromUrlParams(p: URLSearchParams): SankeyQuery {
  const query: SankeyQuery = {};

  const yr = p.get('yr');
  if (isSupportedYear(yr)) query.year = yr;

  const filter: SankeyQuery['filter'] = {};
  const fnp = p.get('fnp');
  if (fnp) filter.projectName = { query: fnp, regex: p.get('fnpr') === '1' };
  const fnr = p.get('fnr');
  if (fnr) {
    filter.recipientName = { query: fnr, regex: p.get('fnrr') === '1' };
    if (p.get('fnrs') === '1') filter.recipientName.includeSubcontract = true;
  }
  const fm = p.getAll('fm').map(v => v.trim()).filter(Boolean);
  if (fm.length > 0) filter.ministries = [...new Set(fm)];
  const amount = (key: string): number | null => {
    const text = p.get(key);
    return text ? parseAmountToYen(text) : null;
  };
  const fmb = amount('fmb'), fxb = amount('fxb');
  if (fmb != null || fxb != null) filter.budget = { min: fmb, max: fxb };
  const fms = amount('fms'), fxs = amount('fxs');
  if (fms != null || fxs != null) filter.spending = { min: fms, max: fxs };
  const ac = p.get('ac');
  if (ac !== null) {
    const cats: AccountCategoryKey[] = [];
    if (ac.includes('g')) cats.push('general');
    if (ac.includes('s')) cats.push('special');
    if (ac.includes('b')) cats.push('both');
    if (ac.includes('n')) cats.push('none');
    filter.accountCategories = cats;
  }
  const fsd = p.get('fsd');
  const fsdNum = fsd !== null ? parseInt(fsd, 10) : NaN;
  if (!isNaN(fsdNum)) filter.subcontract = { minDepth: fsdNum };
  else if (p.get('fsr') === '1') filter.subcontract = { hasRedelegation: true };
  const fpid = p.get('fpid');
  if (fpid) filter.projectIds = fpid.split(',').map(v => v.trim()).filter(Boolean);
  for (const k of SANKEY_SCORE_KEYS) {
    const raw = p.get(`fsc_${k}`);
    if (!raw) continue;
    const [min, max] = raw.split('-');
    filter.scores = { ...(filter.scores ?? {}), [k]: { min: min ? Number(min) : null, max: max ? Number(max) : null } };
  }
  const fyr = p.get('fyr');
  if (fyr) { const [min, max] = fyr.split('-'); filter.yearsRunning = { min: min ? Number(min) : null, max: max ? Number(max) : null }; }
  const fout = p.get('fout');
  if (fout && (OUTCOME_INDICATOR_CONDITIONS as readonly string[]).includes(fout)) filter.outcomeIndicators = fout as OutcomeIndicatorCondition;
  if (Object.keys(filter).length > 0) query.filter = filter;

  const view: SankeyQuery['view'] = {};
  const num = (key: string): number | undefined => {
    const v = p.get(key);
    if (v === null) return undefined;
    const n = parseInt(v, 10);
    return isNaN(n) ? undefined : n;
  };
  const tm = num('tm'); if (tm != null) view.topMinistry = tm;
  const tp = num('tp'); if (tp != null) view.topProject = tp;
  const tr = num('tr'); if (tr != null) view.topRecipient = tr;
  const pp = p.get('pp'); const pr = p.get('pr'); const pm = p.get('pm');
  if (pp || pr || pm) view.pin = { projectId: pp, recipientId: pr, ministryName: pm };
  if (p.get('fr') === '1') view.focusRelated = true;
  const ro = num('ro'); const po = num('po'); const ot = p.get('ot');
  if (ro != null || po != null || ot !== null) {
    view.offset = {};
    if (ot === 'r') view.offset.target = 'recipient';
    else if (ot === 'p') view.offset.target = 'project';
    if (ro != null) view.offset.recipient = ro;
    if (po != null) view.offset.project = po;
  }
  if (p.get('ps') === 's') view.projectSortBy = 'spending';
  if (p.get('ar') === '0') view.showAggRecipient = false;
  if (p.get('ap') === '0') view.showAggProject = false;
  if (p.get('sb') === '0') view.scaleBudgetToVisible = false;
  if (Object.keys(view).length > 0) query.view = view;

  return query;
}
