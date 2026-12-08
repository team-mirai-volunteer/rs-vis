import type { ProjectDetail } from '@/types/project-details';
import type { ProjectRsPolicy } from '@/types/rs-policies';
import { policyDisplayName } from '@/app/lib/rs-policy';

/** RS本文の節区切りを改行にする。URL・日付・分数に含まれるスラッシュは保つ。 */
export function formatProjectText(text: string): string {
  return text.split(/(https?:\/\/\S+)/g)
    .map((part, index) => index % 2 === 1 ? part : part.replace(/(?<![0-9])\/(?![0-9])/g, '\n'))
    .join('');
}

/** 継続年数（対象年度 − 開始年度 ＋ 1）。評価一覧の「継続年数」と同じ定義で、対象年度はRSシート年度。 */
export function yearsRunning(startYear: number | null, sheetYear: string | number | undefined): number | null {
  const target = Number(sheetYear);
  return startYear && Number.isInteger(target) && target > 0 ? Math.max(1, target - startYear + 1) : null;
}

/** サイドパネルと詳細ダイアログで共通の事業説明。 */
export function ProjectDescription({ detail, showSourceLink = true, sheetYear, size = 'default' }: {
  detail: ProjectDetail;
  showSourceLink?: boolean;
  /** RSシート年度。渡すと継続年数を出す */
  sheetYear?: string | number;
  /** `large` は評価一覧の詳細ダイアログ（デスクトップ）向け。本文 14px・補足 12px に広げる */
  size?: 'default' | 'large';
}) {
  const years = yearsRunning(detail.startYear, sheetYear);
  const large = size === 'large';
  return <div className={large ? 'space-y-4 text-sm' : 'space-y-3 text-xs'}>
    {/* 区分・期間などの補足と政策体系は、本文より目立たない同じ小さな文字でまとめる */}
    <div className={`space-y-1 text-mirai-text-muted ${large ? 'text-xs' : 'text-[10px]'}`}>
    <div className="flex flex-wrap gap-x-3 gap-y-1">
      {detail.category && <span>区分: {detail.category}</span>}
      {(detail.startYear || detail.startYearUnknown) && <span>開始: {detail.startYear ? `${detail.startYear}年度` : '不明'}</span>}
      {years !== null && <span title={`${sheetYear}年版シートの年度 − 開始年度 ＋ 1（評価一覧の継続年数と同じ）。実績の年度（${Number(sheetYear) - 1}年度）ではなく、シートの年度で数えています`} className="font-bold text-mirai-text-secondary">継続年数: {years}年（{sheetYear}年版シート時点）</span>}
      <span>終了: {detail.noEndDate ? '予定なし' : detail.endYear ? `${detail.endYear}年度` : '-'}</span>
      {detail.implementationMethods?.length > 0 && <span>実施方法: {detail.implementationMethods.join('・')}</span>}
      {showSourceLink && detail.url && /^https?:\/\//.test(detail.url) && <a href={detail.url} target="_blank" rel="noopener noreferrer" className="text-primary underline-offset-4 hover:underline hover:text-primary-accent">事業概要URL ↗</a>}
    </div>
    {detail.rsPolicies && detail.rsPolicies.length > 0 && <ProjectRsPolicies policies={detail.rsPolicies} />}
    </div>
    {/* large（詳細ダイアログのデスクトップ）は 1 行が長くなりすぎないよう、目的・現状課題｜概要 の 2 列にする */}
    <div className={large && detail.overview && (detail.purpose || detail.currentIssues) ? 'grid gap-x-10 gap-y-4 lg:grid-cols-2' : 'space-y-3'}>
      {(detail.purpose || detail.currentIssues) && <div className={large ? 'space-y-4' : 'space-y-3'}>
        <TextBlock label="目的" text={detail.purpose} />
        <TextBlock label="現状・課題" text={detail.currentIssues} />
      </div>}
      <TextBlock label="概要" text={detail.overview} />
    </div>
  </div>;
}

/** 行頭が「・」「○」などの短い行は、本文の中の小見出し（概要の事業名など）として少し濃く出す */
const ITEM_HEAD = /^\s*[・●○■◆◇□▶◎]/;

function TextBlock({ label, text }: { label: string; text: string | null | undefined }) {
  if (!text) return null;
  const lines = formatProjectText(text).split('\n');
  return <div>
    <div className="mb-1 font-bold text-mirai-text-secondary">{label}</div>
    <div className="break-words leading-relaxed text-mirai-text-subtle">
      {lines.map((line, i) => {
        const head = ITEM_HEAD.test(line) && line.length <= 80;
        return <p key={i} className={`m-0 whitespace-pre-wrap ${head ? `font-medium text-mirai-text-secondary${i > 0 ? ' mt-2' : ''}` : ''}`}>{line || ' '}</p>;
      })}
    </div>
  </div>;
}

/** 施策が多い事業（最大22）は先頭だけ出して残りを畳む */
const RS_POLICY_VISIBLE = 3;

/** 事業が属する施策（府省 › 政策 › 施策）。府省の政策評価ページへのリンクを添える。区分などの補足と同じ目立たない書き方 */
function ProjectRsPolicies({ policies }: { policies: ProjectRsPolicy[] }) {
  const item = (p: ProjectRsPolicy) => <li key={p.policyId} className="leading-relaxed">
    {[...p.path.slice(0, -1).map(n => policyDisplayName(n)), policyDisplayName(p.path.at(-1) ?? '', p.unaffiliated)].join(' › ')}
    {p.url && /^https?:\/\//.test(p.url) && <a href={p.url} target="_blank" rel="noopener noreferrer" title="府省が記入した政策評価のページ"
      className="ml-1 whitespace-nowrap text-primary underline-offset-4 hover:underline hover:text-primary-accent">政策評価 ↗</a>}
  </li>;
  const rest = policies.slice(RS_POLICY_VISIBLE);
  return <div className="flex gap-1">
    <span className="shrink-0" title="各府省がレビューシートで選んだ、この事業の属する施策">政策体系{policies.length > 1 ? `（${policies.length}施策）` : ''}:</span>
    <div className="min-w-0">
      <ul className="m-0 list-none space-y-0.5 p-0">{policies.slice(0, RS_POLICY_VISIBLE).map(item)}</ul>
      {rest.length > 0 && <details className="mt-0.5">
        <summary className="cursor-pointer">ほか {rest.length}施策</summary>
        <ul className="m-0 mt-0.5 list-none space-y-0.5 p-0">{rest.map(item)}</ul>
      </details>}
    </div>
  </div>;
}
