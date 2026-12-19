import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import test from 'node:test';
import { readDataJson } from '../app/lib/api/data-file';

test('Astra is opt-in and requires a complete snapshot matching the current base', () => {
  const root = mkdtempSync(join(tmpdir(), 'astra-release-'));
  const cwd = process.cwd();
  const prev = process.env.RS_ASTRA_2026;
  try {
    process.chdir(root);
    mkdirSync('public/data', { recursive: true });
    const file = 'project-quality-scores-2026.json';
    const original = [{ pid: '1', aiSource: 'luna' }, { pid: '2', aiSource: 'luna' }];
    const raw = JSON.stringify(original);
    const baseHash = createHash('sha256').update(raw).digest('hex');
    writeFileSync(join('public/data', file + '.gz'), gzipSync(raw));
    const astra = original.map(r => ({ ...r, aiSource: 'codex:gpt-6.3-astra:low:v1' }));
    const stage = (items: typeof original, hash = baseHash) =>
      writeFileSync('public/data/astra-quality-scores-2026.json.gz',
        gzipSync(JSON.stringify({ items, baseHash: hash })));
    process.env.RS_ASTRA_2026 = '1';
    assert.throws(() => readDataJson(file, 'test'), /Astra/);
    stage(astra.slice(1));
    assert.throws(() => readDataJson(file, 'test'), /Astra/);
    stage([astra[0], astra[0]]);
    assert.throws(() => readDataJson(file, 'test'), /Astra/);
    stage(astra, 'stale');
    assert.throws(() => readDataJson(file, 'test'), /Astra/);
    stage(astra);
    assert.deepEqual(readDataJson(file, 'test'), astra);
    delete process.env.RS_ASTRA_2026;
    assert.deepEqual(readDataJson(file, 'test'), original);
  } finally {
    process.chdir(cwd);
    if (prev === undefined) delete process.env.RS_ASTRA_2026;
    else process.env.RS_ASTRA_2026 = prev;
    rmSync(root, { recursive: true, force: true });
  }
});
