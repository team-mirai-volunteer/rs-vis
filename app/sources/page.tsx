import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { AppHeader } from '@/components/navigation/AppHeader';
import { LegalLinks } from '@/components/legal/LegalLinks';
import { PRODUCT_NAME } from '@/components/navigation/pages';
import { CopyPromptButton } from '@/components/analyze/CopyPromptButton';
import { SITE_URL } from '@/app/lib/site-url';
import { ATTRIBUTION_LONG, ATTRIBUTION_SHORT, DATA_SOURCES, DATA_UPDATED, PUBLIC_DATA_LICENSE_URL } from '@/app/lib/data-sources';

const TITLE = '出典';
const DESCRIPTION = `${PRODUCT_NAME}が使っている元データの一覧と、出典の書き方。数字や文章は国の公開データをチームみらいが編集・加工したもので、国が作成したものではありません。`;
const PAGE_URL = new URL('/sources', SITE_URL).href;
const OG_IMAGE = new URL('/og/home.png', SITE_URL).href;

export const metadata: Metadata = {
  title: `${TITLE}｜${PRODUCT_NAME}`,
  description: DESCRIPTION,
  alternates: { canonical: PAGE_URL },
  openGraph: {
    title: `${TITLE}｜${PRODUCT_NAME}`,
    description: DESCRIPTION,
    url: PAGE_URL,
    siteName: PRODUCT_NAME,
    locale: 'ja_JP',
    type: 'website',
    images: [{ url: OG_IMAGE, width: 1200, height: 630, alt: `チームみらい ${PRODUCT_NAME}` }],
  },
  twitter: { card: 'summary_large_image', title: `${TITLE}｜${PRODUCT_NAME}`, description: DESCRIPTION, images: [OG_IMAGE] },
};

const LINK = 'font-bold text-primary-accent underline underline-offset-4 break-all';

function Section({ id, title, lead, children }: { id: string; title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`h-${id}`} className="flex scroll-mt-20 flex-col gap-5">
      <div>
        <h2 id={`h-${id}`} className="text-2xl font-bold tracking-normal">{title}</h2>
        {lead && <p className="mt-2 text-[15px] leading-[1.8] text-[#4c4c4c]">{lead}</p>}
      </div>
      {children}
    </section>
  );
}

function AttributionBox({ label, note, text, testId }: { label: string; note: string; text: string; testId: string }) {
  return (
    <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-3 rounded-[20px] border border-[#d2d2d2] bg-card p-5 sm:p-7">
      <p className="text-base font-bold">{label}</p>
      <p className="text-sm leading-[1.8] text-[#404040]">{note}</p>
      <div className="relative">
        <pre data-testid={testId} className="overflow-x-auto rounded-xl bg-mirai-text px-4 pt-4 pb-16 font-mono text-[13px] leading-relaxed break-all whitespace-pre-wrap text-white">{text}</pre>
        <CopyPromptButton text={text} />
      </div>
    </div>
  );
}

/**
 * 出典ページ。利用者に書いてもらう出典は URL 1 本（ATTRIBUTION_SHORT）にし、
 * 元データの一覧・編集加工の旨・データの版・長い形の出典はここにまとめる。
 * 元データの一覧は app/lib/data-sources.ts（利用規約 第6条・LP と共用）。
 */
export default function SourcesPage() {
  const updatedLabel = DATA_UPDATED.replace(/^(\d{4})-(\d{2})-(\d{2})$/, (_, y, m, d) => `${y}年${Number(m)}月${Number(d)}日`);
  return (
    <div className="flex min-h-screen flex-col bg-background text-mirai-text">
      <AppHeader current="/" />

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-14 px-4 pt-6 pb-20 sm:px-6 lg:px-8">
        <section aria-labelledby="h-hero" className="flex flex-col gap-4 rounded-3xl bg-mirai-gradient p-6 sm:p-10">
          <h1 id="h-hero" className="text-[28px]/[1.35] font-bold tracking-normal sm:text-[40px]/[1.35]">{TITLE}</h1>
          <p className="text-base leading-[1.9] font-medium [word-break:auto-phrase]">
            {PRODUCT_NAME}の数字や文章は、国が公開しているデータをもとに、チームみらいが編集・加工したものです。
            <br className="hidden sm:inline" />
            <b>国（府省庁）が作成したものではありません。</b>
          </p>
          <p className="text-sm leading-[1.8] text-[#404040]">データの更新日：<b data-testid="data-updated">{updatedLabel}</b></p>
        </section>

        <Section
          id="attribution"
          title="出典の書き方"
          lead={<>{PRODUCT_NAME}のデータや画面を、SNS・記事・動画などで使うときは、次のように出典を書いてください。</>}
        >
          <div className="flex flex-wrap gap-4">
            <AttributionBox
              label="短い形"
              note="Xなど、字数に限りがあるときはこの1行で足ります。元データと編集・加工の内容は、このページで確かめられます。"
              text={ATTRIBUTION_SHORT}
              testId="attribution-short"
            />
            <AttributionBox
              label="長い形"
              note="記事や動画の概要欄など、字数に余裕があるときは、元データの名前も書いてください。"
              text={ATTRIBUTION_LONG}
              testId="attribution-long"
            />
          </div>
        </Section>

        <Section
          id="data-sources"
          title="元データ"
          lead="次の公開元のデータを取得して使っています。元データそのものを再利用するときは、各公開元の利用条件に従ってください。"
        >
          <ul className="grid gap-3 md:grid-cols-2">
            {DATA_SOURCES.map(src => (
              <li key={src.name} className="flex min-w-0 flex-col gap-1.5 rounded-2xl border border-mirai-border bg-card p-5">
                <a href={src.href} target="_blank" rel="noopener noreferrer" className="text-[15px] font-bold text-primary-accent underline-offset-4 hover:underline">
                  {src.name} ↗
                </a>
                <span className="text-xs break-all text-mirai-text-muted">{src.href}</span>
                <span className="text-sm leading-[1.75] text-[#404040]">{src.terms}</span>
                {src.termsHref && (
                  <a href={src.termsHref} target="_blank" rel="noopener noreferrer" className="self-start text-[13px] text-primary-accent underline underline-offset-4">
                    公開元の利用規約 ↗
                  </a>
                )}
              </li>
            ))}
          </ul>
          <p className="text-[13px] leading-[1.8] text-mirai-text-muted">
            公共データ利用規約（PDL1.0）の原文は<a href={PUBLIC_DATA_LICENSE_URL} target="_blank" rel="noopener noreferrer" className={LINK}>デジタル庁のページ</a>にあります。
            財政余力や税・社会保険料の負担比較などのシミュレーションで個別に用いた統計・資料は、その画面に出典と URL を載せています。
          </p>
        </Section>

        <Section id="processing" title="編集・加工について">
          <ul className="flex list-disc flex-col gap-2 rounded-2xl border border-mirai-border bg-card p-5 pl-10 text-sm leading-[1.85] sm:p-7 sm:pl-12">
            <li>元データを取り込み、年度・事業・予算科目・支出先の対応づけ、集計、支出先の名寄せ、分類などをしています。</li>
            <li>レビューシートの文章（事業の目的・概要など）は、元データから抜き出して載せています。</li>
            <li>「AI評価（試行）」は、公開資料をもとにチームみらいが定めた独自の基準でAIが採点したもので、政府の公式評価ではありません。</li>
            <li>金額は府省の記載をそのまま用いていますが、取り込みや集計に誤りが含まれる可能性があります。正式な情報は、公開元の原資料で確かめてください。</li>
            <li>
              <b>このサイトの数字・文章・図表は、国（府省庁）が作成したものではありません。</b>
            </li>
          </ul>
          <p className="text-[13px] leading-[1.8] text-mirai-text-muted">
            このページは、行政事業レビュー見える化サイトの利用条件が求める出典の記載（出典：行政事業レビュー見える化サイト）と、編集・加工した旨の記載を兼ねています。
          </p>
        </Section>

        <Section id="version" title="データの版">
          <div className="flex flex-col gap-2 rounded-2xl border border-mirai-border bg-card p-5 text-sm leading-[1.85] sm:p-7">
            <p>
              データの更新日：<b>{updatedLabel}</b>
            </p>
            <p className="text-[#404040]">
              公開元が新しいシートや予算書を公表したあと、取り込み直したときに更新します。どの年度のシート・予算かは、各画面に表示しています。
            </p>
          </div>
          <p className="text-[13px] leading-[1.8] text-mirai-text-muted">
            このサイトの利用条件は<Link href="/terms" className={LINK}>利用規約</Link>をご覧ください。
          </p>
        </Section>
      </main>

      <footer className="bg-mirai-text px-4 py-7 text-xs leading-[1.9] text-white sm:px-6 lg:px-8">
        <div className="mx-auto max-w-6xl">
          <p className="font-bold">チームみらい</p>
          <p className="mt-1 text-white/80">
            データは行政事業レビューシステム（RS）と財務省 予算書・決算書データベースの公開データを加工したものです。AIによる評価はスクリーニングであり、結論ではありません。
          </p>
          <LegalLinks />
        </div>
      </footer>
    </div>
  );
}
