/**
 * サンキーAIチャット（/api/ai/sankey-chat）の要求・応答型。
 *
 * クライアント（/sankey-svg のチャットパネル）とAPIの間で共有する。
 * サーバーはステートレスで、会話履歴はクライアントが毎回全量を送る。
 */
import type { SankeyQuery, ResolvedSankeyQuery } from '@/types/sankey-query';
import type { SankeyQuerySummary } from '@/app/lib/sankey-query';
import type { SupportedYear } from './rs-year';

/** 会話履歴の送信上限（サーバーは超過を400にする。クライアントは送信前に古い履歴を切り捨てる） */
export const MAX_CHAT_MESSAGES = 20;
export const MAX_CHAT_TOTAL_CHARS = 8000;

export type SankeyChatRole = 'user' | 'assistant';

export interface SankeyChatMessage {
  role: SankeyChatRole;
  content: string;
}

/** ページの現在状態。差分指示（「今の条件に環境省を追加」等）の解釈に使う */
export interface SankeyChatContext {
  year?: SupportedYear;
  /** 現在ページに適用中のクエリ（未フィルタなら省略可） */
  currentQuery?: SankeyQuery;
  /** ユーザーがいま見ているページの名前（例: 「評価一覧」）。AI ナビがヘッダーから開かれたとき、案内の優先に使う（60 文字まで） */
  page?: string;
  /** ページが AI に見せる「いまの画面の状態」の要約（財政余力の計算結果、国民負担の試算など。4000 文字まで）。ブラウザで計算した結果を AI が読めるようにする */
  pageState?: string;
}

export interface SankeyChatRequest {
  messages: SankeyChatMessage[];
  context?: SankeyChatContext;
  /** true の場合 SSE で進行イベント（progress）を配信してから終端イベント（result/error）を返す。未指定=従来のJSON応答 */
  stream?: boolean;
}

/**
 * ストリーミング応答（stream: true）中に配信される進行イベント。
 * 判別可能ユニオン。日本語ラベルへの変換は UI 層（AiChatPanel）で行う。
 */
export type SankeyChatProgressEvent =
  | { kind: 'llm_round'; round: number }
  | { kind: 'tool'; tool: string; matched?: number; hits?: number }
  | { kind: 'retry'; waitMs: number };

/** AIが構築したフィルタ条件と、その適用結果のサマリ */
export interface SankeyChatResult {
  /** resolveSankeyQuery 済みの正規化クエリ（AIの生出力ではない） */
  query: ResolvedSankeyQuery;
  summary: SankeyQuerySummary;
  /** 曖昧語をどう解釈したかの1文（例:「『子育て』を事業名に『子育て|こども|保育』を含む事業と解釈しました」）。曖昧語がない要求では省略される */
  interpretation?: string;
}

export interface SankeyChatResponse {
  /** ユーザー向けの応答文（結果なしの聞き返し・解釈不能の返答を含む） */
  message: string;
  /** フィルタ条件が確定した場合のみ */
  result?: SankeyChatResult;
  /** 次に聞ける質問の提案（最大3件）。現在のツールで実際に答えられる問いのみ */
  suggestions?: string[];
  /** ページ遷移の指示。クライアントが href へ移動し、result があれば移動先に適用する */
  navigate?: { key: string; href: string; label: string; scenario?: { amounts: Record<string, number> } };
  usage: {
    model: string;
    toolCalls: number;
  };
}
