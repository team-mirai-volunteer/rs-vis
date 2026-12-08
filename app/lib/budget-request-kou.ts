/**
 * 概算要求の明細表の行（BudgetRequestDataset）を「項」の粒度に組み立てる。HTTP・React を持たない純粋関数。
 *
 * - 項 = 事項（科目コードが NN-NN）の親の行。一般会計 [組織, 項, 事項, …]・特会 [会計, (勘定), 項, 事項, …] のどの並びでも同じ
 * - 目 = 事項の子孫で、科目コードが 5-4-2-4 桁の行。事項内の小区分（001 人件費 など）をまたいで同名の目が出るので名前で合算する
 * - 同じ項が複数府省の資料に同じ額で載る（共管の特会・持ち分の書）ときは 1 行にまとめ、府省を並べる。額が違えば別の行
 * - RS 事業との対応は budget-request-links（項・目の一致）から数える
 */
import type { BudgetRequestDataset, BudgetRequestRecord, RequestAmount } from '@/types/budget-requests';
import type { BudgetRequestLinksFile } from '@/types/budget-request-links';
import type {
  RequestJikouRow, RequestKouDetail, RequestKouListResponse, RequestKouPattern, RequestKouProject, RequestKouRow, RequestMokuRow,
} from '@/types/budget-request-kou';

const JIKO_CODE = /^\d{2}-\d{2}$/;
const KOU_CODE = /^\d{3}$/;
const MOKU_CODE = /^\d{5}-\d{1,4}-\d{2}-\d{4}$/;
const EXTERNAL_NOTE = /^外部抽出:/;

export function normalizeRequestName(value: string | null | undefined): string {
  return (value ?? '').normalize('NFKC').replace(/[\s　]/g, '').replace(/[・･]/g, '');
}
const yen = (amount: RequestAmount): number | null => amount.status === 'numeric' ? amount.valueYen : null;
const isItemRequest = (amount: RequestAmount) => amount.status === '事項要求' || /事項要求/.test(amount.raw);
function hashId(value: string): string {
  // FNV-1a 32bit を 2 回（衝突しにくく、ブラウザ・サーバーで同じ値）
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 15);
  }
  return `k${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

/**
 * 行の額。空欄なら子の額の合計（数値の行で止める。目の内訳＝目細とは二重に数えない）。
 * 単一事項の項などは、額が項・事項の行でなく目の行に印字されるため、明細表の抽出では項の額が空欄になる。
 * 子のどれかが読めなければ null
 */
export function resolvedAmount(record: BudgetRequestRecord, children: Map<string, BudgetRequestRecord[]>, field: 'request' | 'previous', seen = new Set<string>()): number | null {
  const amount = field === 'request' ? record.amounts.request : record.previousYear;
  if (amount.status === 'numeric') return amount.valueYen;
  if (amount.status !== 'blank' || seen.has(record.id)) return null;
  const kids = children.get(record.id);
  if (!kids?.length) return null;
  seen.add(record.id);
  let sum = 0;
  for (const child of kids) {
    const value = resolvedAmount(child, children, field, seen);
    if (value === null) return null;
    sum += value;
  }
  return sum;
}

export function patternOf(requestYen: number | null, previousYen: number | null, itemRequest: boolean): RequestKouPattern {
  if (!previousYen && (requestYen || itemRequest)) return 'new';
  if (previousYen && requestYen === 0 && !itemRequest) return 'ended';
  return 'continuing';
}

interface KouGroup {
  row: RequestKouRow;
  records: BudgetRequestRecord[];
  urls: Set<string>;
}

export interface RequestKouIndex {
  rows: RequestKouRow[];
  byId: Map<string, KouGroup>;
  children: Map<string, BudgetRequestRecord[]>;
  projectsByKou: Map<string, RequestKouProject[]>;
  rsSheetYear: number;
  rsLinkedProjects: number;
}

/** 明細表と RS 対応から項の索引を作る（重いので呼び出し側でキャッシュする） */
export function buildRequestKouIndex(data: BudgetRequestDataset, links: BudgetRequestLinksFile | null, projectLabels?: Map<string, { name: string; ministry: string }> | null): RequestKouIndex {
  const children = new Map<string, BudgetRequestRecord[]>();
  for (const record of data.records) if (record.parentId) {
    const list = children.get(record.parentId) ?? [];
    list.push(record); children.set(record.parentId, list);
  }
  const byRecordId = new Map(data.records.map(record => [record.id, record]));
  const documents = new Map(data.documents.map(doc => [doc.id, doc]));
  const kouRecords = new Map<string, BudgetRequestRecord>();
  for (const record of data.records) {
    if (!record.parentId || !JIKO_CODE.test(record.itemCodes.at(-1) ?? '')) continue;
    const parent = byRecordId.get(record.parentId);
    if (parent && KOU_CODE.test(parent.itemCodes.at(-1) ?? '')) kouRecords.set(parent.id, parent);
  }
  const groups = new Map<string, KouGroup>();
  for (const kou of kouRecords.values()) {
    const jikou = (children.get(kou.id) ?? []).filter(child => JIKO_CODE.test(child.itemCodes.at(-1) ?? ''));
    const moku = new Set<string>();
    let warnings = kou.provenance.validation.length > 0;
    let transfer = /繰入/.test(kou.projectName);
    const walk = (record: BudgetRequestRecord) => {
      for (const child of children.get(record.id) ?? []) {
        if (child.provenance.validation.length) warnings = true;
        if (MOKU_CODE.test(child.itemCodes.at(-1) ?? '')) { moku.add(normalizeRequestName(child.projectName)); if (/繰入/.test(child.projectName)) transfer = true; }
        walk(child);
      }
    };
    walk(kou);
    const organization = kou.subaccount ?? kou.department ?? null;
    const requestYen = resolvedAmount(kou, children, 'request');
    const previousYen = resolvedAmount(kou, children, 'previous');
    const itemRequest = isItemRequest(kou.amounts.request) || jikou.some(child => isItemRequest(child.amounts.request));
    const key = [kou.account, organization, kou.itemCodes.at(-1), normalizeRequestName(kou.projectName), requestYen, previousYen].join('|');
    const doc = documents.get(kou.documentId);
    const existing = groups.get(key);
    if (existing) {
      if (!existing.row.ministries.includes(kou.ministry)) existing.row.ministries.push(kou.ministry);
      existing.urls.add(kou.provenance.url);
      continue;
    }
    const row: RequestKouRow = {
      id: hashId(key), ministries: [kou.ministry], account: kou.account, organization,
      kouCode: kou.itemCodes.at(-1)!, kouName: kou.projectName.replace(/\s+/g, ''),
      requestYen, previousYen, itemRequest, pattern: patternOf(requestYen, previousYen, itemRequest), transfer,
      jikouCount: jikou.length, mokuCount: moku.size, rsProjectCount: 0, hasWarnings: warnings,
      external: !!doc?.validation.some(note => EXTERNAL_NOTE.test(note)),
      url: kou.provenance.url, page: kou.provenance.page, documentTitle: doc?.title ?? '',
    };
    groups.set(key, { row, records: [kou], urls: new Set([kou.provenance.url]) });
  }
  // RS 事業: 項・目の一致（kou-moku）だけを、原資料の URL と項の名前で項に結びつける
  const byUrlKou = new Map<string, KouGroup[]>();
  for (const group of groups.values()) for (const url of group.urls) {
    const k = `${url}|${normalizeRequestName(group.row.kouName)}`;
    byUrlKou.set(k, [...(byUrlKou.get(k) ?? []), group]);
  }
  const projects = new Map<string, Map<string, RequestKouProject>>();
  let rsLinkedProjects = 0;
  for (const [pid, entry] of Object.entries(links?.byPid ?? {})) {
    if (entry.items.length) rsLinkedProjects++;
    for (const item of entry.items) {
      if (item.matchedBy !== 'kou-moku') continue;
      const targets = byUrlKou.get(`${item.url}|${normalizeRequestName(item.kou)}`) ?? [];
      for (const group of targets) {
        const perKou = projects.get(group.row.id) ?? new Map<string, RequestKouProject>();
        const label = projectLabels?.get(pid);
        const project = perKou.get(pid) ?? { pid, name: label?.name ?? `事業 ${pid}`, ministry: label?.ministry ?? item.ministry, moku: [], rsBudgetYen: 0, rsNextRequestYen: 0 };
        if (!project.moku.includes(item.moku)) project.moku.push(item.moku);
        project.rsBudgetYen += item.rsBudgetYen; project.rsNextRequestYen += item.rsNextRequestYen;
        perKou.set(pid, project); projects.set(group.row.id, perKou);
      }
    }
  }
  const projectsByKou = new Map<string, RequestKouProject[]>();
  for (const [id, perKou] of projects) {
    const list = [...perKou.values()].sort((a, b) => b.rsBudgetYen - a.rsBudgetYen);
    projectsByKou.set(id, list);
  }
  const byId = new Map<string, KouGroup>();
  for (const group of groups.values()) {
    group.row.rsProjectCount = projectsByKou.get(group.row.id)?.length ?? 0;
    byId.set(group.row.id, group);
  }
  const rows = [...groups.values()].map(group => group.row)
    .sort((a, b) => (b.requestYen ?? 0) - (a.requestYen ?? 0));
  return { rows, byId, children, projectsByKou, rsSheetYear: links?.sheetYear ?? 0, rsLinkedProjects };
}

export function requestKouList(data: BudgetRequestDataset, index: RequestKouIndex): RequestKouListResponse {
  // 一般会計の項の合計（資料間で重複しない）。組織の総計行は内閣府のように資料ごとに分かれて重なることがあるので使わない
  const general = index.rows.filter(row => row.account === '一般会計');
  return {
    requestedFY: data.requestedFY, generatedAt: data.generatedAt, rows: index.rows,
    generalAccount: {
      requestYen: general.reduce((sum, row) => sum + (row.requestYen ?? 0), 0),
      previousYen: general.reduce((sum, row) => sum + (row.previousYen ?? 0), 0),
      organizations: new Set(general.map(row => `${row.ministries[0]}|${row.organization}`)).size,
    },
    ministries: [...new Set(index.rows.flatMap(row => row.ministries))].sort((a, b) => a.localeCompare(b, 'ja')),
    coverage: { ministries: data.coverage.ministries, documents: data.coverage.discoveredDocuments, extractedDocuments: data.coverage.extractedDocuments, records: data.coverage.records },
    rsLinkedProjects: index.rsLinkedProjects, rsSheetYear: index.rsSheetYear,
  };
}

export function requestKouDetail(index: RequestKouIndex, id: string): RequestKouDetail | null {
  const group = index.byId.get(id);
  if (!group) return null;
  const [kou] = group.records;
  const jikou: RequestJikouRow[] = (index.children.get(kou.id) ?? []).filter(child => JIKO_CODE.test(child.itemCodes.at(-1) ?? '')).map(record => {
    const moku = new Map<string, RequestMokuRow>();
    const walk = (parent: BudgetRequestRecord) => {
      for (const child of index.children.get(parent.id) ?? []) {
        if (MOKU_CODE.test(child.itemCodes.at(-1) ?? '')) {
          const name = child.projectName.replace(/\s+/g, '');
          const key = normalizeRequestName(name);
          const existing = moku.get(key);
          const request = yen(child.amounts.request), previous = yen(child.previousYear);
          if (existing) {
            existing.requestYen = existing.requestYen === null || request === null ? (existing.requestYen ?? request) : existing.requestYen + request;
            existing.previousYen = existing.previousYen === null || previous === null ? (existing.previousYen ?? previous) : existing.previousYen + previous;
            existing.itemRequest ||= isItemRequest(child.amounts.request);
          } else moku.set(key, { code: child.itemCodes.at(-1)!, name, requestYen: request, previousYen: previous, itemRequest: isItemRequest(child.amounts.request), page: child.provenance.page });
        }
        walk(child);
      }
    };
    walk(record);
    return {
      code: record.itemCodes.at(-1)!, name: record.projectName.replace(/\s+/g, ''), requestNumber: record.requestNumber,
      requestYen: resolvedAmount(record, index.children, 'request'), previousYen: resolvedAmount(record, index.children, 'previous'), itemRequest: isItemRequest(record.amounts.request), page: record.provenance.page,
      moku: [...moku.values()].sort((a, b) => (b.requestYen ?? 0) - (a.requestYen ?? 0)),
    };
  });
  const notes: string[] = [];
  if (group.row.ministries.length > 1) notes.push(`${group.row.ministries.join('・')}の資料に同じ額で載る項です（共管）。`);
  if (group.row.transfer) notes.push('他の会計への繰入を含みます。会計をまたいで足すと二重計上になります。');
  if (group.row.itemRequest) notes.push('額を示さない「事項要求」を含みます。要求額は年末の予算編成で決まります。');
  if (group.row.external) notes.push('この資料は公開元が当方の自動取得を拒否するため、igomuni/nihon-no-yosan の抽出結果から取り込んでいます。');
  if (group.row.hasWarnings) notes.push('抽出時の検証で注意（小計の不一致など）があります。金額は原資料で確認してください。');
  return { row: group.row, jikou, projects: index.projectsByKou.get(id) ?? [], rsSheetYear: index.rsSheetYear, notes };
}
