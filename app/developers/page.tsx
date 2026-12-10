import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, ArrowUpRight, Bot, Code2, Database, FileText } from 'lucide-react';
import { AppHeader } from '@/components/navigation/AppHeader';
import { LegalLinks } from '@/components/legal/LegalLinks';
import { PRODUCT_NAME } from '@/components/navigation/pages';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConnectTabs } from '@/components/developers/ConnectTabs';
import { SITE_URL } from '@/app/lib/site-url';
import { PUBLIC_DATA_LICENSE_URL } from '@/app/lib/data-sources';
import {
  ATTRIBUTION_TEXT,
  CONNECT_CLIENTS,
  DATA_RULES,
  MCP_ENDPOINT,
  MCP_TOOL_GUIDE,
  PAGE_URL,
  PLANNED,
  PUBLIC_ORIGIN,
  REPO_URL,
  REPORT_HREF,
  REST_ENDPOINTS,
  SAMPLE_QUESTIONS,
  SKILL_RAW_URL,
  SKILL_URL,
} from './content';

const TITLE = 'あなたの手元でも、国の予算を分析してみよう。';
const DESCRIPTION =
  `${PRODUCT_NAME}のデータを、お使いの AI（Claude・ChatGPT など）やプログラムから使うための案内です。MCP サーバー・分析スキル・β版の API を、登録なしで使えます。`;

export const metadata: Metadata = {
  title: `開発者・分析者向け｜${PRODUCT_NAME}`,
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

const TEXT_LINK = 'font-bold text-primary-accent underline underline-offset-4 hover:opacity-80';

/** 見出しの上の小さなラベル + h2 + リード。セクションの形をそろえる */
function SectionHeading({ id, label, title, lead }: { id: string; label: string; title: string; lead?: ReactNode }) {
  return (
    <div className="mb-5 max-w-3xl">
      <p className="text-xs font-bold tracking-normal text-primary-accent">{label}</p>
      <h2 id={id} className="mt-1 text-xl font-bold tracking-normal sm:text-2xl">{title}</h2>
      {lead && <p className="mt-2 text-[15px] leading-relaxed text-mirai-text-subtle">{lead}</p>}
    </div>
  );
}

function Code({ children }: { children: ReactNode }) {
  return <code className="rounded bg-mirai-surface px-1.5 py-0.5 font-mono text-[0.9em]">{children}</code>;
}

/**
 * 開発者・分析者向けページ。オープンデータプラットフォームとしての入口（MCP・スキル・β の REST API）と、
 * それを使った作例（エディの補正予算の分析）への導線をまとめる。
 * 載せるのは今動いているものだけ。未実装の計画は「準備中」に名前だけ並べる（文言とデータは ./content.ts）。
 */
export default function DevelopersPage() {
  const toolCount = MCP_TOOL_GUIDE.reduce((n, g) => n + Object.keys(g.tools).length, 0);

  return (
    <div className="flex min-h-screen flex-col bg-background text-mirai-text">
      <AppHeader current="/" />

      <main className="mx-auto w-full max-w-6xl flex-1 space-y-16 px-4 py-6 sm:px-6 lg:px-8">
        {/* Hero */}
        <section aria-labelledby="dev-hero" className="rounded-3xl bg-mirai-gradient p-6 sm:p-10">
          <p className="flex items-center gap-2 text-xs font-bold tracking-normal">
            {PRODUCT_NAME}｜開発者・分析者向け <Badge variant="muted">β</Badge>
          </p>
          <h1 id="dev-hero" className="mt-3 text-2xl/9 font-bold tracking-normal sm:text-4xl/[1.35]">
            あなたの手元でも、
            <br />
            国の予算を分析してみよう。
          </h1>
          <p className="mt-4 max-w-3xl text-[15px] leading-relaxed font-medium sm:text-base">
            専門知識やプログラミングは要りません。お使いの AI につなげば、気になる分野の集計や表づくりを、会話しながら一緒に進められます。
            データは国の約5,000の事業と約2万7,000の支出先。チームみらいの議員と政策スタッフも、同じデータとツールで調べています。
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button asChild size="lg">
              <a href="#connect">
                AIにつなぐ <ArrowRight />
              </a>
            </Button>
            <Button asChild variant="outline" size="lg">
              <a href={REPORT_HREF}>作例を読む</a>
            </Button>
          </div>
          <dl className="mt-8 grid gap-3 text-sm sm:grid-cols-3">
            {[
              ['登録', 'APIキーも登録も不要'],
              ['料金', '無料（サーバー側で AI は動かさず、データを返すだけ）'],
              ['データ', '行政事業レビュー・財務省 予算書などの公開データを加工'],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-white/70 px-4 py-3">
                <dt className="text-xs font-bold text-mirai-text-muted">{k}</dt>
                <dd className="mt-0.5 font-bold">{v}</dd>
              </div>
            ))}
          </dl>
        </section>

        {/* やりたいことから選ぶ */}
        <section aria-labelledby="ways">
          <SectionHeading id="ways" label="WAYS" title="やりたいことから選ぶ" lead="中身のデータはどれも同じです。使う道具に合わせて入口を選んでください。" />
          <div className="grid gap-4 md:grid-cols-3">
            {[
              { icon: Bot, tag: 'MCP + スキル', title: 'お使いのAIに聞く', body: 'Claude や ChatGPT につなぐと、会話の中で AI がデータを引いて集計し、表やグラフまで作ります。プログラムは書きません。', href: '#connect', cta: 'AIにつなぐ' },
              { icon: Code2, tag: 'REST API（β）', title: 'プログラムから使う', body: 'サイトの画面が使っている API を、事業・支出先の検索や事業1件の詳細の取得に使えます。形式は変わることがあります。', href: '#rest', cta: 'APIを見る' },
              { icon: Database, tag: '準備中', title: '全件を手元で分析する', body: '全事業・全支出先を CSV・Parquet で配る一括データを準備しています。いまは MCP と API をお使いください。', href: '#planned', cta: '準備中のもの' },
            ].map(w => (
              <a key={w.title} href={w.href} className="group flex flex-col gap-3 rounded-2xl border border-mirai-border bg-card p-5 shadow-xs transition-colors hover:border-primary">
                <span className="flex items-center gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-mirai-surface-teal text-primary-accent">
                    <w.icon className="size-5" aria-hidden="true" />
                  </span>
                  <span className="text-xs font-bold text-mirai-text-muted">{w.tag}</span>
                </span>
                <span className="text-base font-bold">{w.title}</span>
                <span className="flex-1 text-sm leading-relaxed text-mirai-text-subtle">{w.body}</span>
                <span className="inline-flex items-center gap-1 text-sm font-bold text-primary-accent">
                  {w.cta} <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                </span>
              </a>
            ))}
          </div>
        </section>

        {/* 作例 */}
        <section aria-labelledby="example">
          <SectionHeading id="example" label="EXAMPLE" title="作例：このデータで、ここまでできる" lead="このページの MCP とデータを使って作った分析です。" />
          <a href={REPORT_HREF} className="group grid gap-5 rounded-2xl border border-mirai-border bg-card p-5 shadow-xs transition-colors hover:border-primary sm:p-7 md:grid-cols-[1fr_auto] md:items-center">
            <div>
              <p className="flex items-center gap-2 text-xs font-bold text-[#D7372B]">
                <FileText className="size-4" aria-hidden="true" /> 分析してみた｜補正予算
              </p>
              <h3 className="mt-2 text-xl font-bold tracking-normal sm:text-2xl">「補正予算はほとんど精査されない」って本当？</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-mirai-text-subtle">
                補正予算の審議の短さ、補正予算だけで5年続く事業、補正予算で新設された事業の説明の薄さを、3つの問いに分けて確かめた分析です。
              </p>
              <p className="mt-3 text-xs leading-relaxed text-mirai-text-muted">
                作：永田町エンジニアチーム エディ。個人の作例で、チームみらいの公式見解ではありません。
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-sm font-bold text-primary-accent">
              分析を読む <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
            </span>
          </a>
        </section>

        {/* AI につなぐ */}
        <section aria-labelledby="connect-heading" id="connect" className="scroll-mt-24">
          <SectionHeading
            id="connect-heading"
            label="CONNECT"
            title="お使いのAIにつなぐ"
            lead={<>MCP サーバーを登録すると、AI がこのサイトのデータを直接引いて答えます。分析スキルを足すと、データの読み方の注意まで踏まえてくれます。</>}
          />
          <ConnectTabs clients={CONNECT_CLIENTS} />
          <p className="mt-3 text-sm leading-relaxed text-mirai-text-subtle">
            エンドポイント <Code>{MCP_ENDPOINT}</Code>（Streamable HTTP・認証なし・状態を持たない）。サーバー側で AI は動かさず、データを返すだけです。
          </p>

          <div className="mt-6 grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-mirai-border bg-card p-5 shadow-xs">
              <p className="text-xs font-bold text-mirai-text-muted">SKILL</p>
              <h3 className="mt-1 text-base font-bold">分析スキル rs-vis-data</h3>
              <p className="mt-2 text-sm leading-relaxed text-mirai-text-subtle">
                金額の単位、年度の数え方、「その他」の扱い、AI評価を断定しない書き方など、読み違えやすい点と調べ方の手順をまとめた指示書（Markdown 1枚）です。
                Claude Code ではスキルとして、ほかの AI ではプロジェクトの指示やカスタム指示に貼って使えます。
              </p>
              <div className="mt-4 flex flex-wrap gap-4 text-sm">
                <a href={SKILL_RAW_URL} className={TEXT_LINK} target="_blank" rel="noopener noreferrer">SKILL.md を開く</a>
                <a href={SKILL_URL} className={TEXT_LINK} target="_blank" rel="noopener noreferrer">GitHub で見る</a>
              </div>
            </div>
            <div className="rounded-2xl border border-mirai-border bg-card p-5 shadow-xs">
              <p className="text-xs font-bold text-mirai-text-muted">TRY</p>
              <h3 className="mt-1 text-base font-bold">つないだら、こう聞いてみる</h3>
              <ul className="mt-3 space-y-2 text-sm">
                {SAMPLE_QUESTIONS.map(q => (
                  <li key={q} className="rounded-xl bg-mirai-surface px-3 py-2">「{q}」</li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* MCP ツール */}
        <section aria-labelledby="tools">
          <SectionHeading
            id="tools"
            label="MCP TOOLS"
            title="MCPでAIができること"
            lead={<>ツールは{toolCount}個。どのツールにも年度の引数 <Code>year</Code>（シート年度。省略時は <Code>{'"2024"'}</Code>）があります。AI が問いに合わせて選ぶので、名前を覚える必要はありません。</>}
          />
          <div className="space-y-6">
            {MCP_TOOL_GUIDE.map(group => (
              <div key={group.label}>
                <h3 className="mb-2 text-sm font-bold">{group.label}</h3>
                <div className="overflow-x-auto rounded-2xl border border-mirai-border bg-card">
                  <table className="w-full min-w-[640px] text-left text-sm">
                    <thead className="bg-mirai-surface text-xs text-mirai-text-muted">
                      <tr>
                        <th scope="col" className="px-4 py-2 font-bold">ツール</th>
                        <th scope="col" className="px-4 py-2 font-bold">何をするか</th>
                        <th scope="col" className="px-4 py-2 font-bold">聞き方の例</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(group.tools).map(([name, t]) => (
                        <tr key={name} className="border-t border-mirai-border align-top">
                          <td className="px-4 py-2.5 font-mono text-[13px] whitespace-nowrap">{name}</td>
                          <td className="px-4 py-2.5 leading-relaxed">{t.what}</td>
                          <td className="px-4 py-2.5 leading-relaxed text-mirai-text-subtle">「{t.ask}」</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* REST API */}
        <section aria-labelledby="rest-heading" id="rest" className="scroll-mt-24">
          <SectionHeading
            id="rest-heading"
            label="REST API（β）"
            title="プログラムから使う"
            lead={<>サイトの画面が使っている API のうち、外から使っても意味が通るものです。どれも GET・認証なし・JSON を返します。β版のため、形式は予告なく変わることがあります。</>}
          />
          <div className="overflow-x-auto rounded-2xl border border-mirai-border bg-card">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-mirai-surface text-xs text-mirai-text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2 font-bold">パス</th>
                  <th scope="col" className="px-4 py-2 font-bold">返すもの</th>
                  <th scope="col" className="px-4 py-2 font-bold">例</th>
                </tr>
              </thead>
              <tbody>
                {REST_ENDPOINTS.map(e => (
                  <tr key={e.path} className="border-t border-mirai-border align-top">
                    <td className="px-4 py-2.5 font-mono text-[13px]">GET {e.path}</td>
                    <td className="px-4 py-2.5 leading-relaxed">{e.what}</td>
                    <td className="px-4 py-2.5">
                      <a href={e.example} className={TEXT_LINK} target="_blank" rel="noopener noreferrer">
                        開く
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <pre className="mt-4 overflow-x-auto rounded-xl bg-[#111312] p-4 text-[13px] leading-relaxed text-white">
            <code>{`curl '${PUBLIC_ORIGIN}/api/project-budget-history/4347'\n# 事業ID 4347（高速道路料金割引）の当初予算・予算現額・執行額の推移（1円単位）`}</code>
          </pre>
          <p className="mt-3 text-sm leading-relaxed text-mirai-text-subtle">
            短い時間に大量に呼び出すのは控えてください。全件を使う分析は、一括データの公開までお待ちください。
            ソースコードは <a href={REPO_URL} className={TEXT_LINK} target="_blank" rel="noopener noreferrer">GitHub</a> で公開しています。
          </p>
        </section>

        {/* データの約束事 */}
        <section aria-labelledby="rules">
          <SectionHeading id="rules" label="BEFORE YOU READ" title="データを読む前に" lead="読み違えやすい点です。分析スキルにも同じ内容が入っています。" />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {DATA_RULES.map(r => (
              <div key={r.title} className="rounded-2xl border border-mirai-border bg-card p-5">
                <h3 className="text-base font-bold">{r.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-mirai-text-subtle">{r.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* 出典 */}
        <section aria-labelledby="attribution">
          <SectionHeading id="attribution" label="ATTRIBUTION" title="出典の書き方" lead="記事・動画・アプリなどで使うときは、次のように出典を書いてください。" />
          <blockquote className="rounded-2xl border-l-4 border-black bg-mirai-surface px-5 py-4 text-sm leading-relaxed font-bold">{ATTRIBUTION_TEXT}</blockquote>
          <ul className="mt-4 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-mirai-text-subtle">
            <li>AI評価の点数を使うときは「公開資料に基づく独自基準の試行」であることを添えてください。政府の公式評価ではありません。</li>
            <li>
              元データの再利用は、<a href={PUBLIC_DATA_LICENSE_URL} className={TEXT_LINK} target="_blank" rel="noopener noreferrer">公共データ利用規約（PDL1.0）</a>など各公開元の条件に従ってください。
              このサイトの利用条件は<Link href="/terms" className={TEXT_LINK}>利用規約</Link>をご覧ください。
            </li>
          </ul>
        </section>

        {/* 準備中 */}
        <section aria-labelledby="planned-heading" id="planned" className="scroll-mt-24">
          <SectionHeading id="planned-heading" label="COMING" title="準備中のもの" lead="β版のあいだに、次のものを用意しています。内容や時期は変わることがあります。" />
          <ul className="space-y-2">
            {PLANNED.map(p => (
              <li key={p} className="flex items-start gap-2 rounded-xl border border-dashed border-mirai-border px-4 py-3 text-sm">
                <ArrowUpRight className="mt-0.5 size-4 shrink-0 text-mirai-text-muted" aria-hidden="true" />
                {p}
              </li>
            ))}
          </ul>
        </section>
      </main>

      <footer className="mt-16 bg-mirai-text px-4 py-6 text-xs leading-relaxed text-white sm:px-6 lg:px-8">
        <div className="mx-auto max-w-6xl">
          <p className="font-bold">チームみらい</p>
          <p className="mt-1 text-white/80">
            データは行政事業レビューシステム（RS）と財務省 予算書・決算書データベースの公開データを加工したものです。
            AI による評価はスクリーニングであり、結論ではありません。
          </p>
          <LegalLinks />
        </div>
      </footer>
    </div>
  );
}
