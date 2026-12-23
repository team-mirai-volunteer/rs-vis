/**
 * 概算要求書とレビューシートを既存の統合グラフに変換する。金額は円。
 * 財務省の集計表にしか載らない区分はそこで帯を止め、事業へ按分しない。
 */
import type { BudgetRequestDataset } from '@/types/budget-requests';
import type { RequestKouRow } from '@/types/budget-request-kou';
import type { BudgetRequestLinksFile } from '@/types/budget-request-links';
import {
  UNIFIED_BASIS_LABELS, UNIFIED_BASIS_RS_MEASURE, UNIFIED_PROGRAM_KIND_LABELS,
  type UnifiedEdge, type UnifiedGraph, type UnifiedNode, type UnifiedProgramKind,
} from '@/types/unified-budget';
import { buildRequestKouIndex, normalizeRequestName, requestKouDetail, type RequestKouIndex } from '../budget-request-kou';
import { classifyResidual, collapsedByDefault } from './residual';
import { GENERAL_REQUEST, REQUEST_OFFICES, REQUEST_OVERVIEW_PDF, REQUEST_OVERVIEW_YEAR } from './request-2027';
import { SPECIAL_ACCOUNTS, SPECIAL_GROSS, type SpecialAccount } from './special-request-2027';
import { awardOffice } from './request-awards';
import { REQUEST_AWARDS_2027 } from './request-awards-2027';

export interface RequestProject {
  pid: string;
  name: string;
  ministry: string;
  amountYen: number;
}

// 公開元の機関と所管名が異なるもの。国債費は集計表では別行、図の所管は財務省。
const officeGroups = [
  ['国会', '衆議院', '参議院', '国立国会図書館', '裁判官訴追委員会', '裁判官弾劾裁判所'],
  ['内閣', '内閣官房', '内閣法制局', '人事院'],
  ['内閣府', '警察庁', 'こども家庭庁', '消費者庁', '公正取引委員会', '金融庁', '宮内庁',
    'カジノ管理委員会', '個人情報保護委員会', 'サイバー通信情報監理委員会'],
];

function generalOffice(row: RequestKouRow) {
  const [publisher] = row.ministries;
  if (row.organization === '皇室費') return '皇室費';
  if (publisher === '財務省' && row.kouName === '国債費') return '国債費';
  return officeGroups.find(group => group.includes(publisher))?.[0] ?? publisher;
}

const specialMinistry: Record<string, string> = {
  'local-tax': '内閣府、総務省及び財務省',
  quake: '財務省', redemption: '財務省', forex: '財務省',
  'investment-loans': '財務省及び国土交通省',
  energy: '内閣府、文部科学省、経済産業省及び環境省',
  labor: '厚生労働省', pension: '厚生労働省', child: '内閣府及び厚生労働省',
  food: '農林水産省', forest: '農林水産省', patent: '経済産業省', vehicle: '国土交通省',
  recovery: '国会、裁判所、会計検査院、内閣、内閣府、デジタル庁、防災庁、復興庁、総務省、法務省、外務省、財務省、文部科学省、厚生労働省、農林水産省、経済産業省、国土交通省、環境省及び防衛省',
};

type Section = Pick<RequestKouRow, 'organization' | 'kouName' | 'kouCode' | 'requestYen'>
  & { requestKouId?: string; sourceUrl: string };

const pageUrl = (url: string, page: number | null) => page ? url.split('#')[0] + '#page=' + page : url;
const asSection = (row: RequestKouRow): Section => ({
  organization: row.organization, kouName: row.kouName, kouCode: row.kouCode, requestYen: row.requestYen,
  requestKouId: row.id, sourceUrl: pageUrl(row.url, row.page),
});
const sumSections = (rows: Section[]) => rows.reduce((sum, row) => sum + (row.requestYen ?? 0), 0);

const recoveryAmounts = new Map([['005', 51_829_000], ['187', 225_610_000], ['438', 279_480_000]]);

function specialSections(account: SpecialAccount, index: RequestKouIndex): Section[] {
  let rows = index.rows.filter(row => row.account === account.label + '特別会計');
  // 復興庁の全体表だけを使う。各省の持ち分の再掲を除き、全体表 p.7–8 の二重抽出・欠落を補う。
  if (account.id === 'recovery') rows = rows.filter(row => row.ministries.includes('復興庁'));
  const sections = rows.map(row => {
    if (account.id !== 'recovery') return asSection(row);
    const fixed = recoveryAmounts.get(row.kouCode);
    if (fixed === undefined || fixed === row.requestYen) return asSection(row);
    return { ...asSection(row), requestKouId: undefined, requestYen: fixed,
      sourceUrl: pageUrl(account.rows[0].source, row.kouCode === '438' ? 8 : 7) };
  }).filter(s => (s.requestYen ?? 0) > 0);
  if (sumSections(sections) === account.total) return sections;
  // 国有林野事業債務管理等、明細表を収録できていない場合は公表された総表の粒度で止める。
  return account.rows.filter(r => r.total > 0).map(r => ({
    kouCode: '', kouName: account.unit === '項' ? r.label : r.label + '（項別未収録）',
    requestYen: r.total, sourceUrl: r.source, organization: account.unit === '勘定' ? r.label : null,
  }));
}

// 事項をまたぐ同名の目をまとめる。目の合計が項を超えるときは、内訳を表示しない。
function subItems(section: Section, index: RequestKouIndex) {
  const detail = section.requestKouId && requestKouDetail(index, section.requestKouId);
  const items = new Map<string, { code: string; name: string; value: number; page: number | null }>();
  const total = section.requestYen ?? 0;
  let rest = total;
  if (detail) for (const { moku } of detail.jikou) for (const m of moku) {
    if (!m.requestYen || m.requestYen < 0) continue;
    const key = normalizeRequestName(m.name);
    const existing = items.get(key);
    if (existing) existing.value += m.requestYen;
    else items.set(key, { code: m.code, name: m.name, value: m.requestYen, page: m.page });
    rest -= m.requestYen;
  }
  if (rest < 0) items.clear();
  if (rest !== 0) items.set('', {
    code: '', name: rest < 0 ? '目の内訳未照合' : '目の内訳未収録', value: rest < 0 ? total : rest, page: null,
  });
  return items;
}

const itemKey = (url: string, kou: string, moku: string) =>
  [url, normalizeRequestName(kou), normalizeRequestName(moku)].join('|');

export function buildRequestGraph(
  data: BudgetRequestDataset, links: BudgetRequestLinksFile | null, projects: RequestProject[],
): UnifiedGraph {
  const year = REQUEST_OVERVIEW_YEAR;
  if (data.requestedFY !== year) throw new Error('概算要求の対象年度が集計表と一致しません');
  if (links && (links.requestedFY !== year || links.sheetYear !== year - 1 ||
    (links.sources && links.sources.requestsGeneratedAt !== data.generatedAt))) {
    throw new Error('概算要求とRS対応表の版が一致しません');
  }
  const index = buildRequestKouIndex(data, null);
  const nodes = new Map<string, UnifiedNode>();
  const edges = new Map<string, UnifiedEdge>();
  function add(node: UnifiedNode) {
    const saved = nodes.get(node.id);
    if (saved) saved.value += node.value;
    else nodes.set(node.id, node);
    return node.id;
  }
  function connect(source: string, target: string, value: number) {
    const key = source + '\n' + target;
    const edge = edges.get(key);
    if (edge) {
      edge.value += value;
      return edge;
    }
    const added: UnifiedEdge = { source, target, value };
    edges.set(key, added);
    return added;
  }

  const itemsByKey = new Map<string, UnifiedNode[]>();
  const residuals = new Map<string, UnifiedProgramKind>();
  function addSections(ministry: string, sections: Section[], special?: SpecialAccount) {
    const accountType = special ? 'special' : 'general';
    for (const row of sections) {
      const value = row.requestYen ?? 0;
      if (value <= 0) continue;
      const organization = special?.label ?? row.organization ?? ministry;
      const subAccount = special ? row.organization ?? '' : '';
      const group = { accountType, ministry, organization, subAccount } as const;
      const orgKey = [accountType, ministry, organization, subAccount].join('|');
      const orgId = add({ ...group, id: 'org-' + orgKey, col: 'organization', value,
        name: subAccount ? organization + '／' + subAccount : organization });
      connect('min-' + ministry, orgId, value);
      const details = { ...group, sectionCode: row.kouCode, sectionName: row.kouName,
        sourceUrl: row.sourceUrl, requestKouId: row.requestKouId };
      const base = ['sec-' + orgKey, row.kouCode, row.kouName].join('|');
      // 分冊で同じ組織・項の明細が異なるときは出典を混ぜない。
      const id = nodes.has(base) ? base + '|' + row.requestKouId : base;
      add({ ...details, id, col: 'section', name: row.kouName, value });
      connect(orgId, id, value);
      for (const [key, item] of subItems(row, index)) {
        const [classes = '', use = '', subItemCode] = item.code.split('-');
        const codes = { majorExpenseCode: classes.slice(0, 2), objectiveCode: classes.slice(2),
          purposeCode: use.slice(-1), subItemName: item.name };
        const node: UnifiedNode = { ...details, ...codes, subItemCode, id: 'km-' + id + '|' + key,
          name: item.name, col: 'koumoku', value: item.value, sourceUrl: pageUrl(row.sourceUrl, item.page) };
        connect(id, add(node), node.value);
        residuals.set(node.id, !item.code && /へ繰入$/.test(row.kouName) ? 'transfer' : classifyResidual(codes));
        if (!row.requestKouId || !item.code) continue;
        for (const url of index.byId.get(row.requestKouId)!.urls) {
          const k = itemKey(url, row.kouName, key);
          itemsByKey.set(k, [...(itemsByKey.get(k) ?? []), node]);
        }
      }
    }
  }

  const general = add({ id: 'acct-general', col: 'account', name: '一般会計', value: GENERAL_REQUEST.total,
    accountType: 'general', sourceUrl: REQUEST_OVERVIEW_PDF,
    requestTotal: { published: GENERAL_REQUEST.total, itemized: REQUEST_OFFICES.reduce((n, o) => n + o.total, 0) } });
  for (const office of REQUEST_OFFICES) {
    const ministry = office.id === 'debt' ? '財務省' : office.label;
    const min = add({ id: 'min-' + ministry, name: ministry, ministry, col: 'ministry', value: office.total });
    connect(general, min, office.total);
    const rows = index.rows.filter(row => row.account === '一般会計' && generalOffice(row) === office.label).map(asSection);
    const gap = office.request - sumSections(rows);
    if (gap < -50_000_000) throw new Error(office.label + 'の項合計が概算要求額を超えています');
    addSections(ministry, rows);
    // 億円単位の端数は架空の項にしない。所管ごとの要望・投資枠の項配分も推定しない。
    for (const [part, label, value] of [
      ['unitemized', '概算要求額（項別未収録）', gap >= 50_000_000 ? gap : 0],
      ['demand', '要望額（項別なし）', office.demand],
      ['investment', '投資枠（項別なし）', office.investment],
    ] as const) {
      if (!value) continue;
      connect(min, add({ id: 'request-' + part, col: 'section', name: label, value,
        accountType: 'general', sourceUrl: REQUEST_OVERVIEW_PDF }), value);
    }
  }
  // 集計表の所管合計にも丸め差がある。特別会計を足す前に一般会計分だけの差を記録する。
  for (const { source, value } of edges.values()) {
    const n = nodes.get(source)!;
    if (n.col !== 'ministry') continue;
    n.requestTotal ??= { published: n.value, itemized: 0 };
    n.requestTotal.itemized += value;
  }
  for (const part of ['demand', 'investment'] as const) {
    const n = nodes.get('request-' + part);
    if (n && GENERAL_REQUEST[part]) {
      n.requestTotal = { published: GENERAL_REQUEST[part], itemized: n.value };
      n.value = n.requestTotal.published;
    }
  }

  const collapsedAccounts: string[] = [];
  for (const a of SPECIAL_ACCOUNTS) {
    const collapsed = collapsedByDefault(a.label);
    const id = add({ id: 'acct-sp-' + a.label, name: a.label, col: 'account', value: a.total,
      accountType: 'special', collapsedByDefault: collapsed });
    if (collapsed) collapsedAccounts.push(id);
    const ministry = specialMinistry[a.id];
    const min = add({ id: 'min-' + ministry, name: ministry, ministry, col: 'ministry', value: a.total });
    connect(id, min, a.total);
    addSections(ministry, specialSections(a, index), a);
  }

  // RS 2-2 で裏付けられる金額だけを結ぶ。目全体の額を複数の事業に重ねて付けない。
  const candidates = new Map<string, Map<string, number>>();
  for (const { pid, name, ministry, amountYen } of projects) {
    if (!(amountYen > 0)) continue;
    const target = add({ id: 'project-budget-' + pid, name, col: 'program', value: amountYen,
      projectId: Number(pid), rsMinistry: ministry, kind: 'rs' });
    const items = links?.byPid[pid]?.items ?? [];
    if (items.reduce((s, it) => s + Math.max(0, it.rsNextRequestYen ?? 0), 0) > amountYen) continue;
    for (const it of items) {
      if (it.matchedBy !== 'kou-moku' || !it.rsNextRequestYen || it.rsNextRequestYen <= 0) continue;
      let found = itemsByKey.get(itemKey(it.url, it.kou, it.moku)) ?? [];
      if (found.length > 1) found = found.filter(n =>
        normalizeRequestName(n.subAccount || n.organization) === normalizeRequestName(it.organization));
      if (found.length !== 1) continue;
      const source = found[0].id;
      const amounts = candidates.get(source) ?? new Map<string, number>();
      amounts.set(target, (amounts.get(target) ?? 0) + it.rsNextRequestYen);
      candidates.set(source, amounts);
    }
  }
  const byKind: Record<UnifiedProgramKind, number> = {
    rs: 0, transfer: 0, debt: 0, 'local-transfer': 0, reserve: 0, personnel: 0, 'non-program': 0, unmatched: 0, outside: 0,
  };
  let scaledDown = 0;
  let scaledEdges = 0;
  const linked = new Map<string, number>();
  for (const [source, kind] of residuals) {
    let rest = nodes.get(source)!.value;
    const parts = candidates.get(source);
    let remaining = parts ? [...parts.values()].reduce((sum, v) => sum + v, 0) : 0;
    // 予算書版と同じく、2-2の合算が目を超えた場合は帯だけ比例縮小する。
    // 残額を更新しながら丸めて最後の1円まで配る。事業自体の額は2-1の記載額のまま。
    for (const [target, rawValue] of parts ?? []) {
      const value = remaining > rest ? Math.round(rest * (rawValue / remaining)) : rawValue;
      remaining -= rawValue;
      scaledDown += rawValue - value;
      if (value <= 0) continue;
      const edge = connect(source, target, value);
      if (value < rawValue) {
        edge.isScaled = true;
        edge.rawValue = rawValue;
        scaledEdges++;
      }
      rest -= value;
      byKind.rs += value;
      linked.set(target, (linked.get(target) ?? 0) + value);
    }
    if (rest <= 0) continue;
    byKind[kind] += rest;
    const target = add({ id: 'np-' + kind, name: UNIFIED_PROGRAM_KIND_LABELS[kind], col: 'program', kind, value: rest });
    connect(source, target, rest);
  }

  // 2-1 の翌年度要求額と項・目から確認できた額の差。会計や所管へは逆算して割り振らない。
  let rsProgram = 0;
  for (const node of nodes.values()) {
    if (node.kind !== 'rs') continue;
    rsProgram += node.value;
    const diff = node.value - (linked.get(node.id) ?? 0);
    if (diff <= 0) continue;
    byKind.outside += diff;
    const source = add({ id: 'np-outside', name: '要求書の目に結び付かない事業額',
      col: 'koumoku', value: diff, standalone: true, kind: 'outside' });
    connect(source, node.id, diff);
  }
  // 要求額の突合を終えてから既存の落札列を追加する。発注所管との対応だけを示し、
  // 未確認の事業・支出先・RS契約を作らない。単価を含むため価格を要求額に足さない。
  for (const { title, ...record } of REQUEST_AWARDS_2027.records) {
    const ministry = awardOffice(record.ministry);
    const source = 'min-' + ministry;
    const id = 'aw-fy-' + record.caseNo;
    if (!nodes.has(source) || nodes.has(id) || !(record.yen > 0)) throw new Error('落札の所管・案件番号・価格を確認してください ' + id);
    add({ id, name: title, col: 'award', value: record.yen, ministry,
      award: { ...record, tier: 'estimated', contracts: [] } });
    connect(source, id, record.yen).inferred = 'award-office';
  }
  const counts: UnifiedGraph['metadata']['counts'] = {
    revenue: 0, account: 0, ministry: 0, organization: 0, section: 0, koumoku: 0, program: 0,
    'program-spending': 0, recipient: 0, award: 0, edges: edges.size, scaledEdges,
  };
  for (const n of nodes.values()) counts[n.col]++;
  return {
    nodes: [...nodes.values()], edges: [...edges.values()],
    metadata: {
      budgetYear: year, basis: 'request', basisLabel: UNIFIED_BASIS_LABELS.request,
      rsMeasureLabel: UNIFIED_BASIS_RS_MEASURE.request, rsSheetYear: year - 1, hasSpending: false,
      rsAmountKind: 'request', basisBudgetType: '概算要求等', eraLabel: '令和9年度', unit: 'yen', generatedAt: data.generatedAt,
      totals: { gross: GENERAL_REQUEST.total + SPECIAL_GROSS.total, transfer: null, net: null,
        rsLinked: byKind.rs, rsProgram, outside: byKind.outside, scaledDown, byKind, agency: 0, overviewNet: null },
      counts, collapsedAccounts,
      notes: [
        '一般会計は要望・投資枠を含む公表額。項別不明分を事業に配賦しない。億円単位の丸めにより総額と内訳に差がある。',
        '特別会計は14会計の概算要求額。会計間の繰入・借換えを含み、一般会計と合わせた純計は算出しない。',
        '事業は2026年度レビューシート2-1の翌年度要求額。原資料・項・目が一致する2-2の記載分を接続し、目の額を超える場合は帯のみ比例縮小。',
        `落札は予算条件・履行期間などから対象年度を推定（${REQUEST_AWARDS_2027.reviewedOn}照合）。所管との対応のみを示し、要求額に含めない。`,
      ],
    },
  };
}
