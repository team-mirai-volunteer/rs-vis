/**
 * node --import tsx tools/audit-scored-findings.ts [--check]
 * 保留された所見のうち、費用対内容の素点が残る行を原票から独立に点検する。
 * 書き出すのは監査記録だけ。評価ファイルには書き込まない。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { loadQualityScores, type QualityScoreItem } from '../app/lib/api/quality-scores-loader';
import { reportedAmounts } from '../app/lib/quality-amounts';
import { loadPolicyEvaluations } from '../app/lib/api/policy-evaluations-loader';
import { priorBudgetHistory } from '../app/lib/api/prior-budget-history';
import { buildPolicyEvaluations } from '../app/lib/policy-evaluation';
import { parseOptionalAmount, readShiftJISCSV } from '../scripts/csv-reader';
import { SUPPORTED_YEARS, type SupportedYear } from '../types/rs-year';

type RawScore = QualityScoreItem & { budgetProportionality: number | null };
type Total = { record: number; budget: number | null; execution: number; carryover: number | null };
const reportFile = 'docs/tasks/20261215_0936_費用対内容の所見の原票監査.md';

function sourceTotals(sheet: SupportedYear, targets: Set<string>) {
  const totals = new Map<string, Total>();
  const rows = readShiftJISCSV('data/year_' + sheet + '/2-1_RS_' + sheet + '_予算・執行_サマリ.csv');
  rows.forEach((row, index) => {
    const pid = row['予算事業ID'];
    if (!targets.has(pid) || row['予算年度'] !== String(Number(sheet) - 1)) return;
    const budget = parseOptionalAmount(row['計(歳出予算現額合計)']);
    const execution = parseOptionalAmount(row['執行額(合計)']);
    if (execution === null && budget === null) return; // 会計別の内訳を合計に足さない。
    if (execution === null || totals.has(pid)) throw Error('要原票確認 2-1 ' + sheet + '/' + pid);
    const carryover = parseOptionalAmount(row['翌年度への繰越し(合計)']);
    totals.set(pid, { record: index + 2, budget, execution, carryover });
  });
  return totals;
}

function recipientTotals(sheet: SupportedYear, targets: Set<string>) {
  const sums = new Map<string, { gross?: number; origin?: number; transfer?: number; indirect?: number }>();
  const roots = new Set<string>();
  const transferRoots = new Set<string>();
  for (const row of readShiftJISCSV('data/year_' + sheet + '/5-2_RS_' + sheet + '_支出先_支出ブロックのつながり.csv')) {
    const pid = row['予算事業ID'];
    if (!targets.has(pid)) continue;
    const block = row['支出先の支出先ブロック'];
    if (block && row['担当組織からの支出'].toUpperCase() === 'TRUE') {
      if (row['支出元の支出先ブロック']) throw Error('支出の起点を要確認 ' + sheet + '/' + pid);
      const key = pid + '/' + block;
      roots.add(key);
      if (/移し?替/.test(row['資金の流れの補足情報'])) transferRoots.add(key);
    }
    const indirect = parseOptionalAmount(row['国自らが支出する間接経費の金額']);
    if (indirect !== null) sums.set(pid, { indirect: (sums.get(pid)?.indirect ?? 0) + indirect });
  }
  for (const row of readShiftJISCSV('data/year_' + sheet + '/5-1_RS_' + sheet + '_支出先_支出情報.csv')) {
    const pid = row['予算事業ID'];
    if (!targets.has(pid)) continue;
    const amount = parseOptionalAmount(row['支出先の合計支出額']);
    const sumsForPid = sums.get(pid) ?? {};
    if (amount !== null) sumsForPid.gross = (sumsForPid.gross ?? 0) + amount;
    const key = pid + '/' + row['支出先ブロック番号'];
    if (roots.has(key)) {
      if (amount !== null) sumsForPid.origin = (sumsForPid.origin ?? 0) + amount;
      // 5-2でブロック全体に移替えと書かれたら支出先合計を使う。
      // 5-1にだけ記載のあるときは該当明細の金額を使い、同じ支出を二度数えない。
      let transfer: number | null = null;
      if (transferRoots.has(key)) transfer = amount;
      else if (/移し?替/.test(row['契約概要'] + ' ' + row['具体的な契約方式等'])) {
        transfer = parseOptionalAmount(row['金額']);
        if (transfer === null) throw Error('移替額を要確認 ' + sheet + '/' + pid);
      }
      if (transfer !== null) sumsForPid.transfer = (sumsForPid.transfer ?? 0) + transfer;
    }
    sums.set(pid, sumsForPid);
  }
  return sums;
}

// 保留条件の関数を再利用せず、旧所見が主張する額を引用単位とともに取り出す。
// 新しい言い回し・矛盾のない行は自動分類しない。
function checkClaim(text: string, execution: number, gross?: number) {
  const note = text.normalize('NFKC').replace(/\s/g, '');
  const cited = /^執行(?:ベース|約)?(\d+)(?:\.(\d+))?億円/.exec(note);
  if (cited) {
    const fraction = cited[2] ?? '';
    const scale = 10 ** (8 - fraction.length);
    const yen = Number(cited[1] + fraction) * scale;
    if (Math.abs(yen - execution) > scale / 2) {
      const nearGross = gross !== undefined && Math.abs(yen - gross) <= scale / 2;
      return { issue: '引用額相違', nearGross };
    }
  } else if (execution > 0 && /執行(?:額|ベース)?が?(?:ともに?)?0(?:円|で|だが|、|$)/.test(note)) {
    return { issue: '執行ありを0円', nearGross: false };
  } else if (/執行額?[がの]?(?:未提示|不明|提示なし|提示されていない)/.test(note)) {
    return { issue: execution === 0 ? '0円を不明' : '執行ありを不明', nearGross: false };
  }
  throw Error('手作業で要確認 ' + text);
}

// 評価一覧と同じ母集団・前年度情報を使い、対象の費用対内容だけを未評価にする。
// 他の事業への波及も検出する。点数の正解を推定するための再採点ではない。
function sensitivity(sheet: SupportedYear, targets: Set<string>) {
  const actual = loadPolicyEvaluations(sheet);
  const { priorExecutionRates, priorUnusedRatios, priorAmountRevisions } = priorBudgetHistory(sheet);
  const inputs = loadQualityScores(sheet).items.map(item => ({
    ...item,
    execAmount: item.execAmount ?? 0,
    priorExecutionRate: priorExecutionRates[item.pid] ?? null,
    priorUnusedRatio: priorUnusedRatios[item.pid] ?? null,
    priorAmountRevision: priorAmountRevisions[item.pid],
    budgetProportionality: targets.has(item.pid) ? null : item.budgetProportionality,
  }));
  const changes = new Map<string, {
    score: string; recommendation: string; action: string;
    scoreChanged: boolean; recommendationChanged: boolean; actionChanged: boolean; priority: boolean;
  }>();
  const diff = (a: number | string | null, b: number | string | null) =>
    a === b ? String(a ?? '—') : `${a ?? '—'}→${b ?? '—'}`;
  for (const trial of buildPolicyEvaluations(inputs)) {
    const { pid } = trial;
    const current = actual.get(pid);
    if (!current || !!current.scoredFindingWithheld !== targets.has(pid)) throw Error('保留の判定差 ' + sheet + '/' + pid);
    const scoreChanged = current.overallScore !== trial.overallScore;
    const recommendationChanged = current.recommendation !== trial.recommendation;
    const actionChanged = current.improvementAction !== trial.improvementAction;
    if (!targets.has(pid)) {
      if (scoreChanged || recommendationChanged || actionChanged) throw Error('保留対象外にも影響 ' + sheet + '/' + pid);
      continue;
    }
    changes.set(pid, {
      scoreChanged, recommendationChanged, actionChanged,
      priority: current.recommendation === '見直し候補' && trial.recommendation === '再設計',
      score: diff(current.overallScore, trial.overallScore),
      recommendation: diff(current.recommendation, trial.recommendation),
      action: diff(current.improvementAction, trial.improvementAction),
    });
  }
  if (changes.size !== targets.size) throw Error('対象事業数の差 ' + sheet);
  return changes;
}

function audit(sheet: SupportedYear) {
  const raw: RawScore[] = JSON.parse(gunzipSync(readFileSync('public/data/project-quality-scores-' + sheet + '.json.gz')).toString());
  const withheld = loadQualityScores(sheet).items.filter(i => i.amountFindingWithheld);
  const published = new Map(withheld.map(i => [i.pid, i]));
  const scores = raw.filter(i => published.has(i.pid) && i.budgetProportionality != null);
  const targets = new Set(scores.map(i => i.pid));
  if (scores.length !== targets.size) throw Error('Duplicate PID ' + sheet);
  const impact = sensitivity(sheet, targets);
  const totals = sourceTotals(sheet, targets);
  const sums = recipientTotals(sheet, targets);
  const rows = scores.sort((a, b) => Number(a.pid) - Number(b.pid)).map(score => {
    const pid = score.pid;
    const item = published.get(pid)!;
    const original = totals.get(pid);
    const amount = reportedAmounts(item);
    const { gross, origin, transfer, indirect } = sums.get(pid) ?? {};
    if (transfer !== undefined && (origin === undefined || transfer > origin)) throw Error('移替額を要確認 ' + sheet + '/' + pid);
    if (!original || amount.budgetAmount !== original.budget || amount.execAmount !== original.execution ||
        score.spendTotal !== (gross ?? 0) || !Number.isFinite(score.budgetProportionality)) {
      throw Error('原票と配布データの差異 ' + sheet + '/' + pid);
    }
    const text = score.policyFindings?.proportionality ?? '';
    const { issue, nearGross } = checkClaim(text, original.execution, gross);
    return { ...original, sheet, impact: impact.get(pid)!, pid, issue, nearGross, gross, origin, transfer, indirect, score: score.budgetProportionality, text,
      changed: Boolean(item.amountRevision), division: /÷[^。、]*[=＝]/.test(text) };
  });
  return { fiscal: Number(sheet) - 1, withheld: withheld.length, rows };
}

// 単価式を再点検した根拠。実績と目標が異なる場合に目標の数値を拾わない。
function verifyDenominators() {
  for (const [sheet, expected] of [
    ['2024', [[1059, '116', '10'], [1063, '116', '5'], [34126, '2168', '0'], [46282, '3113', '1'], [101169, '7622', '0']]],
    ['2026', [[21886, '1425', '2.000'], [114858, '20996', '']]],
  ] as const) {
    const csv = readShiftJISCSV(`data/year_${sheet}/3-1_RS_${sheet}_効果発現経路_目標・実績.csv`);
    for (const [record, pid, value] of expected) {
      const row = csv[record - 2];
      if (row['予算事業ID'] !== pid || !row['目標年度/目標値/実績値/達成率'].endsWith('実績値') ||
          row[String(Number(sheet) - 1)] !== value) throw Error(`実績値の再確認が必要です ${sheet}/${pid}`);
    }
  }
  const purpose = readShiftJISCSV('data/year_2026/1-2_RS_2026_基本情報_事業概要等.csv')[5119 - 2];
  if (purpose['予算事業ID'] !== '21310' || !purpose['事業の目的'].normalize('NFKC').includes('全国約36万人の農業者')) {
    throw Error('事業21310の対象者数の再確認が必要です');
  }
}

// 金額・計画・繰越を再点検した5件。資料や優先対象が変わったら本文も点検する。
function verifyPriority(entries: ReturnType<typeof audit>['rows']) {
  const priority = entries.filter(r => r.impact.priority);
  const checks = [
    ['2024', '7619', 505000000, 265000, 504021000, null, '芸術祭'],
    ['2025', '1023', 113473000, 0, 0, null, 'フォーラム'],
    ['2025', '1158', 6843000, 0, 0, null, '7日間程度'],
    ['2025', '1264', 2224000, 2224000, 0, 2224000, '各加盟国には一律同額'],
    ['2025', '20901', 60341000, 0, 60341000, null, '現時点での予定'],
  ] as const;
  if (priority.length !== checks.length) throw Error('優先対象の件数が変わりました');
  for (const sheet of ['2024', '2025'] as const) {
    const profiles = readShiftJISCSV(`data/year_${sheet}/1-2_RS_${sheet}_基本情報_事業概要等.csv`);
    for (const [year, pid, budget, execution, carry, gross, phrase] of checks) {
      if (sheet !== year) continue;
      const row = priority.find(r => r.sheet === year && r.pid === pid);
      const profile = profiles.find(r => r['予算事業ID'] === pid);
      if (!row || row.budget !== budget || row.execution !== execution || row.carryover !== carry ||
          (row.gross ?? null) !== gross || !profile ||
          !(profile['事業の概要'] + profile['備考']).normalize('NFKC').includes(phrase)) {
        throw Error('優先対象の原票を再確認してください ' + year + '/' + pid);
      }
    }
  }
}

verifyDenominators();
const editions = SUPPORTED_YEARS.map(audit);
const rows = editions.flatMap(e => e.rows);
verifyPriority(rows);
const withheld = editions.reduce((sum, e) => sum + e.withheld, 0);
const yen = (n: number | null | undefined) => n == null ? '空欄' : n.toLocaleString('ja-JP');
const issues = ['執行ありを0円', '0円を不明', '執行ありを不明', '引用額相違'] as const;
const counts = (items: typeof rows) => issues.map(issue => items.filter(row => row.issue === issue).length).join(' | ');
const lines = [
  '# 費用対内容の所見と原票の照合',
  '',
  '実績3年度で所見を保留した延べ' + yen(withheld) + '件のうち、費用対内容の素点がある' + rows.length + '件を確認した。集計単位は年度と事業IDの組。残る' + yen(withheld - rows.length) + '件は今回の個別監査の対象外。',
  '',
  '| 実績年度 | 所見保留 | 素点あり | ' + issues.join(' | ') + ' |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...editions.map(e => '| ' + [e.fiscal, e.withheld, e.rows.length, counts(e.rows)].join(' | ') + ' |'),
  '| 合計 | ' + [yen(withheld), rows.length, counts(rows)].join(' | ') + ' |',
  '',
  '## 判定と対応',
  '',
  '- 全対象で、評価一覧の予算現額と執行額は当該年版のRS 2-1の合計欄と一致した。予算現額が空欄の' + rows.filter(r => r.budget === null).length + '件は空欄のまま照合した。後年版と金額や記載状態が異なるものに「版差」を付けた。',
  '- 正の執行額を0円とする所見は、少額も円単位で入力し直す。原票に明記された0円と空欄を分ける。「不明」「未提示」は採点時の入力を指した可能性もあるため、欠落した段階まで断定しない。',
  '- 引用額相違のうち' + rows.filter(r => r.nearGross).length + '件は、RS 5-1の「支出先の合計支出額」の単純合算が引用額の丸め幅に入る（表の「5-1近似」）。経由分を含み得るため、この合算値を執行額に使わない。一致だけでは原因を確定できない。',
  '- 担当組織が支出の起点となる額のうち、' + rows.filter(r => r.transfer !== undefined).length + '件で省庁間の移替えを確認した。起点の額は民間への直接支出額として使わない。移替えとその先の支出も足し合わせない。',
  '- 「単価式」は所見に割り算とその結果があるもの。次の表で数量と支出経路を追加確認した。',
  '- 保留を継続。所見の誤りから点数の変化までは判断できない。再採点や順位の変更、外部への送信は行っていない。再判定時は同じ原票と評価基準を使い、差分を確認してから公開する。',
  '',
  '## 所見保留中の点数が判定に与える影響',
  '',
  '費用対内容の点数がある' + rows.length + '件で、この指標だけを未評価にした場合を試算した。全事業で重みと順位帯を再計算した。原票を使った再採点は行っておらず、公開用の点数と推奨は変えていない。各年度の表には現在値から試算値への変化を示す。矢印のない欄は同じ値。',
  '',
  '| 実績年度 | 試算対象 | 総合点変化 | 推奨変化 | 改善アクション変化 | 見直し候補から再設計 |',
  '| --- | ---: | ---: | ---: | ---: | ---: |',
  ...[...editions, { fiscal: '合計', rows }].map(e => '| ' + [e.fiscal, e.rows.length,
    e.rows.filter(r => r.impact.scoreChanged).length, e.rows.filter(r => r.impact.recommendationChanged).length,
    e.rows.filter(r => r.impact.actionChanged).length, e.rows.filter(r => r.impact.priority).length].join(' | ') + ' |'),
  '',
  '対象外で総合点、推奨、改善アクションの変化はなかった。同点数の件数や順位は変わり得る。見直し候補の要件の一つが「費用対内容に素点がある」こと。素点を外すと、総合点が同じか下がる場合も候補から外れる。',
  '',
  '### 推奨の根拠を優先して点検した5件',
  '',
  '当該年版の2-1の合計欄、1-2の目的と備考、5-1の支出先合計欄を照合した。空欄から支出先や未実施の理由を推定しない。各事業の金額と試算結果は年度別の表に記載。',
  '',
  '| 実績年度・事業ID | 追加で確認した事実 | 再判定する際の注意点 |',
  '| --- | --- | --- |',
  '| 2023・7619 | 万博関連の文化資源活用。執行265,000円、翌年度繰越504,021,000円。5-1に支出先合計の記載なし。 | 予算現額505,000,000円から両額を引くと714,000円。全額を未執行と扱わず、当年の執行と繰越後の成果を分ける。 |',
  '| 2024・1023 | 国際女性会議の開催関連経費。執行と繰越は各0円。 | 参加者の予定規模から実績単価を出さず、開催の有無と対象経費を別途確認する。 |',
  '| 2024・1158 | ガザ教員招へい。執行と繰越は各0円。1-2の7日程度はプログラムの計画。 | 計画日数を実績に使わない。今回の試算では総合点が34点のまま推奨が変わる。 |',
  '| 2024・1264 | コロンボ計画分担金。予算現額、執行額、支出先のコロンボ計画への支出が各2,224,000円。1-2に加盟国一律の分担金と記載。 | 同じ額のブロック計・支出先計・明細を重ねない。拠出額を特定の研修だけの費用に割り当てない。 |',
  '| 2024・20901 | 郵便料金の制度調査。執行0円、60,341,000円を全額繰越。1-2の備考で資金の流れは予定と明記。 | 予定を支出実績として数えず、繰越先で調査の実施を確認する。 |',
  '',
  'この5件を先に、次いで残りの推奨変更、改善アクション変更、点差の大きい順に検証する。点数を一律に除外すると「見直し候補」の条件自体が変わる。原票との整合を確認できた所見と素点を対で更新するまで、所見を保留し、点数を算入した旨を明記する。',
  '',
  '## 単価式を含む所見の追加確認',
  '',
  '旧所見と同じ仮定を置いた試算と、原票で確認できた指標を分けた。事業全体の執行額を特定の活動の単価として公表する根拠にはならない。番号は各CSVのレコード番号。',
  '',
  '| 実績年度・事業ID | 原票で確認できたこと | 所見の扱い |',
  '| --- | --- | --- |',
  '| 2023・116 | 3-1の1059はコンサルティング実施10団体、1063は大学等への働きかけ5件。5-2の363に諸謝金113,000円。 | 14,683,000円を5で割ると2,936,600円。10で割ると1,468,300円。「支援5件」とする根拠を分けて確認する。 |',
  '| 2023・2168 | 3-1の34125、34126で目標1人、支給実績0人。執行0円。 | 目標を分母にしない。実績単価は算出不能。 |',
  '| 2023・3113 | 3-1の46282は補助1件。5-2の9998、9999は支払基金から次の支出先につながる。両段階に同額の2,380,000円。 | 支払先2者で割らない。支出の段階数と活動量を区別する。 |',
  '| 2023・7622 | 3-1の101169で新規コンテンツの作成実績は0。執行0円。 | 所見の制作2種を当年度の実績として使わない。 |',
  '| 2025・1425 | 3-1の21886で調査結果の公表2件。5-1の39360で印刷会社に519,000円、5-2の4831〜4834で間接経費1,484,000円。 | 合わせて2,003,000円。印刷の明細1件から事業全体の単価を推定しない。 |',
  '| 2025・20996 | 5-2の22425、22426で国土交通省への移替えとその先の支出は各9,845,000円。3-1の114858の実績値は空欄。 | 二段階の金額を合算しない。「1基盤」を実績件数とみなさない。 |',
  '| 2025・21310 | 5-1の193522に農林水産省への移替え605,275,000円。5-2の22662〜22667でたどった5社への支出も計605,275,000円。1-2の5119の約36万人は事業目的にある対象規模。 | 仮に36万人で割ると約1,681円／人。実利用人数を確認できないため、この値も掲載しない。 |',
  '',
  '## 読み方と再現',
  '',
  '金額は円、素点は10点満点。年度の翌年版を使い、RS 2-1の予算年度と事業IDで特定した。レコード番号は見出しを1としてCSV内の改行を含むセルを1件で数える。5-1は支出先の単純合算。担当組織起点は、5-2で担当組織からの支出と明記したブロックの5-1合計。うち移替は5-2の補足に明記されたブロックの額、または5-1の契約概要・具体的な契約方式等にだけ明記された明細の額。移替欄の「—」は該当記載なし。間接経費は5-2から別に抽出した。空欄は数値を確認できない場合。丸め幅は引用の最小桁の半分。引用は確認用の旧所見で、公開用の説明には使用しない。',
  '',
  'リポジトリ直下で ' + '\x60node --import tsx tools/audit-scored-findings.ts --check\x60' + ' を実行する。照合には各年版の正規化済みRS 2-1、5-1、5-2、2024・2026年版の3-1、各年版の1-2と配布用評価ファイルが必要。オプションを省略するとこのファイルを再生成する。',
];
for (const { fiscal, rows: entries } of editions) {
  lines.push('', '## ' + fiscal + '年度', '',
    '| 事業ID | 2-1レコード | 予算現額 | 執行額 | 5-1単純合算 | 担当組織起点 | うち移替 | 間接経費 | 素点 | 総合点 | 推奨 | 改善 | 確認点 | 旧所見 |',
    '| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- | --- | --- | --- |');
  for (const r of entries) {
    const note = [r.issue, r.nearGross && '5-1近似', r.changed && '版差', r.division && '単価式'].filter(Boolean).join('・');
    lines.push('| ' + [r.pid, r.record, yen(r.budget), yen(r.execution), yen(r.gross), yen(r.origin), r.transfer === undefined ? '—' : yen(r.transfer), yen(r.indirect), r.score, r.impact.score, r.impact.recommendation, r.impact.action, note,
      r.text.replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ')].join(' | ') + ' |');
  }
}
const report = lines.join('\n') + '\n';
if (process.argv.includes('--check')) {
  if (readFileSync(reportFile, 'utf8').replaceAll('\r\n', '\n') !== report) throw Error('監査記録が一致しません');
} else writeFileSync(reportFile, report);
console.log(lines.slice(0, 10).join('\n'));
