'use client';

/** 評価一覧（/quality）のヘッダーの「説明」。指標・推奨判断・使い方・AI 評価のプロンプトをまとめる */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { HeaderHelp } from '@/client/components/HeaderHelp';
import { PromptText } from '@/client/components/unified-budget/UnifiedHelp';
import { AXIS_META, COL_DESC, TRANSPARENCY_RULE } from './score-meta';
import { RECOMMENDATION_ORDER, IMPROVEMENT_ACTION_ORDER } from '@/app/lib/policy-evaluation';

const EVALUATION_NOTICE = '※政府の公式評価ではなく、人によるレビューも未実施。';

export function EvaluationIntro() {
  return (
    <>
      <p>本サイト独自の基準で、AIが行政事業レビューシートを評価。記載の充実度に加え、公的支援の必要性、費用の妥当性、資金の流れも判定します。</p>
      <p className="max-sm:text-balance">{EVALUATION_NOTICE}評価基準・判定方法はヘッダーの「説明」に記載。</p>
    </>
  );
}

export function QualityHelp({ sheetYear }: { sheetYear: number }) {
  const [promptOpen, setPromptOpen] = useState(false);
  return <HeaderHelp id="quality-help" label="評価一覧の説明">
    <h2 className="mb-2 text-[13px] font-bold">この一覧について</h2>
    <p className="text-mirai-text-subtle">{sheetYear}年版の行政事業レビューシート（{sheetYear - 1}年度実績）を、AIが本サイト独自の基準で評価しています。詳しく確認したい事業を探す目安です。</p>
    <p className="mt-1 text-mirai-text-muted">{EVALUATION_NOTICE}</p>
    <h2 className="mb-2 mt-4 text-[13px] font-bold">指標（0〜100点）</h2>
    <ul className="m-0 list-none space-y-1 p-0">
      {AXIS_META.map(axis => <li key={axis.key} className="flex gap-x-2 max-sm:flex-wrap" title={axis.desc}>
        <span className="w-20 shrink-0 font-bold text-mirai-text">{axis.label}</span>
        <span className="shrink-0 whitespace-nowrap tabular-nums text-mirai-text-muted">重み{axis.weight}</span>
        <span className="min-w-0 max-sm:w-full text-mirai-text-subtle">{axis.desc.split('\n')[0]}</span>
      </li>)}
    </ul>
    <p className="mt-2 text-mirai-text-muted">総合点は5指標の加重平均で、未評価の指標は重みごと除きます。順位は絞り込み前の同じ年版で総合点がある全事業が対象です。同点は同順位で、同点の件数には表示中の事業を含みます。</p>
    <p className="mt-2 text-mirai-text-muted">{TRANSPARENCY_RULE}</p>
    {sheetYear === 2026 && (
      <p className="mt-2 text-mirai-text-muted">成果指標と目標のつながりの取り込みを修正し、全事業の成果設計と検証可能性を再採点しました。点数分布が変わると、総合点が上がっても順位が下がったり、推奨が変わったりする場合があります。</p>
    )}
    <p className="mt-2 text-mirai-text-muted">「所見保留・点数算入」は、原票の金額や活動実績と一致しない所見を非表示にし、費用対内容の点数は総合点に含めている事業です。推奨は再確認が必要です。</p>
    <h2 className="mb-2 mt-4 text-[13px] font-bold">推奨と改善アクション</h2>
    <dl className="space-y-1.5 text-mirai-text-subtle">
      <div><dt className="inline font-bold text-mirai-text">推奨：</dt><dd className="inline">{Object.keys(RECOMMENDATION_ORDER).join('・')}。総合点の順位帯と各指標で判定します。「縮小」は2年連続の不用額から判定します。</dd></div>
      <div><dt className="inline font-bold text-mirai-text">見直し候補：</dt><dd className="inline">総合点は下位5%、成果設計は下位10%、代替困難性は下位15%に当たる点数を基準に、すべての基準以下で費用対内容も採点済みの事業を選びます。境界で同点の事業はすべて含めます。廃止の可否は個別の検討が必要です。</dd></div>
      <div><dt className="inline font-bold text-mirai-text">改善アクション：</dt><dd className="inline">{Object.keys(IMPROVEMENT_ACTION_ORDER).join('・')}。推奨とは別に、何を直せばよいかを示します。収支の一致が60点未満の場合は「収支是正」と表示します。直接支出の経路や金額が不明な場合や、執行額が次の段階の支出と一致する場合は「支出経路確認」とし、比較を保留します。</dd></div>
    </dl>
    <h2 className="mb-2 mt-4 text-[13px] font-bold">使い方</h2>
    <ul className="m-0 list-disc space-y-1 pl-4 text-mirai-text-subtle">
      <li>左の分布の棒をクリックすると、その点数帯だけに絞り込めます。「分布の軸」で指標を切り替えられます。</li>
      <li>各指標・金額・継続年数は下限〜上限で絞り込めます。「条件をクリア」ですべての条件を戻します。</li>
      <li>継続年数は{COL_DESC.継続年数}</li>
      <li>推奨のそばに開始年度がある事業は、原票上の開始が評価の実績年度より後です。実績欄が空でも、開始後の実績がゼロとは判断できません。</li>
      <li>列見出しのクリックで並べ替え、見出しにカーソルを合わせると定義が出ます。</li>
      <li>行の「詳細」で、評価の根拠・事業内容・支出先（契約方式・法人番号の確認結果）・委託構造を確認できます。</li>
    </ul>
    <div className="mt-3">
      <Button variant="ghost" size="xs" aria-expanded={promptOpen} aria-controls="quality-help-prompt" onClick={() => setPromptOpen(v => !v)} className="h-auto max-w-full whitespace-normal px-0 text-left text-primary-accent">
        {promptOpen ? '▾' : '▸'} AI 評価に使ったプロンプト（全文）
      </Button>
      <div id="quality-help-prompt">{promptOpen && <PromptText sheetYear={sheetYear} />}</div>
    </div>
  </HeaderHelp>;
}
