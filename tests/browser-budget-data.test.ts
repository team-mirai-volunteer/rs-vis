import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { tryReadDataJson } from '../app/lib/api/data-file';
import { requestDataset } from './fixtures/budget-requests-ui';
import { REQUEST_DOWNLOAD_PATH } from '../app/lib/budget-requests';

test('開発起動では古いグラフを更新し、新しい手元のJSONとサーバー専用データを保護する', async () => {
  const cwd = process.cwd();
  const parent = resolve(tmpdir());
  const root = mkdtempSync(join(parent, 'rs-vis-budget-data-'));
  const directory = join(root, 'public', 'data');
  const graph = join(directory, 'unified-budget-2024-settlement-graph.json');
  const svg = join(directory, 'sankey-svg-2025-graph.json');
  const history = 'rs2026-project-budget-history.json';
  const localHistory = join(directory, history);
  try {
    mkdirSync(directory, { recursive: true });
    for (const path of [graph, svg, localHistory]) {
      writeFileSync(path, '{"local":true}');
      writeFileSync(path + '.gz', gzipSync('{"updated":true}'));
    }
    utimesSync(graph, 1, 1);
    utimesSync(localHistory, 1, 1);
    utimesSync(svg + '.gz', 1, 1);
    writeFileSync(join(directory, 'subcontracts-2025.json.gz'), gzipSync('{}'));
    writeFileSync(join(directory, 'rs2025-project-budget-history.json.gz'), gzipSync(JSON.stringify({
      sheetYear: 2025, projectNames: { '1': '事業' }, projects: { '1': [
        { fiscalYear: 2024, initialBudget: null, supplementaryBudget: 200 },
      ] },
    })));
    writeFileSync(join(directory, 'rs2025-quality-amount-status.json.gz'), gzipSync(JSON.stringify({
      budget: { '2': 'no-row' }, execution: { '1': 'reported' }, spendingCheck: { '1': 'no-direct-route' },
    })));
    const requestPath = join(directory, 'budget-requests-2027.json');
    writeFileSync(requestPath, '{"old":true}');
    utimesSync(requestPath, 1, 1);
    writeFileSync(requestPath + '.gz', gzipSync(JSON.stringify(requestDataset())));
    process.chdir(root);
    await import('../tools/build-browser-data');
    const download = gunzipSync(readFileSync(join(root, 'public', REQUEST_DOWNLOAD_PATH))).toString('utf8');
    assert.equal(JSON.parse(download).records.length, requestDataset().records.length);
    assert.doesNotMatch(download, /rawQuote/);
    assert.equal(readFileSync(requestPath, 'utf8'), '{"old":true}');
    assert.equal(readFileSync(graph, 'utf8'), '{"updated":true}');
    assert.equal(readFileSync(svg, 'utf8'), '{"local":true}');
    assert.equal(readFileSync(join(directory, 'subcontracts-2025.json'), 'utf8'), '{}');
    assert.equal(readFileSync(join(directory, 'subcontracts-list-2025.json'), 'utf8'), '[]');
    assert.equal(existsSync(join(directory, 'rs2025-project-budget-history.json')), false);
    assert.deepEqual(JSON.parse(readFileSync(join(directory, 'rs2025-amount-status.json'), 'utf8')), {
      budget: { '2': 'no-row' }, execution: { '1': 'reported' },
      initial: { '1': 'blank', '2': 'no-row' }, supplementary: { '2': 'no-row' },
    });
    assert.equal(readFileSync(localHistory, 'utf8'), '{"local":true}');
    assert.deepEqual(tryReadDataJson(history), { updated: true });
    utimesSync(localHistory + '.gz', 0, 0);
    assert.deepEqual(tryReadDataJson(history), { local: true });
  } finally {
    process.chdir(cwd);
    // Windows で chdir 直後に一時的に EBUSY になる場合に限り再試行する。
    if (dirname(root) === parent) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
