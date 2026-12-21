import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { GET } from '../app/api/sankey/mof-overview/route';
import { readMofBudgetOverviewFile } from '../lib/mof-budget-overview-file';
import type { MOFBudgetOverview } from '../types/mof-budget-overview';

const archive = (year: number) => readFileSync(`public/data/mof-budget-overview-${year}.json.gz`);
const unpack = (gz: Buffer): MOFBudgetOverview => JSON.parse(gunzipSync(gz).toString('utf8'));

test('旧形式は飛ばし、生成した現行形式のJSONは圧縮前から検証できる', t => {
  const root = mkdtempSync(join(tmpdir(), 'mof-overview-'));
  t.after(() => {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    rmSync(root, { recursive: true });
  });
  const file = join(root, 'mof-budget-overview-2023.json');
  const gz = archive(2023);
  const current = unpack(gz);
  writeFileSync(file, JSON.stringify({ fiscalYear: 2023, generalAccount: {}, specialAccount: {} }));
  assert.equal(readMofBudgetOverviewFile(file, 2023), null);
  writeFileSync(file + '.gz', gz);
  assert.deepEqual(readMofBudgetOverviewFile(file, 2023), current);

  const fresh = { ...current, metadata: { ...current.metadata, generatedAt: '2026-12-01T00:00:00Z' } };
  writeFileSync(file, JSON.stringify(fresh));
  assert.deepEqual(readMofBudgetOverviewFile(file, 2023), fresh);
  writeFileSync(file, JSON.stringify(unpack(archive(2024))));
  assert.throws(() => readMofBudgetOverviewFile(file, 2023), /2023年度/);
  writeFileSync(file, JSON.stringify({ ...fresh, transfers: undefined }));
  assert.throws(() => readMofBudgetOverviewFile(file, 2023), /形式/);
});

test('予算全体図と会計間の繰入が全収録年度で同じ年度の集計額を返す', async () => {
  const years = [2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017];
  for (const year of years) {
    const source = unpack(archive(year));
    for (const transfer of [false, true]) {
      const url = `https://example.test/api/sankey/mof-overview?year=${year}${transfer ? '&view=transfer' : ''}`;
      const response = await GET(new Request(url));
      assert.equal(response.status, 200, url);
      const { metadata, sankey } = await response.json();
      assert.equal(metadata.fiscalYear, year);
      assert.deepEqual(metadata.availableYears, years);
      if (transfer) assert.equal(metadata.receivedTotal, source.transfers.receivedBySpecial);
      else assert.equal(metadata.netTotal, source.totals.net);
      assert.ok(sankey.nodes.length > 0 && sankey.links.length > 0);
      for (const link of sankey.links) assert.ok(Number.isFinite(link.value));
    }
  }
});
