/**
 * npm run dev でもサンキー図と委託構造のブラウザ配信用 JSON を用意する。
 * 展開済みファイルと gzip の新しい方を使い、一覧は毎回生成する。
 */
import { existsSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { buildSubcontractList } from '../app/lib/subcontracts/list';
import { SUPPORTED_YEARS } from '../types/rs-year';
import type { SubcontractIndex } from '../types/subcontract';

const directory = join(process.cwd(), 'public', 'data');

// prebuild の展開処理を通らない開発起動向け。サーバー専用の予算推移などは展開しない。
for (const file of readdirSync(directory)) {
  if (!/^(?:unified-budget-\d{4}-[a-z-]+-graph|sankey-svg-\d{4}-graph|subcontracts-\d{4})\.json\.gz$/.test(file)) continue;
  const gzip = join(directory, file);
  const json = gzip.slice(0, -3);
  if (existsSync(json) && statSync(json).mtimeMs >= statSync(gzip).mtimeMs) continue;
  writeFileSync(json, gunzipSync(readFileSync(gzip)));
}

for (const year of SUPPORTED_YEARS) {
  const source = join(directory, `subcontracts-${year}.json`);
  const dest = join(directory, `subcontracts-list-${year}.json`);
  if (!existsSync(source)) {
    // 任意の年版がなくなった場合、以前に生成した一覧だけが残らないようにする。
    if (existsSync(dest)) unlinkSync(dest);
    continue;
  }
  const rows = buildSubcontractList(JSON.parse(readFileSync(source, 'utf8')) as SubcontractIndex);
  writeFileSync(dest, JSON.stringify(rows));
  console.log(`subcontracts-list-${year}.json  ${rows.length}事業`);
}
