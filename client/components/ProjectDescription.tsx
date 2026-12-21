import type { ProjectDetail } from '@/types/project-details';
import type { ProjectRsPolicy } from '@/types/rs-policies';
import { policyDisplayName } from '@/app/lib/rs-policy';
import { DURATION_HELP, endDescription, hasBothEndEntries, periodReferenceYear, yearsRunning } from '@/app/lib/project-period';
import { isRequestYearKey } from '@/app/lib/rs-fiscal-year';

/** RS本文の節区切りを改行にする。URL・日付・分数に含まれるスラッシュは保つ。 */
export function formatProjectText(text: string): string {
  return text.split(/(https?:\/\/\S+)/g)
    .map((part, index) => index % 2 === 1 ? part : part.replace(/(?<![0-9])\/(?![0-9])/g, '\n'))
    .join('');
}

/** サイドパネルと詳細ダイアログで共通の事業説明。 */
export function ProjectDescription({ detail, showSourceLink = true, sheetYear, size = 'default' }: {
  detail: ProjectDetail;
  showSourceLink?: boolean;
  /** RSシート年度か要求年度キー。渡すと継続年数を出す */
  sheetYear?: string | number;
  /** `large` は評価一覧の詳細ダイアログ（デスクトップ）向け。本文 14px・補足 12px に広げる */
  size?: 'default' | 'large';
}) {
  const years = yearsRunning(detail, sheetYear);
  const reference = periodReferenceYear(sheetYear);
  const future = reference != null && detail.startYear != null && detail.startYear > reference;
  const both = hasBothEndEntries(detail);
  const large = size === 'large';
  return <div className={large ? 'space-y-4 text-sm' : 'space-y-3 text-xs'}>
    {/* 区分・期間などの補足と政策体系は、本文より目立たない同じ小さな文字でまとめる */}
    <div className={`space-y-0.5 leading-relaxed text-mirai-text-muted ${large ? 'text-xs' : 'text-[10px]'}`}>
    <div className="flex flex-wrap gap-x-3">
      {detail.category && <span>区分: {detail.category}</span>}
      {(detail.startYear || detail.startYearUnknown) && <span>{future ? '開始予定' : '開始'} {detail.startYear ? `${detail.startYear}年度` : '不明'}</span>}
      {years !== null && <span title={DURATION_HELP} className="font-bold text-mirai-text-secondary">継続年数 {years}年（{reference}{sheetYear != null && isRequestYearKey(sheetYear) ? '年度要求' : '年版シート'}時点）</span>}
      <span className={both ? 'text-xs font-medium text-mirai-text-secondary' : undefined}>
        {endDescription(detail)}{both && reference != null && years === null && !future && '。継続年数は確定できません。'}
      </span>
      {detail.implementationMethods?.length > 0 && <span>実施方法: {detail.implementationMethods.join('・')}</span>}
      {showSourceLink && detail.url && /^https?:\/\//.test(detail.url) && <a href={detail.url} target="_blank" rel="noopener noreferrer" className="text-primary underline-offset-4 hover:underline hover:text-primary-accent">事業概要URL ↗</a>}
    </div>
    {detail.rsPolicies && detail.rsPolicies.length > 0 && <ProjectRsPolicies policies={detail.rsPolicies} />}
    </div>
    <TextBlock label="目的" text={detail.purpose} />
    <TextBlock label="現状・課題" text={detail.currentIssues} />
    <TextBlock label="概要" text={detail.overview} />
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
  const item = (p: ProjectRsPolicy) => <li key={p.policyId}>
    {[...p.path.slice(0, -1).map(n => policyDisplayName(n)), policyDisplayName(p.path.at(-1) ?? '', p.unaffiliated)].join(' › ')}
    {p.url && /^https?:\/\//.test(p.url) && <a href={p.url} target="_blank" rel="noopener noreferrer" title="府省が記入した政策評価のページ"
      className="ml-1 whitespace-nowrap text-primary underline-offset-4 hover:underline hover:text-primary-accent">政策評価 ↗</a>}
  </li>;
  const rest = policies.slice(RS_POLICY_VISIBLE);
  return <div className="flex items-baseline gap-1">
    <span className="shrink-0" title="各府省がレビューシートで選んだ、この事業の属する施策">政策体系{policies.length > 1 ? `（${policies.length}施策）` : ''}:</span>
    <div className="min-w-0">
      <ul className="m-0 list-none p-0">{policies.slice(0, RS_POLICY_VISIBLE).map(item)}</ul>
      {rest.length > 0 && <details className="mt-0.5">
        <summary className="cursor-pointer">ほか {rest.length}施策</summary>
        <ul className="m-0 list-none p-0">{rest.map(item)}</ul>
      </details>}
    </div>
  </div>;
}
