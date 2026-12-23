/**
 * 財務省の令和9年度概算要求書等のリンク先一覧（特別会計）に掲載された14会計。
 * 歳出概算要求額総表から重複しない一段だけを取り、総表の計と照合した。
 * 経産省の5表は igomuni/nihon-no-yosan dataset-reference-v0-r2 の総表と抽出テキストによる。
 * 繰入・借換えを含む総計。一般会計や別掲の要望・投資枠を足さない。
 */
import { requestAmount } from './request-2027';

type Entry = [label: string, initial: number, request: number, page: number];

function table(pdf: string, rows: Entry[]) {
  // 前年度予算額の計、9年度概算要求額の計を原表の千円から円に換算。ページは PDF の先頭から数える。
  return rows.map(([label, initial, request, page]) => ({
    label, initial: initial * 1_000, total: request * 1_000, source: `${pdf}#page=${page}`,
  }));
}

function totals(rows: { initial: number; total: number }[]) {
  const initial = rows.reduce((n, row) => n + row.initial, 0);
  const total = rows.reduce((n, row) => n + row.total, 0);
  return { initial, total, change: total - initial };
}

function account(id: string, label: string, unit: '項' | '勘定' | '所管', tables: ReturnType<typeof table>[]) {
  const rows = tables.flat();
  return { id, label, unit, rows, ...totals(rows) };
}

export type SpecialAccount = ReturnType<typeof account>;

export const SPECIAL_ACCOUNTS = [
  account('local-tax', '交付税及び譲与税配付金', '項', [
    table('https://www.soumu.go.jp/main_content/001091981.pdf', [
      ['地方交付税交付金', 20_230_487_730, 21_062_410_602, 5],
      ['地方特例交付金', 815_600_000, 865_300_000, 5],
      ['交通安全対策特別交付金', 43_817_332, 41_282_281, 5],
      ['地方譲与税譲与金', 3_193_200_000, 3_209_800_000, 5],
      ['事務取扱費', 273_921, 278_115, 5],
      ['諸支出金', 242_140, 229_712, 5],
      ['国債整理基金特別会計へ繰入', 26_778_905_580, 24_819_225_042, 5],
      ['予備費', 2_530_000, 2_530_000, 5],
    ]),
  ]),
  account('quake', '地震再保険', '項', [
    table('https://www.mof.go.jp/about_mof/mof_budget/budget/fy2027/2027jisinn_2.pdf', [
      ['再保険費', 126_238_147, 133_127_738, 3],
      ['事務取扱費', 101_119, 105_708, 3],
      ['予備費', 500, 500, 3],
    ]),
  ]),
  account('redemption', '国債整理基金', '項', [
    table('https://www.mof.go.jp/about_mof/mof_budget/budget/fy2027/2027kokusaiseirikikinn_2.pdf', [
      ['国債整理支出', 221_104_439_375, 224_519_797_374, 3],
      ['復興債整理支出', 3_005_088_484, 2_856_382_625, 3],
      ['脱炭素成長型経済構造移行債整理支出', 719_039_207, 155_871_760, 3],
    ]),
  ]),
  account('forex', '外国為替資金', '項', [
    table('https://www.mof.go.jp/about_mof/mof_budget/budget/fy2027/2027gaitame_2.pdf', [
      ['事務取扱費', 5_271_800, 6_169_136, 3],
      ['諸支出金', 242_052_856, 246_279_153, 3],
      ['国債整理基金特別会計へ繰入', 1_426_071_170, 1_782_729_414, 3],
      ['融通証券事務取扱費一般会計へ繰入', 772, 743, 3],
      ['予備費', 300_000_000, 300_000_000, 3],
    ]),
  ]),
  account('investment-loans', '財政投融資', '勘定', [
    table('https://www.mof.go.jp/about_mof/mof_budget/budget/fy2027/2027zaiyuu_2.pdf', [
      ['財政融資資金勘定', 26_676_473_344, 25_136_970_572, 3],
    ]),
    table('https://www.mof.go.jp/about_mof/mof_budget/budget/fy2027/2027tousi_2.pdf', [
      ['投資勘定', 758_500_041, 730_124_488, 3],
    ]),
    table('https://www.mof.go.jp/about_mof/mof_budget/budget/fy2027/2027tokuzai_2.pdf', [
      ['特定国有財産整備勘定', 4_377_380, 4_023_592, 3],
    ]),
  ]),
  account('energy', 'エネルギー対策', '勘定', [
    table('https://www.meti.go.jp/main/yosangaisan/fy2027/pdf/eneju_o.pdf', [
      ['エネルギー需給勘定', 3_241_496_260, 3_781_797_998, 5],
    ]),
    table('https://www.meti.go.jp/main/yosangaisan/fy2027/pdf/eneden_o.pdf', [
      ['電源開発促進勘定', 473_227_391, 596_942_311, 5],
    ]),
    table('https://www.meti.go.jp/main/yosangaisan/fy2027/pdf/enegen_o.pdf', [
      ['原子力損害賠償支援勘定', 11_967_206_114, 11_763_079_310, 5],
    ]),
    table('https://www.meti.go.jp/main/yosangaisan/fy2027/pdf/enesen_o.pdf', [
      ['先端半導体・人工知能関連技術勘定', 1_239_004_417, 527_200_396, 5],
    ]),
  ]),
  account('labor', '労働保険', '勘定', [
    table('https://www.mhlw.go.jp/wp/yosan/yosan/27syokan/dl/05-2b-01.pdf', [
      ['労災勘定', 1_122_144_571, 1_141_690_589, 5],
      ['雇用勘定', 2_287_590_081, 2_308_022_292, 6],
      ['徴収勘定', 4_224_165_321, 4_393_489_579, 7],
    ]),
  ]),
  account('pension', '年金', '勘定', [
    table('https://www.mhlw.go.jp/wp/yosan/yosan/27syokan/dl/05-3b-01.pdf', [
      ['基礎年金勘定', 28_980_031_698, 30_578_662_816, 5],
      ['国民年金勘定', 4_238_936_181, 4_150_512_187, 5],
      ['厚生年金勘定', 53_781_662_807, 54_000_089_239, 5],
      ['健康勘定', 14_640_093_254, 14_245_050_256, 6],
      ['業務勘定', 1_285_836_031, 1_436_344_854, 6],
    ]),
  ]),
  account('child', '子ども・子育て支援', '勘定', [
    table('https://www.mhlw.go.jp/wp/yosan/yosan/27syokan/dl/05-4b-01.pdf', [
      ['子ども・子育て支援勘定', 4_796_876_921, 4_847_288_128, 5],
      ['育児休業等給付勘定', 1_104_257_967, 1_136_233_159, 6],
    ]),
  ]),
  account('food', '食料安定供給', '勘定', [
    table('https://www.maff.go.jp/j/budget/attach/pdf/r9yokyusho-5.pdf', [
      ['農業経営安定勘定', 239_451_358, 249_744_752, 5],
      ['食糧管理勘定', 905_209_426, 1_054_525_643, 5],
      ['農業再保険勘定', 93_361_649, 98_279_005, 5],
      ['漁船再保険勘定', 6_681_619, 6_444_978, 6],
      ['漁業共済保険勘定', 12_188_667, 12_325_921, 6],
      ['業務勘定', 31_040_437, 10_724_695, 6],
      ['国営土地改良事業勘定', 6_271_017, 3_777_324, 6],
    ]),
  ]),
  account('forest', '国有林野事業債務管理', '項', [
    table('https://www.maff.go.jp/j/budget/attach/pdf/r9yokyusho-7.pdf', [
      ['国債整理基金特別会計へ繰入', 330_539_496, 327_224_126, 5],
    ]),
  ]),
  account('patent', '特許', '項', [
    table('https://www.meti.go.jp/main/yosangaisan/fy2027/pdf/tokkyo_o.pdf', [
      ['独立行政法人工業所有権情報・研修館運営費', 12_230_544, 13_199_956, 5],
      ['事務取扱費', 146_621_369, 157_016_991, 5],
      ['施設整備費', 1_680_623, 2_260_627, 5],
      ['予備費', 100_000, 100_000, 5],
    ]),
  ]),
  account('vehicle', '自動車安全', '勘定', [
    table('https://www.mlit.go.jp/page/content/002021873.pdf', [
      ['自動車事故対策勘定', 23_854_986, 36_023_611, 5],
      ['自動車検査登録勘定', 44_581_554, 56_080_260, 5],
      ['空港整備勘定', 423_591_419, 453_214_882, 6],
    ]),
  ]),
  account('recovery', '東日本大震災復興', '所管', [
    table('https://www.reconstruction.go.jp/files/user/topics/cat-55/cat-57/cat-58/2026_fukkochougaisansaisyutsu.pdf', [
      ['総務省', 45_595_444, 0, 7],
      ['財務省', 138_530_191, 160_166_419, 7],
      ['復興庁', 449_242_734, 549_627_862, 7],
    ]),
  ]),
].sort((a, b) => b.total - a.total);

export const SPECIAL_GROSS = totals(SPECIAL_ACCOUNTS);
/** 一覧は億円に四捨五入。1億円未満の項をゼロに見せない。 */
export function specialAmount(yen: number) {
  if (yen === 0) return '0円';
  if (Math.abs(yen) < 100_000_000) return (yen / 10_000).toLocaleString('ja-JP') + '万円';
  return requestAmount(Math.sign(yen) * Math.round(Math.abs(yen) / 100_000_000) * 100_000_000);
}
