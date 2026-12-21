'use client';

/**
 * 事業の詳細ダイアログ。/quality（評価一覧）・サンキー図・委託構造で共用する。
 * 評価一覧は実質この事業ページの入口なので、評価だけでなく事業の詳細をひととおり出す。
 *
 * 並び: 見出し → AI 評価（参考。デスクトップは右に予算・執行）→ 事業内容 → 予算・執行（狭い画面）→ 成果目標・実績 → 外部の調査・関連ページ → 支出先と委託構造（表が長いので最後）。
 * 節の見出しは 16px にそろえる（SECTION_HEADING_PX）。
 * みんなの意見はデスクトップでは見出しの右上、狭い画面では事業内容の下。
 * 予算・執行の数字は「予算・執行」節にだけ出し、軸の所見は「AI 評価」節にだけ出す（以前は 3〜4 か所に重複していた）。
 * 節の部品は ./project-detail/ にある。データ取得は useScoreDetailData。
 */

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2, X } from 'lucide-react';
import { fiscalYear, fiscalYearLabel, rsSheetLabel, projectVendorsUrl, rsViewUrl } from '@/app/lib/rs-fiscal-year';
import { DETAIL_SECTION, type DetailSectionId } from '@/app/lib/quality-detail';
import { unifiedProjectUrl } from '@/app/lib/unified-budget/links';
import type { QualityScoreItem } from '@/app/lib/api/quality-scores-loader';
import { reportedAmount } from '@/app/lib/quality-amounts';
import type { PolicyEvaluation } from '@/app/lib/policy-evaluation';
import { Button } from '@/components/ui/button';
import { useScoreDetailData } from '@/client/hooks/useScoreDetailData';
import { useProjectOneLiner } from '@/client/hooks/useProjectOneLiner';
import { useDialogFocus } from '@/client/hooks/useDialogFocus';
import { useMediaQuery } from '@/client/hooks/useMediaQuery';
import { ProjectComments } from '@/client/components/comments/ProjectComments';
import { ProjectDescription } from '@/client/components/ProjectDescription';
import { ProjectOutcomeIndicators } from '@/client/components/unified-budget/ProjectOutcomeIndicators';
import { ProjectBudgetExecutionAudit } from '@/client/components/unified-budget/ProjectBudgetExecutionAudit';
import { ProjectAuditReport } from '@/client/components/unified-budget/ProjectAuditReport';
import { ProjectRelatedPages } from '@/client/components/unified-budget/ProjectRelatedPages';
import { formatScoreExecution, formatScoreBudget } from '@/client/components/quality/score-format';
import { ProjectDetailShare } from './ProjectDetailShare';
import { DetailNav, DetailSection, SECTION_HEADING_PX, useDetailNav } from './project-detail/DetailSection';
import { AiEvaluationSection } from './project-detail/AiEvaluationSection';
import { MoneySection } from './project-detail/MoneySection';
import { RecipientsSection } from './project-detail/RecipientsSection';

/**
 * デスクトップ（Tailwind の `lg` = 1024px 以上）では 目次｜本文 の 2 列（みんなの意見は見出しの右上）。
 * 共有部品（推移グラフ・概算要求など）は CSS だけで大きくできないので、同じ境界をフックでも見る。
 */
const DESKTOP_QUERY = '(min-width: 1024px)';

const SECTION = {
  ...DETAIL_SECTION,
  ai: 'pd-ai',
  about: 'pd-about',
  comments: 'pd-comments',
  outcomes: 'pd-outcomes',
  external: 'pd-external',
} as const;

const NAV_ITEMS = [
  { id: SECTION.ai, label: 'AI 評価' },
  { id: SECTION.money, label: '予算・執行の推移' },
  { id: SECTION.about, label: '事業内容' },
  { id: SECTION.comments, label: 'みんなの意見' },
  { id: SECTION.outcomes, label: '成果目標・実績' },
  { id: SECTION.external, label: '外部の調査・関連' },
  { id: SECTION.recipients, label: '支出先と委託構造' },
] as const;

export function ScoreDetailDialog({ item, policy: policyProp, onClose, year, navigation, initialSection }: {
  item: QualityScoreItem;
  /**
   * 政策評価。母集団のパーセンタイル・分位点から決まるため1事業だけでは算出できない。
   * /quality は全件から組み立て済みのものを渡す。渡されない場合（サンキー図・再委託ビュー）は
   * /api/policy-summary?pid= から取得する。
   */
  policy?: PolicyEvaluation;
  onClose: () => void;
  year: string;
  navigation?: React.ReactNode;
  /** 節を指定した共有URLで開くときだけ、その節を先頭に置く。 */
  initialSection?: DetailSectionId;
}) {
  // 取得はフックに閉じる（再利用可能UIから直接APIを叩かない）
  // 1行要約は軽量APIで先に取る（事業内容の取得を待たずに見出しへ出す）。ほかの取得より先に要求が出るよう先頭で呼ぶ
  const oneLiner = useProjectOneLiner(item.pid);
  const data = useScoreDetailData(item.pid, year, policyProp != null);
  const { recipients, recipientsError, recipientsAvailable, sourceYear, projectInfo, policyError } = data;
  const policy = policyProp ?? data.policy ?? undefined;

  // 政策評価の「検証可能性」から成果目標・実績の節へ飛ぶ。増えるたびに節が開いてスクロールする
  const [outcomeFocusTick, setOutcomeFocusTick] = useState(0);
  useEffect(() => { setOutcomeFocusTick(0); }, [item.pid, year]);

  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogRef, onClose);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sectionKey = `${item.pid}-${year}`;
  const nav = useDetailNav(scrollRef, NAV_ITEMS, `${sectionKey}-${initialSection ?? ''}`);
  // 事業が切り替わったら（前後移動）本文を先頭に戻す
  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }); }, [item.pid, year, initialSection]);

  // ダイアログは開いた後にクライアントで描くので初回から実際の幅で分岐する（false → true の切り替えで「みんなの意見」が作り直され、取得が二重になるのを防ぐ）
  const desktop = useMediaQuery(DESKTOP_QUERY, true);
  // 共有部品の文字サイズ。サイドパネル基準（11px）に対し、ダイアログでは +1、デスクトップでは +3
  const scaleFont = desktop ? (px: number) => px + 3 : (px: number) => px + 1;

  const orgChain = [item.ministry, item.bureau, item.division, item.section, item.office, item.team, item.unit].filter(Boolean);
  const metadata = (
    <>
      <div className="mt-1 flex items-center gap-1.5 flex-wrap text-[11px] lg:text-xs text-mirai-text-muted">
        <span className="tabular-nums bg-mirai-surface-light text-mirai-text-subtle px-1.5 py-0.5 rounded-md">PID {item.pid}</span>
        {orgChain.map((org, i) => (
          <span key={i}>
            <span className={i === 0 ? 'font-medium' : ''}>{org}</span>
            {i < orgChain.length - 1 && <span className="text-mirai-text-placeholder mx-0.5">›</span>}
          </span>
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs lg:text-sm">
        {/* 予算・執行はデスクトップではすぐ下の「予算・執行」に出るので、狭い画面だけ見出しにも出す */}
        <span className="lg:hidden"><span className="text-mirai-text-muted">{recipientsAvailable ? '予算' : '要求額'} </span><span className="font-bold tabular-nums text-mirai-text">{formatScoreBudget(item)}</span></span>
        <span className="lg:hidden"><span className="text-mirai-text-muted">執行 </span><span className="font-bold tabular-nums text-mirai-text">{recipientsAvailable ? formatScoreExecution(item) : '未収録'}</span></span>
        <Link href={unifiedProjectUrl(item.pid, sourceYear)} className="text-primary-accent hover:underline">
          サンキー図で見る{!recipientsAvailable && `（${fiscalYearLabel(sourceYear)}）`} ↗
        </Link>
        <Link prefetch={false} href={projectVendorsUrl(item.pid, sourceYear)} className="text-primary-accent hover:underline">
          事業者別で見る{!recipientsAvailable && `（${fiscalYearLabel(sourceYear)}）`} ↗
        </Link>
        <Link href={rsViewUrl(`/subcontracts/${item.pid}`, sourceYear)} className="text-primary-accent hover:underline">
          委託構造の図で見る{!recipientsAvailable && `（${fiscalYearLabel(sourceYear)}）`} ↗
        </Link>
        {/* 事業内容の節は AI 評価・予算の下で遠いので、何をする事業かを見出しで1行だけ示す。狭い画面は折り返して全幅 */}
        {oneLiner && (
          <span className="flex min-w-0 basis-full items-baseline gap-1.5 lg:basis-0 lg:flex-1" data-testid="project-one-liner"
            title={`${oneLiner}\n（AIが事業の目的・概要から作った要約です。正確な内容は「事業内容」を確認してください）`}>
            <span className="shrink-0 rounded bg-mirai-surface-light px-1 text-[10px] lg:text-[11px] text-mirai-text-muted">AI要約</span>
            <span className="min-w-0 line-clamp-2 lg:line-clamp-1 text-mirai-text-subtle">{oneLiner}</span>
          </span>
        )}
      </div>
    </>
  );

  // みんなの意見。Supabase 未配布環境では ProjectComments が何も描かない（枠ごと empty:hidden で消え、目次からも外れる）
  const comments = (
    <div id={SECTION.comments} className="scroll-mt-14 lg:scroll-mt-0 empty:hidden">
      {recipientsAvailable ? (
        <ProjectComments
          bare
          listClassName="lg:max-h-[calc(36dvh-3.5rem)] lg:overflow-y-auto"
          headingPx={SECTION_HEADING_PX}
          scaleFont={scaleFont}
          context={{
            pid: item.pid,
            year,
            projectName: item.name,
            ministry: item.ministry,
            detail: projectInfo ?? undefined,
            budget: reportedAmount(item, 'budgetAmount'),
            execution: reportedAmount(item, 'execAmount'),
          }}
        />
      ) : <p className="m-0 text-xs lg:text-sm text-mirai-text-muted">{fiscalYear(year)}年度は予算要求の表示です。この年度の意見投稿・一覧はまだ対応していません。</p>}
    </div>
  );

  // 後から読み込む節の高さに依存しないよう、スクロール位置ではなく本文の順番を変える。
  // 目次も useDetailNav が本文と同じ順に並べる。
  const moneyFirst = initialSection === SECTION.money;
  const recipientsFirst = initialSection === SECTION.recipients;
  const money = (
    <MoneySection id={SECTION.money} item={item} policy={policy} recipientsAvailable={recipientsAvailable}
      year={year} sourceYear={sourceYear} scaleFont={scaleFont} className={moneyFirst ? 'lg:border-r' : 'lg:border-l'} />
  );
  const recipientSection = (
    <RecipientsSection key={`rc-${sectionKey}`} id={SECTION.recipients} item={item} recipients={recipients}
      openList={recipientsFirst}
      recipientsError={recipientsError} recipientsAvailable={recipientsAvailable} year={year} sourceYear={sourceYear} />
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={`${item.name} の詳細`}
        className="bg-card rounded-3xl border border-mirai-border shadow-soft w-full min-w-0 max-w-8xl mx-4 max-h-[92dvh] flex flex-col"
        onClick={e => e.stopPropagation()}
      >
        {/* 見出し: 事業名・年度・共有・所管・要点の金額・他の図への移動 */}
        <header className="px-3 py-3 min-[360px]:px-6 lg:px-8 lg:py-4 border-b border-mirai-border flex items-start justify-between gap-2 min-[360px]:gap-3 shrink-0 bg-mirai-surface-gray rounded-t-3xl">
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-[360px]:gap-x-3">
              <h1 className="m-0 text-sm lg:text-xl font-bold text-mirai-text leading-snug">{item.name}</h1>
              <ProjectDetailShare pid={item.pid} year={year} section={initialSection} />
              <span className="text-xs lg:text-sm text-mirai-text-muted">{fiscalYearLabel(year)}</span>
              {navigation}
            </div>
            {initialSection && !desktop ? (
              <details className="mt-1 max-h-[32dvh] overflow-y-auto">
                <summary className="cursor-pointer text-xs font-medium leading-6 text-primary-accent">所管・金額・関連リンク</summary>
                {metadata}
              </details>
            ) : metadata}
          </div>
          {/* 見出しとボタンの説明は枠で切らず、展開した意見一覧だけをスクロールさせる。 */}
          {desktop && (
            <aside aria-label="みんなの意見" className="w-[26rem] shrink-0 rounded-2xl border border-mirai-border bg-card px-4 py-3 [&:has(>div:empty)]:hidden">
              {comments}
            </aside>
          )}
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="閉じる（Esc）" title="閉じる（Esc）" className="shrink-0 text-mirai-text-muted hover:bg-mirai-surface-light hover:text-mirai-text">
            <X className="size-4" />
          </Button>
        </header>

        {/* ここから下はモーダル内で唯一のスクロール領域（節ごとの個別スクロールは持たない） */}
        <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto">
          {!recipientsAvailable && (
            <p className="m-0 border-b border-border bg-mirai-surface px-6 py-3 text-xs lg:text-sm text-mirai-text-muted">
              {fiscalYear(year)}年度は予算要求の表示です。以下の事業概要・評価は{rsSheetLabel(sourceYear)}（{fiscalYearLabel(sourceYear)}）を参照しています。{fiscalYear(year)}年度の支出先・執行実績は未収録です。
            </p>
          )}
          {!desktop && <DetailNav nav={nav} variant="bar" />}

          <div className="lg:flex lg:items-stretch">
            {desktop && <div className="w-44 shrink-0 border-r border-mirai-border"><DetailNav nav={nav} variant="side" /></div>}

            <div className="min-w-0 lg:flex-1">
              {recipientsFirst && recipientSection}
              {/* デスクトップは AI 評価と「予算・執行」（数字・推移・予算内訳・概算要求）を横に並べ、点数と金額を一緒に読めるようにする。狭い画面の予算・執行は事業内容の後 */}
              <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                {moneyFirst && money}
                <AiEvaluationSection key={`ai-${sectionKey}`} id={SECTION.ai} item={item} policy={policy} policyError={policyError}
                  policyExpected={recipientsAvailable} sourceYear={sourceYear} onShowOutcomes={() => setOutcomeFocusTick(t => t + 1)} />
                {desktop && !moneyFirst && money}
              </div>

              <DetailSection id={SECTION.about} title="事業内容">
                {projectInfo === undefined && (
                  <p className="m-0 flex items-center gap-2 text-xs lg:text-sm text-mirai-text-muted">
                    <Loader2 className="size-3 animate-spin" aria-hidden="true" />事業内容を読み込み中...
                  </p>
                )}
                {projectInfo === null && <p className="m-0 text-xs lg:text-sm text-mirai-text-muted">事業内容データなし</p>}
                {projectInfo && <ProjectDescription detail={projectInfo} sheetYear={year} size={desktop ? 'large' : 'default'} />}
              </DetailSection>

              {!desktop && <div className="border-b border-mirai-border px-6 py-4 [&:has(>div:empty)]:hidden">{comments}</div>}

              {!desktop && !moneyFirst && money}

              {/* 成果目標・実績（RS 3-1）。見出しは部品側が持つ。記載が無い事業は部品が null を返し、枠ごと消える */}
              <div id={SECTION.outcomes} className="scroll-mt-14 lg:scroll-mt-0 border-b border-mirai-border px-6 py-2 lg:px-8 lg:py-4 [&:not(:has(*))]:hidden">
                <ProjectOutcomeIndicators key={`${item.pid}-${sourceYear}`} pid={item.pid} year={sourceYear} scaleFont={scaleFont} defaultOpen
                  id="score-outcome-indicators" focusTick={outcomeFocusTick} padding="py-1" headingPx={SECTION_HEADING_PX} />
              </div>

              {/* 政府・検査機関による調査（財務省 予算執行調査・会計検査院 決算検査報告）と関連ページ。どれも無ければ節ごと消える */}
              <DetailSection id={SECTION.external} title="外部の調査・関連ページ">
                <ProjectBudgetExecutionAudit pid={Number(item.pid)} scaleFont={desktop ? scaleFont : px => px} padding="py-1.5" />
                <ProjectAuditReport pid={Number(item.pid)} scaleFont={desktop ? scaleFont : px => px} padding="py-1.5" />
                <ProjectRelatedPages pid={Number(item.pid)} scaleFont={scaleFont} padding="py-1.5" />
              </DetailSection>

              {/* 支出先の表は長いので、指定がない限り最後に置く */}
              {!recipientsFirst && recipientSection}
            </div>

          </div>
        </div>
      </div>
    </div>
  );
}
