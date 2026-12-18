"""課金せずに再採点の境界条件と既存の採点データの保全を検証する。"""
import hashlib
import io
import json
from pathlib import Path
import runpy
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch

with patch.object(sys, 'path', [str(Path(__file__).resolve().parents[1] / 'tools'), *sys.path]):
    import rescore_project_outcomes as runner
    import check_outcome_rescore as audit


def axis(pid, score=7):
    return dict(pid=pid, score=score, nearestAnchor=6, finding='根拠の記載あり')


def response(design=None, evidence=None, cost=0.001):
    default = [axis(12), axis(17)]
    data = dict(design=default if design is None else design, evidence=default if evidence is None else evidence)
    choice = dict(finish_reason='stop', message=dict(content=json.dumps(data)))
    return dict(model=runner.MODEL, provider=runner.PROVIDER, usage=dict(cost=cost), choices=[choice])


class OutcomeRescoreTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / 'charges.sqlite'
        self.db = sqlite3.connect(self.path)
        self.addCleanup(self.db.close)
        runner.init_db(self.db)
        self.pids = ['12', '17']
        self.source = dict(year=2026, schema=2, system='基準', header='先頭', trailer='末尾',
                           inputs={'12': '事業A', '17': '事業B'})

    def test_matches_by_id_and_rejects_ambiguous_ids(self):
        raw = response(evidence=[axis(17, 5), axis(12, 9)])
        self.assertEqual(runner.parse_response(raw, self.pids)['17']['evidence']['score'], 5)
        for bad in [response([axis(12), axis(12)]), response(evidence=[axis(1), axis(17)]),
                    dict(raw, provider='unknown'), dict(raw, model='other')]:
            with self.assertRaises(ValueError):
                runner.parse_response(bad, self.pids, recover=True)
        for broken in [[], [axis(17)], [axis(17), axis(12, True)], [axis(17), axis(12, 11)],
                       [axis(17), dict(axis(12), nearestAnchor=7)], [axis(17), dict(axis(12), finding=' ')]]:
            with self.assertRaises(ValueError):
                runner.parse_response(response(broken), self.pids)
            accepted = runner.parse_response(response(broken), self.pids, recover=True)
            self.assertEqual(set(accepted), {'17'} if broken else set())

    def test_limit_reserves_in_flight_calls_and_failed_requests(self):
        bound = runner.reserve(runner.request_body(self.source, self.pids))
        with patch.object(runner, 'fetch', side_effect=TimeoutError()) as fetch:
            def run(limit):
                return runner.run_group(self.path, self.source, self.pids, limit)

            self.assertEqual(run(bound - 1), 'limit')
            fetch.assert_not_called()
            self.assertEqual(run(bound), 'TimeoutError')
            self.assertEqual(runner.used(self.db), bound)
            self.assertEqual(run(bound * 2 - 1), 'limit')
            fetch.assert_called_once()
        self.assertEqual(runner.collect(self.db, self.source), {})

    def test_reuse_requires_identical_prompt_and_charges_invalid_calls(self):
        with patch.object(runner, 'fetch', return_value=response([axis(12)], cost=0.00012345)):
            self.assertTrue(runner.run_group(self.path, self.source, self.pids, runner.NANO).startswith('invalid'))
        self.assertEqual(runner.used(self.db), 123450)
        self.assertEqual(list(runner.collect(self.db, self.source)), ['12'])
        self.assertEqual(runner.collect(self.db, dict(self.source, system='別基準')), {})
        self.assertEqual(runner.collect(self.db, dict(self.source, inputs={'12': '事業A', '17': '本文の変更'})), {})
        with patch.object(runner, 'fetch', return_value=response()):
            self.assertEqual(runner.run_group(self.path, self.source, self.pids, runner.NANO), 'ok')
        self.assertEqual(runner.used(self.db), 1123450)
        self.assertEqual(set(runner.collect(self.db, self.source)), set(self.pids))

    def test_verification_requires_both_checks_for_every_id(self):
        def check(rows):
            raw = response()
            raw['choices'][0]['message']['content'] = json.dumps(dict(checks=rows))
            return audit.parse(raw, self.pids)
        clean = [12, '-', '-', '']
        dispute = [17, 'E', '-', '定性実績欄に記載あり']
        self.assertEqual(check([dispute, clean])['17']['fact'], 'E')
        for rows in [[clean], [clean, clean], [clean, [17, 'E', '-', '']], [clean, [17, 'D', 'X', '誤り']]]:
            with self.assertRaises(ValueError):
                check(rows)

    def test_record_note_cannot_turn_an_explicit_zero_into_a_blank(self):
        goal = dict(kind='アウトカム', actual={}, qualitativeResult='定性記載')
        self.assertIn('空欄', audit.record_note(dict(indicators=[goal]), 2026))
        goal['actual'] = {'2024': '3'}
        self.assertIn('過年度のみ', audit.record_note(dict(indicators=[goal]), 2026))
        goal['actual']['2025'] = '0.000'
        with self.assertRaises(ValueError):
            audit.record_note(dict(indicators=[goal]), 2026)

    def test_indicator_note_distinguishes_targets_outputs_and_measured_outcomes(self):
        goal = dict(kind='アウトカム', indicator='利用回数', target={'2027': '2'}, actual={})
        activity = dict(kind='アウトプット', indicator='発表回数', actual={'2025': '2'})
        record = dict(indicators=[activity, goal])
        note = audit.indicator_note(record, 2026)
        self.assertIn('成果指標あり。2025年度の成果実績値は空欄。2027年度に目標値。', note)
        self.assertLessEqual(len(note), 40)
        goal['qualitativeResult'] = '翌年度に調査予定'
        self.assertIn('定性実績欄に記載', audit.indicator_note(record, 2026))
        goal['actual'] = {'2025': '0.000'}
        record['indicators'].append(dict(goal, actual={}, source='統計資料'))
        note = audit.indicator_note(record, 2026)
        self.assertIn('成果2項目中1項目に2025年度の数値実績', note)
        self.assertIn('該当項目の出典欄は空欄', note)
        goal['source'] = '報告書'
        self.assertIn('うち1項目に出典記載', audit.indicator_note(record, 2026))
        with self.assertRaises(ValueError):
            audit.indicator_note(dict(indicators=[activity]), 2026)

    def test_same_budget_covers_check_requests_and_scoring(self):
        grades = runner.parse_response(response(), self.pids)
        limit = runner.reserve(audit.body(self.source, grades, self.pids))
        runner.book(self.db, 'pending', self.pids, 1, limit)
        with patch.object(runner, 'fetch') as fetch:
            self.assertEqual(audit.run(self.path, self.source, grades, self.pids, limit), 'limit')
            fetch.assert_not_called()

    def test_recorded_finding_must_match_the_exact_material(self):
        grades = runner.parse_response(response(), self.pids)
        raw = response()
        raw['choices'][0]['message']['content'] = json.dumps(dict(checks=[[12, '-', '-', ''], [17, '-', '-', '']]))
        with patch.object(runner, 'fetch', return_value=raw):
            self.assertEqual(audit.run(self.path, self.source, grades, self.pids, runner.NANO), 'ok')
        self.assertEqual(set(audit.collect(self.db, self.source, grades)), set(self.pids))
        grades['12']['design']['finding'] = '新しい所見'
        self.assertEqual(audit.collect(self.db, self.source, grades), {})
        self.assertEqual(runner.collect(self.db, self.source), {})

    def test_two_axis_merge_is_atomic_and_preserves_unrelated_fields(self):
        script = Path(__file__).with_name('score-project-quality-ai.py')
        with patch.object(sys, 'argv', [str(script), '--year', '2026']):
            scoring = runpy.run_path(str(script))
        merge = scoring['merge_outcome_scores']
        fingerprint = hashlib.sha256(json.dumps(self.source, ensure_ascii=False).encode()).hexdigest()
        raw = response(evidence=[axis(12, 0), axis(17, 10)])
        scores = runner.parse_response(raw, self.pids)
        result = dict(year=2026, schema=2, model=runner.MODEL, source=fingerprint, scores=scores)
        base = [dict(pid=pid, aiSource='openrouter:' + runner.MODEL, axisIdentify=None,
                     policyFindings={'necessity': '必要性', 'proportionality': '費用'}, budgetAmount=None,
                     axisBudget=50, totalScore=2, policyCategory='org_operation') for pid in self.pids]
        for bad in [dict(result, scores={'12': scores['12']}), dict(result, year=2025),
                    dict(result, schema=1), dict(result, source='stale'), dict(result, model='other')]:
            with self.assertRaises(ValueError):
                merge(base, self.source, bad)
        updated = merge(base, self.source, result)
        self.assertEqual([i['evidenceReadiness'] for i in updated], [0, 10])
        self.assertEqual(updated[0]['totalScore'], 64)
        self.assertEqual(updated[0]['axisEffective'], 70)
        self.assertEqual(updated[0]['outcomeSchema'], 2)
        self.assertEqual(updated[0]['effectiveReason'], updated[0]['policyFindings']['design'])
        self.assertIsNone(updated[0]['budgetAmount'])
        self.assertEqual(updated[0]['policyFindings']['necessity'], '必要性')
        self.assertEqual(updated[0]['policyFindings']['proportionality'], '費用')
        self.assertEqual(base[0]['totalScore'], 2)
        self.assertNotIn('design', base[0]['policyFindings'])

    def test_full_data_commands_do_not_ignore_a_request_for_a_subset(self):
        script = Path(__file__).with_name('score-project-quality-ai.py')
        for mode in ('--export-outcome-inputs', '--stage-outcome-scores'):
            for subset in (['--pids', '12'], ['--limit', '1'], ['--benchmark'], ['--dump-prompt']):
                with self.subTest(mode=mode, subset=subset), patch.object(sys, 'stderr', io.StringIO()), \
                        patch.object(sys, 'argv', [str(script), mode, str(self.path.parent), *subset]):
                    with self.assertRaises(SystemExit) as caught:
                        runpy.run_path(str(script))
                    self.assertEqual(caught.exception.code, 2)
                    self.assertIn('全件が対象', sys.stderr.getvalue())

    def test_scorer_never_includes_cross_year_anchor_claims_or_recipients(self):
        script = Path(__file__).with_name('score-project-quality-ai.py')
        with patch.object(sys, 'argv', [str(script), '--year', '2026']):
            scoring = runpy.run_path(str(script))
        anchors = scoring['load_anchors']()
        old = next(item for item in anchors['evidenceAnchors'] if item.get('pid'))
        source = scoring['build_outcome_inputs'](
            [{'pid': '12', 'designClarity': 1}],
            {'12': dict(projectName='講習', purpose='人材育成', recipients=['非対象の支出先'])},
            {'12': dict(outcomeSchema=2, indicators=[], logicModel={'links': []})})
        self.assertIn(old['label'], source['system'])
        self.assertNotIn(old['rationale'], source['system'])
        self.assertNotIn('非対象の支出先', str(source))
        self.assertNotIn('designClarity', str(source))
        self.assertIn('3-2に接続の記載なし', source['inputs']['12'])
        self.assertIn('講習', source['inputs']['12'])


if __name__ == '__main__':
    unittest.main()
