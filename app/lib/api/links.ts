import { LATEST_SHEET_YEAR } from '@/app/lib/rs-fiscal-year';
import { unifiedProjectNameFilterUrl, unifiedRecipientNameFilterUrl } from '@/app/lib/unified-budget/links';
/**
 * API応答に埋め込む関連リンク（HATEOAS）の組み立て。
 * origin（リクエスト元。\`requestOrigin(req)\`）を渡すと絶対 URL で返す。応答を要約して読む AI は
 * 相対パスを組み立て損ねるため、API ルートは origin を渡す（Issue #100）。省略時は相対 URL。
 *
 * 例外は API ガイドへの外部リンクだけで、これは配置先ごとに異なるため
 * 環境変数で与える（未設定なら応答に含めない）。リポジトリURLを直書きすると
 * 公開ミラーの応答が開発元リポジトリを指してしまう。
 */
import { isValidCorporateNumber } from '@/app/lib/recipient-key';
import { AI_GUIDE_VERSION } from '@/app/lib/product';

/** リクエスト元の origin（例: https://rs-vis.team-mir.ai） */
export function requestOrigin(req: Request): string {
  return new URL(req.url).origin;
}

/** origin があればパスを絶対 URL にする */
export function absoluteUrl(path: string, origin?: string): string {
  return origin ? new URL(path, origin).href : path;
}

/**
 * 応答の metadata に入れる AI 向け案内（/ai）のありかと版。
 * 要約された /ai の代わりに、API の応答から案内へたどれるようにする。
 */
export function aiGuideMeta(origin: string): { docs: string; docsVersion: string } {
  return { docs: `${origin}/ai?v=${AI_GUIDE_VERSION}`, docsVersion: AI_GUIDE_VERSION };
}

export function projectLinks(pid: string | number, year?: string, origin?: string): {
  detail: string;
  subcontracts: string;
  qualityRecipients: string;
  web: string;
} {
  const y = year ? `?year=${year}` : '';
  const yAmp = year ? `&year=${year}` : '';
  const a = (path: string) => absoluteUrl(path, origin);
  return {
    detail: a(`/api/project-details/${pid}${y}`),
    subcontracts: a(`/api/subcontracts/${pid}${y}`),
    qualityRecipients: a(`/api/quality-scores/recipients?pid=${pid}${yAmp}`),
    web: a(`/subcontracts/${pid}${y}`),
  };
}

export function recipientLinks(key: string, year?: string, origin?: string): {
  recipient: string;
} {
  const y = year ? `?year=${year}` : '';
  const encoded = encodeURIComponent(key);
  return {
    recipient: absoluteUrl(`/api/recipients/${encoded}${y}`, origin),
  };
}

/**
 * 統合ビュー（/budget-sankey）を名前で絞り込んだ状態で開くディープリンク。
 * かつては /sankey-svg（fnp / fnr）を指していた。year は RS シート年度（未指定は最新の版）。
 */
export function sankeyProjectViewLink(projectName: string, year?: string, origin?: string): string {
  return absoluteUrl(unifiedProjectNameFilterUrl(projectName, year ?? String(LATEST_SHEET_YEAR)), origin);
}

export function sankeyRecipientViewLink(recipientName: string, year?: string, origin?: string): string {
  return absoluteUrl(unifiedRecipientNameFilterUrl(recipientName, year ?? String(LATEST_SHEET_YEAR)), origin);
}

/** 法人番号から外部サイト（gBizINFO）へのリンク */
export function externalCorporateLinks(corporateNumber: string): { gbizinfo: string } | undefined {
  const cn = corporateNumber.trim();
  if (!isValidCorporateNumber(cn)) return undefined;
  return {
    gbizinfo: `https://info.gbiz.go.jp/hojin/ichiran?hojinBango=${cn}`,
  };
}

/**
 * API ガイドの公開URL。`NEXT_PUBLIC_API_DOCS_URL` 未設定なら undefined を返し、
 * 呼び出し側は links に含めない。
 */
export function apiDocsLink(): string | undefined {
  const url = process.env.NEXT_PUBLIC_API_DOCS_URL?.trim();
  return url ? url : undefined;
}
