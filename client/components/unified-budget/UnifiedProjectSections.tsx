'use client';

/**
 * 統合ビューのサイドパネルに出す「RS事業の詳細」群。
 * /sankey-svg のサイドパネルが事業ノードに対して出している情報を、同じ共有コンポーネントで揃える:
 *   みんなの意見（ProjectComments）→ 政策評価（PolicyEvaluationBlock）→ 事業概要（ProjectOverviewSection）
 *   予算・ブロック・支出先は下部のタブに表示
 * 各 API（/api/policy-summary, /api/project-details, /api/quality-scores）は
 * RSシート年度で問い合わせる（統合ビューの year は MOF 予算年度で、RS のシート年度 = 予算年度+1）。
 * 取得結果はモジュール内キャッシュに持ち、ノードを行き来しても再取得しない。
 */

import { rsViewUrl } from '@/app/lib/rs-fiscal-year';
import { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import type { QualityScoreItem } from '@/app/api/quality-scores/route';
import type { ProjectDetail } from '@/types/project-details';
import { cn } from '@/lib/utils';
import type { RsApiDetail } from '@/types/rs-api';
import { rsApiToProjectDetail } from '@/app/lib/unified-budget/rs-api-panel-adapter';
import { PolicyEvaluationBlock } from '@/client/components/quality/PolicyEvaluationBlock';
import { ScoreDetailDialog } from '@/client/components/quality/ScoreDetailDialog';
import { ProjectOverviewSection } from '@/client/components/subcontract/ProjectOverviewSection';
import { ProjectComments } from '@/client/components/comments/ProjectComments';
import { policyViewFor, useCached, usePolicySummary } from './policy-summary-cache';
import { ProjectBudgetHistory } from './ProjectBudgetHistory';
import { LABEL_FONT_PX_FULL_HD } from '@/app/lib/unified-budget/label-font';
import { ProjectFunds } from './ProjectFunds';
import { ProjectRelatedPages } from './ProjectRelatedPages';
import { ProjectBudgetRequest } from './ProjectBudgetRequest';
import { ProjectProcurement } from './ProjectProcurement';
import { ProjectAgencySegments } from './ProjectAgencySegments';
import { ProjectExternalReviewNote } from './ProjectExternalReviewNote';

const detailCache = new Map<string, ProjectDetail | null>();
const extractDetail = (d: unknown) => d as ProjectDetail;

/** 事業概要（/api/project-details）。パネル見出しの継続年数とここで同じキャッシュを使う。pid が無ければ取得しない */
export function useProjectDetail(pid: number | undefined, rsSheetYear: number | null): ProjectDetail | null | undefined {
  return useCached(detailCache, pid === undefined || rsSheetYear === null ? null : `${rsSheetYear}-${pid}`, `/api/project-details/${pid}?year=${rsSheetYear}`, extractDetail);
}

const OVERVIEW_PREVIEW_HEIGHT = 72;
/** 事業概要プレビュー本文の文字サイズ（フル HD の既定 = text-xs） */
const OVERVIEW_TEXT_PX = 12;

export function UnifiedProjectSections({
  pid,
  projectName,
  rsSheetYear,
  fontPx,
  flush = false,
  seamless = false,
  provisionalDetail,
}: {
  pid: number;
  projectName: string;
  /** RS のシート年度（API の year）。統合ビューの予算年度 + 1 */
  rsSheetYear: number;
  /** 図のラベル基準サイズ。共有コンポーネントの scaleFont に使う（11px 基準） */
  fontPx: number;
  /** 上に事実表などが無く、親（p-4）の先頭に来るとき true。上余白と区切り線を打ち消して空白を作らない */
  flush?: boolean;
  /** 親の直前に既に区切り線があるとき（バブルチャートの詳細パネルのヘッダー直下など）。上の余白と区切り線を付けない */
  seamless?: boolean;
  /**
   * RS 公開 API から取った新規事業（前年度シートに無い）。渡すと事業概要をこれから作り、
   * 政策評価は点数の代わりに未実施の旨を出す（評価・再委託構造ページを引かない）
   */
  provisionalDetail?: RsApiDetail;
}) {
  const year = String(rsSheetYear);
  const isProvisional = provisionalDetail !== undefined;
  const scaleFont = useCallback((px: number) => Math.round((px * fontPx) / 11), [fontPx]);
  // 画面が小さくラベル文字が 13px 未満のときだけ、固定寸法のセクション（事業概要プレビュー・推移グラフ）も同じ比率で縮める。
  // フル HD（13px）では 1 なので見た目は変わらない
  const compact = Math.min(1, fontPx / LABEL_FONT_PX_FULL_HD);
  const [overviewExpanded, setOverviewExpanded] = useState(false);
  const [scoreItem, setScoreItem] = useState<QualityScoreItem | null>(null);
  const [scoreLoading, setScoreLoading] = useState(false);

  const policy = usePolicySummary(isProvisional ? null : year);
  const sheetDetail = useProjectDetail(isProvisional ? undefined : pid, rsSheetYear);
  const detail = provisionalDetail ? rsApiToProjectDetail(provisionalDetail) : sheetDetail;

  const openScoreDialog = useCallback(() => {
    setScoreLoading(true);
    fetch(`/api/quality-scores/${pid}?year=${year}&full=1`)
      .then(res => (res.ok ? res.json() : Promise.reject()))
      .then((data: { score?: QualityScoreItem }) => {
        if (data.score) setScoreItem(data.score);
      })
      .catch(() => {})
      .finally(() => setScoreLoading(false));
  }, [pid, year]);

  const subcontractHref = isProvisional ? undefined : rsViewUrl(`/subcontracts/${pid}`, year);

  return (
    <div className={cn('-mx-4', flush ? '-mt-4' : seamless ? '' : 'mt-3 border-t border-border')}>
      {/* 順番: みんなの意見 → 政策評価 → 事業概要（意見は見てもらいやすいよう最上段） */}
      <ProjectComments context={{ pid: String(pid), year, projectName, detail: detail ?? undefined }} scaleFont={scaleFont} />
      <PolicyEvaluationBlock
        pid={pid}
        year={year}
        error={!isProvisional && policy === null ? '政策評価を取得できませんでした' : null}
        view={isProvisional ? null : policyViewFor(policy, pid)}
        unavailable={isProvisional ? 'この事業はまだ政策評価を実施していません（RS公開APIから暫定取得した新規事業）。' : undefined}
        labelPx={scaleFont(11)}
        metaPx={scaleFont(10)}
        onOpenDetail={isProvisional ? undefined : openScoreDialog}
        detailLoading={scoreLoading}
      />

      {!isProvisional && <ProjectAgencySegments pid={pid} rsSheetYear={rsSheetYear} scaleFont={scaleFont} />}

      <ProjectOverviewSection
        detail={detail}
        projectName={projectName}
        year={year}
        subcontractHref={subcontractHref}
        scaleFont={scaleFont}
        expanded={overviewExpanded}
        onToggle={() => setOverviewExpanded(v => !v)}
        previewHeight={Math.round(OVERVIEW_PREVIEW_HEIGHT * compact)}
        previewTextPx={Math.max(10, Math.round(OVERVIEW_TEXT_PX * compact))}
        showBottomBorder={false}
        isLoading={overviewExpanded && detail === undefined}
      />

      <div className="border-t border-border px-4">
        <ProjectBudgetHistory key={pid} pid={pid} scale={compact} />
      </div>
      {/* 推移の下に、1 行ずつの補足（概算要求・調達ポータルの該当案件・外部の検査・基金）。区切り線は引かず、ひとまとまりに並べる。
          概算要求は原資料の明細表の 目 ごとで、取得できていない府省では出ない。外部の検査は開くと政策評価の詳細と同じ一覧。基金の全文は基金一覧 */}
      {!isProvisional && <div className="pb-1">
        <ProjectBudgetRequest pid={pid} scaleFont={scaleFont} padding="px-4 py-1" />
        <ProjectProcurement pid={pid} scaleFont={scaleFont} padding="px-4 py-1" />
        <ProjectExternalReviewNote pid={pid} scaleFont={scaleFont} padding="px-4 py-1" />
        <ProjectFunds pid={pid} scaleFont={scaleFont} padding="px-4 py-1" />
        <ProjectRelatedPages pid={pid} scaleFont={scaleFont} padding="px-4 py-1" />
      </div>}

      {scoreItem && typeof document !== 'undefined' && createPortal(<ScoreDetailDialog item={scoreItem} onClose={() => setScoreItem(null)} year={year} />, document.body)}
    </div>
  );
}
