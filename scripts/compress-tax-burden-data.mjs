/** 税負担・税収データ（tax-burden-* / tax-revenue-*）だけを .gz にする。判断の規則は compress-data.mjs と同じ */
import { compressData, report, TAX_PATTERNS } from './compress-data.mjs';

const force = process.argv.includes('--force');
const dryRun = process.argv.includes('--dry-run');
report(compressData(TAX_PATTERNS, { force, dryRun }), dryRun);
