import type { AmountStatus } from '@/app/lib/quality-amounts';
import type { QualityScoreItem } from './quality-scores-loader';

// 過去の所見の定型句に限定する。「0.1億円」「0件」「執行額との対応不明」等は対象外。
const ZERO = /^(?:0円?|ゼロ)(?:$|[、。・)]|表示|扱い|のため|だが|で(?!は|な))/;
const MISSING = /^(?:未提示|提示なし|不明|不提示|提示されていない|事業総額提示なし)/;

function contradictsAmounts(text: string, budget: number | null, execution: number | null) {
  const note = text.normalize('NFKC').replace(/\s/g, '');
  const aboutBudget = /(?:^|[、。:(])予算(?:現額|額)?(?:が|は)?(.*)/.exec(note)?.[1] ?? '';
  if (ZERO.test(aboutBudget) && budget !== 0) return true;
  const claims = /(?:^|[、。:(・と]|だが)(予算・)?執行(?:額|ベース|・支出)?(?:が|は|も|の)?(?:ともに?)?([^、。]*)/g;
  for (const [, both, claim] of note.matchAll(claims)) {
    // 「予算・執行とも0円」は両欄の記載が必要。未記載の欄から0円を推測しない。
    if (ZERO.test(claim) && (execution !== 0 || (both && budget !== 0))) return true;
    // 原票の「0円」は記載あり。「執行なし」自体は0円と矛盾しない。
    if (execution != null && MISSING.test(claim)) return true;
    if (claim.startsWith('なし') && (execution || (both && budget))) return true;
  }
  if (execution == null || execution <= 0) return false;

  const amount = /^(?:単価換算せず:)?金額(?:が|は)?(.*)/.exec(note)?.[1] ?? '';
  if (MISSING.test(amount) || ZERO.test(amount) || amount.startsWith('なし')) return true;
  if (/^・(?:利用量|処理件数|利用規模)とも提示なし/.test(amount)) return true;

  // 冒頭で事業全体の執行額を引用した場合だけ、その表示桁の丸め幅で比べる。
  const stated = /^執行(?:約|ベース)?(\d+)(?:\.(\d+))?億円/.exec(note);
  if (!stated) return false;
  const fraction = stated[2] ?? '';
  const unit = 10 ** (8 - fraction.length);
  return Math.abs(execution - Number(stated[1] + fraction) * unit) > unit / 2;
}

/** 所見が更新されたら再判定する。採点の素点や推奨・順位は変更しない。 */
export function reviewAmountFinding(item: QualityScoreItem, budget: AmountStatus, execution: AmountStatus) {
  const text = item.policyFindings?.proportionality;
  if (!text || !contradictsAmounts(text, budget === 'reported' ? item.budgetAmount : null,
    execution === 'reported' ? item.execAmount : null)) return;
  item.amountFindingWithheld = true;
  item.policyFindings = {
    ...item.policyFindings,
    proportionality: '原票の金額欄と評価時の説明が一致しないため、この所見は表示を保留しています。'
      + (item.budgetProportionality == null ? 'この指標は未評価で、総合点には含みません。' : 'この指標の評価点は変更していません。'),
  };
}
