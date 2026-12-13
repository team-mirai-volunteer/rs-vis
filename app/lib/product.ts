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

/**
 * AI 向けの案内（/ai・/llms.txt）の版。/analyze の依頼文は \`/ai?v={版}\` を案内する。
 * 要約を挟む取得道具（WebFetch など）は URL 単位でキャッシュするため、/ai を大きく変えたらこの値を上げて
 * 古いキャッシュを読ませないようにする。/ai 側はクエリを見ずに同じ内容を返す。
 */
export const AI_GUIDE_VERSION = '20261213';

/**
 * 利用者に書いてもらう出典。利用規約 第6条4項（app/terms/page.tsx）の条件
 * ①「チームみらい 政府予算ビュー」②本サービスの URL ③元データの公開元 ④編集・加工した旨 をすべて含む、
 * いちばん短い形（X で約60字。URL は長さによらず23字と数えられる）。③は主な公開元＋「等」でまとめる。
 * 国が作成したものではない旨はサイトのフッター側で示す。
 * /analyze・/ai（app/ai/route.ts）・MCP の instructions・スキル（skills/rs-vis-data/SKILL.md は手で揃える）が
 * 同じ文を案内する（tests/analyze-content.test.ts で確認）。
 */
export const ATTRIBUTION_TEXT = `出典：チームみらい ${PRODUCT_NAME}（${PUBLIC_ORIGIN}）行政事業レビュー見える化サイト等を加工`;
