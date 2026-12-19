import { ExternalLink } from 'lucide-react';

export function FeedbackLink({ className, onClick }: { className: string; onClick?: () => void }) {
  return (
    <a
      href="https://docs.google.com/forms/d/e/1FAIpQLSfgUZ3xpwlZZHMql_rmsMW4lK4ppNU1spbrw5qyoMDWt3esPQ/viewform"
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      onClick={onClick}
    >
      フィードバックを送る
      <ExternalLink className="size-4 shrink-0" aria-hidden="true" />
      <span className="sr-only">（Google フォームを新しいタブで開く）</span>
    </a>
  );
}
