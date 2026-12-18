import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { buildSubcontractList } from '../app/lib/subcontracts/list';
import { onwardShare } from '../app/lib/subcontract-onward-share';
import { SUPPORTED_YEARS } from '../types/rs-year';
import type { SubcontractIndex } from '../types/subcontract';

for (const year of SUPPORTED_YEARS) {
  test(`${year}年版の委託一覧で検索対象・再委託率・表示列・順序を維持し、明細は省く`, () => {
    const source = gunzipSync(readFileSync(new URL(`../public/data/subcontracts-${year}.json.gz`, import.meta.url)));
    const index: SubcontractIndex = JSON.parse(source.toString());
    const rows = buildSubcontractList(index);
    assert.ok(rows.length > 0);
    assert.equal(rows.length, Object.keys(index).length);
    Object.values(index).forEach((graph, i) => {
      const { blocks, flows, indirectCosts } = graph;
      const { searchNames, indirectCostCount, onward, ...fields } = rows[i];
      const names = blocks.flatMap(b => [b.blockName, ...b.recipients.map(r => r.name)]);
      assert.ok(!('flows' in fields || 'blocks' in fields || 'indirectCosts' in fields));
      assert.deepEqual({ ...fields, blocks, flows, indirectCosts }, graph);
      assert.deepEqual(searchNames, [...new Set(names)]);
      assert.equal(indirectCostCount, indirectCosts.length);
      assert.deepEqual(onward, onwardShare(graph));
    });
    assert.ok(Buffer.byteLength(JSON.stringify(rows)) < source.length / 2);
  });
}
