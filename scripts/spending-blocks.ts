import type { CSVRow } from '@/types/rs-system';

interface BlockFlow {
  sourceBlock: string | null;
  targetBlock: string;
}

interface OriginAnalysis {
  /** sourceBlock が一度も targetBlock として現れず、direct でもない */
  broadSeparateOriginBlocks: Set<string>;
  /** broad のうち sourceFeedsMerge=true（下流に他支出元と合流するもの） */
  strongSeparateOriginBlocks: Set<string>;
  /** target ごとの流入支出元ブロック数 */
  incomingBlockCountByTarget: Map<string, number>;
  mergeTargetCount: number;
  maxMergeWidth: number;
  branchingBlockCount: number;
  maxBranchWidth: number;
}

export function analyzeOrigins(rawFlows: readonly BlockFlow[], directBlocks: ReadonlySet<string>): OriginAnalysis {
  const targetBlocks = new Set<string>();
  const incomingByTarget = new Map<string, Set<string>>();
  const outgoingBySource = new Map<string, Set<string>>();

  for (const f of rawFlows) {
    targetBlocks.add(f.targetBlock);
    if (f.sourceBlock) {
      if (!incomingByTarget.has(f.targetBlock)) incomingByTarget.set(f.targetBlock, new Set());
      incomingByTarget.get(f.targetBlock)!.add(f.sourceBlock);
      if (!outgoingBySource.has(f.sourceBlock)) outgoingBySource.set(f.sourceBlock, new Set());
      outgoingBySource.get(f.sourceBlock)!.add(f.targetBlock);
    }
  }

  const broadSeparateOriginBlocks = new Set<string>();
  const strongSeparateOriginBlocks = new Set<string>();
  for (const [source, targets] of outgoingBySource) {
    if (targetBlocks.has(source) || directBlocks.has(source)) continue;
    broadSeparateOriginBlocks.add(source);
    // 同一支出元の複数行は合流に数えない。
    if ([...targets].some(target => incomingByTarget.get(target)!.size >= 2)) {
      strongSeparateOriginBlocks.add(source);
    }
  }

  const incomingBlockCountByTarget = new Map<string, number>();
  for (const [tg, srcSet] of incomingByTarget) {
    incomingBlockCountByTarget.set(tg, srcSet.size);
  }

  const mergeWidths = Array.from(incomingByTarget.values(), s => s.size);
  const mergeTargetCount = mergeWidths.filter(w => w >= 2).length;
  const maxMergeWidth = mergeWidths.length > 0 ? Math.max(...mergeWidths) : 0;

  const branchWidths = Array.from(outgoingBySource.values(), s => s.size);
  const branchingBlockCount = branchWidths.filter(w => w >= 2).length;
  const maxBranchWidth = branchWidths.length > 0 ? Math.max(...branchWidths) : 0;

  return {
    broadSeparateOriginBlocks,
    strongSeparateOriginBlocks,
    incomingBlockCountByTarget,
    mergeTargetCount,
    maxMergeWidth,
    branchingBlockCount,
    maxBranchWidth,
  };
}

/**
 * 5-2 から 5-1 の集計対象外を事業ごとに判定する。ブロック番号は事業内でのみ一意。
 * 別起点のうち、他の支出元と合流するものだけを別財源として除外する。
 * 合流しない起点（例: 都道府県経由の給付）や 5-2 未登録の支出は残す。
 */
export function classifySpendingBlocks(rows: readonly CSVRow[]) {
  const indirectOnlyBlocks = new Set<string>();
  const separateOriginBlocks = new Set<string>();
  const projects = new Map<number, { flows: BlockFlow[]; direct: Set<string> }>();

  for (const row of rows) {
    const pid = parseInt(row['予算事業ID'], 10);
    const targetBlock = (row['支出先の支出先ブロック'] ?? '').trim();
    if (isNaN(pid) || !targetBlock) continue;
    const sourceBlock = (row['支出元の支出先ブロック'] ?? '').trim() || null;
    const flag = (row['担当組織からの支出'] ?? '').trim().toUpperCase();
    let project = projects.get(pid);
    if (!project) {
      project = { flows: [], direct: new Set() };
      projects.set(pid, project);
    }
    project.flows.push({ sourceBlock, targetBlock });

    // 明示的な再委託だけを間接支出とし、TRUE と FALSE が混在する場合は TRUE を優先。
    const key = `${pid}:${targetBlock}`;
    if (flag === 'TRUE') {
      project.direct.add(targetBlock);
      indirectOnlyBlocks.delete(key);
    } else if (flag === 'FALSE' && !project.direct.has(targetBlock)) {
      indirectOnlyBlocks.add(key);
    }
  }

  for (const [pid, { flows, direct }] of projects) {
    const origins = analyzeOrigins(flows, direct);
    for (const block of origins.strongSeparateOriginBlocks) {
      separateOriginBlocks.add(`${pid}:${block}`);
    }
  }
  return { indirectOnlyBlocks, separateOriginBlocks };
}
