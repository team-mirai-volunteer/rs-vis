/**
 * 各政策テーマの根拠を抽出し、RS公式一覧と各年版の2-1で原票UUIDと予算現額を照合する。
 * 実行例  node --import tsx tools/generate-birthrate-links.ts [--check]
 * 事前に scripts/fetch-rs-api.mjs で各年版の list-*.json を取得しておく。
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadProjectDetails } from '../app/lib/api/project-details-loader';
import { loadQualityScores } from '../app/lib/api/quality-scores-loader';
import { TOPIC_KEYS, topicCandidates, topicEvidence, type SheetLinks } from '../app/lib/search/birthrate';
import { normalizeQuery } from '../app/lib/search/project-search';
import { parseOptionalAmount, readShiftJISCSV } from '../scripts/csv-reader';
import { SUPPORTED_YEARS } from '../types/rs-year';

type SourceRow = {
  id: string; sheet_type: string; fiscal_year: number; project_number: string;
  name: string; is_published: boolean;
};

/** CSVの年号変換、改行の区切り、原票の「エネルギ－」の揺れだけを吸収する。 */
function sheetName(name: string) {
  return normalizeQuery(name.normalize('NFKC')
    .replace(/令和(\d+)年/g, (_, year) => (2018 + Number(year)) + '年')
    .replace(/\r?\n/g, '/').replaceAll('エネルギ-', 'エネルギー'));
}

const result: Record<string, SheetLinks> = {};
const files = new Map<string, string>();
for (const year of SUPPORTED_YEARS) {
  const sources = new Map<string, SourceRow>();
  const dir = join('data', 'rs-api', year);
  let expected = 0;
  for (const file of readdirSync(dir).filter(name => /^list-\d+\.json$/.test(name))) {
    const { data } = JSON.parse(readFileSync(join(dir, file), 'utf8')) as { data: { count: number; results: SourceRow[] } };
    if (expected && data.count !== expected) throw Error(`Mixed snapshots for ${year}`);
    expected = data.count;
    for (const row of data.results) {
      const pid = String(Number(row.project_number));
      if (row.sheet_type !== 'RS' || String(row.fiscal_year) !== year || !/^\d+$/.test(row.project_number)
          || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(row.id) || sources.has(pid)) {
        throw Error(`Invalid or duplicate RS entry ${year}/${pid}`);
      }
      sources.set(pid, row);
    }
  }
  if (!expected || expected !== sources.size) throw Error(`Incomplete RS list for ${year}`);
  const { items } = loadQualityScores(year);
  const details = loadProjectDetails(year);
  const candidates = TOPIC_KEYS.flatMap(key => topicCandidates(key, items, details));
  const amounts = new Map<string, Set<number>>();
  const wanted = new Set(candidates.map(c => c.pid));
  for (const row of readShiftJISCSV(`data/year_${year}/2-1_RS_${year}_予算・執行_サマリ.csv`)) {
    const pid = row['予算事業ID'];
    if (row['予算年度'] !== String(Number(year) - 1) || !wanted.has(pid)) continue;
    const values = amounts.get(pid) ?? new Set<number>();
    const raw = row['計(歳出予算現額合計)'].trim();
    if (raw) {
      const amount = parseOptionalAmount(raw);
      if (amount === null || !Number.isSafeInteger(amount)) throw Error(`Invalid budget ${year}/${pid}`);
      values.add(amount);
    }
    amounts.set(pid, values);
  }
  // 公式一覧のスナップショットにない事業は、同年版の1-1でも事業名と府省が一致した場合のみCSVへ案内する。
  const missing = new Set([...wanted].filter(pid => !sources.has(pid)));
  const csvOnly = new Set<string>();
  if (missing.size) {
    const entries = new Map(items.map(item => [item.pid, item]));
    for (const row of readShiftJISCSV(`data/year_${year}/1-1_RS_${year}_基本情報_組織情報.csv`)) {
      const pid = row['予算事業ID'];
      if (!missing.has(pid)) continue;
      const item = entries.get(pid)!;
      if (item.ministry === row['府省庁'] && normalizeQuery(item.name) === normalizeQuery(row['事業名'])) csvOnly.add(pid);
    }
  }
  const links: SheetLinks = {};
  const scores = new Map(items.map(row => [row.pid, row.budgetAmount]));
  for (const { pid, name } of candidates) {
    if (links[pid]) continue;
    const row = sources.get(pid);
    if (!csvOnly.has(pid) && (!row?.is_published ||
        (normalizeQuery(row.name) !== normalizeQuery(name) && sheetName(row.name) !== sheetName(name)))) {
      throw Error(`Check the original RS entry ${year}/${pid} before refreshing links`);
    }
    const values = amounts.get(pid);
    const budget = !values ? 'no-row' : !values.size ? 'blank' : [...values][0];
    if ((values?.size ?? 0) > 1 || (typeof budget === 'number' ? budget : 0) !== scores.get(pid)) {
      throw Error(`Conflicting budget ${year}/${pid}`);
    }
    links[pid] = row ? { id: row.id, name: normalizeQuery(row.name) === normalizeQuery(name) ? row.name : name, budget }
      : { name, budget };
  }
  for (const key of TOPIC_KEYS) {
    const verified = topicCandidates(key, items, details, links);
    if (verified.some(c => c.budget === 'unverified' || (!c.sheetId && !csvOnly.has(c.pid)))) throw Error(`Unverified ${year}/${key}`);
    if (key === 'birthrate') {
      result[year] = Object.fromEntries(verified.map(c => [c.pid, links[c.pid]]));
    } else {
      // 初期画面に全テーマの抜粋を含めず、選んだ年版とテーマのファイルだけ読む。
      files.set(`public/quality-topics/${key}-${year}.json`,
        JSON.stringify({ key, sheet: year, rows: verified.map(topicEvidence) }) + '\n');
    }
    console.log(`${year} ${key}: ${verified.length} verified sheets (${verified.filter(c => c.direct).length} direct matches, ${verified.filter(c => !c.sheetId).length} CSV links)`);
  }
}
files.set('app/lib/search/birthrate-links.json', JSON.stringify(result, null, 2) + '\n');
if (process.argv.includes('--check')) {
  for (const [path, data] of files) {
    if (readFileSync(path, 'utf8').replaceAll('\r\n', '\n') !== data) throw Error('Stale theme data ' + path);
  }
} else {
  mkdirSync('public/quality-topics', { recursive: true });
  for (const [path, data] of files) writeFileSync(path, data);
}
