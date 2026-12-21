/**
 * 事業の1行要約（AI生成）をまとめて返す。
 * GET /api/project-oneliner?pids=1,2,3（最大 200 件）
 *
 * 評価一覧が表示中のページの事業ぶんを先に取っておき、事業詳細を開いた瞬間に見出しへ出すために使う。
 * 要約の無い事業は null。1件だけなら /api/project-oneliner/[projectId]。
 */
import { NextRequest, NextResponse } from 'next/server';
import { API_CACHE_CONTROL } from '@/app/lib/api/api-notes';
import { projectOneLiner } from '@/app/lib/api/project-oneliners-loader';

const MAX_PIDS = 200;

export async function GET(request: NextRequest) {
  const pids = (request.nextUrl.searchParams.get('pids') ?? '').split(',').map(s => s.trim()).filter(Boolean);
  if (pids.length === 0 || pids.length > MAX_PIDS || pids.some(p => !/^\d+$/.test(p))) {
    return NextResponse.json({ error: `pids は数字のカンマ区切りで 1〜${MAX_PIDS} 件です` }, { status: 400 });
  }
  const items = Object.fromEntries(pids.map(pid => [pid, projectOneLiner(pid)]));
  return NextResponse.json({ items }, { headers: { 'Cache-Control': API_CACHE_CONTROL } });
}
