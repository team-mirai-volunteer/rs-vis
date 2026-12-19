import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { GET as guide } from '../app/ai/route';
import { buildBudgetRequestExport } from '../app/lib/budget-request-export';
import { IGOMUNI_URL, REQUEST_PUBLISHERS, REQUEST_TERMS_PATH, requestPublisher } from '../app/lib/budget-request-sources';
import { REQUEST_DOWNLOAD_PATH } from '../app/lib/budget-requests';
import { RS_CSV_INDEX_PATH, RS_CSV_SUMMARIES } from '../app/lib/rs-csv-sources';
import { SUPPORTED_YEARS } from '../types/rs-year';
import type { BudgetRequestDataset } from '../types/budget-requests';
import catalog from '../public/rs-csv-links.json';
import { requestDataset } from './fixtures/budget-requests-ui';

test('公式CSVの一覧は年版ごとに重複なく、直接取得先と照合情報を持つ', () => {
  const codes = ['1-1', '1-2', '1-3', '1-4', '1-5', '2-1', '2-2', '3-1', '3-2', '4-1', '5-1', '5-2', '5-3', '5-4', '6-1'];
  assert.equal(catalog.files.length, SUPPORTED_YEARS.length * codes.length);
  for (const year of SUPPORTED_YEARS) {
    const rows = catalog.files.filter(f => String(f.sheetYear) === year);
    assert.deepEqual(rows.map(f => f.code).sort(), codes);
    for (const f of rows) {
      assert.ok(f.filename.startsWith(`${f.code}_RS_${year}_`));
      assert.equal(f.url, `https://rssystem.go.jp/files/${year}/rs/${encodeURIComponent(f.filename)}`);
      assert.equal(f.sourcePage, `https://rssystem.go.jp/download-csv/${year}`);
      assert.ok(Number.isFinite(Date.parse(f.checkedAt)) && f.bytes > 0);
      for (const hash of [f.sha256, f.csvSha256]) assert.match(hash, /^[a-f0-9]{64}$/);
    }
  }
});

test('AIの案内と作例から、公式の2-1と本サイトの加工データに直接たどれる', async () => {
  const origin = 'https://preview.example';
  const text = await guide(new Request(origin + '/ai')).text();
  for (const path of [RS_CSV_INDEX_PATH, REQUEST_DOWNLOAD_PATH, REQUEST_TERMS_PATH]) assert.ok(text.includes(origin + path));
  for (const file of RS_CSV_SUMMARIES) {
    assert.ok(text.includes(file.url));
    if (file.sheetYear === 2025) assert.ok(readFileSync('public/examples/supplementary-budget/index.html', 'utf8').includes(file.url));
  }
  for (const term of [IGOMUNI_URL, catalog.terms, '予算事業ID', '予算年度', '1回だけ', '対応なしは要求なしを意味しません']) assert.ok(text.includes(term));
});

test('一括配布する明細は原文・取得ログを含めず、0円・空欄・抽出失敗と出典を区別する', () => {
  const data = requestDataset();
  const doc = data.documents[0];
  doc.url = 'https://www.meti.go.jp/test.pdf';
  doc.validation = ['外部抽出: internal-log'];
  for (const row of data.records) {
    row.provenance.url = doc.url;
    row.provenance.rawQuote = 'internal-quote';
  }
  data.records[0].projectName = '経費────┴───┘';
  data.records[0].amounts.request.raw = 'internal-cell';
  const out = buildBudgetRequestExport(data);
  assert.equal(out.documents.length, 1);
  assert.equal(out.documents[0].publisher, '経済産業省');
  assert.equal(out.documents[0].termsUrl, 'https://www.meti.go.jp/main/rules.html');
  assert.equal(out.documents[0].externalPublishedAt, doc.retrievedAt);
  assert.equal(out.documents[0].retrievedAt, null);
  assert.equal(out.documents[0].externalRelease, IGOMUNI_URL);
  assert.equal(out.records[0].projectName, '経費');
  assert.deepEqual(out.records[0].request, { valueYen: 0, status: 'numeric' });
  assert.deepEqual(out.records[0].previousYear, { valueYen: null, status: 'blank' });
  assert.equal(out.records[2].request.status, 'extraction_failed');
  assert.doesNotMatch(JSON.stringify(out), /rawQuote|internal-|テスト用取得失敗/);
  assert.equal(data.records[0].provenance.rawQuote, 'internal-quote');
  data.records[0].provenance.hash = 'incorrect';
  assert.throws(() => buildBudgetRequestExport(data), /原資料が一致しません/);
});

test('確認済みの掲載元だけを付与し、実データの全明細から該当する掲載元を引ける', () => {
  assert.equal(requestPublisher('https://www.meti.go.jp.example/a.pdf'), undefined);
  assert.equal(requestPublisher('invalid'), undefined);
  const path = 'public/data/budget-requests-2027.json.gz';
  if (!existsSync(path)) return;
  const data = JSON.parse(gunzipSync(readFileSync(path)).toString('utf8')) as BudgetRequestDataset;
  const out = buildBudgetRequestExport(data);
  assert.equal(out.records.length, data.records.length);
  assert.equal(new Set(out.records.map(row => row.documentId)).size, out.documents.length);
  assert.equal(new Set(REQUEST_PUBLISHERS.map(p => new URL(p.termsUrl).hostname)).size, REQUEST_PUBLISHERS.length);
  for (const doc of out.documents) {
    assert.ok(doc.publisher && doc.termsUrl, doc.url);
    assert.equal(new URL(doc.termsUrl).hostname, new URL(doc.url).hostname);
  }
});
