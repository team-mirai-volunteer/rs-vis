import Link from 'next/link';
import { FeedbackLink } from '@/components/navigation/FeedbackLink';

/** 暗い背景のフッター用。フィードバックと各種案内へのリンク。 */
export function LegalLinks() {
  return (
    <div className="mt-2">
      <FeedbackLink className="inline-flex min-h-9 items-center gap-1.5 text-sm font-bold text-white underline underline-offset-4 hover:text-mirai-surface-teal" />
      <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-white/80">
        <Link href="/terms" className="underline underline-offset-4 hover:text-white">利用規約</Link>
        <Link href="/privacy" className="underline underline-offset-4 hover:text-white">プライバシーポリシー</Link>
        <a href="mailto:support@team-mir.ai" className="underline underline-offset-4 hover:text-white">お問い合わせ（support@team-mir.ai）</a>
        <a href="https://github.com/team-mirai-volunteer/rs-vis" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-white">ソースコード（AGPL-3.0）</a>
      </p>
    </div>
  );
}
