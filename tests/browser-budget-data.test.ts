import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { tryReadDataJson } from '../app/lib/api/data-file';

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
    writeFileSync(join(directory, 'rs2025-project-budget-history.json.gz'), gzipSync('{}'));
    process.chdir(root);
    await import('../tools/build-browser-data');
    assert.equal(readFileSync(graph, 'utf8'), '{"updated":true}');
    assert.equal(readFileSync(svg, 'utf8'), '{"local":true}');
    assert.equal(readFileSync(join(directory, 'subcontracts-2025.json'), 'utf8'), '{}');
    assert.equal(readFileSync(join(directory, 'subcontracts-list-2025.json'), 'utf8'), '[]');
    assert.equal(existsSync(join(directory, 'rs2025-project-budget-history.json')), false);
    assert.equal(readFileSync(localHistory, 'utf8'), '{"local":true}');
    assert.deepEqual(tryReadDataJson(history), { updated: true });
    utimesSync(localHistory + '.gz', 0, 0);
    assert.deepEqual(tryReadDataJson(history), { local: true });
  } finally {
    process.chdir(cwd);
    if (dirname(root) === parent) rmSync(root, { recursive: true, force: true });
  }
});
