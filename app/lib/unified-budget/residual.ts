import type { UnifiedProgramKind } from '@/types/unified-budget';

/** 既定で折り畳む特別会計（他が視認できないほど大きい） */
export function collapsedByDefault(specialAccount: string): boolean {
  return specialAccount.includes('国債整理基金') || specialAccount.includes('交付税及び譲与税配付金');
}

/**
 * 目の残余（RS事業に流れなかった分）の区分。設計 3.4 の判定順。
 * 「他会計へ繰入」を最優先にするのは、国債費・交付税の大半が特会への繰入として計上されるため
 * （繰入として扱わないと純計が出せない）。
 */
/** 金融取引（補填金・利子）、年金制度の間の資金移転、政党交付金 */
const NON_PROGRAM_NAME = /償還差額補填金|交換差減補填金|預託金利子|支払利子|公債利子|借入金利子|共済組合連合会等交付金|政党交付金/;

export function classifyResidual(it: {
  purposeCode: string;
  majorExpenseCode: string;
  objectiveCode: string;
  subItemName: string;
}): UnifiedProgramKind {
  if (it.purposeCode === '6') return 'transfer';
  if (it.majorExpenseCode === '20') return 'debt';
  if (it.majorExpenseCode === '31' || it.majorExpenseCode === '32' || it.majorExpenseCode === '33') return 'local-transfer';
  if (it.majorExpenseCode === '98' || /^(107|108|109|110)$/.test(it.objectiveCode)) return 'reserve';
  if (it.purposeCode === '1' || it.purposeCode === '2') return 'personnel';
  // 共済組合負担金・退職者給付金は使途別分類が補助費等でも、職員の人件費に準じる
  if (/共済組合負担金|退職者給付金|退職手当/.test(it.subItemName)) return 'personnel';
  // 目名で明らかに事業でない支出だけを「給付・金融取引など」にする。主要経費02（年金）・使途別分類9（その他）には
  // 基礎年金給付費・保険給付費のようにRS事業に結びつく給付も含まれるので、コードでは決めない
  if (NON_PROGRAM_NAME.test(it.subItemName)) return 'non-program';
  return 'unmatched';
}
