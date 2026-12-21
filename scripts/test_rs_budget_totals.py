import runpy
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from rs_budget_totals import quality_amount_status, read_budget_totals, reported_amounts, spending_status


def row(budget='', execution='', year='2025'):
    return {'予算事業ID': '11', '予算年度': year, '計（歳出予算現額合計）': budget,
            '執行額（合計）': execution, '執行額': '999'}


class BudgetTotalsTest(unittest.TestCase):
    def test_execution_without_budget(self):
        # 2026年版 2-1、PID 11。予算現額が空欄でも執行額は存在する。
        actual = read_budget_totals([row('', '246336727'), row('100', '0', '2026')], 2025)
        self.assertEqual(actual['11'], {'budget': None, 'execution': 246336727})

    def test_separate_totals_and_repeated_accounts(self):
        rows = [row('2,000'), row('', '1,250'), row('2000', '1250'), row()]
        self.assertEqual(read_budget_totals(rows, 2025)['11'], {'budget': 2000, 'execution': 1250})

    def test_zero_is_distinct_from_missing(self):
        self.assertEqual(read_budget_totals([row('0', '-')], 2025)['11'], {'budget': 0, 'execution': None})
        self.assertEqual(read_budget_totals([row('―', '0')], 2025)['11'], {'budget': None, 'execution': 0})
        self.assertEqual(read_budget_totals([row()], 2025)['11'], {'budget': None, 'execution': None})

    def test_zero_status_by_field(self):
        rows = [row('', '0'), {**row(), '予算事業ID': '12'}]
        items = [dict(pid=p, budgetAmount=0, execAmount=0) for p in ('11', '12', '13')]
        totals = read_budget_totals(rows, 2025)
        self.assertEqual(quality_amount_status(items, totals), {
            'budget': {'11': 'blank', '12': 'blank', '13': 'no-row'},
            'execution': {'11': 'reported', '12': 'blank', '13': 'no-row'},
        })
        with self.assertRaisesRegex(ValueError, '11/execAmount'):
            quality_amount_status(items, read_budget_totals([row('', '5')], 2025))

    def test_spending_checks_keep_blank_explicit_zero_and_movement_separate(self):
        def check(net, values, edges):
            links = [{'予算事業ID': '1', '支出元の支出先ブロック': src, '支出先の支出先ブロック': dst,
                      '担当組織からの支出': 'TRUE' if not src else 'FALSE'} for src, dst in edges]
            rows = [{'予算事業ID': '1', '支出先ブロック番号': b, '支出先の合計支出額': value}
                    for b, value in values.items()]
            item = dict(pid='1', execAmount=100, spendNetTotal=net, spendTotal=sum(int(v or 0) for v in values.values()))
            return spending_status([item], links, rows)['spendingCheck'].get('1')
        chain = [('', 'A'), ('A', 'B'), ('A', 'B'), ('B', 'C')]
        self.assertEqual(check(0, {'A': '', 'B': '100'}, chain), 'no-direct-amount')
        self.assertEqual(check(0, {'A': '100'}, chain[1:]), 'no-direct-route')
        self.assertIsNone(check(0, {'A': '0', 'B': '100'}, chain))
        self.assertEqual(check(300, {'A': '300', 'B': '100', 'C': '1'}, chain), 'matches-next-level')
        self.assertIsNone(check(300, {'A': '300', 'B': '90', 'C': '10'}, chain))
        self.assertIsNone(check(300, {'A': '300', 'B': '100'}, chain + [('A', 'D')]))
        self.assertIsNone(check(100, {'A': '100', 'B': '100'}, chain))
        with self.assertRaisesRegex(ValueError, 'spendNetTotal'):
            check(300, {'A': '301'}, chain)

    def test_spending_without_execution_keeps_reported_zero_and_blank_separate(self):
        item = dict(pid='1', execAmount=0, spendNetTotal=0, spendTotal=0)
        links = [{'予算事業ID': '1', '支出元の支出先ブロック': '', '支出先の支出先ブロック': 'A',
                  '担当組織からの支出': 'TRUE'}]
        for block, value, net, total in [('A', '0', 'reported', 'reported'), ('A', '', 'blank', 'blank'),
                                         ('B', '0', 'blank', 'reported')]:
            rows = [{'予算事業ID': '1', '支出先ブロック番号': block, '支出先の合計支出額': value}]
            self.assertEqual(spending_status([item], links, rows), {
                'spendingCheck': {}, 'spendNetTotal': {'1': net}, 'spendTotal': {'1': total},
            })
            self.assertEqual(spending_status([item], [], rows)['spendNetTotal'], {'1': 'no-route'})

    def test_indirect_expenses_without_recipient_do_not_replace_payments(self):
        item = dict(pid='1', rowCount=0, execAmount=1200, spendNetTotal=0, spendTotal=0)
        def check(values, **overrides):
            links = [{'予算事業ID': '1', '支出先の支出先ブロック': '',
                      '国自らが支出する間接経費の金額': v} for v in values]
            return spending_status([{**item, **overrides}], links, [])

        status = check(['1,000', '', '200', '―'])
        self.assertEqual(status['indirectExpenses'], {'1': 1200})
        self.assertEqual(status['spendTotal'], {'1': 'blank'})
        self.assertEqual(status['spendingCheck'], {'1': 'no-direct-route'})
        self.assertEqual(check(['0'])['indirectExpenses'], {'1': 0})
        self.assertNotIn('indirectExpenses', check(['', '-']))
        self.assertNotIn('indirectExpenses', check(['1200'], rowCount=1))
        self.assertNotIn('indirectExpenses', check(['1200'], execAmount=0))

    def test_conflicting_execution_totals(self):
        with self.assertRaisesRegex(ValueError, 'Conflicting totals'):
            read_budget_totals([row('', '1'), row('', '2')], 2025)

    def test_ai_input_keeps_explicit_zero_and_each_missing_field_separate(self):
        item = dict(pid='11', budgetAmount=0, execAmount=0)
        for budget, execution, expected in [('0', '', (0, None)), ('', '0', (None, 0)),
                                            ('0', '0', (0, 0)), ('', '', (None, None))]:
            totals = read_budget_totals([row(budget, execution)], 2025)
            self.assertEqual(reported_amounts(item, quality_amount_status([item], totals)), expected)
        self.assertEqual(reported_amounts(item, {}), (None, None))
        self.assertEqual(reported_amounts({**item, 'execAmount': 246336727}, {}), (None, 246336727))

    def test_ai_prompt_and_cache_distinguish_small_zero_and_absent_amounts(self):
        script = Path(__file__).with_name('score-project-quality-ai.py')
        with patch.object(sys, 'argv', [str(script)]):
            scoring = runpy.run_path(str(script))
        inputs = [dict(budgetAmount=None, execAmount=value) for value in (None, 0, 1, 464000, 246336727)]
        prompt = scoring['_build_unified_prompt'](inputs)
        for value in ('—', '0', '0.00000001', '0.00464', '2.5'):
            self.assertIn(f'budgetOku: — / execOku: {value} /', prompt)
        keys = {scoring['unified_key'](item) for item in inputs}
        self.assertEqual(len(keys), len(inputs))
        self.assertNotIn(scoring['unified_key'](dict(budgetAmount=0, execAmount=None)), keys)


if __name__ == '__main__':
    unittest.main()
