/** /analyze の手順で使う小さな部品（サーバーとクライアントの両方から使う） */

/** 書き換える部分の黄色いハイライト */
export const MARK = 'rounded bg-[#fffd96] px-1 py-0.5 text-inherit';

export function StepNumber({ n }: { n: number }) {
  return (
    <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-accent text-[15px] font-bold text-white">
      {n}
    </span>
  );
}
