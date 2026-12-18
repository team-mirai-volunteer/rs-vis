/**
 * AI 政策評価のシステムプロンプトを書き出す（サンキー図の「説明」から全文を読めるようにする）。
 *   node scripts/export-evaluation-prompt.mjs [2026 2025 2024]
 *   node scripts/export-evaluation-prompt.mjs --replace 2026  （全軸を採点し直した年度だけ）
 * 成果2軸の再採点は outcome-prompt-{年版}.txt に別途保存する。
 * 現行コードで過去の採点用プロンプトを再現できないため、既存の記録は既定で保護する。
 * score-project-quality-ai.py --dump-prompt を API キー無しで実行する（LLM を呼ばない）。出力: public/policy-evaluation/prompt-{シート年度}.txt
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

/** 実際の採点に使ったモデル。スコアの aiSource（"openrouter:<model>"）の最頻値 */
function scoringModel(year) {
  const file = `public/data/project-quality-scores-${year}.json.gz`;
  if (!fs.existsSync(file)) return null;
  const data = JSON.parse(gunzipSync(fs.readFileSync(file)).toString());
  const counts = new Map();
  for (const item of Array.isArray(data) ? data : data.items ?? []) if (item.aiSource) counts.set(item.aiSource, (counts.get(item.aiSource) ?? 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  return top ? top.replace(/^openrouter:/, '') : null;
}

const args = process.argv.slice(2);
const replace = args.includes('--replace');
const selected = args.filter(arg => arg !== '--replace');
if ((replace && !selected.length) || selected.some(year => !/^\d{4}$/.test(year))) {
  throw Error('年版を4桁で指定してください。例）--replace 2026');
}
const years = selected.length ? selected : ['2026', '2025', '2024'];
const python = process.platform === 'win32' ? 'python' : 'python3';
fs.mkdirSync('public/policy-evaluation', { recursive: true });
for (const year of years) {
  const file = path.join('public/policy-evaluation', `prompt-${year}.txt`);
  if (!replace && fs.existsSync(file)) {
    console.log(`${file} には採点時の記録があるため維持します。更新するには --replace ${year} を指定してください。`);
    continue;
  }
  const env = { ...process.env, OPENROUTER_API_KEY: '', GOOGLE_API_KEY: '', PYTHONIOENCODING: 'utf-8' };
  const run = spawnSync(python, ['scripts/score-project-quality-ai.py', '--year', year, '--dump-prompt'], { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (run.status !== 0) throw Error(`dump failed for ${year}: ${run.stderr}`);
  // 区切り線（=== が 100 個）の 1 本目と 2 本目の間がシステムプロンプト
  const parts = run.stdout.split(/^={100}$/m);
  if (parts.length < 3) throw Error(`unexpected dump output for ${year}`);
  const system = parts[1].trim();
  const model = scoringModel(year);
  const header = `# AI 政策評価のシステムプロンプト（${year}年版レビューシートの採点に使用）\n`
    + (model ? `# 採点モデル: ${model}（OpenRouter 経由）\n` : '')
    + `# 生成: scripts/score-project-quality-ai.py（--dump-prompt）\n\n`;
  fs.writeFileSync(file, header + system + '\n');
  console.log(`${file}: ${system.length.toLocaleString()} chars`);
}
