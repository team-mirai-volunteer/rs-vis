/**
 * 財務省 2026年9月4日「令和9年度一般会計概算要求・要望額・『「強く豊かな日本」投資枠』等」。
 * p.1 の所管別表と p.2 の比較欄を転記。所管、各区分、合計、増減額はそれぞれ億円単位で丸められている。
 * 概算要求書の抽出明細・RS事業額の合算ではこの表を再現できない。
 */

export const REQUEST_OVERVIEW_YEAR = 2027;
export const REQUEST_OVERVIEW_PDF = 'https://www.mof.go.jp/policy/budget/budger_workflow/budget/fy2027/sy20260904.pdf';
export const SPECIAL_ACCOUNT_INDEX = 'https://www.mof.go.jp/policy/budget/budger_workflow/budget/fy2027/2026yokyutokkai_link.html';

export const REQUEST_PARTS = [
  { id: 'request', label: '概算要求額' },
  { id: 'demand', label: '要望額' },
  { id: 'investment', label: '投資枠' },
] as const;
export type RequestPart = typeof REQUEST_PARTS[number]['id'];

const OKU = 100_000_000;
// 引数は原表の億円。以降のデータと帯の計算には円を使う。原表「－」は null として残す。
function line(id: string, label: string, initial: number, request: number, demand: number | null,
  investment: number | null, total: number, change: number, combined: number) {
  return {
    id, label, initial: initial * OKU, request: request * OKU,
    demand: demand === null ? null : demand * OKU,
    investment: investment === null ? null : investment * OKU,
    total: total * OKU, change: change * OKU, combined: combined * OKU,
  };
}
export type RequestLine = ReturnType<typeof line>;

export const GENERAL_REQUEST = line('total', '合計', 1_223_092, 1_280_967, 27_959, 121_730, 1_430_656, 207_564, 1_406_126);

// 内閣府の内訳・総務省の内数・一般歳出・小計を重ねて計上しない。国債費は独立した行。
export const REQUEST_OFFICES = [
  line('household', '皇室費', 126, 65, 10, null, 75, -51, 126),
  line('diet', '国会', 1_365, 1_372, null, 84, 1_457, 92, 1_472),
  line('court', '裁判所', 3_495, 3_487, 57, 232, 3_776, 282, 3_757),
  line('audit', '会計検査院', 169, 168, 6, null, 173, 4, 173),
  line('cabinet', '内閣', 1_228, 1_262, 114, 1_762, 3_138, 1_910, 2_063),
  line('cao', '内閣府', 52_721, 53_859, 1_429, 4_865, 60_154, 7_433, 81_752),
  line('digital', 'デジタル庁', 5_198, 5_226, 1_066, 4_003, 10_295, 5_097, 7_887),
  line('disaster', '防災庁', 207, 212, 25, 402, 638, 432, 207),
  line('soumu', '総務省', 212_701, 213_842, 295, 5_033, 219_171, 6_469, 231_010),
  line('justice', '法務省', 7_881, 8_017, 284, 447, 8_749, 867, 8_567),
  line('foreign', '外務省', 7_763, 8_078, 812, 2_957, 11_846, 4_084, 9_580),
  line('finance', '財務省', 23_358, 18_300, 535, 1_726, 20_561, -2_797, 41_564),
  line('education', '文部科学省', 58_809, 59_479, 6_441, 21_830, 87_750, 28_941, 74_866),
  line('health', '厚生労働省', 350_433, 354_556, 911, 10_337, 365_803, 15_370, 373_212),
  line('agriculture', '農林水産省', 21_195, 22_042, 2_995, 4_114, 29_151, 7_956, 29_910),
  line('industry', '経済産業省', 8_694, 10_237, 1_557, 45_250, 57_045, 48_350, 30_758),
  line('land', '国土交通省', 61_993, 62_686, 11_101, 15_804, 89_591, 27_598, 92_586),
  line('environment', '環境省', 3_155, 3_259, 322, 2_883, 6_463, 3_309, 5_872),
  line('defense', '防衛省', 89_843, 88_432, null, null, 88_432, -1_411, 98_289),
  line('debt', '国債費', 312_758, 366_386, null, null, 366_386, 53_628, 312_477),
].sort((a, b) => b.total - a.total);

export const REQUEST_INCLUDED: Partial<Record<string, RequestLine[]>> = {
  cao: [
    line('cabinet-offices', '内閣本府等', 7_047, 7_493, 891, 2_783, 11_168, 4_121, 30_172),
    line('cfa', 'こども家庭庁', 42_795, 43_313, 358, 1_225, 44_896, 2_101, 48_296),
    line('npa', '警察庁', 2_879, 3_052, 180, 857, 4_090, 1_211, 3_283),
  ],
  soumu: [line('local', '地方交付税交付金等', 208_778, 209_974, null, null, 209_974, 1_196, 221_819)],
};

/** 表の単位を保ち、兆円未満の桁も省略しない。 */
export function requestAmount(yen: number | null): string {
  if (yen === null) return '—';
  const oku = Math.abs(yen) / OKU;
  const cho = Math.floor(oku / 10_000);
  const rest = oku % 10_000;
  return (yen < 0 ? '−' : '') + (cho ? `${cho}兆` : '')
    + (rest || !cho ? `${rest.toLocaleString('ja-JP')}億` : '') + '円';
}
