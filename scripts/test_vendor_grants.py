from unittest import TestCase

from scripts.test_npo_spending import A, B, row
from scripts.vendor_grants import direct_grants, grouped_payments, payment_index


class VendorGrantTests(TestCase):
    def grants(self, rows, orgs=(), verified=()):
        paths = {('42', 'A'): 'direct', ('42', 'B'): 'onward', ('42', 'C'): 'unknown'}
        return list(direct_grants(rows, paths, orgs, verified))

    def test_only_direct_grants_and_no_second_count_of_totals(self):
        lines = [row(total='70'), row('10', method='補助金等交付'), row('10', method='補助金等交付'),
                 row('15', method='運営費交付金交付'), row('30', method='一般競争契約（最低価格）'),
                 row('5', method='その他')]
        for r in lines:
            r['法人種別'] = '301'
            r['支出先名'] = '株式会社テスト'
        self.assertEqual(self.grants(lines)[0]['amounts'], [10, 10, 15])
        self.assertEqual(self.grants([row('0', '0', '補助金等交付')])[0]['amounts'], [0])
        for block in ('B', 'C', 'D'):
            self.assertEqual(self.grants([row('20', '20', '補助金等交付', block=block)]), [])

    def test_missing_conflicting_or_unidentified(self):
        for lines in (
                [row('10', '20', '補助金等交付')], [row('', '20', '補助金等交付')],
                [row('10', '10', '補助金等交付', number='9999999999999')],
                [row('10', '10', '補助金等交付', number='')],
                [row('10', '10', '補助金等交付', other='TRUE')],
                [row('10', '10', '補助金等交付'), row('5', '5', '補助金等交付', name='別名義')],
                [row('10', '10', '補助金等交付'), row('10', '10', '補助金等交付')],
                [row('10', '10', 'その他')]):
            with self.subTest(lines=lines):
                self.assertEqual(self.grants(lines), [])

    def test_checked_npo_grants_require_correct_name_and_year(self):
        lines = [row('10', '10', '補助金等交付', name='法人A'),
                 row('20', '20', '補助金等交付', name='法人B', number=B)]
        self.assertEqual([r['number'] for r in self.grants(lines, {A}, {('42', 'A', A, '別の名義')})], [B])
        self.assertEqual([r['number'] for r in self.grants(lines, {A}, {('42', 'A', A, '法人A')})], [A, B])

    def test_combined_and_separate_totals_keep_only_the_source_details(self):
        combined = row('42', '42', '一般競争契約（最低価格）')
        combined.update({'入札者数': '1', '落札率（％）': '94.75', '所在地': '索引に含めない住所'})
        old = row('9', '', '補助金等交付', block='B')
        old.update({'入札者数': '', '落札率': '999'})
        rows = [combined, row(total='9', block='B'), old,
                row('0', '0', '', block='C'), row('3', '3', 'その他', other='TRUE', block='D')]
        groups = grouped_payments(rows, {('42', 'A'): 'direct', ('42', 'B'): 'onward'}, {}, set())
        index = payment_index(groups, dict(fiscalYear=2025, paymentsSha256='a', edgesSha256='b'))
        self.assertEqual([line[5:9] for line in index['rows']], [
            ['direct', 1, '一般競争契約（最低価格）', 42],
            ['onward', 3, '補助金等交付', 9],
            ['unknown', 4, '', 0],
        ])
        self.assertEqual(index['rows'][0][10:], [1, 94.75, True])
        self.assertEqual(index['rows'][1][10:], [None, None, True])
        self.assertNotIn('索引に含めない住所', str(index))

    def test_unverified_contract_is_not_a_verified_recipient(self):
        lines = [row('42', '42', '一般競争契約（最低価格）', other='TRUE'),
                 row('12', '12', '補助金等交付', block='B', number='9999999999999')]
        groups = grouped_payments(lines, {('42', 'A'): 'direct'}, {A}, set())
        index = payment_index(groups, dict(fiscalYear=2025, paymentsSha256='a', edgesSha256='b'))
        self.assertEqual(len(index['rows']), 1)
        self.assertFalse(index['rows'][0][-1])
