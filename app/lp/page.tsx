import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import {
  ArrowRight,
  ArrowUpRight,
  ChartScatter,
  ChevronDown,
  ClipboardCheck,
  Gavel,
  Landmark,
  MessageSquareText,
  Network,
  PiggyBank,
  ReceiptJapaneseYen,
  Scale,
  Search,
  ShieldAlert,
  Baby,
  FlaskConical,
  Target,
  Timer,
  Zap,
  TrendingUp,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { AppHeader } from '@/components/navigation/AppHeader';
import { LegalLinks } from '@/components/legal/LegalLinks';
import { PRIMARY_PAGES, PRODUCT_NAME, SECONDARY_PAGES } from '@/components/navigation/pages';

/** LP で紹介する見方。主なビューと補助ビューの両方（財務省予算書の補助ページは除く） */
const VIEW_PAGES = [...PRIMARY_PAGES, ...SECONDARY_PAGES];
import { SITE_URL } from '@/app/lib/site-url';
import { DATA_SOURCES } from '@/app/lib/data-sources';
import { REQUEST_TERMS_PATH } from '@/app/lib/budget-request-sources';
import { AI_EVALUATION_NATURE } from '@/app/lib/ai-evaluation-disclosure';
import { Badge } from '@/components/ui/badge';
import { PolicyCases } from '@/components/lp/PolicyCases';
import { MobileCta } from '@/components/lp/MobileCta';
import { FigureBasis } from '@/components/lp/FigureBasis';
import { AnchorLink } from '@/components/lp/AnchorLink';
import { HashOpener } from '@/components/lp/HashOpener';
import { SUMMARY_LINK, TEXT_LINK } from '@/components/lp/styles';
import { Button } from '@/components/ui/button';
import { DIET_PRINCIPLES, DIET_QUESTIONS, DIET_SETS, HERO_STATS, INSIGHTS, type Insight } from './insights';

const TITLE = '国の予算は、ここまで見える。';
const DESCRIPTION =
  '行政事業レビューシートなどの公開データから、入札・基金・予算の執行などについて分かったことと、まだ分からないことを、原資料まで追える形でまとめました。国会質問への使い方も。';

export const metadata: Metadata = {
  title: `${TITLE}｜${PRODUCT_NAME}`,
  description: DESCRIPTION,
  alternates: { canonical: new URL('/lp', SITE_URL).href },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: new URL('/lp', SITE_URL).href,
    siteName: PRODUCT_NAME,
    locale: 'ja_JP',
    type: 'website',
    images: [{ url: new URL('/og/home.png', SITE_URL).href, width: 1200, height: 630, alt: `${TITLE} — チームみらい ${PRODUCT_NAME}` }],
  },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: [new URL('/og/home.png', SITE_URL).href] },
  // 本番では検索エンジンに載せ、dev のプレビュー・ローカルでは載せない。
  // サイト内からはリンクせず、URL を直接配る
  robots: process.env.VERCEL_ENV === 'production' ? { index: true, follow: true } : { index: false, follow: false },
};

/** 集計日とデータの版。数字を更新したら insights.ts と一緒に変える */
const DATA_ASOF = '2026-10-08';
const DATA_VERSIONS = '2025年版レビューシート（2024年度実績）・2026年版基金シート（2025年度末残高）・RS公開API 2024〜2026年版の契約方式・財務省 租税特別措置の適用実態（2024年度）';

/** 示唆カードの先頭アイコン。未登録は Workflow にフォールバック */
const INSIGHT_ICONS: Partial<Record<Insight['id'], LucideIcon>> = {
  'single-bid': Gavel,
  funds: PiggyBank,
  'low-execution': Timer,
  opaque: ShieldAlert,
  subcontract: Network,
  audit: ClipboardCheck,
  'defense-growth': TrendingUp,
  outcomes: Target,
  childcare: Baby,
  research: FlaskConical,
  energy: Zap,
};

/** 主要ビューのアイコン（トップページと同じ対応） */
const PAGE_ICONS: Partial<Record<string, LucideIcon>> = {
  '/budget-sankey': Workflow,
  '/project-bubble': ChartScatter,
  '/quality': ClipboardCheck,
  '/subcontracts': Network,
  '/funds': PiggyBank,
  '/tax-expenditures': ReceiptJapaneseYen,
  '/tax-burden': Scale,
  '/fiscal-space': Landmark,
};

/** セクションの正式名（ラベル）。フッターの「このページの構成」とラベルで同じ文言を使う */
const SECTIONS = [
  { id: 'insights', label: '分かったこと' },
  { id: 'howto', label: '使い方' },
  { id: 'policy-cases', label: '政策の選択肢' },
  { id: 'questions', label: '国会質問の試案' },
  { id: 'views', label: 'ビュー一覧' },
  { id: 'data', label: 'データについて' },
] as const;

/** Hero に載せるサンキー図の実画面（所管 → 事業 → 支出先、2024年度決算）。public/lp/sankey-preview.jpg */
const PREVIEW_HREF = '/budget-sankey?year=2024&b=settlement&cols=mi%2Cpr%2Cre&ld=all&fnrs=0';

/**
 * LP（ランディングページ）。価値の説明と実画面 → 分かったこと3件（残りは展開）→ 使い方 → 政策の選択肢 → 国会質問の試案 → ビュー一覧 → データについて → 最後の CTA、の順。
 * 作法は .claude/skills/lp-production（ラベル→h2→サブ→ブロック→開閉、文字リンク1種・開閉1種、スマホは下部固定 CTA）。
 * ツール本体は各ビューに任せる。数字と文言は insights.ts と policy-cases.ts に集約。
 */
export default function LandingPage() {
  const featured = INSIGHTS.filter(i => i.featured);
  const rest = INSIGHTS.filter(i => !i.featured);
  // 台本つきを先に、残りをその後に（配列の相対順は保つ）
  // 質疑1回分の束（DIET_SETS）に入る問を先に見せ、残りは「ほかの問を見る」の中に畳む（スマホの縦の長さを抑える）
  const inSets = new Set(DIET_SETS.flatMap(set => set.themes as readonly string[]));
  const questions = [...DIET_QUESTIONS].sort((a, b) => Number(inSets.has(b.theme)) - Number(inSets.has(a.theme)) || Number(!!b.script) - Number(!!a.script));
  const scripted = questions.filter(q => q.script).length;
  const shownCount = questions.filter(q => inSets.has(q.theme)).length;

  return (
    <div className="flex min-h-screen flex-col bg-background text-mirai-text">
      {/* #insight-xxx / #q-N で開かれたら、畳んである部分を開いてそこへスクロールする */}
      <HashOpener />
      <AppHeader current="/" />

      <main className="flex-1">
        {/* Hero */}
        <section id="lp-hero" className="px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-6xl overflow-hidden rounded-3xl bg-mirai-gradient">
            <div className="p-6 sm:p-10 lg:p-14 lg:pb-8">
              <p className="mb-3 text-xs font-bold tracking-normal">チームみらい {PRODUCT_NAME}</p>
              <h1 className="max-w-3xl text-3xl/10 font-bold tracking-normal sm:text-4xl/[3rem]">{TITLE}</h1>
              <p className="mt-4 max-w-2xl text-[15px] leading-relaxed font-medium">
                省庁から事業へ、事業から支出先へ。国の予算がどこへ流れたかを、1本の図で追えます。
                5,794事業・延べ9.9万件の支出先記載・328基金・外部の検査結果まで、公開データをひとつながりにしました。
              </p>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-mirai-text-subtle">
                議員・政策秘書の質問づくり、記者・研究者の調査、気になる事業や企業を調べたい市民のために。
              </p>
              <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                <Button asChild size="lg">
                  <Link href={PREVIEW_HREF}>
                    予算の流れを見てみる <ArrowRight />
                  </Link>
                </Button>
                <Button asChild variant="outline" size="lg">
                  <Link href="/quality">
                    <Search /> 事業を調べる
                  </Link>
                </Button>
                <Button asChild variant="outline" size="lg">
                  <Link href="/vendors">
                    <Search /> 企業・事業者を調べる
                  </Link>
                </Button>
              </div>
            </div>

            {/* 実画面 */}
            <div className="px-4 pb-4 sm:px-8 sm:pb-8 lg:px-14 lg:pb-10">
              <Link href={PREVIEW_HREF} className="group block overflow-hidden rounded-2xl border border-black/10 bg-card shadow-xs">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-mirai-border px-4 py-2 text-xs font-bold">
                  <span className="text-mirai-text-muted">サンキー図（2024年度決算）</span>
                  <span className="flex items-center gap-1">
                    省庁 <ArrowRight className="size-3" aria-hidden="true" /> 事業 <ArrowRight className="size-3" aria-hidden="true" /> 支出先
                  </span>
                  <span className="ml-auto flex items-center gap-1 text-primary-accent">
                    クリックして開く <ArrowUpRight className="size-3.5" aria-hidden="true" />
                  </span>
                </div>
                <div className="relative aspect-[1200/470] w-full">
                  <Image
                    src="/lp/sankey-preview.jpg"
                    alt="サンキー図の画面。左に省庁、中央に事業、右に支出先が並び、金額の太さで流れが結ばれている"
                    fill
                    sizes="(min-width: 1152px) 1040px, 100vw"
                    className="object-cover object-left-top"
                    priority
                  />
                  <span className="pointer-events-none absolute left-2 top-2 rounded-full bg-card/90 px-2.5 py-0.5 text-xs font-bold shadow-xs sm:left-4 sm:top-3">① 省庁</span>
                  <span className="pointer-events-none absolute left-[41%] top-2 rounded-full bg-card/90 px-2.5 py-0.5 text-xs font-bold shadow-xs sm:top-3">② 事業</span>
                  <span className="pointer-events-none absolute right-2 top-2 rounded-full bg-card/90 px-2.5 py-0.5 text-xs font-bold shadow-xs sm:right-4 sm:top-3">③ 支出先</span>
                </div>
              </Link>
              <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {HERO_STATS.map(stat => (
                  <div key={stat.label} className="rounded-2xl border border-black/10 bg-card/70 px-4 py-3">
                    <dd>
                      <FigureBasis figure={`${stat.value}${stat.unit}`} note={stat.label} basis={stat.basis} asOf={DATA_ASOF}>
                        <span className="block font-lexend text-2xl font-medium tracking-normal text-mirai-text">
                          {stat.value}
                          <span className="ml-1 font-sans text-sm font-bold">{stat.unit}</span>
                        </span>
                      </FigureBasis>
                    </dd>
                    <dt className="mt-1 text-xs leading-relaxed text-mirai-text-subtle">{stat.label}</dt>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </section>

        {/* Insights */}
        <section id="insights" aria-labelledby="insights-heading" className="px-4 py-10 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-6xl space-y-6">
            <div className="max-w-2xl">
              <p className="text-sm font-bold text-primary-accent">{SECTIONS[0].label}</p>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                <h2 id="insights-heading" className="text-2xl/8 font-bold tracking-normal">公開データをつなぐと、見えてきたこと</h2>
                <AnchorLink id="insights" label="分かったこと" />
              </div>
              <p className="mt-2 text-[15px] leading-relaxed text-mirai-text-subtle">
                各府省が自ら公表した数字の集計です（集計日 {DATA_ASOF}）。数字は結論ではなく、問いを立てる材料です。まず代表的な{featured.length}件、続けて残りの{rest.length}件。
              </p>
            </div>

            <ol className="grid gap-4 lg:grid-cols-3">
              {featured.map(insight => (
                <li key={insight.id}>
                  <InsightCard insight={insight} />
                </li>
              ))}
            </ol>

            {/* #insight-xxx で開くと Chrome が水和前にこの details を開くので、open の不一致警告を抑える */}
            <details className="group" suppressHydrationWarning>
              <summary className="inline-flex h-10 cursor-pointer list-none items-center gap-2 rounded-full border border-black bg-white px-6 text-sm font-bold shadow-xs hover:bg-mirai-surface [&::-webkit-details-marker]:hidden">
                残りの{rest.length}件を見る
                <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden="true" />
              </summary>
              <ol className="mt-4 grid gap-4 lg:grid-cols-2" start={featured.length + 1}>
                {rest.map(insight => (
                  <li key={insight.id}>
                    <InsightCard insight={insight} />
                  </li>
                ))}
              </ol>
            </details>
          </div>
        </section>

        {/* How to use */}
        <section id="howto" aria-labelledby="howto-heading" className="px-4 py-10 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-6xl rounded-3xl border border-mirai-border bg-card p-6 sm:p-10">
            <div className="max-w-2xl">
              <p className="text-sm font-bold text-primary-accent">{SECTIONS[1].label}</p>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                <h2 id="howto-heading" className="text-2xl/8 font-bold tracking-normal">3ステップで、根拠つきの問いにする</h2>
                <AnchorLink id="howto" label="使い方" />
              </div>
              <p className="mt-2 text-[15px] leading-relaxed text-mirai-text-subtle">
                公開データの集計条件と元資料を確かめ、質問や記事の根拠として示すときは、画面の共有URLを添えてください。
              </p>
            </div>

            <ol className="mt-6 grid gap-4 md:grid-cols-3">
              {STEPS.map((step, index) => (
                <li key={step.title} className="flex gap-3 rounded-2xl bg-mirai-surface-teal p-5">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-card text-primary-accent">
                    <step.icon className="size-5" aria-hidden="true" />
                  </span>
                  <div>
                    <p className="text-xs font-bold text-primary-accent">STEP {index + 1}</p>
                    <h3 className="mt-0.5 text-base font-bold">{step.title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-mirai-text-subtle">{step.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <PolicyCases />

        {/* Diet questions */}
        <section id="questions" aria-labelledby="questions-heading" className="px-4 py-10 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-6xl">
            {/* 説明と試案の注記が続くので、他の節（672px）より少し広く取る */}
            <div className="max-w-[784px]">
              <p className="text-sm font-bold text-primary-accent">{SECTIONS[3].label}</p>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                <h2 id="questions-heading" className="text-2xl/8 font-bold tracking-normal">国会質問の設計（台本つき{scripted}本＋{questions.length - scripted}本）</h2>
                <AnchorLink id="questions" label="国会質問の試案" />
              </div>
              <p className="mt-2 text-[15px] leading-relaxed text-mirai-text-subtle">
                「誰に・何を目的に・どの手段で」で中身が変わるので、各問に目的と答弁者のタグを付けています。<br />文体は<span className="cursor-help underline decoration-dotted underline-offset-4" title="政府の取り組みを認めてから事実を示し、仮説で問い、答弁を受け止めて提案し、翌年の検証を宣言する">チームみらいの実際の質疑の型</span>に揃えています。
              </p>
              <p className="mt-3 rounded-xl border border-mirai-border bg-card px-4 py-3 text-sm leading-relaxed">
                <span className="font-bold">これは試案です。</span>
                公開データの集計から組み立てた質問の例であり、チームみらいの議員が実際に行う質問の予定や、党の公式見解を示すものではありません。数字は{DATA_ASOF}時点の集計（{DATA_VERSIONS}）で、各カードの「読み方の注意」に前提を書いています。
              </p>
            </div>

            <ol className="mt-5 grid gap-3 md:grid-cols-3">
              {DIET_PRINCIPLES.map((pr, index) => (
                <li key={pr.title} className="rounded-2xl bg-mirai-surface-teal p-4">
                  <p className="text-xs font-bold text-primary-accent">原則 {index + 1}</p>
                  <h3 className="mt-0.5 text-sm font-bold">{pr.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-mirai-text-subtle">{pr.body}</p>
                </li>
              ))}
            </ol>

            <div className="mt-6">
              <h3 className="text-base font-bold">質疑1回分の束（3本ずつ）</h3>
              <p className="mt-1 text-sm leading-relaxed text-mirai-text-subtle">1回の質疑は15〜30分で3〜6問です。委員会と答弁者が同じ問いを3本ずつ束ねました。残りは所管委員会で単独に使います。</p>
              <ol className="mt-3 grid gap-3 md:grid-cols-3">
                {DIET_SETS.map(set => (
                  <li key={set.name} className="rounded-2xl border border-mirai-border bg-card p-4">
                    <p className="text-sm font-bold">{set.name}</p>
                    <p className="text-xs text-mirai-text-muted">{set.target}</p>
                    <ol className="mt-2 space-y-1 text-sm">
                      {set.themes.map(theme => {
                        const n = questions.findIndex(x => x.theme === theme) + 1;
                        return <li key={theme}><a href={`#q-${n}`} className={TEXT_LINK}>Q{n} {theme}↓</a></li>;
                      })}
                    </ol>
                    <p className="mt-2 text-xs leading-relaxed text-mirai-text-subtle">{set.note}</p>
                  </li>
                ))}
              </ol>
            </div>

            <ol className="mt-6 space-y-3">
              {questions.slice(0, shownCount).map((q, index) => <QuestionItem key={q.theme} q={q} index={index} />)}
            </ol>
            {/* #q-N で開くと Chrome が水和前にこの details を開くので、open の不一致警告を抑える */}
            <details className="group mt-4" suppressHydrationWarning>
              <summary className="inline-flex h-10 cursor-pointer list-none items-center gap-2 rounded-full border border-black bg-white px-6 text-sm font-bold shadow-xs hover:bg-mirai-surface [&::-webkit-details-marker]:hidden">
                所管委員会で単独に使う問い（{questions.length - shownCount}本）を見る
                <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden="true" />
              </summary>
              <ol className="mt-4 space-y-3" start={shownCount + 1}>
                {questions.slice(shownCount).map((q, index) => <QuestionItem key={q.theme} q={q} index={shownCount + index} />)}
              </ol>
            </details>
          </div>
        </section>

        {/* Views */}
        <section id="views" aria-labelledby="views-heading" className="px-4 py-10 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-6xl space-y-4">
            <div className="max-w-2xl">
              <p className="text-sm font-bold text-primary-accent">{SECTIONS[4].label}</p>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                <h2 id="views-heading" className="text-2xl/8 font-bold tracking-normal">ひとつのデータを、{VIEW_PAGES.length}の見方で</h2>
                <AnchorLink id="views" label="ビュー一覧" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {VIEW_PAGES.map(page => {
                const Icon = PAGE_ICONS[page.href] ?? Workflow;
                return (
                  <Link
                    key={page.href}
                    href={page.href}
                    className="group flex flex-col gap-2 rounded-2xl border border-mirai-border bg-card p-4 transition-colors hover:border-primary sm:p-5"
                  >
                    <span className="flex items-center gap-2">
                      <Icon className="size-5 shrink-0 text-primary-accent" aria-hidden="true" />
                      <span className="text-base font-bold">{page.navLabel}</span>
                      {page.prototype && <Badge variant="muted">試作</Badge>}
                    </span>
                    <span className="flex-1 text-sm leading-relaxed text-mirai-text-subtle max-sm:hidden">{page.description}</span>
                    <span className="inline-flex items-center gap-1 text-sm font-bold text-primary-accent max-sm:hidden">
                      開く <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                    </span>
                  </Link>
                );
              })}
            </div>
          </div>
        </section>

        {/* Data notes */}
        <section id="data" aria-labelledby="data-heading" className="px-4 py-10 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-6xl rounded-3xl border border-mirai-border bg-card p-6 sm:p-10">
            <p className="text-sm font-bold text-primary-accent">{SECTIONS[5].label}</p>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 id="data-heading" className="text-2xl/8 font-bold tracking-normal">データの出典と集計の前提</h2>
              <AnchorLink id="data" label="データについて" />
            </div>
            <ul className="mt-4 grid gap-3 text-sm leading-relaxed text-mirai-text-subtle md:grid-cols-2">
              <li className="rounded-xl bg-mirai-surface p-4 md:col-span-2">
                <span className="font-bold text-mirai-text">出典と利用条件。</span>
                チームみらいが次の資料をもとにデータを加工しています。このページの集計日は{DATA_ASOF}、対象は{DATA_VERSIONS}。
                <ul className="mt-2 grid gap-x-5 gap-y-3 sm:grid-cols-2">
                  {DATA_SOURCES.map(src => (
                    <li key={src.name} className="min-w-0 break-words">
                      <SourceLink href={src.href}>{src.name}</SourceLink>
                      {src.termsHref && <> ・ <SourceLink href={src.termsHref}>利用規約</SourceLink></>}
                      <span className="block text-xs text-mirai-text-subtle">{src.terms}</span>
                    </li>
                  ))}
                </ul>
                <Link href={REQUEST_TERMS_PATH} className={`mt-3 inline-block ${TEXT_LINK}`}>概算要求の掲載元別の利用条件</Link>
                <span className="mt-2 block text-xs text-mirai-text-muted">集計条件は各示唆の「分かった事実」に母数とともに書いています。</span>
              </li>
              <li className="rounded-xl bg-mirai-surface p-4">
                <span className="font-bold text-mirai-text">金額は各府省の公表値をもとにしています。</span>
                当サイトはその正確性を独自に調査・保証するものではなく、取り込みや集計に誤りが含まれる可能性もあります。正式な情報は公開元の原資料で確かめてください。「2024年度実績」は2025年版レビューシートの前年度執行額です。基金は2026年版基金シートに載る328基金の年度初め残高で、過去のシートにしかない基金を含めた全体は354基金です。延べ9.9万件は各事業の支出先記載数の合計（再委託先を含む）で、同じ法人等の重複を除いた数ではありません。
              </li>
              <li className="rounded-xl bg-mirai-surface p-4">
                <span className="font-bold text-mirai-text">AI評価はスクリーニング。</span>
                {AI_EVALUATION_NATURE}事業の良し悪しを断定せず、人が詳しく確かめるための手がかりとして使ってください。
              </li>
              <li className="rounded-xl bg-mirai-surface p-4">
                <span className="font-bold text-mirai-text">レビュー対象事業と、国の予算全体は範囲が異なります。</span>
                冒頭の147.6兆円は2024年度のレビュー対象事業の歳出予算現額です。一般会計と特別会計を単純に足した総額には会計間の繰入れが重複して含まれるため、この比率を予算全体の網羅率としては示していません。年金給付を含む事業もレビュー対象です。サンキー図では財務省の予算書・決算書とレビュー事業を対応づけ、対応のない金額も区分して示しています。
              </li>
            </ul>
          </div>
        </section>

        {/* 最後の CTA（主 CTA を背景色で区切る。スマホでは下部固定 CTA と同じ行き先） */}
        <section id="lp-final-cta" aria-labelledby="cta-heading" className="px-4 py-10 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-6xl rounded-3xl bg-mirai-surface-teal p-6 text-center sm:p-10">
            <p className="text-sm font-bold text-primary-accent">次の一歩</p>
            <h2 id="cta-heading" className="mt-1 text-2xl/8 font-bold tracking-normal">公開データから、根拠つきの問いへ</h2>
            <p className="mx-auto mt-2 max-w-2xl text-[15px] leading-relaxed text-mirai-text-subtle">省庁から事業、事業から支出先へ。気になるところをクリックして、共有URLをそのまま根拠に。</p>
            <div className="mt-6 flex flex-col items-center justify-center gap-2 sm:flex-row">
              <Button asChild size="lg" className="h-12 px-8">
                <Link href={PREVIEW_HREF}>
                  予算の流れを見てみる <ArrowRight />
                </Link>
              </Button>
              <Button asChild variant="outline" size="lg" className="h-12">
                <Link href="/">すべてのビューへ</Link>
              </Button>
            </div>
            <p className="mt-3 text-xs text-mirai-text-subtle">登録不要・無料。公開データだけで動いています。</p>
          </div>
        </section>
      </main>

      <footer className="mt-4 bg-mirai-text px-4 py-6 pb-24 text-xs leading-relaxed text-white sm:px-6 sm:pb-6 lg:px-8">
        <div className="mx-auto max-w-6xl">
          <p className="font-bold">チームみらい</p>
          <nav aria-label="このページの構成" className="mt-2">
            <p className="text-white/60">このページの構成</p>
            <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {SECTIONS.map(section => <li key={section.id}><a href={`#${section.id}`} className="inline-block py-1 text-white/90 hover:underline">{section.label}↑</a></li>)}
            </ul>
          </nav>
          <p className="mt-1 text-white/80">
            行政事業レビュー見える化サイト（内閣官房）、財務省 予算書・決算書データベース、各府省・機関の概算要求書などをチームみらいが加工したもので、国が作成したものではありません。
            AI による評価はスクリーニングであり、結論ではありません。このページは試案で、チームみらいの公式見解や質問の予定を示すものではありません。
          </p>
          <LegalLinks />
        </div>
      </footer>
      <MobileCta href={PREVIEW_HREF} label="予算の流れを見てみる" watch={['lp-hero', 'lp-final-cta']} />
    </div>
  );
}

const STEPS = [
  { icon: Search, title: '探す', body: '評価一覧・基金一覧・委託構造で、1者応札率・残高÷支出・「その他」比率などの論点で絞り込み、並べ替える。' },
  { icon: ClipboardCheck, title: '根拠を固める', body: '事業の詳細で支出先・契約方式・落札率・5年の予算執行推移・検査院と予算執行調査の指摘を確かめ、共有URLを控える。' },
  { icon: MessageSquareText, title: '問う', body: '参考人には数字を、大臣には判断を聞く。一覧は質問主意書に回し、約束は金額・件数・期限で取って翌年この画面で確かめる。' },
] as const;

function QuestionItem({ q, index }: { q: (typeof DIET_QUESTIONS)[number]; index: number }) {
  return (
                <li key={q.theme} id={`q-${index + 1}`} className="scroll-mt-24">

                  <details className="group rounded-2xl border border-mirai-border bg-card shadow-xs transition-colors hover:border-primary open:border-primary">
                    <summary className="flex cursor-pointer list-none items-start gap-3 p-4 [&::-webkit-details-marker]:hidden">
                      <span className="mt-0.5 text-xs font-bold text-mirai-text-muted">Q{index + 1}</span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="light" className="rounded-full">{q.theme}</Badge>
                          {q.script && <Badge variant="default" className="rounded-full">台本つき</Badge>}
                          {q.purpose.map(tag => <Badge key={tag} variant="light" className="rounded-full max-sm:hidden">{tag}</Badge>)}
                          {q.answerer.map(tag => <Badge key={tag} variant="outline" className="rounded-full bg-mirai-surface max-sm:hidden">{tag}</Badge>)}
                        </span>
                        <span className="mt-1.5 block text-sm leading-relaxed font-medium">{q.summary}</span>
                        <span className="mt-1 block text-xs text-mirai-text-muted max-sm:hidden">{q.committee}</span>
                      </span>
                      {/* この問いだけを指す固定 URL（#q-N）。summary の中なので開閉には伝えない */}
                      <AnchorLink id={`q-${index + 1}`} label={`Q${index + 1} ${q.theme}`} className="mt-0.5 max-sm:hidden" />
                      <ChevronDown className="mt-1 size-5 shrink-0 text-mirai-text-muted transition-transform group-open:rotate-180" aria-hidden="true" />
                    </summary>
                    <div className="space-y-4 border-t border-mirai-border px-4 pb-4 pt-3 text-sm leading-relaxed sm:pl-12">
                      <div>
                        <p className="text-xs font-bold text-primary-accent">冒頭</p>
                        <p className="mt-1">{q.opening}</p>
                        <p className="mt-1 text-mirai-text-subtle">{q.acknowledge}</p>
                      </div>
                      <QuestionBlock label="このサイトで分かっていること（通告・事前レクで固める数字）" items={q.known} tone="fact" />
                      <QuestionBlock label="参考人への事実確認（数字と、なぜそうなっているか）" items={q.official} tone="check" />
                      <div>
                        <p className="text-xs font-bold text-primary-accent">答弁を受けての受け止めと提案</p>
                        <p className="mt-1 rounded-xl bg-mirai-surface px-3 py-2">{q.response}</p>
                      </div>
                      <div>
                        <p className="text-xs font-bold text-primary-accent">大臣への問い</p>
                        <p className="mt-1 rounded-xl border-l-4 border-primary bg-mirai-surface-teal/60 px-3 py-2 font-medium">{q.minister}</p>
                      </div>
                      <div>
                        <p className="text-xs font-bold text-primary-accent">大臣へのお願い（期限・形式つき）</p>
                        <p className="mt-1 rounded-xl border-l-4 border-primary-accent bg-mirai-surface-teal/60 px-3 py-2 font-medium">{q.promise}</p>
                      </div>
                      {q.rebuttals && q.rebuttals.length > 0 && (
                        <div>
                          <p className="text-xs font-bold text-primary-accent">想定答弁と返し</p>
                          <dl className="mt-1 space-y-1.5">
                            {q.rebuttals.map(item => (
                              <div key={item.reply} className="rounded-xl bg-mirai-surface px-3 py-2">
                                <dt className="text-xs text-mirai-text-muted">想定答弁：{item.reply}</dt>
                                <dd className="mt-0.5">{item.counter}</dd>
                              </div>
                            ))}
                          </dl>
                        </div>
                      )}
                      {(q.written || q.committeeAction) && (
                        <div className="space-y-1 text-mirai-text-subtle">
                          <p className="text-xs font-bold text-primary-accent">文書・委員会で取る数表（提案。党として主意書・検査要請は未使用）</p>
                          {q.written && <p>質問主意書で求める数表：{q.written}</p>}
                          {q.committeeAction && <p>委員会として：{q.committeeAction}</p>}
                        </div>
                      )}
                      <div>
                        <p className="text-xs font-bold text-primary-accent">締め</p>
                        <p className="mt-1">{q.closing}</p>
                      </div>
                      <div>
                        <p className="text-xs font-bold text-primary-accent">仕組みの提案（こう作ればできる）</p>
                        <p className="mt-1 rounded-xl border-l-4 border-mirai-border bg-mirai-surface px-3 py-2">{q.techProposal}</p>
                      </div>
                      <p>
                        <span className="font-bold text-primary-accent">翌年の検証：</span>
                        {q.verify}
                      </p>
                      <p className="text-mirai-text-subtle">
                        <span className="font-bold text-primary-accent">問う価値：</span>
                        {q.why}
                      </p>
                      <p className="rounded-xl bg-mirai-surface px-3 py-2 text-xs leading-relaxed text-mirai-text-note">
                        <span className="font-bold">読み方の注意：</span>
                        {q.caveat}
                      </p>
                      <Link href={q.href} className={TEXT_LINK}>
                        {q.linkLabel} <ArrowRight className="size-4" aria-hidden="true" />
                      </Link>
                    </div>
                  </details>
                </li>
  );
}

function InsightCard({ insight }: { insight: Insight }) {
  const Icon = INSIGHT_ICONS[insight.id] ?? Workflow;
  return (
    <article id={`insight-${insight.id}`} className="flex h-full scroll-mt-24 flex-col gap-4 rounded-2xl border border-mirai-border bg-card p-5 sm:p-6">
      <div className="flex items-start justify-between gap-2">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-mirai-surface-teal text-primary-accent">
          <Icon className="size-5" aria-hidden="true" />
        </span>
        {/* このカードだけを指す固定 URL（#insight-xxx）をコピーする */}
        <AnchorLink id={`insight-${insight.id}`} label={insight.title} />
      </div>
      <div>
        {/* 数字を押すと計算根拠のモーダル（使ったファイル・絞り方・検証テスト・根拠メモ） */}
        <FigureBasis figure={insight.figure} note={insight.figureNote} basis={insight.basis} asOf={DATA_ASOF}>
          <span className="block font-lexend text-3xl font-medium tracking-normal text-primary-accent">{insight.figure}</span>
        </FigureBasis>
        <p className="mt-1 text-xs font-medium text-mirai-text-subtle">{insight.figureNote}</p>
      </div>
      <h3 className="text-lg/7 font-bold tracking-normal">{insight.title}</h3>
      <FactList label="分かった事実" items={insight.facts.slice(0, 2)} />
      <details className="group/more text-sm leading-relaxed">
        <summary className={SUMMARY_LINK}>
          詳しく見る：続きと、まだ分からないこと
          <ChevronDown className="size-4 transition-transform group-open/more:rotate-180" aria-hidden="true" />
        </summary>
        <div className="mt-3 space-y-3">
          {insight.facts.length > 2 && <FactList items={insight.facts.slice(2)} />}
          <FactList label="まだ分からないこと" items={insight.unknown} tone="unknown" />
          <FactList label="確認する事項" items={insight.check} tone="check" />
          <p className="rounded-xl bg-mirai-surface px-3 py-2 text-xs leading-relaxed text-mirai-text-note">
            <span className="font-bold">読み方の注意：</span>
            {insight.caveat}
          </p>
        </div>
      </details>
      <div className="mt-auto flex flex-col gap-2 border-t border-mirai-border pt-4">
        <p className="text-xs text-mirai-text-muted [overflow-wrap:anywhere]">{insight.source}</p>
        <Link href={insight.href} className={TEXT_LINK}>
          {insight.linkLabel} <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}

function FactList({ label, items, tone = 'fact' }: { label?: string; items: string[]; tone?: 'fact' | 'unknown' | 'check' }) {
  const dot = tone === 'fact' ? 'bg-primary' : tone === 'unknown' ? 'bg-mirai-border-light' : 'bg-primary-accent';
  return (
    <div className="text-sm leading-relaxed text-mirai-text-subtle">
      {label && <p className="text-xs font-bold text-primary-accent">{label}</p>}
      <ul className="mt-1 space-y-1.5">
        {items.map(item => (
          <li key={item} className="flex gap-2">
            <span aria-hidden="true" className={`mt-2.5 size-1.5 shrink-0 rounded-full ${dot}`} />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SourceLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={TEXT_LINK}>
      {children}↗
    </a>
  );
}

function QuestionBlock({ label, items, tone }: { label: string; items: string[]; tone: 'fact' | 'unknown' | 'check' }) {
  return <FactList label={label} items={items} tone={tone} />;
}
