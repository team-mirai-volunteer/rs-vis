/**
 * Next.js 15 の Windows ビルドで includes とトレーサーの区切り文字が混ざり、
 * excludes のパターンが一致しない場合がある。生成された関数トレースに限り、
 * ビルドで宣言したデータの除外を適用し、同一ファイルの二重登録を解消する。
 * 検査は他の OS と同じ scripts/check-function-traces.mjs で行う。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const slash = name => name.replaceAll('\\', '/');

export function normalizeTraceFiles(files, root, directory, excludes) {
  const result = new Set();
  let bundled = false;
  let removedPublic = false;
  for (const file of files) {
    const full = path.win32.resolve(directory, file);
    const rel = slash(path.win32.relative(root, full));
    if (rel.startsWith('public/data/') && excludes.includes('./public/data/**')) {
      removedPublic = true;
      continue;
    }
    if (rel.startsWith('data/usage/') && excludes.includes('./data/usage/**')) continue;
    if (rel.startsWith('data/server/') && rel.endsWith('.json.gz')) bundled = true;
    result.add(slash(file));
  }
  if (removedPublic && !bundled) {
    throw new Error('圧縮データがトレースに含まれていません。data/server の同期と includes を確認してください。');
  }
  return [...result];
}

function normalizeBuild(root) {
  const dist = path.resolve(root, process.env.NEXT_DIST_DIR ?? '.next');
  const { config } = JSON.parse(fs.readFileSync(path.join(dist, 'required-server-files.json'), 'utf8'));
  const excludes = config.outputFileTracingExcludes?.['*'] ?? [];
  const server = path.join(dist, 'server');
  let updated = 0;
  for (const file of fs.readdirSync(server, { recursive: true })) {
    if (!file.endsWith('.nft.json')) continue;
    const manifest = path.join(server, file);
    const trace = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    const files = normalizeTraceFiles(trace.files, root, path.dirname(manifest), excludes);
    if (files.length === trace.files.length && files.every((name, i) => name === trace.files[i])) continue;
    fs.writeFileSync(manifest, JSON.stringify({ ...trace, files }));
    updated++;
  }
  console.log('Windows の関数トレースを正規化しました（更新 ' + updated + ' 件）');
}

if (process.platform === 'win32' && process.argv[1] === fileURLToPath(import.meta.url)) {
  normalizeBuild(process.cwd());
}
