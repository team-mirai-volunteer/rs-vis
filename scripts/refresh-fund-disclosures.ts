/** 既存の基金データに各年度の出資状況・点検・注記を補完。全件成功時だけ書き出す。 */
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { fundDisclosureName, readFundDisclosure, withFundDisclosure } from '../app/lib/fund-disclosure';
import type { FundsFile } from '../types/funds';

const file = path.resolve('public/data/funds.json');
const data: FundsFile = JSON.parse(gunzipSync(fs.readFileSync(`${file}.gz`)).toString('utf8'));
const refresh = process.argv.includes('--refresh');
const targets = data.funds.flatMap(fund => fund.years.map((year, index) => ({ fund, year, index })));
const failures: string[] = [];
let cursor = 0, completed = 0;
async function main() {
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (cursor < targets.length) {
      const { fund, year, index } = targets[cursor++];
      const cache = path.resolve(`data/rs-api-ks/${year.sheetYear}/${year.projectId}/detail.json`);
      try {
        let detail;
        if (!refresh && fs.existsSync(cache)) detail = JSON.parse(fs.readFileSync(cache, 'utf8')).data;
        else {
          const url = `https://rssystem.go.jp/api/projects/${year.projectId}/`;
          const response = await fetch(url, { signal: AbortSignal.timeout(45000) });
          if (!response.ok) throw Error(`HTTP ${response.status}`);
          detail = await response.json();
          if (detail.id !== year.projectId || detail.fiscal_year !== year.sheetYear) throw Error('Unexpected project/year');
          fs.mkdirSync(path.dirname(cache), { recursive: true });
          fs.writeFileSync(cache, JSON.stringify({ url, fetchedAt: new Date().toISOString(), data: detail }));
        }
        if (detail?.id !== year.projectId || detail.fiscal_year !== year.sheetYear) throw Error('Unexpected project/year');
        fund.years[index] = withFundDisclosure(year, detail);
        if (index === fund.years.length - 1) {
          const disclosure = readFundDisclosure(detail);
          fund.inspection = disclosure.inspection;
          const display = fundDisclosureName(fund.name, fund.owner, disclosure.sheetType);
          fund.name = display.name;
          fund.sheetTitle = display.sheetTitle ?? fund.sheetTitle;
        }
        completed++;
        if (completed % 100 === 0) console.log(`${completed}/${targets.length}`);
      } catch (error) { failures.push(`${year.projectId}: ${error}`); }
    }
  }));
  if (failures.length) throw Error(`No output written. Retry to resume cached results.\n${failures.join('\n')}`);
  data.metadata.disclosuresUpdatedAt = new Date().toISOString();
  const note = '出資状況表の出資累計・各年度注記・点検欄をRS公開APIから補完。出資累計は基金残高や損失額ではない。';
  if (!data.metadata.notes.includes(note)) data.metadata.notes.push(note);
  const json = JSON.stringify(data);
  fs.writeFileSync(`${file}.tmp`, json);
  fs.writeFileSync(`${file}.gz.tmp`, gzipSync(json, { level: 9 }));
  fs.renameSync(`${file}.tmp`, file);
  fs.renameSync(`${file}.gz.tmp`, `${file}.gz`);
  console.log(`Updated ${completed} disclosures; other snapshot fields retained.`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
