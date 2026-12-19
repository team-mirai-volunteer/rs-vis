import type { QualityScoreItem } from '@/app/lib/api/quality-scores-loader';
import type { ProjectDetail } from '@/types/project-details';
import { normalizeQuery } from './project-search';
import { sliceAround } from './excerpt';

export const TOPIC = '少子化対策';
/** 対象はレビューシートの記載。政府による事業の分類や予算の内訳ではない。 */
export const RELATED_TERMS = [
  '少子化の進展に対処', '少子化に歯止め', '結婚支援', '結婚・妊娠',
  '不妊治療', '妊娠・出産', '妊婦のための支援給付', '出産育児一時金', '出産・子育て', '産後ケア',
  '児童手当', '児童扶養手当', '子育て支援', '子育て世帯', '子育て家庭', '教育・保育給付',
  '保育の受け皿', '保育所等の整備', '誰でも通園', '仕事・子育て両立支援',
  '育児休業', '育休', '育児時短', '出生後休業', '共働き・共育て',
  '結婚・子育て', '事業所内保育', '特定妊婦等支援', '保育対策', '保育所・認定こども園',
  '出産に係る新たな給付', '保育士の確保',
] as const;
export const EXCLUDED_PHRASES = [
  '特別児童扶養手当', '子育て支援法', '出産育児一時金等の直接支払制度の専用請求書データ',
] as const;

// 再エネは脱炭素の関連語の一群。複数語に一致しても年度と事業IDで一度だけ数える。
export const RENEWABLE_TERMS = [
  '再生可能エネルギー', '再エネ', '太陽光発電', '風力発電', '地熱発電', '水力発電', 'バイオマス発電',
  '潮流発電', 'バイオマス熱利用', '地中熱利用', '海洋エネルギー', '洋上風力',
  // 太陽電池だけだと人工衛星の部品も拾うため、発電設備や太陽光パネル、技術名で探す。
  '太陽光パネル', 'ペロブスカイト太陽電池', '次世代型太陽電池', '次世代太陽電池', '太陽電池発電設備',
] as const;
export const RENEWABLE_FILTER = 'renewable';
const renewableTerms = new Set<string>(RENEWABLE_TERMS);

export const POLICY_TOPICS = {
  birthrate: { name: TOPIC, terms: RELATED_TERMS, exclude: EXCLUDED_PHRASES },
  disaster: {
    name: '防災',
    terms: [
      '減災', '災害対策', '災害予防', '災害対応', '災害リスク', '避難所', '避難計画', '避難訓練',
      '耐震化', '耐震改修', '地震対策', '津波対策', '洪水対策', '浸水対策', '水害対策',
      '国土強靱化', '国土強靭化',
    ],
    exclude: ['防災担当', '防災科学技術研究所', '災害対策基本法'],
  },
  digital: {
    name: 'デジタル化',
    terms: [
      'デジタル改革', 'デジタルトランスフォーメーション', '行政DX', '自治体DX', '教育DX',
      '医療DX', '建設DX', '農業DX', 'DXの推進', 'DX推進', 'ガバメントクラウド',
      'ガバメントAI', 'マイナンバー', 'オンライン化', '電子申請', 'デジタル社会の形成',
    ],
    exclude: ['デジタル化の進展', 'デジタル化の加速度的な進展', 'デジタル化の流れ', 'マイナンバー法'],
  },
  decarbonization: {
    name: '脱炭素',
    terms: [
      'カーボンニュートラル', 'ゼロカーボン', '二酸化炭素排出量の削減', '二酸化炭素の排出抑制',
      '二酸化炭素排出抑制', '温室効果ガスの削減', '温室効果ガス排出量の削減', '温室効果ガス排出削減',
      '温室効果ガスの排出削減', 'CO2削減', 'CO2排出削減', 'CO2排出量の削減',
      'グリーントランスフォーメーション', 'GX推進', ...RENEWABLE_TERMS,
    ],
    exclude: [
      '脱炭素化の流れ', '脱炭素化の動き', '脱炭素化を背景',
      '再生可能エネルギー電気の利用の促進に関する特別措置法', '再エネ特措法',
      '再エネ関連設備等に不可欠な鉱物資源', '再生可能エネルギー、原子力など',
      '再生可能エネルギーの導入拡大や電力自由化の進展', '再生可能エネルギーによる発電量が拡大する一方',
      '再生可能エネルギー等関係閣僚会議', '再生可能エネルギーとの共存',
      '車の電動化の進展や、再生可能エネルギーの導入拡大', '再エネ・省エネを最大限進めてもなお',
    ],
  },
  education: {
    name: '学校教育',
    terms: [
      '義務教育', '初等中等教育', '高等教育', '特別支援教育', '幼児教育', '大学教育', '専修学校',
      '学校給食', '学校体育', '学校施設', '学校における', '学校を核', '学習指導要領', '学校の教育課程',
      '教科書', '児童生徒の学び', '児童生徒等への教育', '学力調査', '生徒指導', '不登校支援',
      '学校の教員', '教員の資質', '教職員定数', '教員研修', '教員養成', 'GIGAスクール',
      '授業料', '就学支援', '就学援助', '修学支援', '給付型奨学金', '貸与奨学金', '奨学金の貸与',
    ],
    exclude: ['学校教育法', '大学校施設', '義務教育費国庫負担法', '警察学校', '大学校における', '学校教育関係者', '学校教育機関等の多様な教育資源'],
  },
  pension: {
    name: '公的年金',
    terms: [
      '国民年金', '厚生年金', '基礎年金', '老齢福祉年金', '福祉年金給付', '年金記録',
      '年金相談', '年金生活者支援給付金', '年金積立金', 'ねんきん定期便', 'ねんきんネット',
    ],
    exclude: ['国民年金法', '厚生年金保険法', '年金積立金管理運用独立行政法人法'],
  },

} as const;
export type TopicKey = keyof typeof POLICY_TOPICS;
export const TOPIC_KEYS = Object.keys(POLICY_TOPICS) as TopicKey[];
export type TopicFilter = { key: TopicKey; match: 'all' | 'direct' | 'related'; term: string };

export function parseTopicTerm(key: TopicKey, value: string | null): string {
  if (key === 'decarbonization' && value === RENEWABLE_FILTER) return value;
  return POLICY_TOPICS[key].terms.find(term => term === value) ?? '';
}

export function matchesTopicTerm(term: string, filter: string): boolean {
  return filter === RENEWABLE_FILTER ? renewableTerms.has(term) : term === filter;
}

export const FIELD_LABELS = { name: '事業名', purpose: '目的', overview: '概要', currentIssues: '現状と課題' };
type Field = keyof typeof FIELD_LABELS;
export type Match = { term: string; field: Field; excerpt: string; offset: number };
export type TopicEntry = Pick<QualityScoreItem, 'pid' | 'name' | 'ministry' | 'budgetAmount'>;
type SourceDetails = Partial<Record<string, Pick<ProjectDetail, 'purpose' | 'overview' | 'currentIssues'>>>;
type SourceBudget = number | 'blank' | 'no-row';
export type Candidate = Omit<TopicEntry, 'budgetAmount'> & {
  matches: Match[]; direct: boolean; sheetId?: string; budget: SourceBudget | 'unverified';
};
export type SheetLinks<B extends string | number = SourceBudget> = Record<string, { name: string; id?: string; budget: B }>;

const fields = Object.keys(FIELD_LABELS) as Field[];

/** 除外語が占める箇所だけを無効にする。別の場所に現れた同じ関連語は残す。 */
function matchesFor(key: TopicKey, texts: Record<Field, string>) {
  const { name, terms, exclude } = POLICY_TOPICS[key];
  const found = new Map<string, Match>();
  for (const field of fields) {
    // 追加テーマでは「現状と課題」にだけある背景説明を拾わない。
    if (field === 'currentIssues' && key !== 'birthrate') continue;
    const text = texts[field].normalize('NFKC').replace(/\s+/g, '');
    if (!text) continue;
    let searchable = text;
    for (const phrase of exclude) {
      if (text.includes(phrase)) searchable = searchable.replaceAll(phrase, ' '.repeat(phrase.length));
    }
    // 背景として書かれた関連語だけでは候補にしない。「少子化対策」自体は既存の内容検索と同範囲。
    for (const term of field === 'currentIssues' ? [name] : [name, ...terms]) {
      if (found.has(term)) continue;
      const at = searchable.indexOf(term);
      if (at < 0) continue;
      const radius = 40;
      // 一致箇所より先に同じ語が除外語の一部として現れる場合も、採用した箇所だけを強調する。
      const offset = at > radius ? radius + 1 : at;
      found.set(term, { term, field, offset, excerpt: sliceAround(text, at, at + term.length, radius) });
    }
  }
  // 一つの語は事業名 → 目的 → 概要 → 現状と課題の順で最初の根拠を表示する。
  return [...found.values()].sort((a, b) => Number(b.term === name) - Number(a.term === name));
}

/** 年版ごとに呼び出す。同じ年度・事業番号を一度だけ返し、金額は事業全体の現額のままにする。 */
export function topicCandidates(
  key: TopicKey,
  entries: readonly TopicEntry[], details: SourceDetails, sheetLinks: SheetLinks<string | number> = {},
): Candidate[] {
  const candidates = new Map<string, Candidate>();
  for (const { pid, name, ministry, budgetAmount } of entries) {
    if (candidates.has(pid)) continue;
    const source = details[pid];
    const matches = matchesFor(key, {
      name, purpose: source?.purpose ?? '', overview: source?.overview ?? '', currentIssues: source?.currentIssues ?? '',
    });
    if (!matches.length) continue;
    const link = sheetLinks[pid];
    const sourceMatches = link && normalizeQuery(link.name) === normalizeQuery(name);
    // 評価データでは原票の空欄と年度行なしも 0 に補完される。照合済みの原票の値だけを使う。
    const raw = link?.budget;
    const budget = sourceMatches && (raw === budgetAmount || (budgetAmount === 0 && (raw === 'blank' || raw === 'no-row')))
      ? raw : 'unverified';
    candidates.set(pid, {
      pid, name, ministry, budget, matches, direct: matches[0].term === POLICY_TOPICS[key].name,
      ...(sourceMatches && link.id ? { sheetId: link.id } : {}),
    });
  }
  // 明記の有無は絞り込みに使う。確認できた予算現額の降順で、0 円を未記載と区別する。
  return [...candidates.values()].sort((a, b) => {
    const aBudget = typeof a.budget === 'number' ? a.budget : -Infinity;
    const bBudget = typeof b.budget === 'number' ? b.budget : -Infinity;
    return aBudget === bBudget ? Number(a.pid) - Number(b.pid) : bBudget - aBudget;
  });
}

export function birthrateCandidates(
  entries: readonly TopicEntry[], details: SourceDetails, sheetLinks: SheetLinks<string | number> = {},
) {
  return topicCandidates('birthrate', entries, details, sheetLinks);
}

/** 評価一覧が既に持っている事業名・府省名は候補データに重ねて持たない。 */
export type TopicEvidence = Pick<Candidate, 'pid' | 'direct' | 'matches' | 'sheetId' | 'budget'>;

export function topicEvidence({ pid, direct, matches, sheetId, budget }: Candidate): TopicEvidence {
  return { pid, direct, matches, sheetId, budget };
}

/** 通常の絞り込みと組み合わせ、一覧の行と一致件数を同じ母集団から作る。 */
export function filterTopic<T extends { pid: string }>(
  items: readonly T[], candidates: readonly TopicEvidence[], filter: Pick<TopicFilter, 'match' | 'term'>,
) {
  const eligible = new Map(items.map(item => [item.pid, item]));
  const evidence = new Map<string, TopicEvidence>();
  const counts = { all: 0, direct: 0, related: 0 };
  const termCounts = new Map<string, number>();
  const rows: T[] = [];
  // 候補は確認済み予算現額の降順。同額はPID順、未記載は0円の後になる。
  for (const candidate of candidates) {
    const item = eligible.get(candidate.pid);
    if (!item) continue;
    const group = candidate.direct ? 'direct' : 'related';
    const inGroup = filter.match === 'all' || group === filter.match;
    if (inGroup) {
      for (const { term } of candidate.matches) termCounts.set(term, (termCounts.get(term) ?? 0) + 1);
      if (candidate.matches.some(m => renewableTerms.has(m.term))) {
        termCounts.set(RENEWABLE_FILTER, (termCounts.get(RENEWABLE_FILTER) ?? 0) + 1);
      }
    }
    if (filter.term && !candidate.matches.some(m => matchesTopicTerm(m.term, filter.term))) continue;
    counts.all++;
    counts[group]++;
    if (!inGroup) continue;
    evidence.set(item.pid, candidate);
    rows.push(item);
  }
  return { rows, counts, termCounts, evidence };
}
