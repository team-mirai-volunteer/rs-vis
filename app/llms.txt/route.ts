/**
 * GET /llms.txt — AI 向けの案内（/ai と同じ中身）。
 * llms.txt はサイトのルートに置く AI 向け案内の慣習名なので、それを試しに開く AI や開発者にも見つかるよう置く。
 * /developers の依頼文で案内するのは、人が見て意味の分かる /ai のほう。
 */
export const dynamic = 'force-dynamic';
export { GET } from '../ai/route';
