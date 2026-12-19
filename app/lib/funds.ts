/**
 * 基金の論点の判定と表示ラベル（Pure 層）。データは scripts/generate-funds.ts が作る public/data/funds.json。
 * 残高が大きいこと自体は問題ではない（複数年度の事業費を先に積む制度）。新規受付の終了後や終了予定日の後の残高、
 * 支出に比べて過大な残高、国庫返納、府省自身の低執行点検の該当を「確かめる手がかり」として拾う。
 */
import type { Fund, FundYear } from '@/types/funds';
import { normalizeRecipientName } from '@/app/lib/recipient-key';

export type FundSignal = 'newApplicationClosed' | 'pastEnd' | 'tenYears' | 'noSpending' | 'noSpendingRecord' | 'returned' | 'ownershipOverOne' | 'inspection' | 'investment' | 'inspectionUnreported';

export const FUND_SIGNAL_LABELS: Record<FundSignal, string> = {
  investment: '出資状況表',
  inspectionUnreported: '点検の記載なし・不明',
  newApplicationClosed: '新規受付の終了後も残高',
  pastEnd: '終了予定日の後も残高',
  tenYears: '残高が支出の10年分以上',
  noSpending: '残高はあるが支出ゼロ',
  noSpendingRecord: '残高はあるが支出の記載なし',
  returned: '国庫返納あり',
  ownershipOverOne: '保有割合が100%超',
  inspection: '低執行の点検に該当',
};

export const FUND_SIGNAL_DESCRIPTIONS: Record<FundSignal, string> = {
  investment: '出資状況表。国・民間からの出資累計は詳細に表示します。通常の基金の残高・支出とは別の指標で、これだけで投資の損益は判断できません。',
  inspectionUnreported: '低執行の点検に未記載の項目があります。対象外かどうかも元シートの確認が必要で、非該当とは区別しています。',
  newApplicationClosed: '新しい申請の受付を終了し、表示年度の翌年度初めに残高がある基金。',
  pastEnd: '終了予定日を過ぎていて、表示年度の翌年度初めに残高がある基金。',
  tenYears: '年度末の残高が、その年度の支出の10年分以上ある基金。造成したばかりで支出が立ち上がっていない基金も含まれる。',
  noSpending: '年度末の残高があり、その年度の支出がゼロと記載された基金。',
  noSpendingRecord: '年度末の残高があり、その年度の支出額を基金シートで確認できない基金。支出がゼロだったとは限らない。',
  returned: '表示年度に国庫へ返納した額がある基金（使わない分を国に返したもの）。',
  ownershipOverOne: '保有割合（基金残高 ÷ 今後の事業に必要な額）が100%を超える基金。必要額より多く持っている。',
  inspection: '基金シートの「低執行の基金の点検」で、実績が無い・事業を終えた・目的を失った・保有割合が1を大きく超える・使われる見込みが無い、のいずれかに該当すると府省が記載した基金。',
};

export const FUND_SIGNALS = Object.keys(FUND_SIGNAL_LABELS) as FundSignal[];

/** 最新のシート年度の値 */
export const latestYear = (f: Fund): FundYear => f.years[f.years.length - 1];

/** 指定した年版の記載分だけを集計する。出資状況表と他年度の残高を混ぜない。 */
export function fundTotalsForYear(funds: readonly Fund[], sheetYear: number) {
  const years = funds.flatMap(f => f.years.filter(y => y.sheetYear === sheetYear && y.sheetType !== 'investment'));
  const sum = (field: 'balance' | 'expense' | 'returned') => years.reduce<number | null>((total, y) => {
    const value = y[field];
    return value === null ? total : (total ?? 0) + value;
  }, null);
  return { sheetYear, count: years.length, balance: sum('balance'), expense: sum('expense'), returned: sum('returned') };
}

/** シート年度 sheetYear 時点の値。その年度のシートが無ければ、それより前で最後に載った年度。まだ載っていなければ null */
export function fundYearAt(f: Fund, sheetYear: number): FundYear | null {
  for (let i = f.years.length - 1; i >= 0; i--) if (f.years[i].sheetYear <= sheetYear) return f.years[i];
  return null;
}

/**
 * 保有法人の通称。基金シートには正式名しか載らないので、通称（クールジャパン機構など）で探せるようにする。
 * 鍵は空白を除いた正式名の一部
 */
export const FUND_OWNER_ALIASES: [string, string[]][] = [
  ['海外需要開拓支援機構', ['クールジャパン機構', 'Cool Japan Fund', '官民ファンド']],
  ['産業革新投資機構', ['JIC', '官民ファンド']],
  ['INCJ', ['産業革新機構', '官民ファンド']],
  ['海外交通・都市開発事業支援機構', ['JOIN', '官民ファンド']],
  ['海外通信・放送・郵便事業支援機構', ['JICT', '官民ファンド']],
  ['地域経済活性化支援機構', ['REVIC', '官民ファンド']],
  ['民間資金等活用事業推進機構', ['PFI推進機構', '官民ファンド']],
  ['農林漁業成長産業化支援機構', ['A-FIVE', '官民ファンド']],
  ['エネルギー・金属鉱物資源機構', ['JOGMEC']],
  ['石油天然ガス・金属鉱物資源機構', ['JOGMEC']],
  ['新エネルギー・産業技術総合開発機構', ['NEDO']],
  ['中小企業基盤整備機構', ['中小機構']],
  ['科学技術振興機構', ['JST']],
  ['日本学術振興会', ['JSPS']],
];

/** 検索用の正規化（全角半角・大文字小文字・空白の違いを無視） */
export const normalizeFundQuery = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');

/** 検索の対象にする欄。並びは一覧の行で見えやすい順（後ろの欄で当たったときほど「どこで当たったか」を添える意味がある） */
export const FUND_SEARCH_FIELDS = ['基金名', 'シートの事業名', '保有法人', '通称', '府省', '造成元・関連の事業', '基金で行う必要性', '保有割合の算定根拠', '点検の記載', '注記・訂正'] as const;
export type FundSearchField = typeof FUND_SEARCH_FIELDS[number];

export interface FundSearchEntry { field: FundSearchField; text: string; normalized: string }

/** 基金 1 件の検索対象（一覧で毎回作り直さないよう、読み込み時に一度だけ作る） */
export function fundSearchEntries(f: Fund): FundSearchEntry[] {
  const owner = normalizeFundQuery(f.owner ?? '');
  const aliases = FUND_OWNER_ALIASES.filter(([k]) => owner.includes(normalizeFundQuery(k))).flatMap(([, a]) => a);
  const remarks = [...new Set(f.years.map(y => y.remark).filter((r): r is string => !!r))];
  const raw: [FundSearchField, string | null | undefined][] = [
    ['基金名', f.name], ['シートの事業名', f.sheetTitle], ['保有法人', f.owner], ['通称', [...new Set(aliases)].join('・')], ['府省', f.ministry],
    ['造成元・関連の事業', f.relatedProjects.map(p => p.name).join('・')], ['基金で行う必要性', f.necessity], ['保有割合の算定根拠', f.ownershipBasis],
    ['点検の記載', f.inspectionNote], ['注記・訂正', remarks.join('\n')],
  ];
  return raw.filter((e): e is [FundSearchField, string] => !!e[1]).map(([field, text]) => ({ field, text, normalized: normalizeFundQuery(text) }));
}

/**
 * 空白区切りの語をすべて含む基金か。一致しなければ null、一致すれば最初に当たった欄（語ごとに最も前の欄）を返す。
 * 欄をまたいで語が当たってもよい（「クールジャパン 出資」など）
 */
export function matchFundSearch(entries: readonly FundSearchEntry[], query: string): { field: FundSearchField; text: string; term: string } | null {
  const terms = query.split(/[\s　]+/).map(normalizeFundQuery).filter(Boolean);
  if (!terms.length) return null;
  let first: { field: FundSearchField; text: string; term: string; order: number } | null = null;
  for (const term of terms) {
    const i = entries.findIndex(e => e.normalized.includes(term));
    if (i < 0) return null;
    const order = FUND_SEARCH_FIELDS.indexOf(entries[i].field);
    if (!first || order > first.order) first = { field: entries[i].field, text: entries[i].text, term, order };
  }
  return first && { field: first.field, text: first.text, term: first.term };
}

/** 一致した語のまわりを切り出す（一覧の行に「どこで当たったか」を出す） */
export function searchSnippet(text: string, term: string, before = 8, after = 40): string {
  const flat = text.replace(/\s+/g, ' ');
  // 正規化前後で文字数が変わりうるので、位置は正規化した文字列で探して近似する
  const at = normalizeFundQuery(flat).indexOf(term);
  if (at < 0) return flat.length > after ? `${flat.slice(0, after)}…` : flat;
  // 行は1行で切れるので、語の前は短く、後ろを長くとる
  const start = Math.max(0, at - before), end = Math.min(flat.length, at + term.length + after);
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

/** 年度初めの残高が前年度の支出の何年分か。支出が無ければ null */
export function spendingYears(y: FundYear): number | null {
  return y.balance !== null && y.balance > 0 && y.expense !== null && y.expense > 0 ? y.balance / y.expense : null;
}

/**
 * そのシート年度（既定は最新）で当てはまる論点。日付の判定は、残高の時点（シート年度の4月1日）で行う。
 * 終了予定日・新規受付の終了日・点検は基金シートの最新の記載しか持っていないので、過去の年度でもその値で判定する
 */
export function fundSignals(f: Fund, y: FundYear = latestYear(f)): FundSignal[] {
  if (y.sheetType === 'investment') return ['investment', ...(Object.values(f.inspection).some(v => v === null) ? ['inspectionUnreported' as const] : []),
    ...(Object.values(f.inspection).some(v => v === true) ? ['inspection' as const] : [])];
  const asOf = `${y.sheetYear}-04-01`;
  const hasBalance = (y.balance ?? 0) > 0;
  const out: FundSignal[] = [];
  if (hasBalance && f.newApplicationEndDate && f.newApplicationEndDate < asOf) out.push('newApplicationClosed');
  if (hasBalance && f.endDate && f.endDate < asOf) out.push('pastEnd');
  const years = spendingYears(y);
  if (years !== null && years >= 10) out.push('tenYears');
  if (hasBalance && y.expense === 0) out.push('noSpending');
  if (hasBalance && y.expense === null) out.push('noSpendingRecord');
  if ((y.returned ?? 0) > 0) out.push('returned');
  if (y.ownership !== null && y.ownership > 1) out.push('ownershipOverOne');
  if (Object.values(f.inspection).some(Boolean)) out.push('inspection');
  if (Object.values(f.inspection).some(v => v === null)) out.push('inspectionUnreported');
  return out;
}

export const INSPECTION_LABELS: Record<keyof Fund['inspection'], string> = {
  noRecentResult: '直近の実績が無い',
  ceasedOperations: '事業を終えている',
  lostPurpose: '目的を失っている',
  ownershipFarAboveOne: '保有割合が100%を大きく超える',
  unlikelyToBeUsed: '使われる見込みが無い',
};

/** 保有法人の名前で基金を引く（支出先の説明から「この法人が持つ基金」を出す） */
export function fundsHeldBy(funds: readonly Fund[], names: readonly string[]): Fund[] {
  const keys = new Set(names.map(normalizeRecipientName).filter(Boolean));
  return funds.filter(f => f.owner && keys.has(normalizeRecipientName(f.owner)));
}

/** 造成元・関連の事業（予算事業ID）から基金を引く */
export const fundsOfProject = (funds: readonly Fund[], pid: string) => funds.filter(f => f.relatedPids.includes(pid));

export const BUDGET_LABELS: Record<string, string> = { initial: '当初', supplementary1: '補正（第1号）', supplementary2: '補正（第2号）', supplementary3: '補正（第3号）', reserve: '予備費' };
export const budgetLabel = (b: string | null) => (b ? BUDGET_LABELS[b] ?? b : '—');

/** 表の論点バッジ用の短い表記 */
export const FUND_SIGNAL_SHORT: Record<FundSignal, string> = {
  investment: '出資状況表', inspectionUnreported: '点検不明',
  newApplicationClosed: '受付終了後', pastEnd: '終了予定後', tenYears: '10年分超', noSpending: '支出ゼロ', noSpendingRecord: '支出記載なし',
  returned: '国庫返納', ownershipOverOne: '保有100%超', inspection: '点検該当',
};

/** 基金の運営の形態（基金シートの区分） */
export const OPERATION_FORM_LABELS: Record<string, string> = {
  reduce: '取崩し型', turnover: '回転型', operation: '運用型', possession: '保有型', others: 'その他',
};
/** 基金で行う事業の形態 */
export const BUSINESS_FORM_LABELS: Record<string, string> = {
  subsidy: '補助', loan: '貸付', compensation: '補填・補償', investigation: '調査研究', 'interest-subsidy': '利子補給',
  investment: '出資', 'debt-guarantee': '債務保証', others: 'その他',
};
/** 保有法人の法人格 */
export const OWNER_FORM_LABELS: Record<string, string> = {
  'national-research-and-development-agency': '国立研究開発法人', 'independent-administrative-agency': '独立行政法人',
  'general-incorporated-association': '一般社団法人', 'general-incorporated-foundation': '一般財団法人',
  'public-interest-incorporated-association': '公益社団法人', 'public-interest-incorporated-foundation': '公益財団法人',
  'corporation-established-by-special-law': '特殊法人', 'private-corporation-established-by-special-law': '特別民間法人',
  'authorized-corporation': '認可法人', 'specified-nonprofit-corporation': '特定非営利活動法人', others: 'その他',
};
export const formLabels = (codes: readonly string[], labels: Record<string, string>) => codes.map(c => labels[c] ?? c);

/** 保有割合（比率）を%で表す。1.00 → 100% */
export const ownershipPercent = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(0)}%`);

/** 基金一覧の列の説明（見出しにカーソルを合わせると出す） */
export const FUND_COLUMN_DESCRIPTIONS: Record<string, string> = {
  governmentInvestment: '表示中の年版の出資状況表に記載された政府からの出資累計。基金残高や損失額とは異なります。',
  name: '基金の名前、基金を保有する法人（基金保有法人）、所管の府省。',
  balance: '表示中の年度の末の基金残高（翌年度の初めの残高）。',
  trend: '年版ごとの年度末残高（出資状況表は政府出資累計）。濃い棒が表示中の年度。基金ごとの物差しなので、行どうしの大きさは比べられない。',
  expense: '表示中の年度の支出の合計（事業費＋管理費）。',
  years: '年度末の残高が、その年度の支出の何年分にあたるか。造成したばかりで支出が立ち上がっていない基金は大きく出る。',
  returned: '表示中の年度に、使わない分として国庫へ返納した額。',
  adminRate: '表示中の年度の支出に占める管理費（基金の運営にかかった費用）の割合。',
  ownership: '保有割合。基金残高 ÷ 今後の事業に必要な額（府省の算定）。100%を超えると必要額より多く持っていることになる。',
  endDate: '基金シートに記載された基金の終了予定日。',
  signals: '確かめる手がかりとして当てはまる論点。カーソルを合わせると各論点の説明が出る。',
};
