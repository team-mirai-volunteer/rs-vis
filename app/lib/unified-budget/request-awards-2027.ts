/**
 * 調達ポータルの2026年度落札実績（12/21全件、12/22・23差分）と公告を調達案件番号別に照合。
 * 件名の年度だけで決めず、予算条件か履行期間を確認した案件だけを収録した。
 * 照合には官公需情報ポータルサイトの検索APIを使用。原表の価格・決定日・法人番号を保持する。
 */
import type { RequestAward } from '@/types/unified-budget';

const full = 'https://api.p-portal.go.jp/pps-web-biz/UAB03/OAB0301?fileversion=v001&filename=successful_bid_record_info_all_2026.zip';
const diff22 = 'https://api.p-portal.go.jp/pps-web-biz/UAB03/OAB0301?fileversion=v001&filename=successful_bid_record_info_diff_20261222.zip';
const diff23 = 'https://api.p-portal.go.jp/pps-web-biz/UAB03/OAB0301?fileversion=v001&filename=successful_bid_record_info_diff_20261223.zip';

export const REQUEST_AWARDS_2027: { reviewedOn: string; records: RequestAward[] } = {
  reviewedOn: '2026-12-23',
  records: [
    {
      caseNo: '0000000000000620961', date: '2026-10-19', ministry: '国土交通省',
      title: '令和９年度 阿蘇砂防事務所庁舎で使用する電気',
      vendor: 'ゼロワットパワー株式会社', corporateNumber: '1040001089656',
      yen: 1861648, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '納入 2027-04-01 ～ 2028-03-31', recordUrl: full,
        note: '九州地方整備局の個別公告で供給施設と開札日が一致。電気の納入期間は年度を通した1年。',
        source: { label: '九州地方整備局の公告', url: 'https://www.qsr.mlit.go.jp/content/000003039.pdf' },
      },
    },
    {
      caseNo: '0000000000000628157', date: '2026-11-16', ministry: '厚生労働省',
      title: '令和９年度岐阜労働局管内４庁舎で使用する低圧電力の供給契約（単価契約）',
      vendor: '岐阜電力株式会社', corporateNumber: '9200001033292',
      yen: 4438847, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'budget', period: '2027年4月の計量日 ～ 2028年4月の計量日前日', recordUrl: full, unitContract: true,
        note: '岐阜労働局の入札説明書12ページに、2027年度予算の不成立時は契約を繰り下げると明記。低圧4庁舎分。終期は計量日に連動。',
        source: { label: '岐阜労働局の公告', url: 'https://www.kkj.go.jp/d/?A=Z2lmdS9naWZ1X3JvdWRvdWt5b2t1LzIwMjYvMjAyNjEwMjFfMDA1NjUucGRmCg%3D%3D&L=ja' },
      },
    },
    {
      caseNo: '0000000000000609677', date: '2026-11-17', ministry: '厚生労働省',
      title: '令和９年度　長崎労働局管下９施設で使用する電気の供給（単価契約）',
      vendor: 'エフビットコミュニケーションズ株式会社', corporateNumber: '9130001010448',
      yen: 17530259, method: '一般競争入札・総合評価',
      fiscalEvidence: {
        kind: 'period', period: '供給 2027-04-01 ～ 2028-03-31', recordUrl: full, unitContract: true,
        note: '長崎労働局の供給条件を確認。政府予算案の成立に関する記載には予算の年度指定がない。',
        source: { label: '長崎労働局の公告', url: 'https://www.kkj.go.jp/d/?A=bmFnYXNha2kvbmFnYXNha2lfcm91ZG91a3lva3UvMjAyNi8yMDI2MDkxNF8wMDM3NS5wZGYK&L=ja' },
      },
    },
    {
      caseNo: '0000000000000626513', date: '2026-11-25', ministry: '国土交通省',
      title: '令和９年度九州技術事務所庁舎で使用する電気',
      vendor: 'ゼロワットパワー株式会社', corporateNumber: '1040001089656',
      yen: 6508075, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '納入 2027-04-01 ～ 2028-03-31', recordUrl: full,
        note: '九州地方整備局の個別公告で供給施設と開札日が一致。電気の納入期間は年度を通した1年。',
        source: { label: '九州地方整備局の公告', url: 'https://www.qsr.mlit.go.jp/content/000003318.pdf' },
      },
    },
    {
      caseNo: '0000000000000631480', date: '2026-11-27', ministry: '厚生労働省',
      title: '令和９年度福島労働局電力需給契約（低圧）',
      vendor: 'シントウエナジー株式会社', corporateNumber: '9370001047251',
      yen: 10716059, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '供給 2027-04-01 ～ 2028-03-31', recordUrl: full,
        note: '電力の供給期間は2027年度内。国の予算成立に関する規定には年度指定がない。',
        source: { label: '調達ポータルの公告（官公需掲載）', url: 'https://www.kkj.go.jp/d/?A=c2VhcmNoL3BfcG9ydGFsLzIwMjYvMTEvMjAyNjExMDZfODE1NjQuaHRtbAo%3D&L=ja' },
      },
    },
    {
      caseNo: '0000000000000623933', date: '2026-11-30', ministry: '国土交通省',
      title: '令和９年度　巨勢川排水機場外２箇所で使用する電気（佐賀河川事務所）',
      vendor: 'ゼロワットパワー株式会社', corporateNumber: '1040001089656',
      yen: 30005604, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '納入 2027-04-01 ～ 2028-03-31', recordUrl: full,
        note: '九州地方整備局の個別公告で供給施設と開札日が一致。電気の納入期間は年度を通した1年。',
        source: { label: '九州地方整備局の公告', url: 'https://www.qsr.mlit.go.jp/content/000003232.pdf' },
      },
    },
    {
      caseNo: '0000000000000627616', date: '2026-11-30', ministry: '国土交通省',
      title: '令和９年度　緑川ダム管理所庁舎外１件で使用する電気',
      vendor: 'ゼロワットパワー株式会社', corporateNumber: '1040001089656',
      yen: 12772373, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '納入 2027-04-01 ～ 2028-03-31', recordUrl: full,
        note: '九州地方整備局の個別公告で供給施設と開札日が一致。電気の納入期間は年度を通した1年。',
        source: { label: '九州地方整備局の公告', url: 'https://www.qsr.mlit.go.jp/content/000003351.pdf' },
      },
    },
    {
      caseNo: '0000000000000628055', date: '2026-12-01', ministry: '国土交通省',
      title: '令和９年度鶴田ダム管理所庁舎で使用する電気',
      vendor: 'ゼロワットパワー株式会社', corporateNumber: '1040001089656',
      yen: 7756135, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '納入 2027-04-01 ～ 2028-03-31', recordUrl: full,
        note: '九州地方整備局の個別公告で供給施設と開札日が一致。電気の納入期間は年度を通した1年。',
        source: { label: '九州地方整備局の公告', url: 'https://www.qsr.mlit.go.jp/content/000003391.pdf' },
      },
    },
    {
      caseNo: '0000000000000632151', date: '2026-12-04', ministry: '厚生労働省',
      title: '令和９年度労働保険料等に係る申告書の印書等業務(北海道ブロック)',
      vendor: '株式会社日比谷コンピュータシステム', corporateNumber: '5010601050033',
      yen: 4250400, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '履行 2027-04-01（予定）～ 2027-09-30', recordUrl: full,
        note: '履行は4月開始予定。国の予算成立に関する条項に年度の明記はない。',
        source: { label: '調達ポータルの公告（官公需掲載）', url: 'https://www.kkj.go.jp/d/?A=c2VhcmNoL3BfcG9ydGFsLzIwMjYvMTEvMjAyNjExMTBfODE3MjIuaHRtbAo%3D&L=ja' },
      },
    },
    {
      caseNo: '0000000000000632088', date: '2026-12-09', ministry: '厚生労働省',
      title: '令和９年度労働保険の年度更新申告書の封入・封緘・発送等業務（北海道ブロック）',
      vendor: '株式会社グロップ', corporateNumber: '6260001002220',
      yen: 2459380, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '履行 2027-04-01（予定）～ 2027-06-04', recordUrl: full,
        note: '各ブロックの公告で個別に期間を確認。国の予算成立に関する規定には年度指定がない。',
        source: { label: '調達ポータルの公告（官公需掲載）', url: 'https://www.kkj.go.jp/d/?A=c2VhcmNoL3BfcG9ydGFsLzIwMjYvMTEvMjAyNjExMTBfODE3MTQuaHRtbAo%3D&L=ja' },
      },
    },
    {
      caseNo: '0000000000000632091', date: '2026-12-09', ministry: '厚生労働省',
      title: '令和９年度労働保険の年度更新申告書の封入・封緘・発送等業務（東北ブロック）',
      vendor: '株式会社グロップ', corporateNumber: '6260001002220',
      yen: 4705295, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '履行 2027-04-01（予定）～ 2027-06-04', recordUrl: full,
        note: '各ブロックの公告で個別に期間を確認。国の予算成立に関する規定には年度指定がない。',
        source: { label: '調達ポータルの公告（官公需掲載）', url: 'https://www.kkj.go.jp/d/?A=c2VhcmNoL3BfcG9ydGFsLzIwMjYvMTEvMjAyNjExMTBfODE3MTUuaHRtbAo%3D&L=ja' },
      },
    },
    {
      caseNo: '0000000000000632094', date: '2026-12-09', ministry: '厚生労働省',
      title: '令和９年度労働保険の年度更新申告書の封入・封緘・発送等業務（関東・東京ブロック）',
      vendor: '株式会社グロップ', corporateNumber: '6260001002220',
      yen: 16519656, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '履行 2027-04-01（予定）～ 2027-06-04', recordUrl: full,
        note: '各ブロックの公告で個別に期間を確認。国の予算成立に関する規定には年度指定がない。',
        source: { label: '調達ポータルの公告（官公需掲載）', url: 'https://www.kkj.go.jp/d/?A=c2VhcmNoL3BfcG9ydGFsLzIwMjYvMTEvMjAyNjExMTBfODE3MTYuaHRtbAo%3D&L=ja' },
      },
    },
    {
      caseNo: '0000000000000632097', date: '2026-12-09', ministry: '厚生労働省',
      title: '令和９年度労働保険の年度更新申告書の封入・封緘・発送等業務（中部ブロック）',
      vendor: '株式会社グロップ', corporateNumber: '6260001002220',
      yen: 6877080, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '履行 2027-04-01（予定）～ 2027-06-04', recordUrl: full,
        note: '各ブロックの公告で個別に期間を確認。国の予算成立に関する規定には年度指定がない。',
        source: { label: '調達ポータルの公告（官公需掲載）', url: 'https://www.kkj.go.jp/d/?A=c2VhcmNoL3BfcG9ydGFsLzIwMjYvMTEvMjAyNjExMTBfODE3MTcuaHRtbAo%3D&L=ja' },
      },
    },
    {
      caseNo: '0000000000000632100', date: '2026-12-09', ministry: '厚生労働省',
      title: '令和９年度労働保険の年度更新申告書の封入・封緘・発送等業務（近畿ブロック）',
      vendor: '株式会社グロップジョイ', corporateNumber: '5260001007823',
      yen: 11300000, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '履行 2027-04-01（予定）～ 2027-06-04', recordUrl: full,
        note: '各ブロックの公告で個別に期間を確認。国の予算成立に関する規定には年度指定がない。',
        source: { label: '調達ポータルの公告（官公需掲載）', url: 'https://www.kkj.go.jp/d/?A=c2VhcmNoL3BfcG9ydGFsLzIwMjYvMTEvMjAyNjExMTBfODE3MTguaHRtbAo%3D&L=ja' },
      },
    },
    {
      caseNo: '0000000000000632103', date: '2026-12-09', ministry: '厚生労働省',
      title: '令和９年度労働保険の年度更新申告書の封入・封緘・発送等業務（中国・四国ブロック）',
      vendor: '株式会社グロップ', corporateNumber: '6260001002220',
      yen: 5844498, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '履行 2027-04-01（予定）～ 2027-06-04', recordUrl: full,
        note: '各ブロックの公告で個別に期間を確認。国の予算成立に関する規定には年度指定がない。',
        source: { label: '調達ポータルの公告（官公需掲載）', url: 'https://www.kkj.go.jp/d/?A=c2VhcmNoL3BfcG9ydGFsLzIwMjYvMTEvMjAyNjExMTBfODE3MTkuaHRtbAo%3D&L=ja' },
      },
    },
    {
      caseNo: '0000000000000632107', date: '2026-12-09', ministry: '厚生労働省',
      title: '令和９年度労働保険の年度更新申告書の封入・封緘・発送等業務（九州・沖縄ブロック）',
      vendor: '株式会社グロップ', corporateNumber: '6260001002220',
      yen: 6310896, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '履行 2027-04-01（予定）～ 2027-06-04', recordUrl: full,
        note: '各ブロックの公告で個別に期間を確認。国の予算成立に関する規定には年度指定がない。',
        source: { label: '調達ポータルの公告（官公需掲載）', url: 'https://www.kkj.go.jp/d/?A=c2VhcmNoL3BfcG9ydGFsLzIwMjYvMTEvMjAyNjExMTBfODE3MjAuaHRtbAo%3D&L=ja' },
      },
    },
    {
      caseNo: '0000000000000632272', date: '2026-12-09', ministry: '厚生労働省',
      title: '令和９年度栃木労働局管下４施設で使用する電力供給契約（高圧電力）',
      vendor: 'ゼロワットパワー株式会社', corporateNumber: '1040001089656',
      yen: 5133612, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '供給 2027-04-01 ～ 2028-03-31', recordUrl: full,
        note: '同じ番号の調達ポータル公告は2026年度表記。栃木労働局の高圧4施設の公告で落札件名・開札日と2027年度の期間を確認。',
        source: { label: '栃木労働局の公告', url: 'https://www.kkj.go.jp/d/?A=dG9jaGlnaS90b2NoaWdpX3JvdWRvdWt5b2t1LzIwMjYvMjAyNjExMTBfMDA0NDkucGRmCg%3D%3D&L=ja' },
      },
    },
    {
      caseNo: '0000000000000625496', date: '2026-12-11', ministry: '国土交通省',
      title: '令和９年度筑後川河川事務所庁舎外５箇所で使用する電気',
      vendor: 'サミットエナジー株式会社', corporateNumber: '1010001087737',
      yen: 27084160, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '納入 2027-04-01 ～ 2028-03-31', recordUrl: full,
        note: '九州地方整備局の個別公告で供給施設と開札日が一致。電気の納入期間は年度を通した1年。',
        source: { label: '九州地方整備局の公告', url: 'https://www.qsr.mlit.go.jp/content/000003319.pdf' },
      },
    },
    {
      caseNo: '0000000000000632370', date: '2026-12-11', ministry: '厚生労働省',
      title: '令和９年度消防設備保守点検業務委託一式',
      vendor: '株式会社グッドウェーブ', corporateNumber: '2290001057835',
      yen: 1800000, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '契約 2027-04-01 ～ 2028-03-31', recordUrl: full,
        note: '国立療養所沖縄愛楽園の設備別公告と開札日時を照合。契約期間は2027年度内。',
        source: { label: '沖縄愛楽園の公告', url: 'https://www.mhlw.go.jp/seisakunitsuite/bunya/kenkou_iryou/iryou/hansen/airakuen/site/r8_cyotatsu/1113_kokoku_2.pdf' },
      },
    },
    {
      caseNo: '0000000000000632392', date: '2026-12-11', ministry: '厚生労働省',
      title: '令和９年度受変電設備及び非常用発電設備保安管理業務委託一式',
      vendor: '株式会社拓電工', corporateNumber: '5360001018488',
      yen: 1600000, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '契約 2027-04-01 ～ 2028-03-31', recordUrl: full,
        note: '国立療養所沖縄愛楽園の設備別公告と開札日時を照合。契約期間は2027年度内。',
        source: { label: '沖縄愛楽園の公告', url: 'https://www.mhlw.go.jp/seisakunitsuite/bunya/kenkou_iryou/iryou/hansen/airakuen/site/r8_cyotatsu/1113_kokoku_1.pdf' },
      },
    },
    {
      caseNo: '0000000000000632414', date: '2026-12-11', ministry: '厚生労働省',
      title: '令和９年度大分公共職業安定所外３安定所及び佐伯労働総合庁舎で使用する電気一式',
      vendor: '株式会社ワット', corporateNumber: '1340001008924',
      yen: 12532337, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '契約案 2027-04-01 ～ 2028-03-31', recordUrl: full,
        note: '大分労働局の契約書案第3条に同一件名の供給期間を確認。最終契約書・予算条件は未確認。',
        source: { label: '大分労働局の契約書案', url: 'https://jsite.mhlw.go.jp/oita-roudoukyoku/content/contents/002901092.pdf' },
      },
    },
    {
      caseNo: '0000000000000633327', date: '2026-12-15', ministry: '厚生労働省',
      title: '令和９年度　長崎労働局一般定期健康診断及び情報機器作業健康診断業務委託契約(単価契約)',
      vendor: '一般財団法人医療情報健康財団', corporateNumber: '9290005013340',
      yen: 9504330, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '公告 2027-04-01 ～ 2028-03-31', recordUrl: full, unitContract: true,
        note: '長崎労働局の公告で期間を照合。仕様書では契約締結日から2028年3月末までとし、健診は2027年8月末までの終了に努める。',
        source: { label: '長崎労働局の公告', url: 'https://www.kkj.go.jp/d/?A=bmFnYXNha2kvbmFnYXNha2lfcm91ZG91a3lva3UvMjAyNi8yMDI2MTEzMF8wMDM4My5wZGYK&L=ja' },
      },
    },
    {
      caseNo: '0000000000000627966', date: '2026-12-16', ministry: '法務省',
      title: '令和９年度ＰＰＣ用紙購入',
      vendor: 'アスクル株式会社', corporateNumber: '5010601030357',
      yen: 30582012, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '納入 2027-04-01 ～ 2028-03-31', recordUrl: full,
        note: '調達ポータル公告の用紙の納入期間が2027年度と一致。',
        source: { label: '調達ポータルの公告（官公需掲載）', url: 'https://www.kkj.go.jp/d/?A=c2VhcmNoL3BfcG9ydGFsLzIwMjYvMTAvMjAyNjEwMjFfODA2NTQuaHRtbAo%3D&L=ja' },
      },
    },
    {
      caseNo: '0000000000000636695', date: '2026-12-16', ministry: '防衛省',
      title: '2027年度防衛省専門職員採用試験１次試験（試験地「東京都」）の会場提供',
      vendor: '株式会社ＴＫＰ', corporateNumber: '7010001105955',
      yen: 2405180, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'budget', period: '契約締結日 ～ 2027-04-25（第1次試験日）', recordUrl: full,
        note: '防衛省公告は2027年度本予算の成立と予算示達を落札・契約条件に指定。公告の「専門職」と落札の「専門職員」は試験地・開札日・試験日でも照合。',
        source: { label: '防衛省の公告', url: 'https://www.mod.go.jp/j/budget/chotatsu/naikyoku/nyuusatu/2026/1106a.pdf' },
      },
    },
    {
      caseNo: '0000000000000626273', date: '2026-12-17', ministry: '最高裁判所',
      title: '名古屋地方・家庭裁判所一宮支部外１０庁舎及び１宿舎の空調設備保守点検等業務（令和９年度）',
      vendor: '昭和建物管理株式会社', corporateNumber: '6180001037010',
      yen: 29800000, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'archive', period: '履行 2027-04-01 ～ 2028-03-31', recordUrl: full,
        note: '調達ポータルの検索時の掲載内容で番号・件名と履行期間を確認。公開終了後のため、再閲覧できる公告本文は未確保。',
        source: { label: '落札記録の転載', url: 'https://kansokujo.jp/next/history/result/1167324' },
      },
    },
    {
      caseNo: '0000000000000633993', date: '2026-12-17', ministry: '厚生労働省',
      title: '令和９年度宇都宮第２地方合同庁舎における常駐警備員による警備業務',
      vendor: 'キョウワセキュリオン株式会社', corporateNumber: '7380001000401',
      yen: 10776000, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '警備 2027-04-01 ～ 2028-03-31', recordUrl: full,
        note: '栃木労働局の常駐警備の公告を照合。国の予算成立に関する規定には年度指定がない。',
        source: { label: '栃木労働局の公告', url: 'https://www.kkj.go.jp/d/?A=dG9jaGlnaS90b2NoaWdpX3JvdWRvdWt5b2t1LzIwMjYvMjAyNjExMThfMDA0NjQucGRmCg%3D%3D&L=ja' },
      },
    },
    {
      caseNo: '0000000000000631078', date: '2026-12-18', ministry: '検察庁',
      title: '令和９年度静岡地方検察庁別館及び島田区検察庁における電力需給契約（低圧）',
      vendor: '岐阜電力株式会社', corporateNumber: '9200001033292',
      yen: 1233729, method: '随意契約方式・オープンカウンタ',
      fiscalEvidence: {
        kind: 'archive', period: '契約 2027-04-01 ～ 2028-03-31', recordUrl: full,
        note: 'ポータルの検索時の掲載内容と公開転載で、同じ番号と契約期間を確認。原本は現在の公開ページで再確認できず。',
        source: { label: '静岡地方検察庁公告の公開転載', url: 'https://govbase.jp/bid/879246' },
      },
    },
    {
      caseNo: '0000000000000632190', date: '2026-12-18', ministry: '法務省',
      title: '令和９年度佐賀合同庁舎ほか３庁舎で使用する電力需給契約',
      vendor: 'ゼロワットパワー株式会社', corporateNumber: '1040001089656',
      yen: 9824794, method: '一般競争入札・総合評価',
      fiscalEvidence: {
        kind: 'period', period: '供給 2027-04-01 ～ 2028-03-31', recordUrl: full,
        note: '佐賀合同庁舎ほか3庁舎への電力供給期間を公告で確認。',
        source: { label: '調達ポータルの公告（官公需掲載）', url: 'https://www.kkj.go.jp/d/?A=c2VhcmNoL3BfcG9ydGFsLzIwMjYvMTEvMjAyNjExMTJfODE5MDIuaHRtbAo%3D&L=ja' },
      },
    },
    {
      caseNo: '0000000000000635432', date: '2026-12-18', ministry: '厚生労働省',
      title: '令和９年度佐賀労働局管下5施設で使用する電気の供給（単価契約）',
      vendor: 'ゼロワットパワー株式会社', corporateNumber: '1040001089656',
      yen: 13090393, method: '一般競争入札・総合評価',
      fiscalEvidence: {
        kind: 'budget', period: '契約 2027-04-01 ～ 2028-03-31', recordUrl: full, unitContract: true,
        note: '佐賀労働局の入札説明書10ページは2027年度予算が不成立の場合に契約日を繰り下げる規定を明示。5施設・件名・開札日を照合。',
        source: { label: '佐賀労働局の公告', url: 'https://www.kkj.go.jp/d/?A=c2FnYS9zYWdhX3JvdWRvdWt5b2t1LzIwMjYvMjAyNjExMTZfMDAyMjgucGRmCg%3D%3D&L=ja' },
      },
    },
    {
      caseNo: '0000000000000634817', date: '2026-12-21', ministry: '総務省',
      title: '令和９年度四国総合通信局庁舎で使用する電気の調達',
      vendor: '株式会社イーセル', corporateNumber: '4040001073062',
      yen: 6063067, method: '一般競争入札・総合評価',
      fiscalEvidence: {
        kind: 'budget', period: '契約 2027-04-01 ～ 2028-03-31', recordUrl: diff22,
        note: '四国総合通信局は2027年度本予算の成立と予算示達を条件とする。庁舎・件名・開札日を照合。',
        source: { label: '四国総合通信局の公告', url: 'https://www.soumu.go.jp/main_content/001102453.pdf' },
      },
    },
    {
      caseNo: '0000000000000633402', date: '2026-12-22', ministry: '厚生労働省',
      title: '令和９年度長崎労働局における業務用紙の配送及び各種運送業務委託契約（単価契約）',
      vendor: '佐川急便株式会社', corporateNumber: '8130001000053',
      yen: 2235925, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '委託 2027-04-01（予定） ～ 2028-03-31', recordUrl: diff23, unitContract: true,
        note: '長崎労働局の業務用紙配送。開始は予定。政府予算案の成立に関する規定には年度指定がない。',
        source: { label: '長崎労働局の公告', url: 'https://www.kkj.go.jp/d/?A=bmFnYXNha2kvbmFnYXNha2lfcm91ZG91a3lva3UvMjAyNi8yMDI2MTIwMV8wMDM4NC5wZGYK&L=ja' },
      },
    },
    {
      caseNo: '0000000000000633808', date: '2026-12-22', ministry: '法務省',
      title: '令和９年度リサイクルＰＰＣ用紙供給契約（単価契約）A３',
      vendor: '株式会社近藤商会', corporateNumber: '2440001000639',
      yen: 2300, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '履行 2027-04-01 ～ 2028-03-31', recordUrl: diff23, unitContract: true,
        note: '北海道矯正管区のA3用紙。番号の一致する公告の履行期間を確認。',
        source: { label: '調達ポータルの公告（官公需掲載）', url: 'https://www.kkj.go.jp/d/?A=c2VhcmNoL3BfcG9ydGFsLzIwMjYvMTEvMjAyNjExMjRfODI2NTEuaHRtbAo%3D&L=ja' },
      },
    },
    {
      caseNo: '0000000000000633835', date: '2026-12-22', ministry: '法務省',
      title: '令和９年度リサイクルＰＰＣ用紙供給契約（単価契約）A4',
      vendor: '株式会社近藤商会', corporateNumber: '2440001000639',
      yen: 1900, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'archive', period: '履行 2027-04-01 ～ 2028-03-31', recordUrl: diff23, unitContract: true,
        note: 'A4用紙の落札番号633835に合うポータルの掲載記録と公開転載で履行期間を照合。別番号633827とは区別。',
        source: { label: 'A4の公告の公開転載', url: 'https://www2.njss.info/offers/view/34305958' },
      },
    },
    {
      caseNo: '0000000000000635735', date: '2026-12-22', ministry: '厚生労働省',
      title: '令和９年度宇都宮第２地方合同庁舎の清掃業務',
      vendor: '新ビルメン協同組合', corporateNumber: '8030005022335',
      yen: 5496000, method: '一般競争入札・最低価格',
      fiscalEvidence: {
        kind: 'period', period: '清掃 2027-04-01 ～ 2028-03-31', recordUrl: diff23,
        note: '栃木労働局の清掃業務。国の予算成立に関する規定に予算年度の明記はない。',
        source: { label: '栃木労働局の公告', url: 'https://www.kkj.go.jp/d/?A=dG9jaGlnaS90b2NoaWdpX3JvdWRvdWt5b2t1LzIwMjYvMjAyNjExMjdfMDA0NzMucGRmCg%3D%3D&L=ja' },
      },
    },
  ],
};
