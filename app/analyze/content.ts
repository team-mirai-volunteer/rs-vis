/**
 * 「自分で分析する」ページ（/analyze）の文言とデータ。
 *
 * ページの約束は「ふだん使っている AI に、下の依頼文を貼るだけで分析できる」こと。
 * 依頼文の先頭の /ai（app/ai/route.ts）が AI 向けの案内で、AI はそこから API をたどって答える。
 * 答えの例の数字は /api/stats?by=fiscal_year&q=花粉 の各年度の totalBudget。
 * データを更新したら tests/analyze-content.test.ts が食い違いを検出するので、ここの数字も直す。
 */
import { SITE_URL } from '@/app/lib/site-url';
import { PUBLIC_ORIGIN } from '@/app/lib/product';

/** 案内は本番の URL にそろえる（プレビューやローカルでも、利用者が貼る先は本番） */
export { PUBLIC_ORIGIN };
export const MCP_ENDPOINT = `${PUBLIC_ORIGIN}/mcp`;
export const REPO_URL = 'https://github.com/team-mirai-volunteer/rs-vis';
export const SKILL_ZIP_HREF = '/downloads/rs-vis-data.zip';
export const REPORT_HREF = '/examples/supplementary-budget';
export const PAGE_URL = new URL('/analyze', SITE_URL).href;
/** 依頼文で読ませる /ai の URL。利用者の目に入るので ?v= は付けない（API 応答の docs には版付きの URL を入れている） */
export const AI_GUIDE_URL = `${PUBLIC_ORIGIN}/ai`;

/**
 * 依頼文。2行目の question だけ書き換えてもらう。
 * 「要約せず全文を読む」とは書かない。書くと AI が WebFetch の要約では足りないと判断し、
 * シェル（curl。claude.ai では許可ドメイン外で届かない）やブラウザ操作に切り替えて許可を求め、先に進まなくなる
 * （2026-12-14 に claude.ai のブラウザ版で確認）。全文を求めなくても答えまで進むことは確認済み。
 * 画面に見せる文・コピーされる文・?q= で渡す文は、すべてこの PROMPT から作るので必ず一致する。
 */
export const PROMPT = {
  before: `${AI_GUIDE_URL} を読んで、政府予算ビューのデータで調べてください。`,
  label: '知りたいこと：',
  question: '花粉症対策に国はいくら使っている？ ここ数年の予算の推移をグラフにして。',
  after: '数字には出典とサイトで確かめるためのリンクを付けて、データから分かることと分からないことを分けて書いてください。',
} as const;

/**
 * 依頼文を組み立てる。question はページ上で書き換えた「知りたいこと」。
 * 3行の形を崩さないよう、改行は空白にまとめる。空のときは例の質問を使う（空の依頼文を貼らせない）。
 */
export function buildPromptText(question: string = PROMPT.question): string {
  const q = question.replace(/\s*[\r\n]+\s*/g, ' ').trim() || PROMPT.question;
  return `${PROMPT.before}\n${PROMPT.label}${q}\n${PROMPT.after}`;
}

/** 依頼文（画面の表示・コピー・?q=） */
export const PROMPT_TEXT = buildPromptText();

export type TryServiceId = 'chatgpt' | 'claude';

export interface TryService {
  id: TryServiceId;
  /** ボタンの文言は「{label}で試す」 */
  label: string;
  /** 新しいチャットの画面。依頼文は ?q= で渡す（tryUrl） */
  url: string;
}

/**
 * 「〇〇で試す」ボタン。各社のロゴは使わない。
 * 依頼文は ?q= で渡し、チャットの入力欄に入れる。どちらも非公式の仕様なので、念のため同時にクリップボードにもコピーする。
 * 2026-12-13 の確認では、ログインしている人は入力欄に入るだけで送信されず、ChatGPT に未ログインの人はすぐ送信された
 * （Issue #86 で ?q= を見送った理由「勝手に送信される」は、ログインしている人には当たらなかった）。
 */
export const TRY_SERVICES: readonly TryService[] = [
  { id: 'chatgpt', label: 'ChatGPT', url: 'https://chatgpt.com/' },
  { id: 'claude', label: 'Claude', url: 'https://claude.ai/new' },
];

/** 依頼文を入力欄に入れて新しいチャットを開く URL */
export function tryUrl(service: TryService, text: string): string {
  return `${service.url}?q=${encodeURIComponent(text)}`;
}

/** 手順3の「〇〇で試す」の下に、押す前から出しておく一言 */
export const TRY_HINT = '選んだAIに依頼文を渡します。自動で送信される場合があるので、押す前に内容をご確認ください。';

/** 説明文のすぐ下の「試しに調べてみる」カード（サンプルの依頼文のまま開く。答えの例は下の手順③に置く） */
export const QUICK_TRY = {
  title: '試しに花粉症対策の予算を調べてみる',
  hint: '新しいタブでチャットを開き、選んだAIに花粉症対策のサンプル文を渡します。',
} as const;

/** ボタンを押したあとの案内（aria-live で読み上げる） */
export const COPY_NOTICE = {
  opened: 'チャットを開きました。依頼文が表示されない場合は貼り付けてください。',
  failed: 'コピーできませんでした。下の文を選択してコピーしてください',
} as const;

/** 2024年度の主な事業のリンク先 */
export const EXAMPLE_MAIN_PROJECT = { pid: 20868, name: '花粉の少ない森林への転換促進緊急総合対策' } as const;

/** 答えの例のグラフ。億円（totalBudget の合計を小数第2位で丸めた値）。表示は label */
export const EXAMPLE_SERIES: readonly { fiscalYear: number; oku: number; label: string }[] = [
  { fiscalYear: 2021, oku: 1.07, label: '1.1億' },
  { fiscalYear: 2022, oku: 1.09, label: '1.1億' },
  { fiscalYear: 2023, oku: 1.05, label: '1.1億' },
  { fiscalYear: 2024, oku: 117.12, label: '117億' },
  { fiscalYear: 2025, oku: 111.85, label: '112億' },
  { fiscalYear: 2026, oku: 58.96, label: '59億' },
];

/** 検証済みのモデル（実際に依頼文を貼って、期待どおりの答えが返ったもの）と、確かめた時点 */
export const VERIFIED_MODELS = { models: ['Claude Opus 5.5', 'ChatGPT 6 Pro'], asOf: '2026年12月' } as const;

export interface ConnectClient {
  label: string;
  steps: string[];
  code: string;
}

/** 「AIに MCP とスキルを入れる」の手順。画面の名前は変わりやすいので、各社のヘルプの名前に合わせる */
export const CONNECT_CLIENTS: readonly ConnectClient[] = [
  {
    label: 'Claude',
    steps: [
      'Claudeの「コネクタ」を開く。組織で使う場合は管理者による追加が必要なことがあります',
      '「＋ 追加」→「カスタムコネクタを追加」を選び、下のURLを入れて接続する（認証はいりません）',
      'スキルも使う場合は「Plugins」→「Add」→「Upload plugin」でZIPを選ぶ。「カスタマイズ」がある場合は「スキル」→「＋」→「スキルを作成」→「スキルをアップロード」から選ぶ',
      'チャット欄の「＋」→「コネクタ」で、追加した接続がオンになっているのを確かめて質問する',
    ],
    code: MCP_ENDPOINT,
  },
  {
    label: 'ChatGPT',
    steps: [
      'Web版のChatGPTで「プラグイン」（chatgpt.com/plugins）を開き、「＋」→「Add custom MCP server」を選ぶ',
      '名前に「政府予算ビュー」、接続先に下のURLを入れ、認証は「なし」を選ぶ',
      '注意書きを確認して作成し、ツール一覧に「search_projects」があることを確かめてインストールする',
      '新しいチャットで「@」を入力し、「政府予算ビュー」を選んで「事業名に花粉を含む事業を探して」と尋ねる',
    ],
    code: MCP_ENDPOINT,
  },
];

export interface AgentTab {
  label: string;
  code: string;
}

const agentCode = (command: string) =>
  [
    `git clone ${REPO_URL}.git`,
    'cd rs-vis',
    command,
    '',
    '# 起動したら、日本語で頼むだけ',
    '# 「最初に skills/rs-vis-data/SKILL.md を読んで。',
    '#   手元の public/data にある2026年版のデータで、',
    '#   未記載を0円と区別し、2025年度実績の予算と執行額を集計して、',
    '#   府省ごとの執行率を低い順にグラフにして。',
    '#   グラフと集計したCSVは output フォルダに保存して」',
  ].join('\n');

/** 「コーディングエージェントで、手元で分析する」のタブ */
export const AGENT_TABS: readonly AgentTab[] = [
  { label: 'Claude Code', code: agentCode('claude') },
  { label: 'Codex', code: agentCode('codex') },
];

/** 留保（小さい注記）。日付は検証済みのモデルと同じ時点から出す */
export const CAVEATS = {
  aiAnswer: '※ 回答は、お使いのAIがその場で作るものです。数字や解釈の正しさをチームみらいが保証するものではありません。回答に付くリンクから、政府予算ビューの画面で確かめてください。',
  mcpSteps: `※ 手順は${VERIFIED_MODELS.asOf}時点のものです。各社の画面や機能は変わることがあります。`,
  agent: '※ 各ツールの使い方は変わることがあります。AIが書いた集計やグラフは、必ず元のデータと突き合わせてください。',
} as const;

export const AGENT_NOTE =
  'リポジトリには行政事業レビューの加工データと、読み方を書いたスキルが入っています。起動後、スキルを読むように指示してから、手元のデータで集計を頼みます。';

/** 作例（エディ個人の分析）の「やったこと」 */
export const CASE_STEPS = [
  '当初予算と補正予算で衆議院予算委員会の開議時間を比べた',
  '当初予算・補正予算・執行額を5年分並べ、空欄と0円を区別した',
  '新しく作られた事業の概要・成果の指標・AI評価を読んだ',
  '契約のやり方と応札した会社の数を比べた',
] as const;
