/** 2-1 の年度別合計欄。単位は円。空欄・未収録・未確定の実績は null。 */
export interface ProjectBudgetAmounts {
  initialBudget: number | null;
  supplementaryBudget: number | null;
  carryoverFromPrevious: number | null;
  reserveFund: number | null;
  totalBudget: number | null;
  executedAmount: number | null;
  carryoverToNext: number | null;
}

export interface ProjectBudgetHistoryPoint extends ProjectBudgetAmounts {
  fiscalYear: number;
  /** その行にある翌年度要求額（= fiscalYear+1 の要求額）。古い生成物には無い */
  nextYearRequest?: number | null;
}

export interface ProjectBudgetHistorySource {
  sheetYear: number;
  hasCarryoverToNextColumn: boolean;
  sourceUrl: string;
  retrievedAt: string;
  sourceSha256: string;
}

export interface ProjectBudgetHistoryData extends ProjectBudgetHistorySource {
  projectNames: Record<string, string>;
  projects: Record<string, ProjectBudgetHistoryPoint[]>;
  /** 原票に年度行があり、合計欄が空のため推移に含めなかった年度。基本情報行のみの事業は []。旧生成物にはない。 */
  omittedFiscalYears?: Record<string, number[]>;
}

export interface ProjectBudgetEdition extends ProjectBudgetHistorySource {
  projectId: number;
  projectName: string | null;
  points: ProjectBudgetHistoryPoint[];
}

export interface ProjectBudgetHistoryResponse extends ProjectBudgetEdition {
  /** 最新版に推移がないとき、記録が残る最も新しい旧版だけを返す。版をまたいで補完しない。 */
  previousEdition?: ProjectBudgetEdition;
}

export interface ProjectBudgetHistoryReport extends ProjectBudgetHistoryResponse {
  unit: 'JPY';
  fields: Record<keyof ProjectBudgetHistoryPoint, string>;
  /** 読み方の注記。points が空のときは、その理由を先頭に入れる */
  notes: string[];
}

export interface ProjectBudgetHistoryApiResponse extends ProjectBudgetHistoryReport {
  /** AI 向けの案内（/ai）の絶対 URL と版 */
  docs: string;
  docsVersion: string;
}
