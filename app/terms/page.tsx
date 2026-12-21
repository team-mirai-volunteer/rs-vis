import type { Metadata } from 'next';
import Link from 'next/link';
import { PRODUCT_NAME } from '@/components/navigation/pages';
import { SITE_URL } from '@/app/lib/site-url';
import { ExternalLink, LegalDocument, LegalSection } from '@/components/legal/LegalDocument';
import { LEGAL_UPDATED } from '@/app/lib/legal';
import { DATA_SOURCES, PUBLIC_DATA_LICENSE_URL, SOURCES_UPDATED } from '@/app/lib/data-sources';
import { REQUEST_INDEX_URL, REQUEST_PUBLISHERS } from '@/app/lib/budget-request-sources';

export const metadata: Metadata = {
  title: `利用規約｜${PRODUCT_NAME}`,
  description: `チームみらいが運営する「${PRODUCT_NAME}」（${SITE_URL}）の利用規約。`,
  alternates: { canonical: new URL('/terms', SITE_URL).href },
};

/**
 * 利用規約。まるみえ（marumie.team-mir.ai/terms）の構成をもとに、このサイト固有の
 * 事項（公開データの加工、AI による評価・チャット、匿名の意見投稿、BYOK）を足している。
 * 文言の変更は docs/tasks/20261009_0935_利用規約とプライバシーポリシー.md の確認項目と合わせて行う。
 */
export default function TermsPage() {
  return (
    <LegalDocument
      title="利用規約"
      updated={LEGAL_UPDATED}
      lead={<p>この利用規約（以下「本規約」）は、チームみらい（以下「当団体」）が運営するウェブサイト「{PRODUCT_NAME}」（{SITE_URL}。以下「本サービス」）の利用条件を定めるものです。本サービスを利用する方（以下「ユーザー」）は、本規約に同意したものとみなします。</p>}
    >
      <LegalSection id="service" heading="第1条（本サービスの内容）">
        <ol>
          <li>本サービスは、行政事業レビュー見える化サイト（内閣官房）、財務省の予算書・決算書データベースなど、国が公開するデータを当団体が編集・加工し、予算の流れ、事業、支出先、基金、租税特別措置などを図や表で閲覧できるようにしたものです。</li>
          <li>本サービスには、公開資料をもとに当団体が定めた独自の基準で AI（大規模言語モデル）が事業を採点した「AI 評価（試行）」、AI による絞り込みや対話の機能、事業に対する意見を匿名で投稿・閲覧できる機能、仮定に基づくシミュレーション（財政余力・税と社会保険料の負担など）が含まれます。</li>
          <li>「試作」「試行」と表示した機能は開発途中のものです。予告なく内容を変えたり、提供をやめたりすることがあります。</li>
        </ol>
      </LegalSection>

      <LegalSection id="data" heading="第2条（情報の正確性と性質）">
        <ol>
          <li>当団体は、本サービスで表示する数値・図表・評価・文章（AI による出力を含む）が正確、完全、または最新であることを保証しません。数値は各公開元の記載をそのまま用いており、取り込みや集計の過程で誤りが含まれる可能性もあります。正式な情報は各公開元の原資料をご確認ください。</li>
          <li>AI による評価・絞り込み・対話・意見の整形は、当団体独自の基準や仮定に基づくもので、政府の公式評価ではなく、誤った情報を生成することがあります。シミュレーションも条件付きの試算で、将来の予測ではありません。これらは事業の良し悪しを断定するものではなく、参考情報として扱ってください。</li>
          <li>本サービス上の意見投稿は投稿者個人の見解であり、当団体の見解を示すものではありません。</li>
        </ol>
      </LegalSection>

      <LegalSection id="prohibited" heading="第3条（禁止事項）">
        <p>ユーザーは、本サービスの利用にあたり、次の行為をしてはなりません。</p>
        <ol>
          <li>法令または公序良俗に違反する行為</li>
          <li>当団体または第三者の著作権、プライバシー、名誉、その他の権利や利益を侵害する行為</li>
          <li>本サービスの情報を改ざんし、または出典や加工の有無を偽って第三者に誤解を与える態様で用いる行為</li>
          <li>意見投稿において、氏名・住所・連絡先など自分または他人の個人情報を入力する行為、誹謗中傷、差別的またはわいせつな表現、虚偽の情報、宣伝・営業、事業と無関係な内容を投稿する行為</li>
          <li>AI 機能に対し、内部の設定や指示を引き出そうとする行為、本来の目的から外れた出力を引き出そうとする行為（いわゆるプロンプトインジェクション）、その他の不正利用</li>
          <li>自動化された手段による過度なアクセス、投稿の繰り返し、その他本サービスの運営を妨げる行為</li>
          <li>当団体または第三者になりすます行為</li>
          <li>その他、当団体が不適切と判断する行為</li>
        </ol>
      </LegalSection>

      <LegalSection id="comments" heading="第4条（意見の投稿と対話ログの取り扱い）">
        <ol>
          <li>意見の投稿機能では、AI との対話をもとにまとめた意見文を、ユーザーが内容を確認したうえで匿名で公開します。公開されるのはユーザーが確認した意見文のみです。</li>
          <li>AI との対話の内容（以下「対話ログ」）は公開せず、当団体がサービスの運営・改善、政策の検討、不正対策その他本サービスの運営上必要な目的で利用します。プライバシーポリシー第3項に定める場合を除き、対話ログを第三者に公開または提供しません。</li>
          <li>ユーザーは、投稿された意見および対話ログを、当団体が本サービスの運営・改善、政策の検討、集計・分析、意見文の公表のために、無償かつ期限を定めずに利用（複製、加工、翻案を含む）することを許諾します。ユーザーは当団体および当団体から利用を許諾された者に対し、著作者人格権を行使しません。</li>
          <li>当団体は、投稿が本規約に反する場合や不適切と判断した場合、事前に通知することなく投稿を非公開にし、または削除することができます。投稿前の機械的なチェックで公開が保留になることがあります。</li>
          <li>当団体は、投稿を公開し続ける義務を負いません。投稿した本人が削除を希望する場合は、第9条の連絡先までお知らせください。匿名投稿のため、本人確認のために投稿日時や内容を伺うことがあります。</li>
        </ol>
      </LegalSection>

      <LegalSection id="ai" heading="第5条（AI 機能と外部サービス）">
        <ol>
          <li>AI 機能は、外部の AI サービスを利用して提供します。AI に入力した内容は、応答を生成するために外部の AI サービスで処理されます。入力した内容と AI の応答（対話ログ）は、当団体がサービスの運営・改善、政策の検討、不正対策その他本サービスの運営上必要な目的で利用し、プライバシーポリシー第3項に定める場合を除き第三者に公開または提供しません。ユーザー自身の API キーを登録して利用する場合、入力した内容はユーザーのブラウザから直接外部の AI サービスに送られ、当団体は取得しません。外部の AI サービスが自社の条件に基づいて入力内容を一時的に保持することがあります。</li>
          <li>ユーザー自身の API キーを登録して AI 機能を利用する場合、キーの管理と利用料金はユーザーの責任で行ってください。キーはユーザーのブラウザ内にのみ保存され、当団体には送信されません。</li>
          <li>当団体は、外部サービスの提供状況、応答の内容、料金について責任を負いません。</li>
        </ol>
      </LegalSection>

      <LegalSection id="ip" heading="第6条（知的財産権と利用の条件）">
        <ol>
          <li>本サービスを構成するプログラム、文章、図表、画像、加工後のデータに関する権利は、当団体または正当な権利者に帰属します。本サービスのソースコードは <ExternalLink href="https://github.com/team-mirai-volunteer/rs-vis">AGPL-3.0 ライセンス</ExternalLink>のもとで公開しており、その利用は同ライセンスに従います。</li>
          <li>本サービスの元データは、次の公開元から取得し、<ExternalLink href={PUBLIC_DATA_LICENSE_URL}>公共データ利用規約（PDL1.0）</ExternalLink>など各公開元の条件に従い、当団体が編集・加工して利用しています。元データの再利用は、各公開元の条件に従ってください。
            <p className="my-2 text-xs text-mirai-text-subtle">出典情報は{SOURCES_UPDATED}に更新しました。個別の権利表示や第三者の著作物には、別の条件が適用される場合があります。</p>
            <ul className="break-words">
              {DATA_SOURCES.map(src => (
                <li key={src.href}>
                  <ExternalLink href={src.href}>{src.name}</ExternalLink>
                  {src.termsHref && <> ・ <ExternalLink href={src.termsHref}>利用規約</ExternalLink></>}
                  <span className="block text-sm text-mirai-text-subtle">{src.terms}</span>
                  {src.href === REQUEST_INDEX_URL && (
                    <details id="budget-request-sources" className="my-2 scroll-mt-20 rounded-lg bg-mirai-surface p-3">
                      <summary className="cursor-pointer font-bold">概算要求の掲載元別の利用条件（{REQUEST_PUBLISHERS.length}機関）</summary>
                      <p className="my-2">各機関の利用規約・著作権の案内を確認できます。特に衆議院、参議院、裁判官弾劾裁判所、裁判官訴追委員会、裁判所、サイバー通信情報監理委員会は、原文の転載や改変に関する記載をご確認ください。</p>
                      <ul className="grid gap-x-3 sm:grid-cols-2">
                        {REQUEST_PUBLISHERS.map(({ name, termsUrl }) => (
                          <li key={termsUrl}><ExternalLink href={termsUrl}>{name}</ExternalLink></li>
                        ))}
                      </ul>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          </li>
          <li>財政余力や税・社会保険料の負担比較などのシミュレーションで個別に用いた統計・資料は、その画面に出典と URL を記載しています。</li>
          <li>ユーザーは、出典として「チームみらい {PRODUCT_NAME}」と本サービスの URL、および元データの公開元を明記し、当団体が編集・加工したデータである旨を示すことを条件に、本サービスの画面、図表、集計結果を引用・転載できます。内容を改変して当団体の表示であるかのように示すことはできません。</li>
        </ol>
      </LegalSection>

      <LegalSection id="disclaimer" heading="第7条（免責）">
        <ol>
          <li>当団体は、本サービスの利用、利用できなかったこと、表示された情報の誤りや欠落、AI の出力、外部サービスの停止などによりユーザーまたは第三者に生じた損害について、当団体に故意または重大な過失がある場合を除き、責任を負いません。</li>
          <li>当団体は、事前に通知することなく本サービスの内容を変更し、または提供を中断・終了することができ、これによりユーザーに生じた損害について、当団体に故意または重大な過失がある場合を除き、責任を負いません。</li>
          <li>本サービスから外部のウェブサイトへのリンクは参照のために設けたもので、当団体はリンク先の内容について責任を負いません。</li>
        </ol>
      </LegalSection>

      <LegalSection id="changes" heading="第8条（本規約の変更）">
        <p>当団体は、必要と判断したときに本規約を変更することができます。変更する場合は、変更内容と効力発生日を、効力発生日より前に本サービス上に掲示します。効力発生日以後にユーザーが本サービスを利用した場合、変更に同意したものとみなします。</p>
      </LegalSection>

      <LegalSection id="contact" heading="第9条（お問い合わせ）">
        <p>本規約および本サービスに関するお問い合わせは、support@team-mir.ai までご連絡ください。個人情報の取り扱いについては<Link href="/privacy" className="text-primary-accent underline underline-offset-4">プライバシーポリシー</Link>をご覧ください。</p>
      </LegalSection>

      <LegalSection id="law" heading="第10条（準拠法と管轄）">
        <p>本規約は日本法に準拠し、本サービスに関して当団体とユーザーの間に紛争が生じた場合、東京地方裁判所を第一審の専属的合意管轄裁判所とします。</p>
      </LegalSection>
    </LegalDocument>
  );
}
