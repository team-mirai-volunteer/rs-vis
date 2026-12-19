/**
 * 事業の1行要約（AI生成）だけを返す軽量API。
 * GET /api/project-oneliner/[projectId]
 *
 * 評価一覧の事業詳細は見出しに要約を出すが、/api/project-details は事業内容全体を読むので遅い。
 * 要約だけを先に返して、ダイアログを開いてすぐ表示できるようにする。要約の無い事業は oneLiner: null。
 */
import { NextResponse } from 'next/server';
import { API_CACHE_CONTROL } from '@/app/lib/api/api-notes';
import { projectOneLiner } from '@/app/lib/api/project-oneliners-loader';

export async function GET(_request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  if (!/^\d+$/.test(projectId)) return NextResponse.json({ error: 'projectId は数字です' }, { status: 400 });
  return NextResponse.json({ projectId, oneLiner: projectOneLiner(projectId) }, { headers: { 'Cache-Control': API_CACHE_CONTROL } });
}
