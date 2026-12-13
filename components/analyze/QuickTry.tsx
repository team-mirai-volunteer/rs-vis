'use client';

import { TryButtons } from '@/components/analyze/TryButtons';
import { trackEvent } from '@/client/lib/analytics';
import { PROMPT_TEXT, QUICK_TRY, type TryServiceId } from '@/app/analyze/content';

/**
 * 説明文のすぐ下に置く「すぐ試せる」ボタン。手順を読まずに押したい人向けに、サンプルの依頼文のまま開く。
 * 自分の質問で試したい人は、下の手順（PromptComposer）のボタンを使う。
 */
export function QuickTry() {
  function onTry(service: TryServiceId) {
    trackEvent('analyze_try_ai', { service, question_edited: 'no', placement: 'quick' });
    // ?q= が効かなかったときに貼れるよう、念のためコピーしておく（失敗しても案内は出さない）
    navigator.clipboard?.writeText(PROMPT_TEXT).catch(() => {});
  }

  return (
    <div className="flex flex-col gap-2.5">
      <p className="text-[15px] leading-[1.7] font-bold">{QUICK_TRY.lead}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
        <TryButtons text={PROMPT_TEXT} onTry={onTry} testIdPrefix="quick-try" />
        <p className="basis-full text-xs leading-[1.6]">{QUICK_TRY.hint}</p>
      </div>
    </div>
  );
}
