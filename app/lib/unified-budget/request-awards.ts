import type { AwardFiscalEvidence } from '@/types/unified-budget';
import { hasActiveUnifiedFilter, type UnifiedViewFilter } from '@/types/unified-budget-view';

/** 所管以外の予算条件で、事業・会計が未確認の案件を該当扱いにしない。 */
export function requiresAwardAllocation(filter: UnifiedViewFilter) {
  return new Set(filter.accountTypes).size === 1 ||
    hasActiveUnifiedFilter({ ...filter, ministries: [], accountTypes: [], nameQuery: '', awardScope: 'all' });
}

export const EVIDENCE_LABELS = {
  budget: '予算条件に年度明記',
  period: '履行期間から推定',
  archive: '掲載記録から推定',
} satisfies Record<AwardFiscalEvidence['kind'], string>;

/** 発注機関の名称を既存の予算所管へ寄せる。会計や事業までは推測しない。 */
export function awardOffice(agency: string) {
  return agency === '検察庁' ? '法務省' : agency === '最高裁判所' ? '裁判所' : agency;
}
