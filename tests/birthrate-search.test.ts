import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadProjectDetails } from '../app/lib/api/project-details-loader';
import { loadQualityScores } from '../app/lib/api/quality-scores-loader';
import {
  birthrateCandidates, filterTopic, POLICY_TOPICS, TOPIC, TOPIC_KEYS, topicCandidates, matchesTopicTerm, parseTopicTerm,
  type TopicEntry, type TopicEvidence,
} from '../app/lib/search/birthrate';
import { reportedAmount } from '../app/lib/quality-amounts';
import sheetLinks from '../app/lib/search/birthrate-links.json';
import { searchProjects } from '../app/lib/search/project-search';
import { SUPPORTED_YEARS } from '../types/rs-year';

const entry: TopicEntry = { pid: '1', ministry: '府省', name: '子育て支援', budgetAmount: 0 };
const empty = { purpose: '', overview: '', currentIssues: '' };

test('each project appears once and the excerpt for the exact term comes first within it', () => {
  const rows = birthrateCandidates([entry, entry, { ...entry, pid: '2' }], {
    '2': { ...empty, purpose: '子育て支援　育休', overview: '児童手当と育休', currentIssues: '少子 化\n対策と結婚支援' },
  });
  assert.deepEqual(rows.map(row => [row.pid, row.direct]), [['1', false], ['2', true]]);
  assert.deepEqual(rows[1].matches.map(m => [m.term, m.field]), [
    [TOPIC, 'currentIssues'], ['子育て支援', 'name'], ['育休', 'purpose'], ['児童手当', 'overview'],
  ]);
  assert.equal(rows[0].budget, 'unverified');
});

test('予算現額の降順を優先し、同額は事業ID順、未記載・未確認は末尾にする', () => {
  const values = [0, 20, 100, 20, 0, 0];
  const entries = values.map((budgetAmount, i) => ({ ...entry, budgetAmount, pid: String(i + 1) }));
  const links = Object.fromEntries(entries.slice(0, 5).map(r => [
    r.pid, { name: r.name, id: r.pid, budget: r.pid === '1' ? 'blank' : r.budgetAmount },
  ]));
  const rows = birthrateCandidates(entries.reverse(), { '4': { ...empty, purpose: TOPIC } }, links);
  assert.deepEqual(rows.map(r => [r.pid, r.budget]), [
    ['3', 100], ['2', 20], ['4', 20], ['5', 0], ['1', 'blank'], ['6', 'unverified'],
  ]);
});

test('an exclusion masks only the phrase, preserving the exact location of the later match', () => {
  const item = { ...entry, name: '特別児童扶養手当、子ども・子育て支援法' };
  assert.deepEqual(birthrateCandidates([item], { '1': { ...empty, currentIssues: '児童手当' } }), []);
  for (const prefix of ['', 'あ'.repeat(50)]) {
    const name = prefix + item.name + 'と児童扶養手当';
    const [row] = birthrateCandidates([{ ...item, name }], {});
    const [match] = row.matches;
    assert.equal(match.term, '児童扶養手当');
    assert.equal(match.excerpt.slice(match.offset), match.term);
    assert.equal(match.excerpt.at(match.offset - 1), 'と');
  }
});

test('a stale project name never links to the wrong source and missing data never becomes a zero', () => {
  const source = { id: 'test', name: entry.name, budget: 0 };
  const [changed] = birthrateCandidates([entry], {}, { '1': { ...source, name: '別の事業' } });
  assert.equal(changed.sheetId, undefined);
  assert.equal(changed.budget, 'unverified');
  for (const budget of [0, 'blank', 'no-row', 'unknown', 5]) {
    const [row] = birthrateCandidates([entry], {}, { '1': { ...source, budget } });
    assert.equal(row.budget, budget === 5 || budget === 'unknown' ? 'unverified' : budget);
  }
});

test('評価一覧の既存条件を先に適用し、候補・一致件数・原票を同じ事業に限定する', () => {
  const source = [
    { ...entry, pid: '1', name: '子育て支援' },
    { ...entry, pid: '2', name: '少子化対策と子育て支援' },
    { ...entry, pid: '3', name: '少子化対策' },
    { ...entry, pid: '4', name: '妊娠・出産' },
    { ...entry, pid: '5', name: '対象外' },
  ];
  const candidates = birthrateCandidates(source, {});
  const scope = source.filter(item => item.pid !== '2');
  const all = filterTopic(scope, candidates, { match: 'all', term: '' });
  assert.deepEqual(all.counts, { all: 3, direct: 1, related: 2 });
  assert.deepEqual(all.rows.map(i => i.pid), ['1', '3', '4']);
  assert.equal(all.termCounts.get('子育て支援'), 1);
  assert.deepEqual([...all.evidence.keys()], ['1', '3', '4']);
  const none = filterTopic(scope, candidates, { match: 'direct', term: '子育て支援' });
  assert.deepEqual(none.counts, { all: 1, direct: 0, related: 1 });
  assert.equal(none.rows.length, 0);
  assert.equal(none.evidence.size, 0);
  const related = filterTopic(source, candidates, { match: 'related', term: '子育て支援' });
  assert.deepEqual(related.counts, { all: 2, direct: 1, related: 1 });
  assert.deepEqual(related.rows, [source[0]]);
  assert.equal(related.termCounts.get('妊娠・出産'), 1);
});

for (const year of SUPPORTED_YEARS) {
  test(`RS ${year} matches standard content search and has one verified original per candidate`, () => {
    const { items } = loadQualityScores(year);
    const details = loadProjectDetails(year);
    const rows = birthrateCandidates(items, details, sheetLinks[year]);
    const exact = searchProjects(items, TOPIC, {
      scope: 'details', projectDetails: details, sortBy: 'budget', offset: 0, limit: items.length,
    });
    const direct = rows.filter(row => row.direct);
    assert.deepEqual(new Set(direct.map(row => row.pid)), new Set(exact.items.map(hit => hit.item.pid)));
    assert.deepEqual([rows.length, direct.length, ...[0, 'blank', 'no-row'].map(status => rows.filter(r => r.budget === status).length)],
      { '2024': [71, 5, 7, 0, 12], '2025': [71, 6, 9, 0, 10], '2026': [71, 5, 1, 9, 7] }[year]);
    assert.equal(new Set(rows.map(row => row.pid)).size, rows.length);
    const filtered = filterTopic(items, rows, { match: 'all', term: '' });
    assert.deepEqual(filtered.rows.map(r => r.pid), rows.map(r => r.pid));
    for (const item of filtered.rows) {
      const candidate = filtered.evidence.get(item.pid)!;
      const amount = reportedAmount(item, 'budgetAmount');
      assert.equal(amount ?? item.budgetAmountStatus, candidate.budget, `sheet ${year} PID ${item.pid}`);
    }
    assert.deepEqual(filtered.counts, { all: rows.length, direct: direct.length, related: rows.length - direct.length });
    const values = rows.map(r => typeof r.budget === 'number' ? r.budget : -Infinity);
    assert.ok(values.every((amount, i) => i === 0 || values[i - 1] >= amount));
    assert.equal(new Set(rows.map(row => row.sheetId)).size, rows.length);
    assert.equal(Object.keys(sheetLinks[year]).length, rows.length);
    for (const row of rows) {
      assert.match(row.sheetId ?? '', /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
      assert.notEqual(row.budget, 'unverified');
      for (const { excerpt, offset, term } of row.matches) assert.equal(excerpt.slice(offset, offset + term.length), term);
    }
    if (year === '2026') {
      const byPid = new Map(rows.map(row => [row.pid, row]));
      assert.equal(byPid.get('6474')?.direct, true);
      assert.equal(byPid.get('6474')?.budget, 17_998_444_000);
      assert.equal(byPid.get('6494')?.direct, false);
      assert.equal(byPid.get('6494')?.matches[0].term, '児童手当');
      assert.equal(byPid.get('6534')?.matches[0].term, '少子化の進展に対処');
      assert.ok(byPid.get('6475')?.matches.some(m => m.term === '結婚・子育て'));
      for (const pid of ['166', '2189', '2297', '2782', '20336']) assert.equal(byPid.has(pid), false);
    }
  });
}

test('追加テーマは背景・組織名・法令の言及を除き、別の箇所での一致と抜粋の位置を保つ', () => {
  const topics = [
    ['disaster', '防災科学技術研究所、災害対策基本法', '耐震化', '耐震化'],
    ['digital', 'デジタル庁、デジタル化の進展', '行政ＤＸ', '行政DX'],
    ['decarbonization', '脱炭素化の流れ', 'ＣＯ₂削減', 'CO2削減'],
    ['decarbonization', '再生可能エネルギー等関係閣僚会議、人工衛星の太陽電池セル', '太陽光パネル', '太陽光パネル'],
    ['education', '学校教育法、警察学校施設、小学校修了まで', 'ＧＩＧＡスクール', 'GIGAスクール'],
    ['pension', '厚生年金保険法、遺族年金、障害年金', '基礎年金', '基礎年金'],
  ] as const;
  for (const [key, name, raw, expected] of topics) {
    const item = { ...entry, name };
    const main = POLICY_TOPICS[key].name;
    const background = { ...empty, currentIssues: main + raw };
    assert.deepEqual(topicCandidates(key, [item], { '1': background }), []);
    const [row] = topicCandidates(key, [item], { '1': { ...background, purpose: raw } });
    assert.equal(row.direct, false);
    assert.deepEqual(row.matches.map(m => m.term), [expected]);
    const [direct] = topicCandidates(key, [item], { '1': { ...background, overview: name + 'の後で' + main } });
    assert.equal(direct.direct, true);
    assert.equal(direct.matches[0].term, main);
    assert.equal(direct.matches[0].offset, (name + 'の後で').normalize('NFKC').length);
  }
});

test('脱炭素の中で再エネ関連の語をまとめ、重複を除いて絞り込む', () => {
  assert.equal(parseTopicTerm('decarbonization', 'renewable'), 'renewable');
  assert.equal(parseTopicTerm('digital', 'renewable'), '');
  assert.equal(parseTopicTerm('education', '年金記録'), '');
  for (const [sheet, count, shared] of [['2024', 104, 67], ['2025', 113, 71], ['2026', 103, 59]] as const) {
    const { items } = loadQualityScores(sheet);
    const rows: TopicEvidence[] = JSON.parse(readFileSync(`public/quality-topics/decarbonization-${sheet}.json`, 'utf8')).rows;
    const result = filterTopic(items, rows, { match: 'all', term: 'renewable' });
    assert.equal(result.counts.all, count);
    assert.equal(result.termCounts.get('renewable'), count);
    assert.equal(result.evidence.size, count);
    assert.equal([...result.evidence.values()].filter(r => r.matches.some(m => !matchesTopicTerm(m.term, 'renewable'))).length, shared);
    assert.ok(!result.evidence.has('1045'), '閣僚会議名だけでは候補にしない');
    if (sheet === '2026') {
      assert.ok(result.evidence.has('1900'));
      assert.ok(result.evidence.has('3987'));
      assert.ok(!result.evidence.has('3781'));
      assert.ok(!result.evidence.has('22000'), '衛星用の太陽電池セルへの言及だけでは候補にしない');
      assert.ok(result.evidence.get('21487')?.matches.some(m => m.term === '太陽光パネル'));
      const reduced = filterTopic(items.filter(i => i.pid === '1900'), rows, { match: 'all', term: 'renewable' });
      assert.equal(reduced.termCounts.get('renewable'), 1);
    }
  }
});

const expectedTopics = {
  disaster: [[295, 204], [319, 219], [344, 240]],
  digital: [[215, 99], [247, 115], [238, 99]],
  decarbonization: [[297, 142], [310, 153], [286, 148]],
  education: [[186, 34], [187, 32], [190, 36]],
  pension: [[27, 7], [26, 7], [27, 7]],
};

test('追加テーマの配布データは各年版の本文・事業ID・予算額と一致し、明記を優先せず予算順で表示する', () => {
  for (const sheet of SUPPORTED_YEARS) {
    const { items } = loadQualityScores(sheet);
    const details = loadProjectDetails(sheet);
    for (const key of TOPIC_KEYS) {
      if (key === 'birthrate') continue;
      const file = JSON.parse(readFileSync(`public/quality-topics/${key}-${sheet}.json`, 'utf8'));
      assert.deepEqual([file.key, file.sheet], [key, sheet]);
      const rows: TopicEvidence[] = file.rows;
      const byPid = new Map(rows.map(r => [r.pid, r]));
      const candidates = topicCandidates(key, items, details);
      assert.equal(byPid.size, rows.length);
      assert.equal(candidates.length, rows.length);
      assert.deepEqual([rows.length, rows.filter(r => r.direct).length], expectedTopics[key][SUPPORTED_YEARS.indexOf(sheet)]);
      const sorted = filterTopic(items, rows, { match: 'all', term: '' }).rows;
      assert.equal(sorted.length, rows.length);
      let previous = Infinity;
      for (const row of candidates) {
        const evidence = byPid.get(row.pid)!;
        assert.deepEqual(evidence.matches, row.matches);
        assert.equal(evidence.direct, row.direct);
        if (sheet === '2026' && row.pid === '23131') assert.equal(evidence.sheetId, undefined);
        else assert.match(evidence.sheetId ?? '', /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
        for (const { excerpt, offset, term, field } of row.matches) {
          assert.equal(excerpt.slice(offset, offset + term.length), term);
          assert.notEqual(field, 'currentIssues');
        }
      }
      for (const item of sorted) {
        const budget = byPid.get(item.pid)!.budget;
        assert.equal(budget, reportedAmount(item, 'budgetAmount') ?? item.budgetAmountStatus);
        const amount = typeof budget === 'number' ? budget : -Infinity;
        assert.ok(amount <= previous);
        previous = amount;
      }
      if (sheet === '2026') {
        const background = { digital: '1598', disaster: '4202', decarbonization: '3716', education: '6494', pension: '2108' };
        assert.ok(!byPid.has(background[key]));
      }
    }
  }
});
