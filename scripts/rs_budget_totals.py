"""RS 2-1 の合計欄と、執行額との比較に使う 5-1・5-2 の記載状況を照合する。"""
import argparse
import csv
import gzip
import json
import unicodedata
from collections import defaultdict
from decimal import Decimal
from pathlib import Path


def read_budget_totals(rows, fiscal_year):
    totals = {}
    fields = {'budget': '計(歳出予算現額合計)', 'execution': '執行額(合計)'}
    for raw in rows:
        row = {unicodedata.normalize('NFKC', k).strip(): v for k, v in raw.items()}
        if row['予算年度'] != str(fiscal_year):
            continue
        pid = row['予算事業ID']
        # 合計欄が両方空でも年度行は存在する。
        entry = totals.setdefault(pid, {'budget': None, 'execution': None})
        for key, column in fields.items():
            text = row[column].strip().replace(',', '')
            if text in ('', '-', '―', '－'):
                continue
            value = Decimal(text)
            if not value.is_finite() or value != value.to_integral_value():
                raise ValueError(f'Invalid yen value: {pid}/{fiscal_year} {column}={text}')
            # 会計ごとの行に同じ合計が繰り返されても足し合わせない。
            if entry[key] is not None and entry[key] != value:
                raise ValueError(f'Conflicting totals: {pid}/{fiscal_year} {column}')
            entry[key] = int(value)
    return totals


def quality_amount_status(items, totals):
    """採点に使う0のうち、どれが原表の0かを残す。正負の金額も全件照合する。"""
    result = {'budget': {}, 'execution': {}}
    for item in items:
        pid = item['pid']
        row = totals.get(pid)
        for key, field in (('budget', 'budgetAmount'), ('execution', 'execAmount')):
            value = row[key] if row else None
            if item[field] != (value if value is not None else 0):
                raise ValueError(f'RS 2-1 mismatch: {pid}/{field}')
            if item[field] == 0:
                result[key][pid] = 'no-row' if row is None else 'blank' if value is None else 'reported'
    return result


def reported_amounts(item, status):
    """採点用の0補完を外す。記載状況が不明な旧データから0円は推測しない。"""
    def amount(field, key):
        value = item.get(field)
        if value == 0 and status.get(key, {}).get(str(item['pid'])) != 'reported':
            return None
        return value
    return amount('budgetAmount', 'budget'), amount('execAmount', 'execution')


def spending_status(items, links, payments):
    """5-1 の明記されたゼロと未記載を区別する。下流の額で直接支出を補完しない。"""
    candidates = {r['pid']: r for r in items
                  if r['spendTotal'] == 0 or r['spendNetTotal'] == 0
                  or (r['execAmount'] > 0 and r['execAmount'] != r['spendNetTotal'])}
    direct = {}
    children = defaultdict(set)
    # 支出先の明細がなくても、5-2 に国の間接経費だけが記載される場合がある。
    # 5-1 の直接支出には加えず、執行額と照合するための参考値として保持する。
    indirect = defaultdict(int)
    for row in links:
        pid = row['予算事業ID'].strip()
        if pid not in candidates:
            continue
        if candidates[pid].get('rowCount') == 0 and candidates[pid]['execAmount'] > 0:
            value = (row.get('国自らが支出する間接経費の金額') or '').strip().replace(',', '')
            if value not in ('', '-', '―', '－'):
                indirect[pid] += int(value)
        roots = direct.setdefault(pid, set())
        target = row['支出先の支出先ブロック'].strip()
        if not target:
            continue
        if row['担当組織からの支出'].strip().upper() == 'TRUE':
            roots.add(target)
        else:
            children[pid, row['支出元の支出先ブロック'].strip()].add(target)

    amounts = {}
    for row in payments:
        pid = row['予算事業ID'].strip()
        if pid not in candidates:
            continue
        key = pid, row['支出先ブロック番号'].strip()
        value = row['支出先の合計支出額'].strip().replace(',', '')
        if value not in ('', '-', '―', '－'):
            amounts[key] = amounts.get(key, 0) + int(value)

    flagged, net, total = {}, {}, {}
    recorded = {pid for pid, _ in amounts}
    for pid, item in candidates.items():
        if item['spendTotal'] == 0:
            total[pid] = 'reported' if pid in recorded else 'blank'
        roots = direct.get(pid, set())
        values = [amounts[pid, b] for b in roots if (pid, b) in amounts]
        if roots and sum(values) != item['spendNetTotal']:
            raise ValueError(f'RS 5-1/5-2 mismatch: {pid}/spendNetTotal')
        if item['spendNetTotal'] == 0:
            net[pid] = 'no-route' if not roots else 'reported' if values else 'blank'
        if not (item['execAmount'] > 0 and item['execAmount'] != item['spendNetTotal']):
            continue
        if not roots:
            flagged[pid] = 'no-direct-route'
        elif not values:
            flagged[pid] = 'no-direct-amount'
        else:
            # 直下の同一ブロックは一度だけ数える。さらに先の再委託や直接支出との合算はしない。
            following = {b for root in roots for b in children[pid, root]}
            if (item['spendNetTotal'] > 0 and following and following.isdisjoint(roots)
                    and all((pid, b) in amounts for b in following)
                    and sum(amounts[pid, b] for b in following) == item['execAmount']):
                flagged[pid] = 'matches-next-level'
    result = {'spendingCheck': flagged, 'spendNetTotal': net, 'spendTotal': total}
    if indirect:
        result['indirectExpenses'] = dict(indirect)
    return result


def write_amount_status(directory, year, items, totals, verify=False):
    path = directory / f'rs{year}-quality-amount-status.json.gz'
    status = quality_amount_status(items, totals)
    sources = Path(__file__).resolve().parents[1] / 'data' / f'year_{year}'
    blocks = sources / f'5-2_RS_{year}_支出先_支出ブロックのつながり.csv'
    spending = sources / f'5-1_RS_{year}_支出先_支出情報.csv'
    with blocks.open(encoding='utf-8-sig', newline='') as links, spending.open(encoding='utf-8-sig', newline='') as payments:
        status.update(spending_status(items, csv.DictReader(links), csv.DictReader(payments)))
    if verify:
        if json.loads(gzip.decompress(path.read_bytes())) != status:
            raise ValueError(f'Stale amount status: {path}')
    else:
        payload = json.dumps(status, sort_keys=True, separators=(',', ':')).encode()
        path.write_bytes(gzip.compress(payload, mtime=0))
    print(f'{year}: {len(items)} projects, {path.name}')


if __name__ == '__main__':
    # 既存の採点結果を再生成せず、原表と照合して記載状況だけを作り直す。
    parser = argparse.ArgumentParser()
    parser.add_argument('--year', type=int, required=True, help='RS シートの年版')
    parser.add_argument('--verify', action='store_true')
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    directory = root / 'public' / 'data'
    source = root / 'data' / f'year_{args.year}' / f'2-1_RS_{args.year}_予算・執行_サマリ.csv'
    with source.open(encoding='utf-8-sig', newline='') as f:
        totals = read_budget_totals(csv.DictReader(f), args.year - 1)
    scores = json.loads(gzip.decompress((directory / f'project-quality-scores-{args.year}.json.gz').read_bytes()))
    write_amount_status(directory, args.year, scores, totals, args.verify)
