'use client';

/**
 * サイドパネルの政策評価ブロック。/sankey-svg と /subcontracts/[projectId] で共用する。
 *
 * データの取り方はページごとに違う（サンキーは全件サマリを既に持っている、
 * 再委託ビューは1事業だけ引く）ため、このコンポーネントは表示に専念し、
 * 呼び出し側が `view` を組み立てて渡す。
 *
 * 色はチームみらいデザインシステムのトークン（Tailwind クラス）で当てる。
 * フォントサイズだけは呼び出し側のフォントスケール（labelPx / metaPx）に従うため inline のまま。
 */

import { rsViewUrl } from '@/app/lib/rs-fiscal-year';
import type { OutcomeReview } from '@/app/lib/policy-evaluation';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { scoreColor } from '@/client/components/quality/score-format';
import { TONE_CLS, ACTION_CLS, AI_EVALUATION_NATURE, AI_EVALUATION_TITLE } from '@/client/components/quality/score-meta';

/** 表示に必要な最小セット。呼び出し側がサマリ or 単体評価から組み立てる */
export interface PolicyEvaluationView {
  /** 総合点（0-100） */
  overall: number | null;
  /** 成果設計・検証可能性・執行透明性。渡すと 5 軸すべてを並べる（幅のあるパネル向け）。省略時は総合・費用対内容・代替困難性の 3 つ */
  designClarity?: number | null;
  evidence?: number | null;
  transparency?: number | null;
  /** 費用対内容（0-100） */
  proportionality: number | null;
  scoredFindingWithheld?: boolean;
  outcomeReview?: OutcomeReview;
  /** 代替困難性（0-100。データ上の名前は necessity） */
  necessity: number | null;
  /** 推奨判断の表示名。未判定は null */
  recommendation: string | null;
  /** 改善アクションの表示名。無しは null */
  improvementAction: string | null;
  /** 政策類型の表示名。未分類は null */
  categoryLabel: string | null;
}

/** /quality の推奨バッジ（TONE_CLS）と同じ配色。判断の強さで色を変える */
function recommendationCls(rec: string): string {
  if (rec === '継続') return TONE_CLS.green;
  if (rec === '要改善') return TONE_CLS.blue;
  if (rec === '再設計' || rec === '見直し候補') return TONE_CLS.red;
  return TONE_CLS.amber;
}

export function PolicyEvaluationBlock({
  view,
  pid,
  year,
  error,
  labelPx,
  metaPx,
  onOpenDetail,
  detailLoading = false,
  unavailable,
}: {
  /** null = スコアなし（何も描かない）。undefined = 取得中 */
  view: PolicyEvaluationView | null | undefined;
  pid: string | number;
  /** 「一覧で見る →」に付ける年度。付けないと /quality が既定年度で開く */
  year: string | number;
  /** 取得に失敗したときのメッセージ。表示だけ落として本体の動作は妨げない */
  error?: string | null;
  labelPx: number;
  metaPx: number;
  /** スコア詳細ダイアログを開く。省略時は「詳細」を出さない */
  onOpenDetail?: () => void;
  detailLoading?: boolean;
  /** 評価がまだ無い事業に、点数の代わりに出す文言（例: RS 公開 API の新規事業）。view が null のときだけ使う */
  unavailable?: string;
}) {
  if (!view && unavailable) {
    return (
      <div className="shrink-0 border-b border-border px-3.5 py-2">
        <span className="font-bold text-mirai-text-subtle" style={{ fontSize: labelPx }}>政策評価</span>
        <p className="mt-1 text-mirai-text-muted" style={{ fontSize: metaPx }}>{unavailable}</p>
      </div>
    );
  }
  if (error) {
    return (
      <div className="shrink-0 border-b border-border px-3.5 py-[7px]">
        <span className="font-bold text-mirai-text-subtle" style={{ fontSize: labelPx }}>政策評価</span>
        <span className="ml-2 text-destructive" style={{ fontSize: metaPx }}>
          読み込めませんでした（{error}）
        </span>
      </div>
    );
  }
  if (!view) return null;   // 取得中・スコアなしはブロックごと出さない（パネルのちらつき防止）

  // 既定は、総合点への寄与が最も大きく所管庁の作文が支配しにくい2軸（費用対内容・代替困難性）＋総合点。
  // 残り3軸（成果設計・検証可能性・執行透明性）は呼び出し側が渡したときだけ並べる（統合ビューの広いパネル）。
  const full = view.designClarity !== undefined || view.evidence !== undefined || view.transparency !== undefined;
  const cells: Array<[string, number | null]> = full
    ? [
        ['総合点', view.overall], ['成果設計', view.designClarity ?? null], ['検証可能性', view.evidence ?? null],
        ['執行透明性', view.transparency ?? null], ['費用対内容', view.proportionality], ['代替困難性', view.necessity],
      ]
    : [['総合点', view.overall], ['費用対内容', view.proportionality], ['代替困難性', view.necessity]];

  return (
    <div className="shrink-0 border-b border-border px-3.5 py-2">
      {/* 見出し行は「政策評価」とリンクだけにし、分野・推奨・改善アクションのバッジは次の行に置く。
          同じ行に並べると、狭いサイドパネルでリンクだけが折り返して位置がずれていた */}
      <div className="mb-1 flex items-center gap-x-1.5">
        {/* 「暫定」は全事業に共通なので本文には出さず、見出しのツールチップで断る */}
        <span className="cursor-help font-bold text-mirai-text-subtle" style={{ fontSize: labelPx }}
          title={`${AI_EVALUATION_TITLE}。${AI_EVALUATION_NATURE}スクリーニングの目安で、結論ではありません。`}>政策評価</span>
        <span className="ml-auto flex shrink-0 items-center gap-2">
          {onOpenDetail && (
            <Button
              variant="link"
              onClick={onOpenDetail}
              disabled={detailLoading}
              title="スコアの詳細（判定理由・支出先一覧）を開く"
              className={cn('shrink-0 font-normal no-underline hover:underline hover:text-primary-accent', detailLoading && 'cursor-wait')}
              style={{ fontSize: metaPx }}
            >{detailLoading ? '読込中…' : '詳細'}</Button>
          )}
          <a
            href={rsViewUrl(`/quality?pid=${pid}`, year)}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 text-primary underline-offset-4 hover:underline hover:text-primary-accent"
            style={{ fontSize: metaPx }}
          >一覧で見る →</a>
        </span>
      </div>
      {(view.categoryLabel || view.recommendation || view.improvementAction) && (
      <div className="mb-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1">
        {view.categoryLabel && (
          <span
            className="whitespace-nowrap rounded-full bg-mirai-surface-light px-1.5 py-px text-mirai-text-subtle"
            style={{ fontSize: metaPx }}
          >
            {view.categoryLabel}
          </span>
        )}
        {view.recommendation && (
          <span
            className={cn('whitespace-nowrap rounded-full px-1.5 py-px font-bold', recommendationCls(view.recommendation))}
            style={{ fontSize: metaPx }}
          >
            {view.recommendation}
          </span>
        )}
        {view.improvementAction && (
          <span
            className={cn('whitespace-nowrap rounded-full px-1.5 py-px font-bold', ACTION_CLS)}
            style={{ fontSize: metaPx }}
          >
            {view.improvementAction}
          </span>
        )}
      </div>
      )}
      {view.outcomeReview && (
        <p className="mb-1.5 text-xs text-status-warn">成果指標の修正前の点数・推奨です。再確認が必要です。</p>
      )}
      {view.scoredFindingWithheld && (
        <p className="mb-1.5 text-xs text-status-warn">費用対内容の所見は保留中です。点数は総合点に含まれます。</p>
      )}
      <div className={cn('flex items-end', full ? 'flex-wrap gap-y-2 gap-x-3' : 'gap-3')}>
        {cells.map(([label, value]) => (
          <div key={label} className="text-center">
            <div
              className={cn('tabular-nums font-bold leading-none', scoreColor(value))}
              style={{ fontSize: labelPx + 3 }}
            >
              {value ?? '—'}
            </div>
            <div className="mt-0.5 text-mirai-text-muted" style={{ fontSize: Math.max(9, metaPx - 1) }}>{label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
