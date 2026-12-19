import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { importIgomuni, splitCode, IGOMUNI_NOTE_PREFIX } from '../scripts/import-budget-request-igomuni';
import { buildLinks } from '../scripts/generate-budget-request-links';
import type { ManualSource } from '../scripts/import-budget-request-manual';
import type { BudgetRequestDataset } from '../types/budget-requests';

const URL = 'https://www.jftc.go.jp/soshiki/kyotsukoukai/yosan/yosankessan/r9/r9sandanhyou.pdf';
const SLUG = 'jftc.go.jp__r9sandanhyou';
const PDF_SHA = 'ab'.repeat(32);
const source: ManualSource = { ministry: '公正取引委員会', requestedFY: 2027, parentUrl: 'https://www.jftc.go.jp/soshiki/kyotsukoukai/yosan/yosankessan/r9.html', url: URL, title: '概算要求', account: '一般会計', documentType: 'accounting_table' };
const empty = (): BudgetRequestDataset => ({ schemaVersion: 1, requestedFY: 2027, generatedAt: '2026-09-01T00:00:00.000Z', indexUrl: 'https://www.mof.go.jp/', documents: [], records: [],
  coverage: { ministries: 0, discoveredDocuments: 0, fetchedDocuments: 0, extractedDocuments: 0, records: 0, warnings: [] } });

const cover = `source_page,entry_index,kind,ordinal,marker,code,name,page_ref,status
1,0,HEADER,,,19,内閣府所管(公正取引委員会（公正取引委員会）),,RESOLVED
1,0,TITLE,,,,令和９年度歳出概算要求書,,RESOLVED
1,3,SCOPE,,（組織）,065,公正取引委員会,3,RESOLVED
`;
const total = `要求番号,区分,前年度予算額_計,９年度概算要求額_計,row_index,row_type,parse_status
,065 公正取引委員会,"200","230",1,CODE3,PARSED
,121 公正取引委員会,"200","230",2,CODE3,PARSED
1,01-95 公正取引委員会に必要な経費,"200","230",3,DETAIL,PARSED
`;
const detail = `要求番号,事項,前年度予算額,６年度概算要求額,対前年度比較増△減,頁,source_page,source_line_start,source_line_end,row_index,row_type,parse_status
,19 内閣府所管(公正取引委員会),,,,内3,7,1,1,1,CONTEXT,PARSED
,065 公正取引委員会,"200","230","30",内3,7,2,2,2,CODE3,PARSED
,121 公正取引委員会,"200","230","30",内3,7,3,3,3,CODE3,PARSED
1,01‑95 公正取引委員会に必要な経費,"200","230","30",内4,8,4,5,4,DETAIL,PARSED
,001 人件費,"150","160","10",内5,9,6,6,5,CODE3,PARSED
,95016‑ 2111‑02‑0000 職員基本給,"150","160","10",内5,9,7,7,6,CODE_5_4_2_4,PARSED
,02‑0100 職員俸給,"100","110","10",内5,9,8,8,7,CODE_NN_NNNN,PARSED
,021 経常事務費,"50","70","20",内5,9,9,9,8,CODE3,PARSED
,95016‑2123‑09‑1010 庁費,"50","△70","20",内5,9,10,10,9,CODE_5_4_2_4,PARSED
`;
const plain = ['19 内閣府所管', '065 公正取引委員会  200  230', '121 公正取引委員会  200  230', '1 01‑95 公正取引委員会に', '必要な経費  200  230', '001 人件費', '95016‑2111‑02‑0000 職員基本給 150 160', '02‑0100 職員俸給', '021 経常事務費', '95016‑2123‑09‑1010 庁費 50 △70'].join('\n');

async function fixture(tamper = false) {
  const dir = await mkdtemp(join(tmpdir(), 'br-igomuni-'));
  const files: Record<string, string> = {
    [`budget-request/2027/cover/sources/${SLUG}.csv`]: cover,
    [`budget-request/2027/total-table/sources/${SLUG}.csv`]: total,
    [`budget-request/2027/detail-table/sources/${SLUG}.csv`]: detail,
    [`budget-request/2027/plain-text/${SLUG}.txt`]: plain,
  };
  const hashes: Record<string, { sha256: string; bytes: number }> = {};
  for (const [relative, body] of Object.entries(files)) {
    await mkdir(join(dir, relative, '..'), { recursive: true });
    await writeFile(join(dir, relative), tamper && relative.includes('detail-table') ? body + ',x\n' : body);
    hashes[relative] = { sha256: createHash('sha256').update(body).digest('hex'), bytes: body.length };
  }
  const keys = Object.keys(files);
  await writeFile(join(dir, 'manifest.json'), JSON.stringify({ files: hashes, sources: [{ year: '2027', slug: SLUG, domain: 'jftc.go.jp', sourceUrl: URL,
    pdf: { sha256: PDF_SHA, bytes: 1, pageCount: 9, acquisition: 'pipeline-fetch' }, terms: { status: 'pdl1.0' },
    files: { cover: keys[0], 'total-table': keys[1], 'detail-table': keys[2], 'plain-text': keys[3] } }] }));
  return dir;
}

test('splitCode normalizes U+2011 hyphens and line-break spaces in item codes', () => {
  assert.deepEqual(splitCode('CODE_5_4_2_4', '63191‑ 123‑09‑4580 株式売払手数料'), { code: '63191-123-09-4580', name: '株式売払手数料' });
  assert.deepEqual(splitCode('DETAIL', '01‑95 経済産業本省一般行政に必要な経費'), { code: '01-95', name: '経済産業本省一般行政に必要な経費' });
});

test('igomuni の明細表 CSV を組織・項・事項・小区分・目の階層つきで取り込み、RS の項・目で引ける', async () => {
  const dir = await fixture();
  try {
    const { dataset, imported } = importIgomuni(empty(), [source], { dir, now: '2026-12-09T00:00:00.000Z', retrievedAt: '2026-11-11T07:44:56.000Z' });
    assert.equal(imported.length, 1);
    const doc = dataset.documents[0];
    assert.equal(doc.hash, PDF_SHA);
    assert.equal(doc.title, '令和９年度歳出概算要求書（内閣府所管(公正取引委員会（公正取引委員会）)）');
    assert.ok(doc.validation[0].startsWith(IGOMUNI_NOTE_PREFIX));
    // 目細（02-0100）は取り込まない
    assert.equal(dataset.records.length, 7);
    const byName = Object.fromEntries(dataset.records.map(record => [record.projectName, record]));
    assert.equal(byName['職員基本給'].itemCodes.join('/'), '065/121/01-95/001/95016-2111-02-0000');
    assert.equal(byName['職員基本給'].amounts.request.valueYen, 160_000);
    assert.equal(byName['庁費'].amounts.request.valueYen, -70_000);
    assert.equal(byName['職員基本給'].department, '公正取引委員会');
    assert.equal(byName['職員基本給'].requestNumber, null);
    assert.equal(byName['公正取引委員会に必要な経費'].requestNumber, '1');
    assert.equal(byName['公正取引委員会に必要な経費'].provenance.rawQuote, '1 01‑95 公正取引委員会に\n必要な経費  200  230');
    assert.equal(dataset.records.filter(record => record.aggregationFlag === 'total').length, 1);
    const links = buildLinks(dataset, [{ pid: '1', ministry: '内閣府', organization: '公正取引委員会', kou: '公正取引委員会', moku: '庁費', budgetYen: 1, nextRequestYen: 1 }], 2025);
    assert.equal(links.byPid['1'].items[0].matchedBy, 'kou-moku');
    assert.equal(links.byPid['1'].items[0].requestYen, -70_000);
    // 再抽出（原本なし）でも行と注記を保つ
    const { reprocessBudgetRequests } = await import('../scripts/reprocess-budget-requests');
    const reprocessed = await reprocessBudgetRequests(dataset, join(dir, 'no-cache'));
    assert.equal(reprocessed.records.length, 7);
    assert.ok(reprocessed.documents[0].validation[0].startsWith(IGOMUNI_NOTE_PREFIX));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('manifest の SHA-256 と一致しない CSV は取り込まない', async () => {
  const dir = await fixture(true);
  try {
    assert.throws(() => importIgomuni(empty(), [source], { dir, now: '2026-12-09T00:00:00.000Z', retrievedAt: '2026-11-11T07:44:56.000Z' }), /SHA-256 が一致しません/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
