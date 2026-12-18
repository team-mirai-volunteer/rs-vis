/** 金額は円。欠損値・未確定の執行額は null。 */
export interface ProjectBudgetHistoryPoint {
  fiscalYear: number;
  initialBudget: number | null;
  totalBudget: number | null;
  executedAmount: number | null;
  /** その行にある翌年度要求額（= fiscalYear+1 の要求額）。古い生成物には無い */
  nextYearRequest?: number | null;
}

export interface ProjectBudgetHistorySource {
  sheetYear: number;
  sourceUrl: string;
  retrievedAt: string;
  sourceSha256: string;
}

export interface ProjectBudgetHistoryData extends ProjectBudgetHistorySource {
  projects: Record<string, ProjectBudgetHistoryPoint[]>;
}

export interface ProjectBudgetEdition extends ProjectBudgetHistorySource {
  projectId: number;
  points: ProjectBudgetHistoryPoint[];
}

export interface ProjectBudgetHistoryResponse extends ProjectBudgetEdition {
  /** 最新版に事業自体がないときだけ返す。年度をまたいでつぎはぎしない。 */
  previousEdition?: ProjectBudgetEdition;
}

export interface ProjectBudgetHistoryApiResponse extends ProjectBudgetHistoryResponse {
  /** 読み方の注記。points が空のときは、その理由を先頭に入れる */
  notes: string[];
  /** AI 向けの案内（/ai）の絶対 URL と版 */
  docs: string;
  docsVersion: string;
}
