import { PRODUCT_NAME, PUBLIC_ORIGIN } from './product';

/** 財務省は各機関の公開ページへの入口。原資料の利用条件は資料の掲載元で確認する。 */
export const REQUEST_INDEX_URL = 'https://www.mof.go.jp/policy/budget/budger_workflow/budget/fy2027/index.html';
export const REQUEST_TERMS_PATH = '/terms#budget-request-sources';
export const IGOMUNI_DATASET = 'igomuni/nihon-no-yosan';
export const IGOMUNI_VERSION = 'dataset-reference-v0-r2';
export const IGOMUNI_URL = `https://github.com/${IGOMUNI_DATASET}/releases/tag/${IGOMUNI_VERSION}`;
export const EXTERNAL_NOTE_PREFIX = '外部抽出:';
export const IGOMUNI_NOTE = `${EXTERNAL_NOTE_PREFIX} ${IGOMUNI_DATASET} ${IGOMUNI_VERSION} の明細表 CSV から変換しました（原本 PDF の SHA-256 は igomuni の記録。取得日時にはデータセットの公開日時を使用）`;

export function isExternalExtraction(doc?: { validation: string[] }): boolean {
  return !!doc?.validation.some(note => note.startsWith(EXTERNAL_NOTE_PREFIX));
}

export const REQUEST_ATTRIBUTION = {
  source: '各府省・機関の歳出概算要求額明細表',
  sourceIndex: REQUEST_INDEX_URL,
  processedBy: `チームみらい ${PRODUCT_NAME}`,
  site: PUBLIC_ORIGIN,
  processing: '科目の階層を整理し、千円単位の金額を円に換算。抽出漏れや誤読の可能性があります。',
  terms: '原資料の利用条件は掲載元ごとに異なります。各資料の権利表示も確認してください。',
  termsUrl: `${PUBLIC_ORIGIN}${REQUEST_TERMS_PATH}`,
  external: {
    name: IGOMUNI_DATASET, version: IGOMUNI_VERSION, url: IGOMUNI_URL,
    scope: '経済産業省・公正取引委員会の2027年度分に抽出データを利用。該当資料の取得日時はデータセットの公開日時、PDFのSHA-256は同データセットの記録です。',
  },
};

/** 2027年度の明細表の掲載元（2026-12-20 確認）。所管名と掲載元が異なる場合がある。 */
export const REQUEST_PUBLISHERS = [
  { name: '衆議院', termsUrl: 'https://www.shugiin.go.jp/internet/itdb_annai.nsf/html/statics/link.html' },
  { name: '参議院', termsUrl: 'https://www.sangiin.go.jp/jpn/footer/chosaku.html' },
  { name: '国立国会図書館', termsUrl: 'https://www.ndl.go.jp/sitepolicy/terms' },
  { name: '裁判官弾劾裁判所', termsUrl: 'https://www.dangai.go.jp/caution.html' },
  { name: '裁判官訴追委員会', termsUrl: 'https://www.sotsui.go.jp/contact/index.html' },
  { name: '裁判所', termsUrl: 'https://www.courts.go.jp/outline/index.html' },
  { name: '会計検査院', termsUrl: 'https://www.jbaudit.go.jp/general/term.html' },
  { name: '人事院', termsUrl: 'https://www.jinji.go.jp/shinsei/notice.html' },
  { name: '内閣官房', termsUrl: 'https://www.cas.go.jp/jp/tyosakuken/index.html' },
  { name: '内閣法制局', termsUrl: 'https://www.clb.go.jp/terms/' },
  { name: '内閣府', termsUrl: 'https://www.cao.go.jp/notice/rule.html' },
  { name: '宮内庁', termsUrl: 'https://www.kunaicho.go.jp/copyright/kiyaku.html' },
  { name: '公正取引委員会', termsUrl: 'https://www.jftc.go.jp/kiyaku/' },
  { name: '警察庁', termsUrl: 'https://www.npa.go.jp/rules/' },
  { name: '個人情報保護委員会', termsUrl: 'https://www.ppc.go.jp/notice/kiyaku/' },
  { name: 'カジノ管理委員会', termsUrl: 'https://www.jcrc.go.jp/notice.html' },
  { name: 'サイバー通信情報監理委員会', termsUrl: 'https://www.aoc.go.jp/terms/' },
  { name: '金融庁', termsUrl: 'https://www.fsa.go.jp/rules/index.html' },
  { name: '消費者庁', termsUrl: 'https://www.caa.go.jp/terms_of_use/' },
  { name: 'こども家庭庁', termsUrl: 'https://www.cfa.go.jp/copyright-policy' },
  { name: 'デジタル庁', termsUrl: 'https://www.digital.go.jp/copyright-policy' },
  { name: '復興庁', termsUrl: 'https://www.reconstruction.go.jp/topics/post_38/' },
  { name: '総務省', termsUrl: 'https://www.soumu.go.jp/menu_kyotsuu/policy/tyosaku.html' },
  { name: '法務省', termsUrl: 'https://www.moj.go.jp/hisho06_00280.html' },
  { name: '外務省', termsUrl: 'https://www.mofa.go.jp/mofaj/annai/legalmatters/index.html' },
  { name: '財務省', termsUrl: 'https://www.mof.go.jp/about_mof/notice/index.html' },
  { name: '文部科学省', termsUrl: 'https://www.mext.go.jp/b_menu/1351168.htm' },
  { name: '厚生労働省', termsUrl: 'https://www.mhlw.go.jp/chosakuken/index.html' },
  { name: '農林水産省', termsUrl: 'https://www.maff.go.jp/j/use/link.html' },
  { name: '経済産業省', termsUrl: 'https://www.meti.go.jp/main/rules.html' },
  { name: '国土交通省', termsUrl: 'https://www.mlit.go.jp/link.html' },
  { name: '環境省', termsUrl: 'https://www.env.go.jp/mail.html' },
  { name: '防衛省', termsUrl: 'https://www.mod.go.jp/j/info/contents.html' },
];

const byHost = new Map(REQUEST_PUBLISHERS.map(entry => [new URL(entry.termsUrl).hostname, entry]));

/** 未確認の掲載元に他機関の条件を当てはめない。 */
export function requestPublisher(url: string) {
  try {
    return byHost.get(new URL(url).hostname);
  } catch {
    return undefined;
  }
}
