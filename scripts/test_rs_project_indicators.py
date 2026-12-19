import csv
import runpy
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from rs_project_indicators import OUTCOME_SCHEMA, read_indicators


class IndicatorTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.file = Path(folder.name) / '3-1.csv'
        self.names = [
            '事業年度', '予算事業ID', 'アクティビティ・アウトプット・アウトカムの番号',
            '種別（アクティビティ・アウトプット・アウトカム）', 'アウトカムの期間', '成果目標の種類',
            'アクティビティの内容', '活動目標／成果目標', '活動指標／成果指標', '単位',
            '改善の上向き／下向き', '成果実績及び目標値の根拠として用いた統計・データ名（出典）',
            '定性的なアウトカム目標を設定している理由', '定性的なアウトカムに関する成果実績',
            '目標年度／目標値／実績値／達成率', '2019', '2020', '2025', '2026',
        ]

    def rows(self, name='学校の割合', value='62.800', target='100', rate='62.8'):
        return [['2026', '113', '1', 'アウトカム', '中期', '定量的', '', '学習環境', name, '％',
                 '上がると良い指標', '文部科学省調べ', '', '', label, '1', '', val, '']
                for label, val in zip(('目標年度', '目標値', '実績値', '達成率'), ('1', target, value, rate))]

    def write(self, rows):
        # 原票の列位置に依存しないことを確かめるため、ヘッダーごと反転する。
        with self.file.open('w', newline='', encoding='utf-8-sig') as f:
            csv.writer(f).writerows(row[::-1] for row in [self.names, *rows])

    def test_split_goal_zero_and_distinct_blocks(self):
        activity = ['2026', '113', '1', 'アクティビティ', '', '', '研修の実施'] + [''] * 12
        self.write([activity] + self.rows() + self.rows() + self.rows('別の指標', '0', '1', '0')
                   + self.rows(target='50', rate='125.6'))
        entry = read_indicators(self.file, 2026)['113']
        activity, first, zero, other = entry['indicators']
        self.assertEqual(activity['goal'], '研修の実施')
        self.assertEqual((first['goal'], first['indicator'], first['unit']), ('学習環境', '学校の割合', '％'))
        self.assertEqual(first['source'], '文部科学省調べ')
        self.assertEqual((first['variant'], other['variant']), (1, 2))
        self.assertEqual(other['target'], {'2025': '50'})
        self.assertEqual(zero['actual'], {'2025': '0'})
        self.assertEqual(zero['latestRate'], {'year': 2025, 'value': 0})
        self.assertEqual(entry['counts']['outcomeWithActual'], 3)
        with self.assertRaisesRegex(ValueError, '事業IDが一致しません'):
            read_indicators(self.file, 2026, expected_pids={'113', '114'})

    def test_legacy_header_and_numbered_roles(self):
        self.names[6:8] = ['アクティビティ／活動目標／成果目標']
        rows = self.rows()
        for n, row in enumerate(rows, 1):
            row[0] = '2025'
            row[14] = f'{n}.{row[14]}'
            del row[6]
        self.names[-2] = '2024'
        self.write(rows)
        result = read_indicators(self.file, 2025)['113']['indicators'][0]
        self.assertEqual(result['goal'], '学習環境')
        self.assertEqual(result['actual'], {'2019': '1', '2024': '62.800'})

    def test_invalid_csv_fails_before_export(self):
        for col, value in [(14, '新しい種別'), (14, ''), (1, ''), (8, '指標名の変化')]:
            with self.subTest(column=col, value=value), self.assertRaises(ValueError):
                rows = self.rows()
                rows[2][col] = value
                self.write(rows)
                read_indicators(self.file, 2026)
        for rows in (self.rows()[:-1], self.rows(value=''), [self.rows()[0][:-1]]):
            with self.assertRaises(ValueError):
                self.write(rows)
                read_indicators(self.file, 2026)
        self.names[9] = '単位（変更）'
        self.write(self.rows())
        with self.assertRaisesRegex(ValueError, '単位'):
            read_indicators(self.file, 2026)

    def test_prompt_and_cache_use_actual_material(self):
        script = Path(__file__).with_name('score-project-quality-ai.py')
        with patch.object(sys, 'argv', [str(script), '--year', '2026']):
            scoring = runpy.run_path(str(script))
        rows = self.rows()
        rows[2][-1] = '98'  # 評価対象の翌年度
        rows[3][-2] = ''    # 実績と違う年度の達成率は付けない
        rows[3][-3] = '77'
        self.write(rows)
        entry = read_indicators(self.file, 2026)['113']
        item = {'outcomeSchema': OUTCOME_SCHEMA, 'indicatorCounts': entry['counts'],
                'indicators': entry['indicators'], 'logicModel': {'links': []}}
        validate = scoring['validate_outcomes']
        with self.assertRaises(ValueError):
            validate({'113': item}, [{'pid': '113'}])
        item['logicModel']['links'].append(dict(fromKind='活動', toKind='成果', **{'from': '研修', 'to': '理解'}))
        validate({'113': item}, [{'pid': '113'}])
        with self.assertRaises(ValueError):
            validate({'113': {**item, 'outcomeSchema': 1}}, [{'pid': '113'}])
        text = scoring['_fmt_indicators'](item)
        self.assertIn('2025年度 目標100％ 実績62.800％', text)
        self.assertNotIn('98％', text)
        self.assertNotIn('77%', text)
        key = scoring['unified_key']
        keys = {key(item), key(item, '基準を変更')}
        item['logicModel']['links'][0]['from'] = '訓練'
        keys.add(key(item))
        item['indicators'][0]['actual']['2025'] = '0'
        keys.add(key(item))
        self.assertEqual(len(keys), 4)
        item['indicators'][0]['qualitativeResult'] = '文章による実績'
        self.assertIn('文章による実績', scoring['_fmt_indicators'](item))


if __name__ == '__main__':
    unittest.main()
