import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { importManualSources, manualFileName, MANUAL_NOTE, type ManualSource } from '../scripts/import-budget-request-manual';
import { sourceDocument, sha256 } from '../scripts/budget-requests-discover';
import type { BudgetRequestDataset } from '../types/budget-requests';

const NOW = '2026-12-09T00:00:00.000Z';
const source: ManualSource = { ministry: '公正取引委員会', requestedFY: 2027, parentUrl: 'https://www.jftc.go.jp/yosan/r9.html', url: 'https://www.jftc.go.jp/yosan/r9/request.csv', title: '概算要求', account: '一般会計', documentType: 'accounting_table' };
const missingSource: ManualSource = { ...source, ministry: '経済産業省', url: 'https://www.meti.go.jp/main/yosangaisan/fy2027/pdf/ippan_o.pdf' };

function dataset(): BudgetRequestDataset {
  const failed = { ...sourceDocument(source.url, source.title, source.ministry, 2027, '2026-09-01T00:00:00.000Z', source.parentUrl, source.account, source.documentType), status: 'fetch_failed' as const, error: 'HTTP 403' };
  return { schemaVersion: 1, requestedFY: 2027, generatedAt: '2026-09-01T00:00:00.000Z', indexUrl: 'https://www.mof.go.jp/', documents: [failed], records: [],
    coverage: { ministries: 1, discoveredDocuments: 1, fetchedDocuments: 0, extractedDocuments: 0, records: 0, warnings: [] } };
}

test('manual import extracts a saved file as the official URL, keeps the hash and the manual note', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'br-manual-'));
  const cacheDir = join(dir, 'sources');
  try {
    const bytes = Buffer.from('事業名,概算要求額(千円)\n競争政策の推進,1234\n', 'utf8');
    await writeFile(join(dir, manualFileName(source.url)), bytes);
    const { dataset: result, imported, missing } = await importManualSources(dataset(), [source, missingSource], { dir, now: NOW, cacheDir });
    assert.equal(imported.length, 1);
    assert.deepEqual(missing, [missingSource.url]);
    const doc = result.documents.find(item => item.url === source.url)!;
    assert.equal(doc.status, 'extracted');
    assert.equal(doc.error, null);
    assert.equal(doc.hash, sha256(bytes));
    assert.ok(doc.validation.includes(MANUAL_NOTE));
    assert.equal(result.records.length, 1);
    assert.equal(result.records[0].amounts.request.valueYen, 1_234_000);
    assert.equal(result.records[0].provenance.url, source.url);
    assert.deepEqual(await readFile(join(cacheDir, doc.hash!)), bytes);
    assert.equal(result.coverage.records, 1);
    // 手元にファイルが無い資料はデータセットに追加しない
    assert.ok(!result.documents.some(item => item.url === missingSource.url));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('offline reprocess keeps the manual-acquisition note', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'br-manual-'));
  const cacheDir = join(dir, 'sources');
  try {
    await writeFile(join(dir, manualFileName(source.url)), Buffer.from('事業名,概算要求額(千円)\n競争政策の推進,1234\n', 'utf8'));
    const { dataset: imported } = await importManualSources(dataset(), [source], { dir, now: NOW, cacheDir });
    const { reprocessBudgetRequests } = await import('../scripts/reprocess-budget-requests');
    const reprocessed = await reprocessBudgetRequests(imported, cacheDir);
    const doc = reprocessed.documents.find(item => item.url === source.url)!;
    assert.equal(doc.recordCount, 1);
    assert.ok(doc.validation.includes(MANUAL_NOTE));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
