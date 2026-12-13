'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CopyPromptButton } from '@/components/analyze/CopyPromptButton';
import { MARK, StepNumber } from '@/components/analyze/parts';
import { trackEvent } from '@/client/lib/analytics';
import { COPY_NOTICE, PROMPT, TRY_HINT, TRY_SERVICES, buildPromptText, type TryServiceId } from '@/app/analyze/content';

type CopySource = TryServiceId | 'copy_button';

/**
 * /analyze の3つの手順。読む人の頭の中の順番に合わせて並べる：
 * 1. この文をコピーする（依頼文の枠。コピーボタンは枠の中の左下）
 * 2. 色の付いたところを書き換える（枠の中でも書き換えられるし、貼ったあとにチャット欄で書き換えてもよい）
 * 3. お使いのAIに貼って送る → 答えの例（example）を見せ、そのすぐ下に「〇〇で試す」
 *
 * 「〇〇で試す」は <a target="_blank"> なので、新しいタブはリンクとして開く（ポップアップブロックにかからない）。
 * 同じクリックの中で依頼文をクリップボードへコピーし、開いた先で貼ってもらう。?q= は使わない（Issue #86）。
 */
export function PromptComposer({ example }: { example: ReactNode }) {
  const [question, setQuestion] = useState<string>(PROMPT.question);
  const [notice, setNotice] = useState<'copied' | 'failed' | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const text = buildPromptText(question);
  const edited = question.trim() !== PROMPT.question;

  // 入力に合わせて高さを伸ばす（field-sizing が無いブラウザ向け）
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [question]);

  function report(source: CopySource, ok: boolean) {
    // コピーボタンの成功はボタン自身が「コピーしました」と出すので、チャットへの案内は出さない
    setNotice(ok ? (source === 'copy_button' ? null : 'copied') : 'failed');
    trackEvent('analyze_copy_prompt', { source, result: ok ? 'success' : 'failed', question_edited: edited ? 'yes' : 'no' });
  }

  function onTry(service: TryServiceId) {
    trackEvent('analyze_try_ai', { service, question_edited: edited ? 'yes' : 'no' });
    // await の前にコピーを始める。タブはリンクの既定の動作で、このあと同期的に開く
    const copying = navigator.clipboard?.writeText(text);
    if (!copying) {
      report(service, false);
      return;
    }
    copying.then(() => report(service, true), () => report(service, false));
  }

  return (
    <>
      <li className="grid grid-cols-[32px_minmax(0,1fr)] items-start gap-x-3.5 gap-y-2.5">
        <StepNumber n={1} />
        <b className="text-base leading-8">この文をコピーする</b>
        <div className="relative col-span-2 sm:col-span-1 sm:col-start-2">
          <div
            data-testid="prompt-text"
            className="flex flex-col gap-1 rounded-[14px] border border-[#e5e0d6] bg-[#f7f4f0] px-[18px] pt-3.5 pb-16 text-[15px] leading-[1.75] break-all"
          >
            <p>{PROMPT.before}</p>
            <div className="flex flex-wrap items-start gap-x-1">
              <span className="py-1.5">{PROMPT.label}</span>
              <textarea
                ref={textareaRef}
                aria-label="知りたいこと（書き換えられます）"
                data-testid="prompt-question"
                rows={1}
                value={question}
                onChange={e => {
                  // 依頼文は3行のまま送るので、改行は入れさせない（貼り付けた改行も空白にする）
                  setQuestion(e.target.value.replace(/[\r\n]+/g, ' '));
                  setNotice(null);
                }}
                className="min-w-[min(100%,16em)] flex-1 resize-none overflow-hidden rounded-md border border-dashed border-[#c9b800] bg-[#fffd96] px-2 py-1 text-base leading-[1.75] text-inherit outline-none [field-sizing:content] focus:border-solid focus:border-primary-accent focus:ring-2 focus:ring-primary-accent/30 sm:text-[15px]"
              />
            </div>
            <p>{PROMPT.after}</p>
          </div>
          <div className="absolute bottom-3 left-3">
            <CopyPromptButton text={text} onResult={ok => report('copy_button', ok)} />
          </div>
        </div>
      </li>

      <li className="grid grid-cols-[32px_minmax(0,1fr)] items-start gap-x-3.5">
        <StepNumber n={2} />
        <b className="text-base leading-8">
          <mark className={MARK}>色の付いたところ</mark>を、あなたの知りたいことに書き換える
        </b>
      </li>

      <li className="grid grid-cols-[32px_minmax(0,1fr)] items-start gap-x-3.5 gap-y-2.5">
        <StepNumber n={3} />
        <p className="leading-8">
          <b className="text-base">お使いのAIに貼って送る</b>
          <span className="block text-[13px] leading-[1.7] text-[#4c4c4c] sm:ml-3 sm:inline-block">設定や登録は不要です。たとえば、次のような回答が返ってきます。</span>
        </p>
        <div className="col-span-2 flex min-w-0 flex-col gap-3 sm:col-span-1 sm:col-start-2">
          {example}

          {/* 答えの例を見て「こうなるのか」と分かったところで、すぐ試せる位置に置く */}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-2.5">
            {TRY_SERVICES.map(s => (
              <a
                key={s.id}
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onTry(s.id)}
                data-testid={`try-${s.id}`}
                className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full bg-mirai-text px-[22px] text-[15px] font-bold whitespace-nowrap text-white no-underline transition-opacity hover:opacity-85 sm:flex-none"
              >
                {s.label}で試す
                <span aria-hidden="true">↗</span>
                <span className="sr-only">（新しいタブで開きます）</span>
              </a>
            ))}
            <p
              data-testid="copy-notice"
              aria-live="polite"
              className={notice === 'copied' ? 'basis-full text-xs leading-[1.6] font-bold text-primary-accent sm:basis-auto' : 'basis-full text-xs leading-[1.6] text-mirai-text-muted sm:basis-auto'}
            >
              {notice === 'copied' ? `✔ ${COPY_NOTICE.copied}` : notice === 'failed' ? COPY_NOTICE.failed : TRY_HINT}
            </p>
          </div>
          {notice === 'failed' && (
            <textarea
              readOnly
              value={text}
              rows={4}
              aria-label="依頼文"
              data-testid="prompt-fallback"
              onFocus={e => e.currentTarget.select()}
              className="w-full resize-none rounded-xl border border-[#e5e0d6] bg-white px-3 py-2 text-sm leading-[1.7]"
            />
          )}
        </div>
      </li>
    </>
  );
}
