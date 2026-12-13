/**
 * サイトの製品名。ヘッダー・ページタイトル・OGP・利用規約・AI の出典表示・E2E テストなど、
 * 名前を出す場所はすべてここを参照する（今後も変わる可能性があるため直書きしない）。
 * スキル（skills/rs-vis-data/SKILL.md）は Markdown なので手で揃える。
 */
export const PRODUCT_NAME = '政府予算ビュー';

/**
 * 利用者に案内する本番の URL。依頼文・出典の書き方など、利用者が外へ貼る文はこれにそろえる
 * （プレビューやローカルでも、利用者が貼る先は本番。OGP・canonical は app/lib/site-url.ts の SITE_URL）。
 */
export const PUBLIC_ORIGIN = 'https://rs-vis.team-mir.ai';
