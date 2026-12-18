/**
 * 展開済みファイルと gzip の新しい方を使い、pull 直後の古い一覧を防ぐ。
 * 一覧は派生データなので毎回生成し、公開用の原本や API 用のファイルは変更しない。
 */
import { existsSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { buildSubcontractList } from '../app/lib/subcontracts/list';
import { SUPPORTED_YEARS } from '../types/rs-year';
import type { SubcontractIndex } from '../types/subcontract';

const directory = join(process.cwd(), 'public', 'data');

function source(name: string): string | null {
  const path = join(directory, name);
  const gzip = path + '.gz';
  if (existsSync(path) && (!existsSync(gzip) || statSync(path).mtimeMs >= statSync(gzip).mtimeMs)) {
    return readFileSync(path, 'utf8');
  }
  if (existsSync(gzip)) return gunzipSync(readFileSync(gzip)).toString('utf8');
  return null;
}

for (const year of SUPPORTED_YEARS) {
  const data = source(`subcontracts-${year}.json`);
  const dest = join(directory, `subcontracts-list-${year}.json`);
  if (data === null) {
    // 任意の年版がなくなった場合、以前に生成した一覧だけが残らないようにする。
    if (existsSync(dest)) unlinkSync(dest);
    continue;
  }
  const rows = buildSubcontractList(JSON.parse(data) as SubcontractIndex);
  writeFileSync(dest, JSON.stringify(rows));
  console.log(`subcontracts-list-${year}.json  ${rows.length}事業`);
}
