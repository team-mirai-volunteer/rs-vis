import { sendGAEvent } from '@next/third-parties/google';

/**
 * GA4 にイベントを送る。タグは本番だけ読み込む（components/analytics/SiteGoogleAnalytics.tsx）ので、
 * dataLayer が無い環境（preview・ローカル・/admin）では何もしない。
 */
export function trackEvent(name: string, params: Record<string, string | number> = {}): void {
  if (typeof window === 'undefined' || !Array.isArray((window as { dataLayer?: unknown }).dataLayer)) return;
  sendGAEvent('event', name, params);
}
