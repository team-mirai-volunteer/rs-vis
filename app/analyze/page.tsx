import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { AppHeader } from '@/components/navigation/AppHeader';
import { LegalLinks } from '@/components/legal/LegalLinks';
import { PRODUCT_NAME } from '@/components/navigation/pages';
import { PromptComposer } from '@/components/analyze/PromptComposer';
import { QuickTry } from '@/components/analyze/QuickTry';
import { AgentCard, McpCard } from '@/components/analyze/DeepDiveCards';
import { FallingBills } from '@/components/analyze/FallingBills';
import { SITE_URL } from '@/app/lib/site-url';
import { ATTRIBUTION_TEXT } from '@/app/lib/product';
import { RS_CSV_INDEX_PATH, RS_CSV_SUMMARIES, RS_CSV_TERMS } from '@/app/lib/rs-csv-sources';
import { REQUEST_DOWNLOAD_PATH, REQUESTED_FY } from '@/app/lib/budget-requests';
import { REQUEST_INDEX_URL, REQUEST_TERMS_PATH } from '@/app/lib/budget-request-sources';
import {
  AGENT_NOTE,
  AGENT_TABS,
  CASE_STEPS,
  CONNECT_CLIENTS,
  EXAMPLE_MAIN_PROJECT,
  EXAMPLE_SERIES,
  PAGE_URL,
  PROMPT_TEXT,
  REPORT_HREF,
  SKILL_ZIP_HREF,
  VERIFIED_MODELS,
  CAVEATS,
} from './content';

const TITLE = 'あなたの手元でも国の予算を分析してみよう。';
const DESCRIPTION = '専門知識もプログラミングも要りません。ふだん使っているAIに文を1つ貼るだけで、国の予算の集計やグラフづくりができます。';

export const metadata: Metadata = {
  title: `自分で分析する｜${PRODUCT_NAME}`,
  description: DESCRIPTION,
  alternates: { canonical: PAGE_URL },
  openGraph: {
    title: `${TITLE}｜${PRODUCT_NAME}`,
    description: DESCRIPTION,
    url: PAGE_URL,
    siteName: PRODUCT_NAME,
    locale: 'ja_JP',
    type: 'website',
    images: [{ url: new URL('/og/home.png', SITE_URL).href, width: 1200, height: 630, alt: `チームみらい ${PRODUCT_NAME}` }],
  },
  twitter: { card: 'summary_large_image', title: `${TITLE}｜${PRODUCT_NAME}`, description: DESCRIPTION, images: [new URL('/og/home.png', SITE_URL).href] },
};

// 自分の発言の吹き出し。右下だけ角を小さくして、吹き出しの形にする
const BUBBLE = 'max-w-full rounded-[20px] rounded-br-[4px] bg-[#f0efec] px-[18px] py-2.5 text-sm leading-[1.75] text-mirai-text';

function AgentLabel() {
  return (
    <span className="inline-flex items-center gap-2 text-xs font-bold text-primary-accent">
      <span aria-hidden="true" className="flex size-[26px] items-center justify-center rounded-full bg-mirai-surface-teal">
        <Sparkles className="size-[15px]" fill="currentColor" />
      </span>
      AIエージェント
    </span>
  );
}

function SectionTitle({ id, title, lead }: { id: string; title: string; lead?: ReactNode }) {
  return (
    <div>
      <h2 id={id} className="text-2xl font-bold tracking-normal">{title}</h2>
      {lead && <p className="mt-2 text-[15px] leading-[1.8] text-[#4c4c4c]">{lead}</p>}
    </div>
  );
}

/** 答えの例の棒グラフ。最大値を 117px の高さに合わせる（1億円 ≒ 1px） */
function ExampleChart() {
  const max = Math.max(...EXAMPLE_SERIES.map(s => s.oku));
  return (
    <div
      role="img"
      aria-label={`花粉症対策の予算の推移。${EXAMPLE_SERIES.map(s => `${s.fiscalYear}年度約${s.label}円`).join('、')}`}
      className="max-w-[520px] rounded-xl border border-[#e5e5e5] px-2 pt-4 pb-3 text-[11px] tabular-nums min-[380px]:text-xs sm:px-[18px]"
    >
      <div className="grid h-[150px] auto-cols-fr grid-flow-col items-end gap-1 border-b border-[#b1b1b1] sm:gap-3.5">
        {EXAMPLE_SERIES.map(s => (
          <div key={s.fiscalYear} className="flex h-full flex-col items-center justify-end">
            <b className="mb-1 whitespace-nowrap">{s.label}</b>
            <i
              className="block w-[70%] rounded-t-[3px] bg-primary"
              style={{ height: `${Math.max(2, Math.round((s.oku / max) * 117))}px` }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 grid auto-cols-fr grid-flow-col gap-1 text-center text-mirai-text-muted sm:gap-3.5">
        {EXAMPLE_SERIES.map(s => (
          <span key={s.fiscalYear}>{s.fiscalYear}</span>
        ))}
      </div>
      <div className="mt-1 text-right text-mirai-text-muted">年度別の予算現額</div>
    </div>
  );
}

/**
 * 「自分で分析する」ページ。ふだん使っている AI に依頼文を貼るだけで分析できることを伝え、
 * 何度も使う人（MCP とスキル）・本格的に分析したい人（コーディングエージェント）への道と、作例を置く。
 * 文言とデータは ./content.ts。依頼文の先頭の /ai は app/ai/route.ts。
 */
export default function AnalyzePage() {
  return (
    <div className="flex min-h-screen flex-col bg-background text-mirai-text">
      <AppHeader current="/" />

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-[72px] px-4 pt-6 pb-20 sm:px-6 lg:px-8">
        {/* ヒーロー：すぐ試せるボタンと3ステップ。スマホでは画面の端まで広げ、入れ子の余白を詰めて本文の幅を確保する */}
        <section aria-labelledby="h-hero" className="-mx-4 flex flex-col gap-5 bg-mirai-gradient px-4 py-6 sm:mx-0 sm:rounded-3xl sm:p-10 lg:p-14">
          <h1 id="h-hero" className="text-[28px]/[1.35] font-bold tracking-normal [word-break:auto-phrase] sm:text-[44px]/[1.35]">
            あなたの手元でも
            <br />
            国の予算を分析してみよう。
          </h1>
          <p className="text-base leading-[1.9] font-medium [word-break:auto-phrase]">
            専門知識もプログラミングも要りません。
            <br />
            ふだん使っているAIと会話しながら、気になる分野の集計やグラフづくりができます。
          </p>
          <QuickTry />

          <div className="flex flex-col gap-4 rounded-[20px] bg-white px-3 py-4 shadow-[0_12px_32px_-16px_rgba(15,94,82,.45)] sm:p-6">
            <h2 className="text-lg leading-normal font-bold">自分の知りたいことで試すには</h2>
            <ol className="flex flex-col gap-[18px]">
              {/* 1. この文をコピーする 2. 書き換える 3. 貼って送る（「〇〇で試す」と答えの例） */}
              <PromptComposer
                // 答えの例。チャット画面と同じ並び（自分は右寄せの吹き出し、AI は左）
                example={
                  <div aria-label="答えの例" className="flex min-w-0 flex-col gap-[18px] rounded-[14px] border border-[#e5e0d6] px-3 pt-5 pb-[22px] sm:px-8">
                    <p className={`${BUBBLE} self-end whitespace-pre-wrap sm:max-w-[560px]`}>{PROMPT_TEXT}</p>

                    <div className="flex flex-col gap-1.5">
                      <AgentLabel />
                      <div className="flex max-w-[760px] min-w-0 flex-col gap-3.5 text-sm leading-[1.9]">
                        <p>
                          事業名に「花粉」が入る国の事業の予算は、2021〜2023年度は毎年<b>約1億円</b>でした。2024年度に<b>約117億円</b>に増え、2025年度は約112億円、2026年度は現時点で約59億円です。
                        </p>
                        <ExampleChart />
                        <div className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] font-bold text-primary-accent">
                          <a href="/quality?fiscalYear=2024&detail=3352#pd-money" className="underline-offset-4 hover:underline">
                            2021・2022年度の事業を見る ↗
                          </a>
                          <a href={`/subcontracts/${EXAMPLE_MAIN_PROJECT.pid}?fiscalYear=2024`} className="underline-offset-4 hover:underline">
                            2024年度の主な事業を見る ↗
                          </a>
                        </div>
                        <p>事業名に「花粉」が入らない関連事業は含まないため、花粉症対策全体の予算はこの集計だけでは分かりません。</p>
                        <p className="text-xs text-mirai-text-subtle">2024〜2026年版の行政事業レビューシートから、終了した事業も含めて年度ごとに集計しました。2026年度の執行額は未確定です。</p>
                        <p className="text-[11px] text-mirai-text-muted">{ATTRIBUTION_TEXT}</p>
                      </div>
                    </div>

                    <p className={`${BUBBLE} self-end sm:max-w-[560px]`}>なんで2024年度にこんなに増えたの？</p>

                    <div className="flex flex-col items-start gap-1.5">
                      <AgentLabel />
                      <p role="status" className="inline-flex items-center gap-2.5 text-[13px] text-mirai-text-muted">
                        <span aria-hidden="true" className="inline-flex gap-[5px]">
                          {[0, 200, 400].map(delay => (
                            <span key={delay} className="size-1.5 animate-pulse rounded-full bg-primary motion-reduce:animate-none" style={{ animationDelay: `${delay}ms` }} />
                          ))}
                        </span>
                        急に増えた理由を、事業の中身から調べています…
                      </p>
                    </div>
                  </div>
                }
              />
            </ol>
            <p className="border-t border-[#eee] pt-3.5 text-xs leading-[1.8] text-mirai-text-muted">
              ※ Webページを読み込む機能を持つAIが必要です。検証済みのモデル：{VERIFIED_MODELS.models.join('、')}（{VERIFIED_MODELS.asOf}時点）。そのほかのAIでは、正しく動作しない場合があります。
              <br />
              {CAVEATS.aiAnswer}
            </p>
          </div>
        </section>

        {/* さらに掘り下げて */}
        <section aria-labelledby="h-more" className="flex flex-col gap-5">
          <SectionTitle id="h-more" title="さらに掘り下げて分析したい方へ" lead="何度も分析する方や、より効率よく、本格的に分析したい方には、次の方法がおすすめです。" />
          <div className="flex flex-wrap items-start gap-4">
            <McpCard clients={CONNECT_CLIENTS} skillHref={SKILL_ZIP_HREF} caveat={CAVEATS.mcpSteps} />
            <AgentCard tabs={AGENT_TABS} note={AGENT_NOTE} caveat={CAVEATS.agent} />
          </div>
          <details className="rounded-[20px] border border-[#d2d2d2] bg-card px-6 py-4 text-sm leading-relaxed">
            <summary className="cursor-pointer text-base font-bold">元のCSVや概算要求の明細を取得</summary>
            <div className="mt-4 grid gap-5 sm:grid-cols-2 [&_a]:text-primary-accent [&_a]:underline [&_a]:underline-offset-4">
              <div className="space-y-2">
                <h3 className="font-bold">行政事業レビューの予算・執行サマリ</h3>
                <p>内閣官房の「2-1」のCSVです。公開後の更新により、このサイトの取得時と金額や空欄が異なる場合があります。作例では2025年版を再取得して比較しました。</p>
                <ul className="flex flex-wrap gap-x-3 gap-y-2">
                  {RS_CSV_SUMMARIES.map(file => (
                    <li key={file.sheetYear}><a href={file.url}>{file.sheetYear}年版（ZIP）</a></li>
                  ))}
                </ul>
                <p className="flex flex-wrap gap-x-3 gap-y-2"><a href={RS_CSV_INDEX_PATH}>公式リンク一覧（JSON）</a><a href={RS_CSV_TERMS}>RSの利用規約</a></p>
              </div>
              <div className="space-y-2">
                <h3 className="font-bold">{REQUESTED_FY}年度の概算要求</h3>
                <p>チームみらいが各府省・機関の明細表から科目と金額を整理し、円に換算しました。小計や総計も含むため、全行を足すと重複します。</p>
                <p><a href={REQUEST_DOWNLOAD_PATH} download>抽出した全明細（JSON.gz）</a></p>
                <p className="flex flex-wrap gap-x-3 gap-y-2"><a href={REQUEST_INDEX_URL}>財務省の掲載先一覧</a><Link href={REQUEST_TERMS_PATH}>掲載元別の利用条件</Link></p>
              </div>
            </div>
          </details>
        </section>

        {/* 作例 */}
        <section aria-labelledby="h-case" className="flex flex-col gap-5">
          <SectionTitle
            id="h-case"
            title="AIと一緒に、こんな分析もできます"
            lead="チームみらいのメンバーが、政府予算ビューのデータを使ってAIと一緒にまとめたレポートです。AIへの頼み方と手順も公開しているので、同じ方法で確かめられます。"
          />
          <article className="grid overflow-hidden rounded-[20px] border-2 border-mirai-text bg-white lg:grid-cols-2">
            <a
              href={REPORT_HREF}
              className="relative flex min-h-80 flex-col justify-between gap-6 overflow-hidden border-b border-mirai-text bg-white p-9 text-[#111312] no-underline lg:border-r lg:border-b-0"
            >
              <FallingBills />
              <span className="relative -mx-9 -mt-9 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 bg-mirai-text px-5 py-3 text-[13px] font-bold tracking-[.06em] text-white">
                <span>政府予算ビューで分析してみた！</span>
                <span className="opacity-55">｜</span>
                <span className="inline-flex items-center gap-2">
                  作：永田町エンジニアチーム
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/examples/supplementary-budget/eddie.jpg" alt="" width={24} height={24} className="size-6 rounded-full object-cover shadow-[0_0_0_1.5px_rgba(255,255,255,.85)]" />
                  エディ
                </span>
              </span>
              <span className="relative inline-flex items-center gap-2.5 text-xs font-bold tracking-[.2em] text-[#D7372B]">
                <i aria-hidden="true" className="block h-0.5 w-6 bg-[#D7372B]" />
                分析してみた｜補正予算
              </span>
              <span className="relative text-[clamp(30px,2.9vw,40px)] leading-[1.25] font-black tracking-[.02em] text-mirai-text">
                「補正予算は
                <br />
                <em className="text-[#D7372B] not-italic">ほとんど精査されない</em>」
                <br />
                って本当？
              </span>
              <span className="relative inline-flex items-center gap-2 self-start rounded-full bg-mirai-text px-5 py-2.5 text-sm font-bold text-white">レポートを読む ↗</span>
            </a>
            <div className="flex min-w-0 flex-col gap-[18px] p-8">
              <p className="text-[15px] leading-[1.9]">
                とあるドラマで語られていた<b>「補正予算はほとんど精査されない」</b>というセリフが本当かどうか、実際のデータで確かめてみました。
              </p>
              <div>
                <p className="mb-2.5 text-[13px] font-bold text-mirai-text-muted">やったこと</p>
                <ol className="flex flex-col gap-2">
                  {CASE_STEPS.map((text, i) => (
                    <li key={text} className="flex items-baseline gap-3 text-sm leading-[1.7]">
                      <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-full bg-mirai-text text-xs font-bold text-white">{i + 1}</span>
                      <span>{text}</span>
                    </li>
                  ))}
                </ol>
              </div>
              <a href={`${REPORT_HREF}#how`} className="mt-auto inline-flex min-h-11 items-center self-start rounded-full border border-mirai-text bg-white px-5 text-sm font-bold text-mirai-text no-underline hover:bg-mirai-surface">
                AIへの頼み方と手順を見る
              </a>
              <p className="text-xs leading-[1.7] text-[#8a8a8a]">※ このレポートはメンバー個人による分析です。チームみらいの公式見解ではありません。</p>
            </div>
          </article>
        </section>

        {/* 出典・よくある質問 */}
        <section aria-labelledby="h-terms" className="flex flex-wrap gap-4">
          <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-3.5 rounded-[20px] border border-[#d2d2d2] bg-card p-7">
            <h2 id="h-terms" className="text-[22px] font-bold tracking-normal">分析を公開するときは</h2>
            <p className="text-sm leading-[1.9] text-[#404040]">このサイトの集計を使うときは、使った資料に合わせて出典を書いてください。行政事業レビューの例です。</p>
            <pre className="overflow-x-auto rounded-xl bg-mirai-text p-4 font-mono text-[13px] leading-relaxed break-all whitespace-pre-wrap text-white">{ATTRIBUTION_TEXT}</pre>
            <p className="text-sm leading-relaxed">公式CSVを直接集計した場合は、公開元・年版・URLと、誰がどう集計したかを示してください。<Link href="/terms#ip" className="text-primary-accent underline">出典と利用条件</Link></p>
          </div>
          <div className="flex flex-[1_1_320px] flex-col gap-3 rounded-[20px] border border-[#d2d2d2] bg-card p-7 text-sm leading-[1.85]">
            <p className="text-base font-bold">よくある質問</p>
            <p>
              <b>無料のAIでも使える？</b>
              <br />
              Webページを読めるAIなら試せます。ただし検証済みなのは上に挙げたモデルだけで、そのほかのAIでは正しく動かない場合があります。
            </p>
            <p>
              <b>答えが正しいか不安</b>
              <br />
              AIは数字と一緒に、サイトで確かめるためのリンクを返します。気になる数字はそこで確かめてください。回答の内容をチームみらいが保証するものではありません。
            </p>
          </div>
        </section>
      </main>

      <footer className="bg-mirai-text px-4 py-7 text-xs leading-[1.9] text-white sm:px-6 lg:px-8">
        <div className="mx-auto max-w-6xl">
          <p className="font-bold">チームみらい</p>
          <p className="mt-1 text-white/80">
            行政事業レビュー見える化サイト（RS）、財務省 予算書・決算書データベース、各府省・機関の概算要求書などをチームみらいが加工したもので、国が作成したものではありません。AIによる評価はスクリーニングであり、結論ではありません。
          </p>
          <LegalLinks />
        </div>
      </footer>
    </div>
  );
}
