"""python -m unittest scripts.test_npo_spending"""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from zipfile import ZipFile
from scripts import generate_npo_spending as m


A = '7010005007413'
B = '6140005005140'
ENTRY = dict(name='つばさ', id='010000017', certified='2016/05/12', established='', dissolution='')
TAX = dict(name='特定非営利活動法人つばさ', type_code='399', assigned_date='2016-06-01',
           closed_date=None, prefecture='東京都')


def row(amount='', total='', method='', name='ＮＰＯ法人　つばさ', number=A, block='A', other='FALSE'):
    return {m.PID: '42', m.CN: number, m.BLOCK: block, m.TOTAL: total, m.RECIPIENT: name,
            m.AMOUNT: amount, m.METHOD: method, 'その他支出先': other, '法人種別': '399',
            '事業名': '支援事業', '府省庁': 'テスト省', '契約概要': ''}


def edge(src, to, direct, note=''):
    return {m.PID: '42', '支出元の支出先ブロック': src, '支出先の支出先ブロック': to,
            '担当組織からの支出': direct, '資金の流れの補足情報': note}


def run_sheet(lines, portal=None):
    registry = {A: [ENTRY]} if portal is None else portal
    orgs = {}
    paths = m.routes([edge('', 'A', 'TRUE'), edge('A', 'B', 'FALSE')])
    audit = {'direct': {}, 'onward': {}, 'unknown': {}}
    groups = m.group_payments(lines, registry, paths, audit)
    items, excluded = m.select_items(groups, registry, lambda _: TAX, 2025, orgs)
    return items, excluded, orgs


class RegistryTests(TestCase):
    def test_wrong_sheet_year_and_duplicate_headers_stop_generation(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / 'rs.zip'
            for csv, error in [('事業年度,金額\n2026,120\n2025,90', '事業年度'),
                               ('事業年度,金額,金額\n2026,5,120', '列名')]:
                with ZipFile(path, 'w') as archive:
                    archive.writestr('rs.csv', csv)
                with self.assertRaisesRegex(ValueError, error):
                    list(m.csv_rows(path, 'utf-8-sig', {'金額'}, sheet=2026))

    def test_check_digit_and_dummies(self):
        self.assertTrue(m.valid_number(A))
        for text in ['', '9' * 13, '8' * 13, A[:-1], '1' + A[1:], A[:-1] + '３', '500005007984 ']:
            self.assertFalse(m.valid_number(text))

    def test_no_matching_on_name_or_corporate_kind_alone(self):
        self.assertEqual(m.identify('', TAX['name'], [ENTRY], TAX, 2025), 'missing')
        self.assertEqual(m.identify(A, TAX['name'], [], TAX, 2025), 'unmatched')
        self.assertEqual(m.identify(A, TAX['name'], [ENTRY, ENTRY], TAX, 2025), 'duplicate')
        self.assertEqual(m.identify(A, '別団体', [ENTRY], TAX, 2025), 'identity')
        for data in [None, dict(TAX, type_code='499'), dict(TAX, name='公益財団法人つばさ')]:
            self.assertEqual(m.identify(A, TAX['name'], [ENTRY], data, 2025), 'identity')
        self.assertIsNone(m.identify(A, 'ＮＰＯ法人 つばさ', [ENTRY], TAX, 2025))

    def test_dissolution_and_closure_only_affect_relevant_years(self):
        ended = dict(ENTRY, dissolution='2025年07月25日　解散')
        self.assertTrue(m.active_during(ended, TAX, 2024))
        self.assertFalse(m.active_during(ended, TAX, 2025))
        self.assertFalse(m.active_during(dict(ENTRY, dissolution='解散日不明'), TAX, 2024))
        self.assertTrue(m.active_during(ENTRY, dict(TAX, closed_date='2026-04-01'), 2025))
        self.assertFalse(m.active_during(ENTRY, dict(TAX, closed_date='2026-03-31'), 2025))

    def test_missing_and_late_dates_do_not_imply_historical_status(self):
        self.assertFalse(m.active_during(dict(ENTRY, certified=''), TAX, 2025))
        self.assertFalse(m.active_during(dict(ENTRY, established='2025/04/02'), TAX, 2025))
        self.assertFalse(m.active_during(ENTRY, dict(TAX, assigned_date='2025-04-02'), 2025))
        self.assertTrue(m.active_during(ENTRY, dict(TAX, assigned_date='2025-04-01'), 2025))


class PaymentTests(TestCase):
    def test_contract_grant_and_both_csv_layouts(self):
        # 5-1では独立した小計行と、明細行に小計も載る版の両方がある。
        for lines in [
            [row(total='120'), row('80', method='補助金等交付'), row('40', method='随意契約（少額）')],
            [row('80', '120', '補助金等交付'), row('40', method='随意契約（少額）')],
        ]:
            items, _, _ = run_sheet(lines)
            self.assertEqual([(r['kind'], r['amount']) for r in items[0]['details']], [('grant', 80), ('contract', 40)])
        self.assertEqual(m.category('国庫債務負担行為等'), 'contract')
        self.assertEqual(m.category('運営費交付金交付'), 'grant')
        self.assertEqual(m.category('その他'), 'other')
        self.assertEqual(m.category(''), 'unspecified')
        with self.assertRaises(ValueError):
            m.category('新しい方式')

    def test_verified_years_are_independent_of_the_year_payment_was_reported(self):
        lines = [row('50', '50')]
        _, _, orgs = run_sheet(lines)
        self.assertEqual(orgs[A]['activeFiscalYears'], [2023, 2024, 2025])
        _, _, orgs = run_sheet(lines, {A: [dict(ENTRY, certified='2024/10/01')]})
        self.assertEqual(orgs[A]['activeFiscalYears'], [2025])

    def test_same_name_different_numbers_and_unknown_number_are_separate(self):
        lines = [row('50', '50', number=n) for n in (A, B, '', '9999999999999')]
        items, excluded, orgs = run_sheet(lines, {A: [ENTRY], B: [dict(ENTRY, id='010000018')]})
        self.assertEqual([x['number'] for x in items], [A, B])
        self.assertEqual(set(orgs), {A, B})
        self.assertEqual(excluded['direct']['missing']['amount'], 50)
        self.assertEqual(excluded['direct']['invalid']['count'], 1)

    def test_conflicting_aliases_within_a_block_and_group_recipient(self):
        items, excluded, _ = run_sheet([row('50', '50'), row('50', '50', name=TAX['name'])])
        self.assertEqual(items, [])
        self.assertEqual(excluded['direct']['identity']['count'], 2)
        self.assertFalse(run_sheet([row('1', '1', other='TRUE')])[0])

    def test_repeated_amounts_are_preserved_when_they_reconcile(self):
        items, _, _ = run_sheet([row('100', '200'), row('100')])
        self.assertEqual(len(items[0]['details']), 2)
        lines = [row('100', '120'), row('0', '0', block='B'), row(total='10', block='C')]
        items, excluded, _ = run_sheet(lines)
        self.assertEqual(items[0]['details'][0]['amount'], 0)
        self.assertEqual(excluded['direct']['amount']['count'], 1)
        self.assertEqual(excluded['unknown']['unreported']['unreported'], 1)

    def test_repeated_total_and_detail_together_are_withheld(self):
        for lines in [[row('100', '100'), row('100', '100')],
                      [row(total='100'), row('100'), row(total='100'), row('100')]]:
            items, excluded, _ = run_sheet(lines)
            self.assertEqual(items, [])
            self.assertEqual(excluded['direct']['amount']['count'], 1)
        items, _, _ = run_sheet([row('100', '200'), row('100'), row('100', '100')])
        self.assertEqual(len(items[0]['details']), 3)

    def test_missing_and_negative_amounts(self):
        self.assertEqual(m.check_amounts([10], [{'amount': 10}, {'amount': None}]), (None, 'unreported'))
        self.assertEqual(m.check_amounts([-1], [{'amount': -1}]), (-1, 'amount'))
        self.assertEqual(m.check_amounts([], [{'amount': 5}]), (5, 'amount'))
        with self.assertRaises(ValueError):
            m.yen('1.25')

    def test_mixed_broken_cyclic_and_reference_flows(self):
        paths = m.routes([
            edge('', 'A', 'TRUE'), edge('', 'A', 'TRUE'), edge('A', 'B', 'FALSE'), edge('A', 'B', 'FALSE'),
            edge('B', 'C', 'FALSE'), edge('C', 'D', 'FALSE'), edge('', 'D', 'TRUE'),
            edge('Y', 'X', 'FALSE'), edge('X', 'Y', 'FALSE'), edge('Z', 'W', 'FALSE'),
            edge('', 'E', 'TRUE', '参考'), edge('A', 'F', 'TRUE'),
        ])
        self.assertEqual(paths['42', 'A'], 'direct')
        for target in ['B', 'C']:
            self.assertEqual(paths['42', target], 'onward')
        for target in ['D', 'X', 'Y', 'W', 'E', 'F']:
            self.assertEqual(paths['42', target], 'unknown')

    def test_direct_and_onward_rows_stay_separate(self):
        items, _, orgs = run_sheet([row('500', '500'), row('300', '300', block='B'), row('100', '100', block='C')])
        self.assertEqual(len(orgs), 1)
        self.assertEqual([(x['route'], x['details'][0]['amount']) for x in items],
                         [('direct', 500), ('onward', 300), ('unknown', 100)])
