/**
 * npm run dev でもサンキー図・委託構造・概算要求のブラウザ配信用 JSON を用意する。
 * 展開済みファイルと gzip の新しい方を使い、一覧は毎回生成する。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { loadBudgetRequests } from '../app/lib/api/budget-requests-loader';
import { loadBudgetRequestLinks } from '../app/lib/api/budget-request-links-loader';
import { loadProjectLabels } from '../app/lib/api/contract-methods-loader';
import { projectRequestFor } from '../app/lib/api/budget-history-loader';
import { buildRequestGraph, type RequestProject } from '../app/lib/unified-budget/build-request-graph';
import { REQUEST_OVERVIEW_YEAR } from '../app/lib/unified-budget/request-2027';
import { unifiedGraphFileName } from '../types/unified-budget';
import { buildBudgetRequestExport } from '../app/lib/budget-request-export';
import { REQUEST_DOWNLOAD_PATH } from '../app/lib/budget-requests';
import { buildSubcontractList } from '../app/lib/subcontracts/list';
import { tryReadDataJson } from '../app/lib/api/data-file';
import { browserAmountStatus, type RsAmountStatus } from '../app/lib/rs-amount-status';
import type { ProjectBudgetHistoryData } from '../types/project-budget-history';
import { SUPPORTED_YEARS } from '../types/rs-year';
import type { SubcontractIndex } from '../types/subcontract';

const directory = join(process.cwd(), 'public', 'data');

// prebuild の展開処理を通らない開発起動向け。サーバー専用の予算推移などは展開しない。
for (const file of readdirSync(directory)) {
  if (!/^(?:unified-budget-\d{4}-[a-z-]+-graph|sankey-svg-\d{4}-graph|subcontracts-\d{4})\.json\.gz$/.test(file)) continue;
  const gzip = join(directory, file);
  const json = gzip.slice(0, -3);
  if (existsSync(json) && statSync(json).mtimeMs >= statSync(gzip).mtimeMs) continue;
  writeFileSync(json, gunzipSync(readFileSync(gzip)));
}

for (const year of SUPPORTED_YEARS) {
  // ブラウザ内での AI 集計にも、サーバーと同じ原票の記載状態を渡す。
  const status = tryReadDataJson<RsAmountStatus>(`rs${year}-quality-amount-status.json`);
  const statusPath = join(directory, `rs${year}-amount-status.json`);
  if (status) {
    const history = tryReadDataJson<ProjectBudgetHistoryData>(`rs${year}-project-budget-history.json`);
    writeFileSync(statusPath, JSON.stringify(browserAmountStatus(status, history)));
  } else if (existsSync(statusPath)) unlinkSync(statusPath);
  const source = join(directory, `subcontracts-${year}.json`);
  const dest = join(directory, `subcontracts-list-${year}.json`);
  if (!existsSync(source)) {
    // 任意の年版がなくなった場合、以前に生成した一覧だけが残らないようにする。
    if (existsSync(dest)) unlinkSync(dest);
    continue;
  }
  const rows = buildSubcontractList(JSON.parse(readFileSync(source, 'utf8')) as SubcontractIndex, status ?? undefined);
  writeFileSync(dest, JSON.stringify(rows));
  console.log(`subcontracts-list-${year}.json  ${rows.length}事業`);
}

// API と同じ版から作る。配布用ファイルはサーバー同梱用の public/data と分ける。
const download = join(process.cwd(), 'public', REQUEST_DOWNLOAD_PATH);
const requests = loadBudgetRequests();
if (requests) {
  const data = buildBudgetRequestExport(requests);
  mkdirSync(dirname(download), { recursive: true });
  writeFileSync(download, gzipSync(JSON.stringify(data)));
  console.log(`${REQUEST_DOWNLOAD_PATH}  ${data.records.length}行`);
} else if (existsSync(download)) {
  unlinkSync(download);
}

// 概算要求は予算書の公表前から使う。年度選択と同じファイル名で統合グラフを用意する。
const year = REQUEST_OVERVIEW_YEAR;
const graphFile = unifiedGraphFileName(year, 'request');
const graphPath = join(directory, graphFile);
if (requests?.requestedFY === year) {
  const projects: RequestProject[] = [];
  for (const [pid, label] of loadProjectLabels(String(year - 1)) ?? []) {
    const { amountYen } = projectRequestFor(pid, year, year - 1);
    if (amountYen && amountYen > 0) projects.push({ pid, ...label, amountYen });
  }
  const graph = buildRequestGraph(requests, loadBudgetRequestLinks(), projects);
  writeFileSync(graphPath, JSON.stringify(graph));
  console.log(`${graphFile}  ${graph.nodes.length}ノード・${graph.edges.length}本`);
} else if (existsSync(graphPath)) {
  unlinkSync(graphPath);
}
