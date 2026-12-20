/**
 * AIチャットツールのクライアント実装（ChatToolExecutor）。BYOKモード用。
 *
 * - graph 由来ツール（run_sankey_query / compare_years / 府省庁一覧）は、ページが
 *   ロード済みの graph（または /data からの fetch）を使い**ブラウザ内でローカル実行**する
 *   （/api/sankey/query は本番非公開のため使わない。設計 20260718_1542 の4節）
 * - その他のツールは自サイトの**公開 API** を fetch し、応答をサーバ実装
 *   （tool-executor-server.ts が正典）と同じ payload 形に整形する。
 *   このとき LLM が組み立てた検索キーワード等の最小限のクエリはサーバへ届く
 *   （会話全文・キーは届かない）— UI・byok-chat.ts のプライバシー文言と整合させること。
 *   検索のローカル実行化は対象データが大きく（quality-scores 7MB・recipient-index 31MB 等）
 *   BYOK設計（公開API利用）の採用理由と衝突するため行わない（設計 20260718_1542 2節）
 * - fetch 失敗・404 は { error } payload に変換して LLM に正直に伝える（ループは壊さない）
 */
import { qualityYearQuery } from '@/app/lib/api/quality-year';
import type { GraphData } from '@/types/sankey-svg';
import type { SubcontractGraph } from '@/types/subcontract';
import type { SupportedYear } from '@/app/lib/api/api-notes';
import type { ProjectIndicatorsResponse } from '@/types/project-indicators';
import { policyScoreSummary } from '@/app/lib/policy-evaluation';
import type { QualityScoreProjection } from '@/app/lib/api/quality-scores-loader';
import { reportedAmount, reportedScoreAmounts, type QualityAmounts } from '@/app/lib/quality-amounts';
import { periodForTool, type ProjectPeriod } from '@/app/lib/project-period';
import type { ChatToolExecutor } from '@/app/lib/ai/chat-core';
import type { SankeyPolicyScores } from '@/app/lib/sankey-query';
import {
  SEARCH_LIMIT,
  DETAIL_TOP_LIMIT,
  clampText,
  clampPayload,
  shapeProjectIndicators,
  shapeQualityScores,
  validateQualityScorePids,
  validateHighlightMetric,
  ministryNamesFromGraph,
  executeQueryWithGraph,
  executeCompareYearsWithGraph,
  shapeSubcontractChain,
  shapeHighlights,
} from '@/app/lib/ai/tool-shaping';
import type { HighlightsResult } from '@/app/lib/highlights';
import type { RecipientRow } from '@/app/lib/api/quality-recipients-loader';
import type { Fund } from '@/types/funds';
import type { Vendor } from '@/types/vendors';
import type { BudgetRequestProjectLinks } from '@/types/budget-request-links';
import type { VendorRow } from '@/app/lib/vendors';
import { BUDGET_REQUEST_FY, shapeBudgetRequest, shapeFund, shapeFundSearch, shapeProjectRecipients, shapeVendor, shapeVendorSearch } from '@/app/lib/ai/tool-shaping-extra';
import { BUDGET_REQUEST_SEARCH_LIMIT, estimateTaxBurdenWith, searchTaxExpenditures, shapeBudgetRequestSearch } from '@/app/lib/ai/tool-shaping-secondary';
import { shapeProjectRsPolicies, shapeRsPolicyDetail, shapeRsPolicySearch } from '@/app/lib/ai/tool-shaping-policy';
import type { RsPoliciesResponse } from '@/app/api/rs-policies/route';
import type { RsPolicyDetailResponse } from '@/app/api/rs-policies/[policyId]/route';
import type { ProjectRsPolicy } from '@/types/rs-policies';
import type { BudgetRequestResponse } from '@/app/lib/budget-requests';
import type { ConsumptionDataset, TaxParameters } from '@/types/tax-burden';

export type ClientGraphSource = (year: SupportedYear) => Promise<GraphData>;

/** 取得失敗を該当なしと混同しない。失敗した年版は次の操作で再取得する。 */
const policyScoresCache = new Map<SupportedYear, Promise<SankeyPolicyScores>>();
function policyScores(year: SupportedYear): Promise<SankeyPolicyScores> {
  let p = policyScoresCache.get(year);
  if (!p) {
    p = (async () => {
      const r = await fetchApi(`/api/policy-summary?${qualityYearQuery(year)}`);
      const items = 'fetchError' in r || r.status !== 200 ? null
        : (r.json as import('@/app/api/policy-summary/route').PolicySummaryResponse | null)?.items;
      if (!items) throw new Error(`${year}年版の評価データを取得できませんでした`);
      return new Map(Object.entries(items).map(([pid, e]) => [pid, {
        overall: e.o, design: e.d, evidence: e.e, transparency: e.t, proportionality: e.x, necessity: e.n,
        years: e.y ?? null, outcome: e.oi, outcomeActual: e.oa,
      }]));
    })().catch(error => {
      policyScoresCache.delete(year);
      throw error;
    });
    policyScoresCache.set(year, p);
  }
  return p;
}

/** 応答 JSON から links フィールドを再帰的に除去する（サーバ実装の payload に links は無い） */
function stripLinks<T>(value: T): T {
  if (Array.isArray(value)) return value.map(stripLinks) as T;
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === 'links') continue;
      out[k] = stripLinks(v);
    }
    return out as T;
  }
  return value;
}

/** 公開 API を叩いて JSON を返す。エラー時は { error } を throw せず返すための共通処理 */
async function fetchApi(path: string): Promise<{ status: number; json: unknown } | { fetchError: string }> {
  try {
    const res = await fetch(path, { signal: AbortSignal.timeout(30_000) });
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  } catch {
    return { fetchError: 'データAPIへの接続に失敗しました。時間をおいて再度お試しください' };
  }
}

/** fetch 失敗・非200 を server 実装風の { error } payload に変換する共通ヘルパ */
function apiError(result: { status: number; json: unknown } | { fetchError: string }, notFoundPayload?: unknown): unknown {
  if ('fetchError' in result) return { error: result.fetchError };
  if (result.status === 404 && notFoundPayload) return notFoundPayload;
  const detail = (result.json as { error?: string } | null)?.error;
  return { error: detail ?? `データAPIがエラーを返しました（HTTP ${result.status}）` };
}

/**
 * クライアント版 ToolExecutor を生成する。
 * getGraph はページ状態の graph 再利用 + 他年度 fetch（呼び出し側でキャッシュ）を想定。
 */
export function createClientToolExecutor(getGraph: ClientGraphSource): ChatToolExecutor {
  return {
    async getMinistryNames(year) {
      return ministryNamesFromGraph(await getGraph(year));
    },

    executeQuery(input, defaultYear) {
      return executeQueryWithGraph(getGraph, input, defaultYear, policyScores);
    },

    compareYears(query, baseYear, compareYear) {
      return executeCompareYearsWithGraph(getGraph, query, baseYear, compareYear, policyScores);
    },

    async searchProjects(year, q, scope) {
      const r = await fetchApi(`/api/search/projects?q=${encodeURIComponent(q)}&year=${year}&limit=${SEARCH_LIMIT}&scope=${scope}`);
      if ('fetchError' in r || r.status !== 200) return apiError(r);
      const json = r.json as {
        metadata?: { totalHits?: number };
        items?: (QualityAmounts & { pid: string; name: string; ministry: string; spendTotal: number; matchedIn: string })[];
      };
      return {
        totalHits: json.metadata?.totalHits ?? 0,
        items: (json.items ?? []).map(i => ({
          pid: i.pid,
          name: i.name,
          ministry: i.ministry,
          budgetAmount: reportedAmount(i, 'budgetAmount'),
          spendTotal: reportedAmount(i, 'spendTotal'),
          matchedIn: i.matchedIn,
        })),
      };
    },

    async searchRecipients(year, q) {
      const r = await fetchApi(`/api/search/recipients?q=${encodeURIComponent(q)}&year=${year}&limit=${SEARCH_LIMIT}`);
      if ('fetchError' in r || r.status !== 200) return apiError(r);
      const json = r.json as {
        metadata?: { totalHits?: number };
        items?: { key: string; name: string; corporateNumber: string | null; directAmount: number; subcontractAmount: number }[];
      };
      return {
        totalHits: json.metadata?.totalHits ?? 0,
        items: (json.items ?? []).map(i => ({
          key: i.key,
          name: i.name,
          corporateNumber: i.corporateNumber,
          directAmount: i.directAmount,
          subcontractAmount: i.subcontractAmount,
        })),
      };
    },

    async searchSpending(year, q) {
      const r = await fetchApi(`/api/search/spending?q=${encodeURIComponent(q)}&year=${year}&limit=${SEARCH_LIMIT}`);
      if ('fetchError' in r || r.status !== 200) return apiError(r);
      const json = r.json as {
        metadata?: { totalHits?: number };
        aggregate?: {
          hitCount: number; projectCount: number; amountDirect: number; amountSubcontract: number;
          topProjects: { pid: string; name: string | null; ministry: string | null; amountDirect: number; amountSubcontract: number }[];
        };
        items?: { pid: string; name: string | null; recipientName: string; amount: number | null; depth: number; matchedIn: string; excerpt: string }[];
      };
      const payload = {
        totalHits: json.metadata?.totalHits ?? 0,
        aggregate: {
          hitCount: json.aggregate?.hitCount ?? 0,
          projectCount: json.aggregate?.projectCount ?? 0,
          amountDirect: json.aggregate?.amountDirect ?? 0,
          amountSubcontract: json.aggregate?.amountSubcontract ?? 0,
          topProjects: (json.aggregate?.topProjects ?? []).map(p => ({
            pid: p.pid,
            name: p.name,
            ministry: p.ministry,
            amountDirect: p.amountDirect,
            amountSubcontract: p.amountSubcontract,
          })),
        },
        items: (json.items ?? []).map(i => ({
          pid: i.pid,
          name: i.name,
          recipientName: i.recipientName,
          amount: i.amount,
          depth: i.depth,
          matchedIn: i.matchedIn,
          excerpt: i.excerpt,
        })),
      };
      return clampPayload(payload, ['items']);
    },

    async getProjectIndicators(year, pid, offset) {
      const res = await fetchApi(`/api/project-indicators/${encodeURIComponent(pid)}?year=${year}`);
      if ('fetchError' in res || res.status !== 200) {
        return apiError(res, shapeProjectIndicators(year, pid, undefined, offset));
      }
      return shapeProjectIndicators(year, pid, res.json as ProjectIndicatorsResponse, offset);
    },

    async getProjectDetail(year, pid) {
      const [scoreRes, detailRes] = await Promise.all([
        fetchApi(`/api/quality-scores/${encodeURIComponent(pid)}?${qualityYearQuery(year)}&policy=1`),
        fetchApi(`/api/project-details/${encodeURIComponent(pid)}?year=${year}`),
      ]);
      const score = !('fetchError' in scoreRes) && scoreRes.status === 200
        ? (scoreRes.json as { score?: QualityScoreProjection & ReturnType<typeof policyScoreSummary> }).score ?? null
        : null;
      const detail = !('fetchError' in detailRes) && detailRes.status === 200
        ? detailRes.json as ProjectPeriod & {
            projectName?: string; ministry?: string; bureau?: string; category?: string | null;
            majorExpense?: string | null;
            implementationMethods?: string[] | null; purpose?: string; currentIssues?: string; overview?: string;
            rsPolicies?: ProjectRsPolicy[] | null;
          }
        : null;
      if (!score && !detail) {
        // 「見つかりません」と言えるのは両方が明確に 404 のときだけ。
        // タイムアウト・5xx 等の障害は API エラーとして正直に伝える（偽の not-found を返さない）
        const hardFailure = [scoreRes, detailRes].find(
          r => 'fetchError' in r || (r.status !== 200 && r.status !== 404),
        );
        if (hardFailure) return apiError(hardFailure);
        return { error: `pid=${pid} の事業が見つかりません`, hint: 'search_projects で事業名からpidを特定してください' };
      }
      return {
        pid,
        name: score?.name ?? detail?.projectName ?? null,
        ministry: score?.ministry ?? detail?.ministry ?? null,
        bureau: score?.bureau ?? detail?.bureau ?? null,
        ...(score ? reportedScoreAmounts(score) : { budgetAmount: null, execAmount: null, spendTotal: null, spendNetTotal: null }),
        totalScore: score?.totalScore ?? null,
        ...policyScoreSummary(score),
        spendingCheck: score?.spendingCheck,
        category: detail?.category ?? null,
        ...periodForTool(detail),
        majorExpense: detail?.majorExpense ?? null,
        implementationMethods: detail?.implementationMethods ?? null,
        purpose: clampText(detail?.purpose),
        currentIssues: clampText(detail?.currentIssues),
        overview: clampText(detail?.overview),
        rsPolicies: shapeProjectRsPolicies(detail?.rsPolicies),
      };
    },

    async getQualityScores(year, pidsRaw) {
      const validated = validateQualityScorePids(pidsRaw);
      if ('error' in validated) return validated;
      const r = await fetchApi(`/api/quality-scores?${qualityYearQuery(year)}&policy=1&pids=${encodeURIComponent(validated.pids.join(','))}`);
      if ('fetchError' in r || r.status !== 200) return apiError(r);
      const json = r.json as { metadata?: { missingPids?: string[] }; items?: QualityScoreProjection[] };
      const found = new Map((json.items ?? []).map(i => [i.pid, i]));
      // サーバ実装と同じく、見つからない pid は { pid, error } のプレースホルダで順序を保つ
      const items = validated.pids.map(pid => {
        const projection = found.get(pid);
        return projection ? { ...stripLinks(projection), ...reportedScoreAmounts(projection) } : { pid, error: '見つかりません' };
      });
      return shapeQualityScores(items, validated.notice);
    },

    async getRecipientDetail(year, key) {
      const r = await fetchApi(`/api/recipients/${encodeURIComponent(key)}?year=${year}&limit=200`);
      const notFound = { error: `key=${key} の支出先が見つかりません`, hint: '同じ年版の search_recipients が返した key をそのまま指定してください' };
      if ('fetchError' in r || r.status !== 200) return apiError(r, notFound);
      const json = r.json as {
        metadata?: { appearanceTotal?: number };
        recipient?: {
          key: string; name: string; corporateNumber: string | null;
          totals: unknown; byMinistry: unknown[];
          appearances: { pid: string; projectName: string; ministry: string; blockId: string; originKind: string; amount: number }[];
        };
      };
      const entry = json.recipient;
      if (!entry) return notFound;
      const topAppearances = [...entry.appearances]
        .sort((a, b) => b.amount - a.amount)
        .slice(0, DETAIL_TOP_LIMIT)
        .map(a => ({
          pid: a.pid,
          projectName: a.projectName,
          ministry: a.ministry,
          blockId: a.blockId,
          originKind: a.originKind,
          amount: a.amount,
        }));
      return clampPayload(
        {
          key: entry.key,
          name: entry.name,
          corporateNumber: entry.corporateNumber,
          totals: entry.totals,
          byMinistry: stripLinks(entry.byMinistry),
          appearanceCount: json.metadata?.appearanceTotal ?? entry.appearances.length,
          topAppearances,
        },
        ['byMinistry', 'topAppearances'],
      );
    },

    async getSubcontractChain(year, pid) {
      const r = await fetchApi(`/api/subcontracts/${encodeURIComponent(pid)}?year=${year}`);
      const notFound = {
        error: `pid=${pid} の再委託データが見つかりません`,
        hint: '再委託の記載がない事業（直接支出のみ）の可能性があります。search_projects でpidを確認してください',
      };
      if ('fetchError' in r || r.status !== 200) return apiError(r, notFound);
      // API 応答は SubcontractGraph + metadata/links 追記。整形は共有ロジックに委譲する
      return shapeSubcontractChain(pid, r.json as SubcontractGraph);
    },

    async getHighlights(year, metricRaw) {
      const validated = validateHighlightMetric(metricRaw);
      if ('error' in validated) return validated;
      const metricParam = validated.metric ? `&metric=${validated.metric}` : '';
      const r = await fetchApi(`/api/highlights?year=${year}${metricParam}`);
      if ('fetchError' in r || r.status !== 200) return apiError(r);
      // API 応答は HighlightsResult と同形（+ links/metadata）。links を落として共有整形に委譲する
      const stripped = stripLinks(r.json) as HighlightsResult;
      return shapeHighlights(stripped, validated.metric);
    },

    // ── 段階 C: 支出先一覧・基金・事業者・概算要求。公開 API を fetch し、整形はサーバー実装と同じ関数に委譲 ──
    async getProjectRecipients(year, pid) {
      const r = await fetchApi(`/api/quality-scores/recipients?pid=${encodeURIComponent(pid)}&year=${year}`);
      if ('fetchError' in r || r.status !== 200) return apiError(r);
      const rows = Array.isArray(r.json) ? (r.json as RecipientRow[]) : [];
      if (rows.length === 0) return { error: `pid=${pid} の支出先データが見つかりません`, hint: 'search_projects で事業名からpidを特定してください' };
      return shapeProjectRecipients(pid, rows);
    },

    async searchFunds(q, pid) {
      const r = await fetchApi(pid ? `/api/funds?pid=${encodeURIComponent(pid)}` : '/api/funds');
      if ('fetchError' in r || r.status !== 200) return apiError(r, { error: '基金データがありません' });
      const funds = ((r.json as { funds?: Fund[] } | null)?.funds ?? []);
      return shapeFundSearch(funds, q, null);
    },

    async getFund(key) {
      const r = await fetchApi('/api/funds');
      if ('fetchError' in r || r.status !== 200) return apiError(r, { error: '基金データがありません' });
      const fund = ((r.json as { funds?: Fund[] } | null)?.funds ?? []).find(f => f.key === key);
      return fund ? shapeFund(fund) : { error: `key=${key} の基金が見つかりません`, hint: 'search_funds で基金名からキーを特定してください' };
    },

    async searchRsPolicies(year, q, ministry) {
      const r = await fetchApi(`/api/rs-policies?year=${year}`);
      if ('fetchError' in r || r.status !== 200) return apiError(r);
      return shapeRsPolicySearch((r.json as RsPoliciesResponse).rows, q, ministry);
    },

    async getRsPolicy(year, policyId) {
      const r = await fetchApi(`/api/rs-policies/${encodeURIComponent(policyId)}?year=${year}`);
      if ('fetchError' in r || r.status !== 200) {
        return apiError(r, { error: `policyId=${policyId} の施策が見つかりません`, hint: 'search_rs_policies で施策名から policyId を特定してください' });
      }
      return shapeRsPolicyDetail(r.json as RsPolicyDetailResponse);
    },

    async getVendor(q, key) {
      if (key) {
        const r = await fetchApi(`/api/vendors?key=${encodeURIComponent(key)}`);
        if ('fetchError' in r || r.status !== 200) return apiError(r, { error: '事業者データがありません' });
        const vendor = (r.json as { vendor?: Vendor | null } | null)?.vendor ?? null;
        return vendor ? shapeVendor(vendor) : { error: `key=${key} の事業者が見つかりません`, hint: 'get_vendor を q（事業者名）で呼んでキーを特定してください' };
      }
      const r = await fetchApi(`/api/vendors?q=${encodeURIComponent(q)}`);
      if ('fetchError' in r || r.status !== 200) return apiError(r, { error: '事業者データがありません' });
      return shapeVendorSearch((r.json as { rows?: VendorRow[] } | null)?.rows ?? [], q);
    },

    async getBudgetRequest(pid) {
      const r = await fetchApi(`/api/budget-request-links/${encodeURIComponent(pid)}`);
      if ('fetchError' in r) return apiError(r);
      if (r.status === 404) return shapeBudgetRequest(pid, null, BUDGET_REQUEST_FY);
      if (r.status !== 200) return apiError(r);
      const json = r.json as { requestedFY?: number } & BudgetRequestProjectLinks;
      return shapeBudgetRequest(pid, { coverage: json.coverage, items: json.items, unmatched: json.unmatched }, json.requestedFY ?? BUDGET_REQUEST_FY);
    },

    // ── 補助ビュー: 公開 API と静的データで、サーバ実装と同じ形に整形する ──
    async searchBudgetRequests(q, ministry) {
      const qs = new URLSearchParams({ sort: 'request', limit: String(BUDGET_REQUEST_SEARCH_LIMIT) });
      if (q) qs.set('q', q);
      if (ministry) qs.set('ministry', ministry);
      const r = await fetchApi(`/api/budget-requests?${qs}`);
      if ('fetchError' in r || r.status !== 200) return apiError(r, { error: '2027年度の概算要求データはまだ取得されていません' });
      const json = r.json as Partial<BudgetRequestResponse> | null;
      const records = json?.records ?? [];
      return shapeBudgetRequestSearch(records, json?.pagination?.matchingRecords ?? records.length, json?.requestedFY ?? BUDGET_REQUEST_FY, q, ministry, json ?? undefined);
    },

    async searchTaxExpenditures(q, year) {
      // 租税特別措置のデータは静的（約 230KB）。必要になったときだけ読む
      const [{ default: data }, { assessments }] = await Promise.all([import('@/app/lib/tax-expenditures/data.json'), import('@/app/lib/tax-expenditures/assessments')]);
      return searchTaxExpenditures(data.measures, assessments, q, year);
    },

    async estimateTaxBurden(input) {
      const p = await fetchApi('/api/tax-burden/params?fy=2025');
      if ('fetchError' in p || p.status !== 200) return apiError(p, { error: '国民負担の計算データがありません' });
      let consumption: ConsumptionDataset | null = null;
      if (input.includeConsumption) {
        const c = await fetchApi('/api/tax-burden/consumption?year=2024');
        if (!('fetchError' in c) && c.status === 200) consumption = c.json as ConsumptionDataset;
      }
      return estimateTaxBurdenWith(input, p.json as TaxParameters, consumption);
    },
  };
}
