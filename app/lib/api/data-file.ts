/**
 * データ JSON のサーバ側読み込みヘルパ。
 *
 * 探索順: public/data の raw → public/data の .gz → data/server の raw → data/server の .gz
 *
 * - ローカル/ビルド環境では public/data（prebuild 展開済み raw、または Git 管理の .gz）を読む。
 * - Vercel の関数バンドルには public/data を一切同梱せず（生 .json は展開後 96MB 級があり
 *   関数上限 250MB を超えるため）、prebuild が data/server/ に同期した .gz だけを同梱する
 *   （next.config.ts の outputFileTracingExcludes/Includes、scripts/decompress-data.sh 参照）。
 *   Next の実装上、excludes は includes 適用後の結合結果に掛かるため、除外ツリー
 *   （public/data）内のファイルを include で残すことはできない。別ツリーが必須。
 *
 * パス構築は本ヘルパで一元化し、各ローダにファイルパスを書かない
 * （ファイルトレーシングの推測同梱を発生させないため）。
 */
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { createHash } from 'node:crypto';

// Keep the original dataset intact. Reject a partial or stale release as a unit.
function decodeData<T>(fileName: string, raw: Buffer): T {
  const original = JSON.parse(raw.toString('utf8'));
  if (fileName !== 'project-quality-scores-2026.json' || process.env.RS_ASTRA_2026 !== '1') {
    return original as T;
  }
  type Row = { pid: string; aiSource: string };
  const release = tryReadDataJson<{ baseHash: string; items: Row[] }>('astra-quality-scores-2026.json');
  if (!release || release.baseHash !== createHash('sha256').update(raw).digest('hex')
      || !Array.isArray(release.items) || release.items.length !== original.length
      || !release.items.every((row, i) => row.pid === original[i].pid
        && row.aiSource === 'codex:gpt-6.3-astra:low:v1')) {
    throw new Error('Astra 2026 release is missing, incomplete or stale. Unset RS_ASTRA_2026 to restore Luna.');
  }
  return release.items as T;
}

/** 配布元とサーバーバンドルの順に、圧縮前のパスを返す。 */
export function dataFileCandidates(fileName: string): string[] {
  // パストラバーサル防止（現状の呼び出し元は固定ファイル名だが、ユーティリティとして防御）
  if (path.basename(fileName) !== fileName) {
    throw new Error(`Invalid fileName: directory traversal is not allowed (${fileName})`);
  }
  // path.join の引数は文字列リテラルで書くこと（配列スプレッド等で組み立てると
  // ファイルトレーシングがパスを解析できず「プロジェクトルート全体」を依存とみなし、
  // .git や data/ 配下の GB 級ファイルまで関数に同梱される。実測 383MB 超過の事故あり）。
  return [
    path.join(process.cwd(), 'public', 'data', fileName),
    path.join(process.cwd(), 'data', 'server', fileName),
  ];
}

/** 予算推移・記載状態・概算要求は、古い展開済み JSON が残っていても新しい方を使う。 */
function shouldReadRawData(base: string, fileName: string): boolean {
  if (fileName === 'astra-quality-scores-2026.json' || !fs.existsSync(base)) return false;
  const compareDates = fileName.endsWith('-project-budget-history.json') || fileName.endsWith('-quality-amount-status.json')
    || /^budget-request(?:s|-links)-\d{4}\.json$/.test(fileName);
  if (!compareDates || !fs.existsSync(base + '.gz')) return true;
  return fs.statSync(base).mtimeMs >= fs.statSync(base + '.gz').mtimeMs;
}

/** 原則 raw 優先・.gz フォールバックで読む。どちらの置き場にも無ければ null */
export function tryReadDataJson<T>(fileName: string): T | null {
  for (const base of dataFileCandidates(fileName)) {
    if (shouldReadRawData(base, fileName)) {
      return decodeData<T>(fileName, fs.readFileSync(base));
    }
    if (fs.existsSync(`${base}.gz`)) {
      return decodeData<T>(fileName, zlib.gunzipSync(fs.readFileSync(`${base}.gz`)));
    }
  }
  return null;
}

/**
 * ファイルの存在だけを確かめる（中身はパースしない）。
 * 「どの年度のデータが揃っているか」を列挙するのに使う。
 */
export function dataFileExists(fileName: string): boolean {
  return dataFileCandidates(fileName).some(base => fs.existsSync(base) || fs.existsSync(`${base}.gz`));
}

/** tryReadDataJson の必須版。見つからなければ再生成手順のヒント付きでエラー */
export function readDataJson<T>(fileName: string, regenerateHint: string): T {
  const data = tryReadDataJson<T>(fileName);
  if (data === null) {
    throw new Error(`${fileName}(.gz) が見つかりません。${regenerateHint}`);
  }
  return data;
}
