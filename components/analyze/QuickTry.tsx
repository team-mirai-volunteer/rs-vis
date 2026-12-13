'use client';

import { TryButtons } from '@/components/analyze/TryButtons';
import { trackEvent } from '@/client/lib/analytics';
import { PROMPT_TEXT, QUICK_TRY, type TryServiceId } from '@/app/analyze/content';

/**
 * 説明文のすぐ下に置く「試しに調べてみる」カード。手順を読まずに押したい人向けに、サンプルの依頼文のまま開く。
 * 見せるのは見出しとボタンだけにして軽くする（答えの例は下の手順③）。自分の質問で試す人は下のカード（PromptComposer）を使う。
 */
export function QuickTry() {
  function onTry(service: TryServiceId) {
    trackEvent('analyze_try_ai', { service, question_edited: 'no', placement: 'quick' });
    // ?q= が効かなかったときに貼れるよう、念のためコピーしておく（失敗しても案内は出さない）
    navigator.clipboard?.writeText(PROMPT_TEXT).catch(() => {});
  }

  return (
    <div className="flex flex-col gap-3 rounded-[20px] bg-white px-3 py-4 shadow-[0_12px_32px_-16px_rgba(15,94,82,.45)] sm:p-6">
      <h2 className="text-lg leading-normal font-bold">{QUICK_TRY.title}</h2>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
        <TryButtons text={PROMPT_TEXT} onTry={onTry} testIdPrefix="quick-try" />
        <p className="basis-full text-xs leading-[1.6] text-mirai-text-muted">{QUICK_TRY.hint}</p>
      </div>
    </div>
  );
}
