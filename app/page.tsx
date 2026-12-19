import Link from 'next/link';
import {
  ArrowRight,
  ChartScatter,
  PiggyBank,
  ClipboardCheck,
  FileSearch,
  Landmark,
  Network,
  ReceiptJapaneseYen,
  Scale,
  Waypoints,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { AppHeader } from '@/components/navigation/AppHeader';
import { LegalLinks } from '@/components/legal/LegalLinks';
import { PRIMARY_PAGES, SECONDARY_PAGES } from '@/components/navigation/pages';
import { DETAIL_SECTION, qualityDetailUrl } from '@/app/lib/quality-detail';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

/** 各ビューの内容を表すアイコン。未登録のページは Waypoints にフォールバックする */
const PAGE_ICONS: Partial<Record<string, LucideIcon>> = {
  '/budget-sankey': Workflow,
  '/project-bubble': ChartScatter,
  '/quality': ClipboardCheck,
  '/budget-requests': FileSearch,
  '/subcontracts': Network,
  '/funds': PiggyBank,
  '/tax-expenditures': ReceiptJapaneseYen,
  '/tax-burden': Scale,
  '/fiscal-space': Landmark,
};

// 質問と同じ資料を開くため年度も固定する。2026年版のレビューシートは2025年度実績。
const EXAMPLES = [
  {
    question: '年金の財源はどこから？',
    description: '年金特別会計の歳入（2026年度当初予算）',
    href: '/budget-sankey?year=2026&b=initial&sel=acct-sp-年金',
  },
  {
    question: '児童手当の予算はどう変わった？',
    description: '児童手当等交付金の当初予算（2023〜2026年度）',
    href: qualityDetailUrl('6494', '2026', DETAIL_SECTION.money),
  },
  {
    question: '学校の端末整備、どこにいくら？',
    description: '公立学校向け補助の支出先（2025年度実績）',
    href: qualityDetailUrl('1503', '2026', DETAIL_SECTION.recipients),
  },
];

/**
 * トップページ。各ビューへの入口（gikai-home パターン: Hero + カード一覧）。
 * ツール本体は各ビューに任せ、ここは「何が見られるか」を説明するだけにする。
 */
export default function Home() {
  const primary = PRIMARY_PAGES;
  const secondary = SECONDARY_PAGES;

  return (
    <div className="flex min-h-screen flex-col bg-background text-mirai-text">
      <AppHeader current="/" />

      <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-4 py-4 sm:space-y-8 sm:px-6 sm:py-6 lg:px-8">
        <section className="flex flex-col justify-between gap-4 rounded-2xl bg-mirai-gradient p-5 md:flex-row md:items-center md:gap-6 md:p-8 lg:p-10">
          <div className="max-w-2xl">
            <h1 className="text-xl font-bold tracking-normal min-[390px]:text-2xl sm:text-3xl/10">
              <span className="inline-block">国の予算は、</span><span className="inline-block">どこから来て、</span><span className="inline-block">どこへ行くのか。</span>
            </h1>
            <p className="mt-2 text-sm font-medium leading-relaxed text-pretty sm:text-[15px]">
              国の公開資料から、5,000以上の事業の予算と<span className="whitespace-nowrap">2万以上の支出先</span>を調べられます。
            </p>
          </div>
          <div className="flex shrink-0 flex-col gap-2 sm:flex-row md:w-56 md:flex-col">
            <Button asChild size="lg">
              <Link href="/budget-sankey">
                サンキー図を見る <ArrowRight />
              </Link>
            </Button>
            <Button asChild variant="outline" size="lg">
              <Link href="/quality">事業の評価を見る</Link>
            </Button>
          </div>
        </section>

        <section aria-labelledby="examples-heading" className="space-y-3">
          <h2 id="examples-heading" className="text-lg font-bold tracking-normal">気になることから調べる</h2>
          <div className="grid divide-y divide-mirai-border overflow-hidden rounded-2xl border border-mirai-border bg-card shadow-xs lg:grid-cols-3 lg:divide-x lg:divide-y-0">
            {EXAMPLES.map(({ question, description, href }) => (
              <Link
                key={href}
                href={href}
                prefetch={false}
                className="group flex items-center justify-between gap-2 px-4 py-3 transition-colors hover:bg-mirai-surface-teal/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-accent lg:p-5"
              >
                <span>
                  <span className="block text-sm font-bold sm:text-base">{question}</span>
                  <span className="mt-1 block text-xs leading-relaxed text-mirai-text-subtle">{description}</span>
                </span>
                <ArrowRight className="size-4 shrink-0 text-primary-accent transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
              </Link>
            ))}
          </div>
        </section>

        <section aria-labelledby="views-heading" className="space-y-3">
          <h2 id="views-heading" className="text-lg font-bold tracking-normal">主なビュー</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {primary.map(p => {
              const Icon = PAGE_ICONS[p.href] ?? Waypoints;
              return (
                <Link key={p.href} href={p.href} className="group flex flex-col gap-3 rounded-2xl border border-mirai-border bg-card p-5 shadow-xs transition-colors hover:border-primary">
                  <span className="flex items-center gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-mirai-surface-teal text-primary-accent">
                      <Icon className="size-5" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1 text-base font-bold">{p.navLabel}</span>
                    {p.prototype && <Badge variant="muted">試作</Badge>}
                  </span>
                  <span className="flex-1 text-sm leading-relaxed text-mirai-text-subtle">{p.description}</span>
                  <span className="inline-flex items-center gap-1 text-sm font-bold text-primary-accent">
                    開く <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                  </span>
                </Link>
              );
            })}
          </div>
        </section>

        <section aria-labelledby="secondary-heading" className="space-y-3">
          <div>
            <h2 id="secondary-heading" className="text-lg font-bold tracking-normal">補助ビュー</h2>
            <p className="text-sm text-mirai-text-muted">概算要求・租税特別措置・国民負担・財政余力。事業の外側（来年度の要求・税の優遇・負担・余力）から予算を見る試作です。</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {secondary.map(p => (
              <Link
                key={p.href}
                href={p.href}
                className="group flex items-start justify-between gap-3 rounded-xl border border-mirai-border bg-card px-4 py-3 transition-colors hover:border-primary hover:bg-mirai-surface-teal/60"
              >
                <span>
                  <span className="flex items-center gap-2 text-sm font-bold">{p.navLabel}{p.prototype && <Badge variant="light" className="rounded-full text-[10px]">試作</Badge>}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-mirai-text-subtle">{p.description}</span>
                </span>
                <ArrowRight className="mt-0.5 size-4 shrink-0 text-mirai-text-muted transition-colors group-hover:text-primary-accent" aria-hidden="true" />
              </Link>
            ))}
          </div>
        </section>

        <section aria-labelledby="use-data-heading" className="space-y-3">
          <div>
            <h2 id="use-data-heading" className="text-lg font-bold tracking-normal">データを使って分析する</h2>
            <p className="text-sm text-mirai-text-muted">同じデータを、お使いの AI から使えます。</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              { href: '/analyze', title: '自分で分析する', body: 'ふだん使っている AI に文を1つ貼るだけで、国の予算を分析できます' },
              { href: '/examples/supplementary-budget', title: '作例：「補正予算はほとんど精査されない」って本当？', body: 'このデータで作った分析の例（エディ個人の作例）' },
            ].map(item => (
              <a
                key={item.href}
                href={item.href}
                className="group flex items-start justify-between gap-3 rounded-xl border border-mirai-border bg-card px-4 py-3 transition-colors hover:border-primary hover:bg-mirai-surface-teal/60"
              >
                <span>
                  <span className="block text-sm font-bold">{item.title}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-mirai-text-subtle">{item.body}</span>
                </span>
                <ArrowRight className="mt-0.5 size-4 shrink-0 text-mirai-text-muted transition-colors group-hover:text-primary-accent" aria-hidden="true" />
              </a>
            ))}
          </div>
        </section>

      </main>

      <footer className="mt-4 bg-mirai-text px-4 py-6 text-xs leading-relaxed text-white sm:px-6 lg:px-8">
        <div className="mx-auto max-w-6xl">
          <p className="font-bold">チームみらい</p>
          <p className="mt-1 text-white/80">
            行政事業レビュー見える化サイト（RS）、財務省 予算書・決算書データベース、各府省・機関の概算要求書などをチームみらいが加工したもので、国が作成したものではありません。
            AI による評価はスクリーニングであり、結論ではありません。
          </p>
          <LegalLinks />
        </div>
      </footer>
    </div>
  );
}
