import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('history', Path(__file__).with_name('generate-project-budget-history.py'))
history = importlib.util.module_from_spec(spec)
spec.loader.exec_module(history)


def row(year='2024', **values):
    return {'事業年度': '2025', '予算事業ID': '1', '予算年度': year,
            '当初予算（合計）': '100', '計（歳出予算現額合計）': '120', '執行額（合計）': '0', **values}


class BudgetHistoryTest(unittest.TestCase):
    def test_blank_summary_years_do_not_disappear_or_duplicate_account_totals(self):
        blank = {'当初予算（合計）': '', '計（歳出予算現額合計）': '', '執行額（合計）': ''}
        omitted = {}
        projects = history.build_projects([
            row('2024', **blank), row('2024', **blank),
            row('2025', **blank), row('2025', **blank, **{'翌年度要求額（合計）': '0'}),
            row('', **blank, **{'予算事業ID': '2'}),
            row('2025', **blank, **{'予算事業ID': '3'}),
        ], omitted_fiscal_years=omitted)
        self.assertEqual(omitted, {'1': [2024], '2': [], '3': [2025]})
        self.assertEqual(list(projects), ['1'])
        self.assertEqual(len(projects['1']), 1)
        self.assertEqual(projects['1'][0]['nextYearRequest'], 0)

    def test_account_detail_is_not_double_counted(self):
        detail = row(**{'当初予算（合計）': '', '計（歳出予算現額合計）': '', '執行額（合計）': '', '歳出予算現額': '120'})
        points = history.build_projects([row(), detail])['1']
        self.assertEqual(len(points), 1)
        self.assertEqual(points[0]['totalBudget'], 120)

    def test_current_execution_is_unknown_but_past_zero_is_preserved(self):
        points = history.build_projects([row('2025'), row('2024')])['1']
        self.assertEqual([point['fiscalYear'] for point in points], [2024, 2025])
        self.assertEqual(points[0]['executedAmount'], 0)
        self.assertIsNone(points[1]['executedAmount'])

    def test_budget_components_use_summary_columns_and_keep_signed_yen(self):
        names = {}
        point = history.build_projects([row(**{
            '事業名': '事業名A', '補正予算(合計)': '-30', '前年度からの繰越し（合計）': '50',
            '予備費等（合計）': '0', '翌年度への繰越し(合計）': '15', '補正予算': '999',
        })], project_names=names)['1'][0]
        self.assertEqual(names, {'1': '事業名A'})
        self.assertEqual(point['supplementaryBudget'], -30)
        self.assertEqual(point['carryoverFromPrevious'], 50)
        self.assertEqual(point['reserveFund'], 0)
        self.assertEqual(point['carryoverToNext'], 15)
        self.assertEqual(point['totalBudget'], 120)

    def test_blank_absent_and_provisional_amounts_are_null(self):
        points = history.build_projects([
            row(**{'補正予算（合計）': ' ', '予備費等(合計)': '-', '前年度からの繰越し(合計)': '0'}),
            row('2025', **{'翌年度への繰越し（合計）': '0', '前年度からの繰越し(合計)': '45'}),
        ])['1']
        self.assertIsNone(points[0]['supplementaryBudget'])
        self.assertEqual(points[0]['carryoverFromPrevious'], 0)
        self.assertIsNone(points[0]['reserveFund'])
        self.assertIsNone(points[0]['carryoverToNext'])
        self.assertIsNone(points[1]['carryoverToNext'])

    def test_missing_is_distinct_from_zero(self):
        point = history.build_projects([row(**{'執行額（合計）': ''})])['1'][0]
        self.assertIsNone(point['executedAmount'])
        self.assertEqual(history.amount('1,234.0'), 1234)
        self.assertIsNone(history.amount('-'))
        with self.assertRaises(ValueError):
            history.amount('NaN')

    def test_duplicate_or_mixed_sheet_year_fails(self):
        with self.assertRaises(ValueError):
            history.build_projects([row(), row()])
        with self.assertRaises(ValueError):
            history.build_projects([row(**{'事業年度': '2024'})])


if __name__ == '__main__':
    unittest.main()
