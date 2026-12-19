/**
 * RS の政策体系（府省 > 政策 > 施策）と、事業 → 施策の紐づけ。
 *
 * データソース: RS 公開 API の /api/policies/（マスタ）と、事業一覧の policies_for_project（紐づけ）
 * 出力先: public/data/rs-policies-{シート年度}.json（scripts/generate-rs-policies.ts）
 *
 * rs-vis の「政策評価」は AI による試行評価（app/lib/policy-evaluation.ts）を指す。
 * こちらは府省が自ら定めた分類なので、型名・画面とも「政策体系」「施策」と呼び、混ぜない。
 */

/** 1=府省, 2=政策, 3=施策 */
export type RsPolicyLevel = 1 | 2 | 3;

export interface RsPolicyNode {
  /** RS の UUID */
  id: string;
  /** RS 上の並び順の番号（府省内の表示順。施策番号「６－１」は name の側に入っている） */
  code: number | null;
  /** 原文のまま（番号を含む） */
  name: string;
  level: RsPolicyLevel;
  /** 府省は null */
  parentId: string | null;
  startYear: number | null;
  endYear: number | null;
  /** 「いずれの政策・施策にも関連しないもの」の受け皿（その政策と配下の施策） */
  unaffiliated?: true;
}

export interface RsPolicyLink {
  policyId: string;
  /** 紐づけ1件ごとに府省が記入した政策評価ページの URL。施策ではなく府省の索引ページのことが多い */
  url: string | null;
}

export interface RsPoliciesMetadata {
  sheetYear: number;
  /** RS 公開 API の暫定取得（公式 CSV 公表前）の年度 */
  provisional: boolean;
  source: { policies: RsSourceStamp; projects: RsSourceStamp };
  counts: {
    projects: number;
    /** 施策の付いていない事業 */
    withoutPolicy: number;
    /** 施策が2つ以上の事業 */
    multiPolicy: number;
    /** 「関連しないもの」に紐づく事業 */
    unaffiliated: number;
    /** 事業の府省と施策の府省が違う紐づけを持つ事業 */
    crossMinistry: number;
    /** 有効期間（startYear〜endYear）がシート年度の予算年度を含まない施策への紐づけ */
    outOfPeriodLinks: number;
    /** 使われている施策の数 */
    policiesUsed: number;
  };
}

export interface RsSourceStamp {
  url: string;
  fetchedAt: string;
  sha256: string;
}

export interface RsPoliciesData {
  metadata: RsPoliciesMetadata;
  /** その年度で使われている施策と、その祖先（政策・府省）だけ */
  nodes: Record<string, RsPolicyNode>;
  /** pid（文字列） → 紐づく施策（API の並びのまま）。施策の無い事業は空配列 */
  byProject: Record<string, RsPolicyLink[]>;
  /** pid → 事業名・府省（API 一覧の値）。暫定年度でも名前を出せるように持つ */
  projects: Record<string, { name: string; ministry: string }>;
}

/** 事業詳細（/api/project-details）に付ける、事業が属する施策 */
export interface ProjectRsPolicy {
  policyId: string;
  /** 府省 > 政策 > 施策 の名前（原文） */
  path: string[];
  url: string | null;
  unaffiliated: boolean;
}
