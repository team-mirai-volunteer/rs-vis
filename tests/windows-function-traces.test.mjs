import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTraceFiles } from '../scripts/normalize-windows-traces.mjs';

const root = 'C:\\Users\\予算 ビュー';
const directory = root + '\\.next\\server\\app\\api\\policy-summary';
const prefix = '../../../../../';
const excludes = ['./public/data/**', './data/usage/**'];
const zip = prefix + 'data/server/project-quality-scores-2026.json.gz';
const raw = prefix + 'public/data/project-quality-scores-2026.json';
const usage = prefix + 'data/usage/local.jsonl';
const win = name => name.replaceAll('/', '\\');
const normalize = (files, patterns = excludes) => normalizeTraceFiles(files, root, directory, patterns);

test('Windows の区切り違いを統一し、ビルド設定で除外したデータだけを取り除く', () => {
  const files = [win(zip), raw, zip, win(raw), usage, 'route.js', 'sub\\file.js'];
  const result = normalize(files);
  assert.deepEqual(result, [zip, 'route.js', 'sub/file.js']);
  assert.deepEqual(normalize(result), result);
});

test('ビルド側に除外の指定がないデータを残す', () => {
  assert.deepEqual(normalize([zip, raw, usage], []), [zip, raw, usage]);
  assert.deepEqual(normalize([zip, raw, usage], ['./data/usage/**']), [zip, raw]);
  assert.deepEqual(normalize([zip, raw, usage], ['./public/data/**']), [zip, usage]);
});

test('類似のフォルダ名、プロジェクト外、その他の禁止パスは検査対象に残す', () => {
  const files = [
    zip, prefix + 'public/database/a.json', prefix + 'data/usages/sample',
    prefix + '../public/data/other.json', prefix + 'data/server/large.json',
    prefix + 'data/dev/log.txt', prefix + '.git/config', 'public/data/example.json',
  ];
  assert.deepEqual(normalize(files.map(win)), files);
});

test('data/server の圧縮ファイルが無ければ public/data を除外せず失敗する', () => {
  assert.throws(() => normalize([raw, prefix + 'data/server/large.json']), /圧縮データ/);
  assert.throws(() => normalize([win(raw), 'server.json.gz']), /圧縮データ/);
});
