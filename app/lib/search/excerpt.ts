/**
 * 検索のマッチ箇所の抜粋（Pure関数）。使途検索・事業の内容検索が共用する。
 */

/**
 * マッチ位置の前後（各 radius 字）を抜き出す。マッチ位置が特定できない場合は先頭 radius*2 字。
 * 照合は normalizeQuery と同一規則（NFKC + 小文字化 + 空白除去）で行い、正規化文字ごとに
 * 元テキストの位置を記録しておくことで、空白や NFKC による長さ変化があっても抜粋位置がずれない。
 */
/**
 * fromIndex を渡すと、正規化後（空白除去後）の位置 fromIndex 以降で最初の一致を中心にする（何番目の一致を見せるかを選ぶため）。
 */
export function buildExcerpt(text: string, normalizedQuery: string, radius = 60, fromIndex = 0): string {
  const head = radius * 2;
  const normChars: string[] = [];
  const origIndex: number[] = [];
  for (let i = 0; i < text.length; i++) {
    for (const c of text[i].normalize('NFKC').toLowerCase()) {
      if (/\s/.test(c)) continue;
      normChars.push(c);
      origIndex.push(i);
    }
  }
  const idx = normalizedQuery ? normChars.join('').indexOf(normalizedQuery, fromIndex) : -1;
  if (idx === -1 || origIndex.length === 0) {
    return text.length <= head ? text : `${text.slice(0, head)}…`;
  }
  const matchStart = origIndex[idx];
  const matchEnd = origIndex[Math.min(idx + normalizedQuery.length - 1, origIndex.length - 1)] + 1;
  return sliceAround(text, matchStart, matchEnd, radius);
}

/** text の [matchStart, matchEnd) の前後各 radius 字を抜き出し、切った側に … を付ける */
export function sliceAround(text: string, matchStart: number, matchEnd: number, radius = 60): string {
  const start = Math.max(0, matchStart - radius);
  const end = Math.min(text.length, matchEnd + radius);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end)}${suffix}`;
}
