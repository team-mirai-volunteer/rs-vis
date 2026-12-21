import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/app/lib/site-url';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        // 生JSON（最大29MB）のクロールによる帯域消費を防ぐ。
        // 一括分析用の概算要求は /downloads/ から提供する。
        disallow: ['/data/*.json', '/api/'],
      },
      {
        // ChatGPT 検索が /ai からたどる公開データ。より長いパスの Allow が /api/ より優先される。
        // 検索用クローラーには AI 実行・投稿・MCP や原文抜粋を含む概算要求の検索 API を開放しない。
        userAgent: 'OAI-SearchBot',
        allow: [
          '/api/stats?',
          '/api/search/projects?',
          '/api/search/recipients?',
          '/api/search/spending?',
          '/api/project-budget-history/',
          '/api/project-details/',
          '/api/subcontracts/',
          '/api/recipients/',
          '/api/budget-request-links/',
        ],
        disallow: ['/data/*.json', '/api/'],
      },
      {
        // 利用者に頼まれてページを読みに来る AI（クローラーではない）。
        // /ai の案内に沿って API を読めるよう、/api/ を開ける。
        userAgent: ['ChatGPT-User', 'Claude-User', 'Perplexity-User'],
        allow: '/',
        disallow: ['/data/*.json'],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
