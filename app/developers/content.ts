/**
 * 開発者・分析者向けページ（/developers）の文言とデータ。
 *
 * ここに書くのは「いま実際に動いているもの」だけにする（MCP: /api/mcp、スキル: skills/rs-vis-data、β の REST API）。
 * デザイン案にある /api/v1・一括データ（CSV/Parquet）・回数の上限などは未実装なので、`PLANNED` に「準備中」として並べるだけにする。
 * MCP のツールを増減したら `MCP_TOOL_GUIDE` も合わせる（tests/developers-content.test.ts が食い違いを検出する）。
 */
import { SITE_URL } from '@/app/lib/site-url';

/** 本番の MCP エンドポイント。プレビューやローカルでも案内は本番の URL に揃える */
export const PUBLIC_ORIGIN = 'https://rs-vis.team-mir.ai';
export const MCP_ENDPOINT = `${PUBLIC_ORIGIN}/api/mcp`;

/** スキル（Markdown 1 枚）の置き場所。main ブランチの公開リポジトリを指す */
export const REPO_URL = 'https://github.com/team-mirai-volunteer/rs-vis';
export const SKILL_URL = `${REPO_URL}/tree/main/skills/rs-vis-data`;
export const SKILL_RAW_URL = 'https://raw.githubusercontent.com/team-mirai-volunteer/rs-vis/main/skills/rs-vis-data/SKILL.md';

/** 作例（エディ個人の分析）。public/reports/supplementary-budget/index.html を next.config の rewrites で配る */
export const REPORT_HREF = '/reports/supplementary-budget';

export interface ConnectClient {
  label: string;
  steps: string[];
  code: string;
  note?: string;
}

/** 「お使いの AI につなぐ」のタブ。手順は各サービスの画面名で書く（画面の名前は変わりやすいので、迷ったら公式ヘルプへ） */
export const CONNECT_CLIENTS: readonly ConnectClient[] = [
  {
    label: 'Claude',
    steps: [
      'claude.ai またはデスクトップアプリの「設定」→「コネクタ」を開く',
      '「カスタムコネクタを追加」を押し、名前に「政府予算ビュー」、URL に下のアドレスを入れる（認証は不要）',
      'チャット入力欄の「＋」→ コネクタで「政府予算ビュー」をオンにして質問する',
    ],
    code: MCP_ENDPOINT,
    note: 'カスタムコネクタが使えるかどうかはプランによって異なります。',
  },
  {
    label: 'ChatGPT',
    steps: [
      '「設定」→「アプリとコネクタ」→「高度な設定」で開発者モードをオンにする',
      '「作成」を押し、URL に下のアドレスを入れる（認証は「なし」）',
      '新しいチャットで「政府予算ビュー」を選んで質問する',
    ],
    code: MCP_ENDPOINT,
    note: '開発者モードが使えるかどうかはプランによって異なります。',
  },
  {
    label: 'Claude Code',
    steps: [
      'ターミナルで下のコマンドを実行する',
      'スキルも使うときは、下の「分析スキル」の SKILL.md を ~/.claude/skills/rs-vis-data/ に置く',
    ],
    code: `claude mcp add --transport http rs-vis ${MCP_ENDPOINT}`,
  },
  {
    label: 'Cursor・VS Code など',
    steps: ['MCP の設定ファイル（mcp.json など）を開く', '下の設定を足して保存し、エディタを再読み込みする'],
    code: JSON.stringify({ mcpServers: { 'rs-vis': { url: MCP_ENDPOINT } } }, null, 2),
  },
];

/** つないだら最初に聞いてみる質問の例（どれも今のツールで答えられるもの） */
export const SAMPLE_QUESTIONS = [
  'こども家庭庁の事業で、予算が大きい順に10件見せて',
  '国土交通省で予算100億円以上、再委託がある事業は？',
  '〇〇株式会社が国から受けている事業を全府省で一覧にして',
  '予算と執行額の差が大きい事業を府省ごとに表にして',
  '2027年度の概算要求で、半導体に関係する事項は？',
] as const;

export interface ToolGuide {
  what: string;
  ask: string;
}

export interface ToolGroup {
  label: string;
  tools: Record<string, ToolGuide>;
}

/** MCP のツールを、問いの型ごとにまとめた案内。キーは app/lib/ai/mcp-tools.ts の MCP_TOOLS の name と一致させる */
export const MCP_TOOL_GUIDE: readonly ToolGroup[] = [
  {
    label: '探す',
    tools: {
      search_projects: { what: '事業名（または概要文）から事業を探す', ask: '「半導体」に関係する事業は？' },
      search_recipients: { what: '支出先（会社・団体）を名前で探す', ask: '日本電気が受けている支出を探して' },
      search_spending: { what: '支出の役割・契約概要の文章で探す', ask: '「システム改修」を委託している事業は？' },
      search_funds: { what: '基金を名前・保有法人・事業から探す', ask: '宇宙関係の基金の残高は？' },
      search_rs_policies: { what: '府省の政策・施策の単位で事業をまとめて見る', ask: '子育て支援の施策にいくら使われている？' },
      search_budget_requests: { what: '来年度（2027年度）の概算要求の明細を探す', ask: '防衛省の概算要求で額が大きい事項は？' },
      search_tax_expenditures: { what: '法人税の租税特別措置（税の優遇）を探す', ask: '研究開発の税優遇の適用額は？' },
    },
  },
  {
    label: '1件を詳しく見る',
    tools: {
      get_project_detail: { what: '事業の目的・予算・執行・上位の支出先・AI評価', ask: 'この事業は何をしていて、いくら使った？' },
      get_project_recipients: { what: '事業の支出先と契約方式・応札者数・落札率', ask: 'この事業の契約は1者応札？' },
      get_subcontract_chain: { what: '再委託の連鎖（誰が誰に委託したか）', ask: 'この事業はどこまで再委託されている？' },
      get_quality_scores: { what: 'AI評価（試行）の内訳', ask: 'この事業の評価が低い理由は？' },
      get_recipient_detail: { what: '支出先1件が受けている事業の一覧', ask: 'この会社は再委託を含めていくら受けている？' },
      get_vendor: { what: '事業者の全府省での受注と、1者応札が続く事業', ask: 'この会社の1者応札が続いている事業は？' },
      get_fund: { what: '基金1件の年度別の残高・収支・保有割合', ask: 'この基金は必要以上に持っていない？' },
      get_rs_policy: { what: '施策1件の集計と配下の事業', ask: 'この施策にはどんな事業がある？' },
      get_budget_request: { what: '事業の来年度の概算要求と財務省の明細表の突き合わせ', ask: 'この事業は来年度いくら要求している？' },
    },
  },
  {
    label: '絞り込む・比べる',
    tools: {
      run_sankey_query: { what: '府省・事業名・金額・支出先・再委託などの条件で絞り、件数と合計を出す', ask: '国交省で予算100億円以上、再委託ありの事業は？' },
      compare_years: { what: '同じ条件で2つの年度を比べる', ask: 'GX関連の事業は前の年からどれだけ増えた？' },
      get_highlights: { what: '支出の増減・支出先の集中・予算と執行の乖離などの指標で注目事業を洗い出す', ask: '予算が余りがちな事業は？' },
      estimate_tax_burden: { what: '年収・家族構成別の税と保険料の負担を試算する（モデル計算）', ask: '年収500万円の共働き世帯の負担率は？' },
    },
  },
];

export interface RestEndpoint {
  path: string;
  what: string;
  example: string;
}

/**
 * β の REST API。サイトの画面が使っている API のうち、外から呼んでも意味が通るものだけを載せる。
 * どれも GET・認証なし。`year` はシート年度（MCP と同じ）。形式は予告なく変わることがある。
 */
export const REST_ENDPOINTS: readonly RestEndpoint[] = [
  { path: '/api/search/projects?q={語}&year={年度}', what: '事業を名前（scope=details で概要文も）で探す', example: '/api/search/projects?q=子育て&year=2025' },
  { path: '/api/search/recipients?q={語}&year={年度}', what: '支出先を名前で探す（直接支出と再委託の合計つき）', example: '/api/search/recipients?q=日本電気&year=2025' },
  { path: '/api/search/spending?q={語}&year={年度}', what: '支出の役割・契約概要の全文検索', example: '/api/search/spending?q=システム改修&year=2025' },
  { path: '/api/project-details/{事業ID}?year={年度}', what: '事業の概要・目的・実施方法など', example: '/api/project-details/4347?year=2025' },
  { path: '/api/project-budget-history/{事業ID}', what: '事業の当初予算・予算現額・執行額の推移（年度ごと）', example: '/api/project-budget-history/4347' },
  { path: '/api/subcontracts/{事業ID}?year={年度}', what: '事業の再委託の構造', example: '/api/subcontracts/4347?year=2025' },
  { path: '/api/quality-scores?year={年度}', what: '全事業の AI 評価（試行）の一覧', example: '/api/quality-scores?year=2025' },
];

export interface DataRule {
  title: string;
  body: string;
}

/** データを読む前に押さえる約束事。スキル（skills/rs-vis-data/SKILL.md）の表と同じ内容 */
export const DATA_RULES: readonly DataRule[] = [
  { title: '金額はすべて1円単位', body: '千円単位ではありません。100億円は 10000000000 です。表示するときに億円・兆円に直してください。' },
  { title: '年度は「シート年度」', body: 'MCP と API の year は行政事業レビューのシートの年版です。"2025" には2024年度の予算・執行・支出先が載ります（1年ずれます）。' },
  { title: '国の予算全体の約27%', body: '対象は行政事業レビューの対象事業です。国債費・地方交付税・年金の給付などは含みません。' },
  { title: '「その他」は2種類ある', body: '支出先名が文字どおり「その他」と報告された支出と、上位以外をまとめた「その他の支出先」は別物です。' },
  { title: '同じ支出先が何度も出る', body: '1つの事業の複数の支出ブロックに同じ支出先が出ることがあります。金額は合算して扱います。' },
  { title: 'AI評価は試行', body: '公開資料に基づく独自基準のスクリーニングです。政府の公式評価ではなく、見直し候補は結論ではありません。断定しないでください。' },
];

/** 出典の書き方（記事・動画・アプリで使うとき） */
export const ATTRIBUTION_TEXT =
  `出典：行政事業レビュー見える化サイト（内閣官房）、財務省 予算書・決算書データベース ほか。チームみらい「政府予算ビュー」（${PUBLIC_ORIGIN}）が編集・加工`;

/** 準備中のもの。日付や仕様は約束しない（決まったらここを本文に移す） */
export const PLANNED = [
  '年度の数え方を予算・執行の年度にそろえた、版つきの REST API',
  '全事業・全支出先の一括データ（CSV・Parquet）を版ごとに固定して配る',
  '分析の手順をまとめた作例の追加',
] as const;

export const PAGE_URL = new URL('/developers', SITE_URL).href;
