import { parseQualityApiYear, qualityYearQuery } from '../app/lib/api/quality-year';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fiscalNavigationUrl, fiscalYear, fiscalYearLabel, rsSheetLabel, sheetYearFromParams, rsViewUrl } from '../app/lib/rs-fiscal-year';
import { DETAIL_SECTION, detailSectionFromHash, qualityDetailUrl } from '../app/lib/quality-detail';
import { subcontractSources } from '../app/lib/subcontracts/block-sources';
import type { SubcontractIndex, BlockEdge, BlockNode } from '../types/subcontract';

test('実績年度と旧シート年度URLが同じデータを選び、要求年度は減算しない', () => {
  for (const sheet of [2024, 2025, 2026]) {
    const url = new URL(rsViewUrl('/quality?pid=1503', sheet), 'http://localhost');
    assert.equal(url.searchParams.get('fiscalYear'), String(sheet - 1));
    assert.equal(sheetYearFromParams(url.searchParams), String(sheet));
    assert.equal(sheetYearFromParams(new URLSearchParams(`year=${sheet}`)), String(sheet));
    assert.equal(sheetYearFromParams(new URLSearchParams(`yr=${sheet}`), 'yr'), String(sheet));
  }
  assert.equal(sheetYearFromParams(new URLSearchParams('year=2026'), 'year', true), 'r2026');
  assert.equal(parseQualityApiYear(new URLSearchParams('year=2026')), 'r2026');
  assert.equal(parseQualityApiYear(new URLSearchParams('sheetYear=2026')), '2026');
  // 2026 年版の実績は画面では fiscalYear=2025。旧 year=2026 より優先し、API へは sheetYear=2026 で渡す
  assert.equal(sheetYearFromParams(new URLSearchParams('fiscalYear=2025'), 'year', true), '2026');
  assert.equal(sheetYearFromParams(new URLSearchParams('fiscalYear=2025&year=2026'), 'year', true), '2026');
  assert.equal(qualityYearQuery('2026'), 'sheetYear=2026');
  assert.equal(qualityYearQuery('r2026'), 'year=r2026');
  assert.equal(qualityYearQuery(2025), 'year=2025');
  assert.equal(parseQualityApiYear(new URLSearchParams('sheetYear=r2026')), null);
  assert.equal(parseQualityApiYear(new URLSearchParams('sheetYear=2026&year=r2027')), '2026', 'sheetYear を優先');
  for (const fiscal of [2026, 2027]) {
    const key = `r${fiscal}`;
    assert.equal(fiscalYear(key), fiscal);
    assert.equal(fiscalYearLabel(key), `${fiscal}年度要求`);
    assert.equal(rsSheetLabel(key), '2026年版レビューシート');
    assert.equal(sheetYearFromParams(new URLSearchParams(`fiscalYear=${fiscal}`), 'year', true), key);
    assert.equal(sheetYearFromParams(new URLSearchParams(`year=${key}`), 'year', true), key);
    assert.equal(new URL(rsViewUrl('/quality', key), 'http://localhost').searchParams.get('fiscalYear'), String(fiscal));
    assert.equal(fiscalNavigationUrl('/quality', fiscal), `/quality?fiscalYear=${fiscal}`);
  }
  assert.equal(sheetYearFromParams(new URLSearchParams('fiscalYear=2027')), '2026', '要求年度は allowRequest のときだけ');
  assert.equal(sheetYearFromParams(new URLSearchParams()), '2026');
  assert.equal(sheetYearFromParams(new URLSearchParams(), 'year', true), '2026');
  assert.equal(fiscalNavigationUrl('/vendors', null), '/vendors?fiscalYear=all');
  assert.equal(fiscalNavigationUrl('/funds', null), '/funds?fiscalYear=all');
  assert.equal(fiscalNavigationUrl('/quality', null), '/quality');
  assert.equal(fiscalNavigationUrl('/funds'), '/funds');
  assert.equal(sheetYearFromParams(new URLSearchParams('fiscalYear=2024&year=2024')), '2025');
  assert.equal(fiscalNavigationUrl('/quality', 2025), '/quality?fiscalYear=2025');
  assert.equal(fiscalNavigationUrl('/quality', 2027), '/quality?fiscalYear=2027');
});

test('事業詳細の節を指定しても実績と要求を取り違えず、無関係なハッシュは扱わない', () => {
  assert.equal(qualityDetailUrl('1503', '2026'), '/quality?fiscalYear=2025&detail=1503');
  for (const year of ['2026', 'r2026']) {
    for (const section of Object.values(DETAIL_SECTION)) {
      const link = new URL(qualityDetailUrl('1503', year, section), 'http://localhost');
      assert.equal(sheetYearFromParams(link.searchParams, 'year', true), year);
      assert.equal(link.searchParams.get('detail'), '1503');
      assert.equal(detailSectionFromHash(link.hash), section);
    }
  }
  for (const hash of ['', '#list', '#pd-money-extra', '#unknown']) {
    assert.equal(detailSectionFromHash(hash), undefined);
  }
});

test('再委託元は同名・複数元を番号で区別し、参考線と直接支出を除く', () => {
  const flow = (sourceBlock: string | null, origin: BlockEdge['origin'] = 'subcontract', isReference = false): BlockEdge =>
    ({ sourceBlock, targetBlock: 'C', origin, isReference, targetIncomingBlockCount: 2 });
  assert.deepEqual(subcontractSources({
    blocks: [{ blockId: 'A', blockName: '同名' }, { blockId: 'B', blockName: '同名' }] as BlockNode[],
    flows: [flow('B'), flow('A'), flow('B'), flow('D', 'subcontract', true), flow(null, 'direct'), flow('E', 'reference')],
  }, 'C'), ['A 同名', 'B 同名']);
});

for (const year of [2024, 2025, 2026]) test(`${year}シートの全評価でブロック数が委託構造と一致する`, () => {
  const read = (name: string) => JSON.parse(gunzipSync(readFileSync(`public/data/${name}.json.gz`)).toString());
  const graphs = read(`subcontracts-${year}`) as SubcontractIndex;
  const scores = read(`project-quality-scores-${year}`) as Array<{ pid: string; blockCount: number }>;
  let checked = 0;
  for (const score of scores) {
    if (!graphs[score.pid]) continue;
    assert.equal(score.blockCount, new Set(graphs[score.pid].blocks.map(block => block.blockId)).size, score.pid);
    checked++;
  }
  assert.ok(checked > 4000);
});
