#!/usr/bin/env tsx
/**
 * RS 政策体系（府省 > 政策 > 施策）と事業 → 施策の紐づけの配布データを作る。
 *
 * 入力: data/rs-api/policies.json（node scripts/fetch-rs-api.mjs --policies）
 *       data/rs-api/{年}/projects.json と list-*.json（node scripts/fetch-rs-api.mjs {年}）
 * 出力: public/data/rs-policies-{年}.json（と .gz）
 *
 * 実行: npx tsx scripts/generate-rs-policies.ts 2024 2025 2026
 *
 * 紐づけの欠け・食い違いを 0 件や空の施策で埋めない。マスタに無い施策 ID、施策（level 3）以外への紐づけ、
 * 事業番号の重複、一覧の件数不足は書き出さずに止める。施策の付いていない事業だけは原データのとおり空配列で残す。
 */
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import type { RsPoliciesData, RsPolicyLevel, RsPolicyLink, RsPolicyNode, RsSourceStamp } from '../types/rs-policies';

type Envelope<T> = { url: string; fetchedAt: string; sha256: string; data: T };
type ApiPolicy = { id: string; code: number | null; name: string; level: number; upper_id: string | null; start_year: number | null; end_year: number | null };
type ApiProject = { id: string; fiscal_year: number; project_number: string; name: string; ministry_name: string;
  policies_for_project?: Array<{ policy_id: string; policy_url: string | null }> };
type ApiList = { count: number; results: ApiProject[] };

/** 暫定（公式 CSV 公表前）の年度。fetch-rs-api / generate-rs-api と同じ扱い */
const PROVISIONAL_YEARS = new Set([2026]);
const UNAFFILIATED_POLICY = /いずれの(政策・)?施策にも関連しない/;

function readEnvelope<T>(file: string): Envelope<T> {
  const env = JSON.parse(fs.readFileSync(file, 'utf8')) as Envelope<T>;
  if (!env.url || !env.fetchedAt || !env.sha256) throw Error(`取得記録（url・fetchedAt・sha256）がありません: ${file}`);
  return env;
}
const stamp = (e: Envelope<unknown>): RsSourceStamp => ({ url: e.url, fetchedAt: e.fetchedAt, sha256: e.sha256 });

export function buildRsPolicies(sheetYear: number, policies: ApiPolicy[], projects: ApiProject[], listedCount: number,
  source: RsPoliciesData['metadata']['source']): RsPoliciesData {
  const master = new Map(policies.map(p => [p.id, p]));
  if (master.size !== policies.length) throw Error('政策体系マスタの ID が重複しています');
  if (projects.length !== listedCount) throw Error(`事業一覧が欠けています（${projects.length}/${listedCount}）`);

  const byProject: Record<string, RsPolicyLink[]> = {};
  const projectInfo: RsPoliciesData['projects'] = {};
  const used = new Set<string>();
  const rootOf = (p: ApiPolicy) => { let x = p; while (x.upper_id) x = master.get(x.upper_id)!; return x; };
  const counts = { projects: projects.length, withoutPolicy: 0, multiPolicy: 0, unaffiliated: 0, crossMinistry: 0, outOfPeriodLinks: 0, policiesUsed: 0 };
  const isUnaffiliated = (p: ApiPolicy): boolean => p.level === 3 && (p.name === 'なし' || UNAFFILIATED_POLICY.test(master.get(p.upper_id ?? '')?.name ?? ''));

  for (const p of projects) {
    if (p.fiscal_year !== sheetYear || !/^\d+$/.test(p.project_number)) throw Error(`想定外の事業です: ${p.id}`);
    const pid = String(Number(p.project_number));
    if (byProject[pid]) throw Error(`事業番号が重複しています: ${pid}`);
    const links = (p.policies_for_project ?? []).map(r => {
      const policy = master.get(r.policy_id);
      if (!policy) throw Error(`マスタに無い施策 ID です: pid=${pid} policy=${r.policy_id}`);
      if (policy.level !== 3) throw Error(`施策（level 3）以外への紐づけです: pid=${pid} policy=${r.policy_id}`);
      for (let x: ApiPolicy | undefined = policy; x; x = x.upper_id ? master.get(x.upper_id) : undefined) {
        if (x.upper_id && !master.has(x.upper_id)) throw Error(`親が見つかりません: ${x.id}`);
        used.add(x.id);
      }
      // 予算年度（シート年度 − 1）〜シート年度のどちらかが有効期間に入っていれば期間内とみなす
      if ((policy.end_year != null && policy.end_year < sheetYear - 1) || (policy.start_year != null && policy.start_year > sheetYear)) counts.outOfPeriodLinks++;
      return { policyId: r.policy_id, url: r.policy_url || null };
    });
    byProject[pid] = links;
    projectInfo[pid] = { name: p.name, ministry: p.ministry_name };
    if (links.length === 0) counts.withoutPolicy++;
    if (links.length > 1) counts.multiPolicy++;
    const linked = links.map(l => master.get(l.policyId)!);
    if (linked.some(isUnaffiliated)) counts.unaffiliated++;
    if (linked.some(x => rootOf(x).name !== p.ministry_name)) counts.crossMinistry++;
  }

  const nodes: Record<string, RsPolicyNode> = {};
  for (const id of [...used].sort()) {
    const p = master.get(id)!;
    const unaffiliated = isUnaffiliated(p) || (p.level === 2 && UNAFFILIATED_POLICY.test(p.name));
    nodes[id] = { id, code: p.code ?? null, name: p.name, level: p.level as RsPolicyLevel, parentId: p.upper_id ?? null,
      startYear: p.start_year ?? null, endYear: p.end_year ?? null, ...(unaffiliated ? { unaffiliated: true as const } : {}) };
  }
  counts.policiesUsed = Object.values(nodes).filter(n => n.level === 3).length;
  return { metadata: { sheetYear, provisional: PROVISIONAL_YEARS.has(sheetYear), source, counts }, nodes, byProject, projects: projectInfo };
}

function main() {
  const years = process.argv.slice(2).map(Number);
  if (years.length === 0 || years.some(y => !Number.isInteger(y) || y < 2024)) throw Error('シート年度を指定してください（例: 2024 2025 2026）');
  const policiesEnv = readEnvelope<ApiPolicy[]>(path.resolve('data/rs-api/policies.json'));
  for (const year of years) {
    const root = path.resolve(`data/rs-api/${year}`);
    const pages = fs.readdirSync(root).filter(f => /^list-\d+\.json$/.test(f)).map(f => readEnvelope<ApiList>(path.join(root, f)));
    if (pages.length === 0) throw Error(`事業一覧がありません: ${root}`);
    const projects = pages.flatMap(p => p.data.results);
    const latest = pages.reduce((a, b) => (a.fetchedAt > b.fetchedAt ? a : b));
    const data = buildRsPolicies(year, policiesEnv.data, projects, pages[0].data.count,
      { policies: stamp(policiesEnv), projects: { ...stamp(latest), url: latest.url.replace(/[?&]page=\d+/, '') } });
    const file = path.resolve('public/data', `rs-policies-${year}.json`);
    const text = JSON.stringify(data);
    fs.writeFileSync(file, text);
    fs.writeFileSync(`${file}.gz`, gzipSync(text, { level: 9 }));
    console.log(`rs-policies-${year}: ${JSON.stringify(data.metadata.counts)}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
