'use client';

import { TRY_SERVICES, tryUrl, type TryServiceId } from '@/app/analyze/content';

/**
 * 「ChatGPTで試す」「Claudeで試す」。?q= で依頼文を入れた新しいチャットを、リンクとして新しいタブで開く
 * （<a target="_blank"> なのでポップアップブロックにかからない）。onTry は同じクリックの中で呼ぶ（コピーや計測）。
 */
export function TryButtons({ text, onTry, testIdPrefix = 'try' }: { text: string; onTry: (service: TryServiceId) => void; testIdPrefix?: string }) {
  return (
    <>
      {TRY_SERVICES.map(s => (
        <a
          key={s.id}
          href={tryUrl(s, text)}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => onTry(s.id)}
          data-testid={`${testIdPrefix}-${s.id}`}
          className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full bg-mirai-text px-3.5 text-[15px] font-bold whitespace-nowrap text-white no-underline transition-opacity hover:opacity-85 sm:flex-none sm:px-[22px]"
        >
          {s.label}で試す
          <span aria-hidden="true">↗</span>
          <span className="sr-only">（新しいタブで開きます）</span>
        </a>
      ))}
    </>
  );
}
