/**
 * public/data の生成済み JSON から、Git で管理する .gz を作る（npm run compress-data）。
 *
 *   node scripts/compress-data.mjs            # 生成し直した JSON だけ .gz にする
 *   node scripts/compress-data.mjs --force    # 生 JSON が .gz より古くても上書きする
 *   node scripts/compress-data.mjs --dry-run  # 何をするかだけ表示する
 *
 * 以前は package.json の gzip -k -f の連結だったが、次の問題があった。
 *  - Windows の npm（cmd.exe）では for 文が動かず途中で止まる
 *  - 生 JSON が無いファイル（サーバ専用データは .gz しか置かない）で && の連結ごと止まる
 *  - 手元に残った古い生 JSON（git pull で .gz だけ新しくなったもの）で、新しい .gz を黙って上書きする
 * そこで、ファイルごとに次で判断する。
 *  - 生 JSON が無い → 飛ばす
 *  - .gz が無い → 作る（新しい生成物）
 *  - 中身が .gz と同じ → 書かない（gzip の実装差だけの差分を出さない。生成スクリプトが生 JSON → .gz の順に
 *    書くと生 JSON がわずかに古く見えるので、日時より先に中身を比べる）
 *  - 生 JSON の方が .gz より古い → 上書きしない（警告。古い版で上書きしたいときは --force）
 *  - 生 JSON が Git 管理されていて手元で変更していない → 上書きしない（git checkout で日時だけ新しくなる。
 *    例: mof-budget-overview-2023.json は生 JSON も .gz も管理されていて中身が違う）
 *  - それ以外 → 作り直す
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const DIR = 'public/data';

/** 圧縮対象（public/data 直下のファイル名）。新しい生成物を足すときはここに加える */
export const DATA_PATTERNS = [
  /^rs\d{4}-project-(details|outcomes|indicators|budget-history)\.json$/,
  /^project-quality-(recipients|scores)-\d{4}\.json$/,
  /^sankey-svg-\d{4}-graph\.json$/,
  /^subcontracts-\d{4}\.json$/,
  /^recipient-(index|resolution)-\d{4}\.json$/,
  /^project-map-\d{4}\.json$/,
  /^mof-jikou-.*\.json$/,
  /^mof-kou-moku-.*\.json$/,
  /^mof-budget-overview-.*\.json$/,
  /^mof-rs-kou-moku-linkage-.*\.json$/,
  /^unified-budget-.*-graph\.json$/,
  /^procurement-links-(next-)?\d{4}\.json$/,
  /^mof-section-pages-.*\.json$/,
  /^mof-budget-\d.*\.json$/,
  /^mof-budget-descriptions-.*\.json$/,
];
export const TAX_PATTERNS = [/^(tax-burden-|tax-revenue-).*\.json$/];

/**
 * git の実行ファイル。Windows の npm（cmd.exe）や PowerShell では PATH に無いことがあるので、
 * Git for Windows の既定の置き場も探す。見つからなければ null
 */
function findGit() {
  const candidates = ['git', 'C:\\Program Files\\Git\\cmd\\git.exe', 'C:\\Program Files\\Git\\mingw64\\bin\\git.exe'];
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['--version'], { stdio: 'ignore' });
      return bin;
    } catch { /* 次の候補 */ }
  }
  return null;
}

/** Git 管理されていて、手元で変更していない生 JSON（public/data 直下のファイル名）。git が使えなければ null */
function cleanTrackedRaws() {
  const bin = findGit();
  if (!bin) return null;
  const git = args => execFileSync(bin, args, { encoding: 'utf8' }).split('\n').filter(Boolean);
  const modified = new Set(git(['diff', '--name-only', 'HEAD', '--', DIR]));
  return new Set(git(['ls-files', '--', DIR]).filter(f => f.endsWith('.json') && !modified.has(f)).map(f => f.slice(DIR.length + 1)));
}

/** 1ファイルの判断。'missing' | 'new' | 'same' | 'stale' | 'updated' */
function decide(name, raw, gz, force, cleanTracked) {
  if (!existsSync(raw)) return 'missing';
  if (!existsSync(gz)) return 'new';
  try {
    if (gunzipSync(readFileSync(gz)).equals(readFileSync(raw))) return 'same';
  } catch { /* 壊れた .gz は作り直す */ }
  if (force) return 'updated';
  if (statSync(raw).mtimeMs < statSync(gz).mtimeMs) return 'stale';
  // git が使えず Git 管理の未変更ファイルか判断できないときは、既存の .gz を変えない（安全側）
  if (cleanTracked === null || cleanTracked.has(name)) return 'stale';
  return 'updated';
}

export function compressData(patterns, { force = false, dryRun = false } = {}) {
  const names = readdirSync(DIR).filter(name => patterns.some(p => p.test(name))).sort();
  const result = { new: [], updated: [], same: [], stale: [] };
  const cleanTracked = cleanTrackedRaws();
  if (cleanTracked === null) console.warn('⚠ git が見つからないため、Git 管理の未変更ファイルを判別できません。既存の .gz の更新は --force のときだけ行います');
  for (const name of names) {
    const raw = join(DIR, name);
    const gz = `${raw}.gz`;
    const verdict = decide(name, raw, gz, force, cleanTracked);
    if (verdict === 'missing') continue;
    result[verdict].push(name);
    if ((verdict === 'new' || verdict === 'updated') && !dryRun) {
      writeFileSync(gz, gzipSync(readFileSync(raw), { level: 9 }));
    }
  }
  return result;
}

function report(result, dryRun) {
  const verb = dryRun ? '（予定）' : '';
  for (const name of result.new) console.log(`＋ 新規${verb} ${name}.gz`);
  for (const name of result.updated) console.log(`↻ 更新${verb} ${name}.gz`);
  for (const name of result.stale) {
    console.warn(`⚠ 飛ばした ${name}: 生 JSON が .gz より古いか、Git 管理の未変更ファイル（古い版で上書きしない。意図した上書きなら --force）`);
  }
  console.log(`新規 ${result.new.length} / 更新 ${result.updated.length} / 変更なし ${result.same.length} / 古いため飛ばした ${result.stale.length}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const force = process.argv.includes('--force');
  const dryRun = process.argv.includes('--dry-run');
  report(compressData([...DATA_PATTERNS, ...TAX_PATTERNS], { force, dryRun }), dryRun);
}

export { report };
