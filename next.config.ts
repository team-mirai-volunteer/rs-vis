import type { NextConfig } from "next";

/**
 * CSP（Content-Security-Policy）。目的は XSS 成立時の被害限定、特に BYOK の
 * APIキー（IndexedDB保存）の外部送信遮断（docs/ai-chat-architecture-guide.md「2. API キーの取り扱い規律」）。
 *
 * - connect-src: 自オリジン + OpenRouter（BYOKチャットのブラウザ直接呼び出し）
 *   + GA4 の送信先。XSS が成立しても fetch/XHR/sendBeacon での任意ホストへの
 *   送出を遮断する（本命の効果）。*.google.com は許可しない。
 * - script-src: 自オリジン + Google タグ（www.googletagmanager.com/gtag/js）。
 *   'unsafe-inline' は Next.js の hydration と gtag 初期化のインラインスクリプトに必要
 *   （静的ページ主体のため per-request nonce は使えない）。スクリプト注入自体の防御は
 *   React の既定エスケープ + react-markdown（生HTML非描画）が一次防御
 * - style-src 'unsafe-inline': コンポーネント内 <style> タグ（chat-markdown 等）と
 *   インライン style 属性に必要
 * - img-src: 自オリジン + GA4 の計測ピクセル。外部フォントは許可しない。
 *   財政計算のworkerは自オリジンのみ
 * - google-analytics.com / analytics.google.com は www と地域別サブドメイン
 *   （region1. など。CSP の * は1ラベルだけ）の両方を書く。apex の
 *   analytics.google.com は *.analytics.google.com には含まれない
 */
const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://www.googletagmanager.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://www.google-analytics.com https://*.google-analytics.com https://analytics.google.com https://*.analytics.google.com https://www.googletagmanager.com",
  "font-src 'self'",
  "connect-src 'self' https://openrouter.ai https://www.google-analytics.com https://*.google-analytics.com https://analytics.google.com https://*.analytics.google.com https://www.googletagmanager.com",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ');

const nextConfig: NextConfig = {
  // Keep parallel local checks from sharing a running server's build artifacts.
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  turbopack: { root: process.cwd() },
  async redirects() {
    // 旧URLの条件を一覧に渡す。旧NPOのkind（支出区分）は法人種別と衝突するので、復元時に変換する。
    return [
      { source: '/quality/birthrate', destination: '/quality?topic=birthrate', permanent: false },
      { source: '/vendors/npo', destination: '/vendors?view=npo', permanent: false },
      { source: '/developers', destination: '/analyze', permanent: true },
    ];
  },
  async headers() {
    // dev は HMR/React Refresh が eval・ws を使うため付与しない（本番のみ）
    if (process.env.NODE_ENV !== 'production') return [];
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'Content-Security-Policy', value: CSP_HEADER },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
        ],
      },
    ];
  },
  // 分析の作例は public/examples/<名前>/index.html に置く自己完結の静的ページ。
  // public 配下は index.html を自動では返さないので、拡張子なしの URL で開けるようにする。
  async rewrites() {
    return [
      { source: '/examples/supplementary-budget', destination: '/examples/supplementary-budget/index.html' },
      // 外部の AI に案内する MCP の公開 URL（/analyze に載せる）。実体は /api/mcp（そちらも互換のため残す）
      { source: '/mcp', destination: '/api/mcp' },
    ];
  },
  // データ JSON の関数同梱はトレーサーの推測に任せず明示制御する。
  // 生 .json（展開後 96MB級）が同梱されると Vercel の関数上限 250MB を超えるため
  // （PR #259 で /api/ai/sankey-chat が実測 270MB でデプロイ失敗）、
  // 全関数から public/data を除外し、prebuild が data/server/ に同期した
  // .gz と小容量 mof raw だけを同梱する。
  // Windows でのみ postbuild が下記の2つの除外指定を生成済みトレースにも適用する。
  // 注意: Next の実装上、excludes は includes 適用後の結合結果に掛かるため、
  // 除外ツリー（public/data）内のファイルを include で残すことはできない。
  // include は必ず別ツリー（data/server）を指すこと（scripts/decompress-data.sh 参照）。
  // サーバ側ローダは public/data → data/server の順で探索する（app/lib/api/data-file.ts）。
  // 検証: npm run build 後に npm run check-traces（scripts/check-function-traces.mjs）。
  outputFileTracingExcludes: {
    // data/usage は dev 専用の利用ログ（usage-log.ts が参照するためトレースに載るが同梱不要）
    '*': ['./public/data/**', './data/usage/**'],
  },
  outputFileTracingIncludes: {
    '*': ['./data/server/**'],
  },
  transpilePackages: [
    '@nivo/sankey',
    '@nivo/core',
    '@nivo/colors',
    '@nivo/legends',
    '@nivo/text',
    '@nivo/theming',
    '@nivo/tooltip',
  ],
};

export default nextConfig;
