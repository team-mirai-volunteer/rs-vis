'use client';

/**
 * サンキー図（/budget-sankey）のヘッダーの「説明」。図の読み方・データの出典・AI 評価（政策評価スコア）の考え方をまとめ、
 * 評価に使ったプロンプトの全文はアコーディオンを開いたときだけ読み込む（public/policy-evaluation/prompt-{シート年度}.txt）。
 * 他のページ（バブルチャートなど）の「説明」と同じく、ボタンの下に浮かせて出す。
 */
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { GENERAL_REQUEST, REQUEST_OVERVIEW_PDF, SPECIAL_ACCOUNT_INDEX, requestAmount } from '@/app/lib/unified-budget/request-2027';
import { SPECIAL_GROSS, specialAmount } from '@/app/lib/unified-budget/special-request-2027';
import { HeaderHelp } from '@/client/components/HeaderHelp';
import { AI_EVALUATION_NATURE, AI_EVALUATION_TITLE, AXIS_META } from '@/client/components/quality/score-meta';
import { fiscalYearLabel, rsSheetLabel } from '@/app/lib/rs-fiscal-year';

/** プロンプトを書き出してあるシート年度。無い年度は最新の版を案内する */
const PROMPT_YEARS = [2026, 2025, 2024];

export function PromptText({ sheetYear }: { sheetYear: number }) {
  const year = PROMPT_YEARS.includes(sheetYear) ? sheetYear : PROMPT_YEARS[0];
  return year === 2026 ? <>
    <p className="mt-2 text-mirai-text-secondary">
      2026年版は、成果指標と目標のつながりの取り込みを修正し、全事業の成果設計と検証可能性を再採点しました。
    </p>
    <p className="mt-1 text-mirai-text-muted">「原票照合」で始まる所見は、実績欄の空欄と0を区別するため、原票の記載状況を表示しています。点数はAIの判定を使っています。</p>
    <PromptFile file="outcome-prompt-2026" label="再採点に使った成果設計・検証可能性の基準と点検手順" />
    <details className="mt-2">
      <summary className="cursor-pointer text-mirai-text-secondary">初回の採点基準（費用対内容・必要性・政策類型に使用）</summary>
      <p className="mt-1 text-mirai-text-muted">成果設計と検証可能性には、上の再採点の基準を適用しています。</p>
      <PromptFile file="prompt-2026" label="初回のシステムプロンプト" />
    </details>
  </> : <PromptFile key={year} file={`prompt-${year}`} label={`${rsSheetLabel(year)}（${fiscalYearLabel(year)}）の採点に使ったシステムプロンプト`} />;
}

function PromptFile({ file, label }: { file: string; label: string }) {
  const url = `/policy-evaluation/${file}.txt`;
  const [text, setText] = useState<string | null | undefined>();
  useEffect(() => {
    let cancelled = false;
    fetch(url)
      .then(res => (res.ok ? res.text() : null))
      .then(t => { if (!cancelled) setText(t); })
      .catch(() => { if (!cancelled) setText(null); });
    return () => { cancelled = true; };
  }, [url]);
  if (text === undefined) return <p role="status" className="mt-2 text-mirai-text-muted">読み込み中…</p>;
  if (text === null) return <p className="mt-2 text-mirai-text-muted">{label}を読み込めませんでした。</p>;
  const model = /^# 採点モデル: (.+)$/m.exec(text)?.[1];
  return <>
    <p className="mt-2 text-mirai-text-secondary">{label}</p>
    {model && <p className="mt-1 text-mirai-text-muted"><span className="font-bold">採点モデル</span>　{model}</p>}
    <p className="mt-1"><a href={url} target="_blank" rel="noopener noreferrer" className="whitespace-nowrap text-primary underline underline-offset-4 hover:text-primary-accent">テキストで開く ↗</a></p>
    <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-mirai-surface p-2 text-[11px] leading-relaxed text-mirai-text-secondary">{text}</pre>
  </>;
}

export function UnifiedHelp({ sheetYear, isRequest = false }: { sheetYear: number; isRequest?: boolean }) {
  const [promptOpen, setPromptOpen] = useState(false);
  return <HeaderHelp id="sankey-help" label="この図の説明">
        <h2 className="mb-2 text-[13px] font-bold">この図の読み方</h2>
        <dl className="space-y-2 text-mirai-text-subtle">
          <div><dt className="font-bold text-mirai-text">流れ</dt>
            <dd>{isRequest ? '2027年度の概算要求等を、会計 → 所管 → 項 → 事業の順に追えます。組織・勘定や目を追加すると内訳を確認できます。' : '左から、歳入 → 会計 → 所管（府省庁）→ 項 → 目 → 事業 → 支出先の順に、お金がどこからどこへ流れるかを1本の図で示します。'}帯の太さが金額です。列は右上の歯車（表示設定）で出し入れできます。</dd></div>
          <div><dt className="font-bold text-mirai-text">表示件数と「N件」</dt>
            <dd>各列は金額の大きい順に上位だけを出し、残りは「1,234事業」のような集約ノードにまとめます。上部のバーで表示件数と表示位置を変えられます。</dd></div>
          {isRequest ? <div><dt className="font-bold text-mirai-text">全会計を表示</dt>
            <dd>従来の年度と同様、国債整理基金と交付税及び譲与税配付金は初期表示で省いています。歯車から大きな特別会計も表示できます。</dd></div> : <>
          <div><dt className="font-bold text-mirai-text">「その他」</dt>
            <dd>支出先名が「その他」の行は、行政側が上位以外の支出先をまとめて記載したものです。図の集約ノード（「N支出先」）とは別のものです。</dd></div>
          <div><dt className="font-bold text-mirai-text">落札の検索</dt>
          <dd>落札者名・法人番号（13桁）・件名で探せます。「富士通 e-Gov」のように空白で区切ると両方を含む案件に絞れます。
            「落札」を選んで「絞込」を押すと、案件に結びついた事業だけが図に残ります。「一致のみ」は推定を含む案件を除きます。
            詳細の「落札」タブでは選択中の事業や支出先に関連する案件を検索できます。案件から「検索結果に戻る」で候補に戻れます。
            落札年度は落札決定日が属する年度です。事業者別は支出の年度を引き継ぎ、前年度から推定した案件は前年度の実績を開きます。</dd></div></>}
          <div><dt className="font-bold text-mirai-text">詳細パネル</dt>
            <dd>ノードをクリックすると左に詳細が出ます。{isRequest ? '会計や所管の公表額、項の出典、事業の概要を確認できます。' : '事業なら政策評価・事業概要・予算・ブロック（委託構造）・支出先、支出先なら法人の情報・受注額・契約方式などを確認できます。'}</dd></div>
        </dl>
        <h2 className="mb-2 mt-4 text-[13px] font-bold">データについて</h2>
        <ul className="m-0 list-disc space-y-1 pl-4 text-mirai-text-subtle">
          {isRequest ? <>
            <li><a className="underline" href={REQUEST_OVERVIEW_PDF} target="_blank" rel="noopener noreferrer">一般会計の集計表</a>は要望・投資枠を含む{requestAmount(GENERAL_REQUEST.total)}。項別の配分がない金額は所管の先でまとめ、事業へ按分していません。億円単位の丸めで総額と内訳に差があります。</li>
            <li><a className="underline" href={SPECIAL_ACCOUNT_INDEX} target="_blank" rel="noopener noreferrer">特別会計の概算要求書</a>は14会計で約{specialAmount(SPECIAL_GROSS.total)}。会計間の繰入や借換えを含むため、一般会計と足すと重複します。</li>
            <li>事業は{sheetYear}年版の行政事業レビューシートの翌年度要求額です。要求書の項・目に一致した分を結び、事業の要求額の合計が目を超える場合、帯の太さだけを比例縮小します。金額のない事項要求、歳入、支出実績は図に含めていません。</li>
            <li>表示設定で「落札」を追加できます。落札者名・件名・法人番号でも検索できます。点線は発注所管との対応です。2026年度に落札された案件のうち、予算条件や履行期間などから2027年度向けと推定したものを掲載しています。単価契約を含むため、価格は個別に表示し、要求額には加えていません。<a className="underline" href="https://www.kkj.go.jp/s/" target="_blank" rel="noopener noreferrer">官公需情報ポータルサイトの検索APIを使用</a></li>
            <li><a className="underline" href="/budget-requests">概算要求の明細と出典</a>で収録範囲を確認できます。経済産業省の資料には<a className="underline" href="https://github.com/igomuni/nihon-no-yosan/releases/tag/dataset-reference-v0-r2" target="_blank" rel="noopener noreferrer">外部データセット</a>の抽出結果を使用しています。</li>
          </> : <>
          <li>会計〜目：財務省の予算書（当初・補正・決算）。事業〜支出先：行政事業レビューシート（RSシステム）。</li>
          <li>レビューシートの年版には前年度の実績が載ります。2026年版なら2025年度実績です。公開元で更新があると、サイト取得時と金額や記載状態が異なる場合があります。</li>
          <li>事業の金額と絞り込みには選んだ基準のシート記載額を使います。予算書の目から対応づけた額や支出額がこれを上回るときも、帯はそれぞれの金額で描きます。</li>
          <li>資金の流れがない事業は図から省く場合があります。予算0円の事業をすべて調べるには、評価一覧で予算の下限と上限に0を指定してください。</li>
          <li>金額は円換算して集計し、画面では億円・兆円などに丸めて表示します。直接の支出と再委託は同じお金を二重に数えることがあるため、合算に注意してください。</li>
          <li>契約方式・所在地は RS公開API、法人の説明は Wikipedia・Wikidata（法人番号で一致したもの）から補っています。</li></>}
        </ul>
        <h2 className="mb-2 mt-4 text-[13px] font-bold">政策評価スコア（{AI_EVALUATION_TITLE}）について</h2>
        <p className="text-mirai-text-subtle">{AI_EVALUATION_NATURE}5つの観点で点数化しています。事業の良し悪しを断定するものではなく、詳しく確認したい事業を探すためのスクリーニングの目安です。</p>
        <ul className="m-0 mt-2 list-none space-y-1 p-0">
          {AXIS_META.map(axis => <li key={axis.key} className="flex gap-2" title={axis.desc}>
            <span className="w-20 shrink-0 font-bold text-mirai-text">{axis.label}</span>
            <span className="shrink-0 whitespace-nowrap tabular-nums text-mirai-text-muted">重み{axis.weight}</span>
            <span className="min-w-0 truncate text-mirai-text-subtle">{axis.desc.split('\n')[0]}</span>
          </li>)}
        </ul>
        <p className="mt-2 text-mirai-text-muted">執行透明性は支出先データから機械的に計算し、それ以外の4つは AI が段階評価します。各観点にカーソルを合わせると詳しい基準が出ます。</p>
        <div className="mt-2">
          <Button variant="ghost" size="xs" aria-expanded={promptOpen} aria-controls="sankey-help-prompt" onClick={() => setPromptOpen(v => !v)} className="px-0 text-primary-accent">
            {promptOpen ? '▾' : '▸'} AI 評価に使ったプロンプト（全文）
          </Button>
          <div id="sankey-help-prompt">{promptOpen && <PromptText sheetYear={sheetYear} />}</div>
        </div>
  </HeaderHelp>;
}
