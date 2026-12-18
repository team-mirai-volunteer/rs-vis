import { assessAnnualInput } from '@/client/lib/fiscal-space-display';
import type { FiscalCalculation } from '@/client/lib/fiscal-space-engine';

export function AnnualAssessment({ result }: { result: FiscalCalculation }) {
  const { status, text, note, reason } = assessAnnualInput(result);
  if (status === 'empty') return <p className="text-sm leading-relaxed">{reason}</p>;
  return <div role="status" data-testid="annual-assessment" data-status={status} className="space-y-1 text-sm leading-relaxed">
    <p className="font-bold">{text}</p>
    {note && <p>{note}</p>}
    <p>{reason}</p>
  </div>;
}
