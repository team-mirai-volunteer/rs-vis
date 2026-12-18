"""5-1 と 5-2 を照合する。事業者一覧の直接交付と、絞り込み用の明細に同じ検算を使う。"""
import gzip
import json
from collections import Counter

from scripts.generate_npo_spending import (
    BLOCK, CN, PID, RECIPIENT, ROOT, SHEETS, add_payment, check_amounts, read_payments, sha, valid_number,
)


def grouped_payments(rows, paths, organizations, verified):
    """同一ブロック・番号の別名義と、合計行の重複を除外できるようにしてから検算する。"""
    groups = {}
    for line, row in enumerate(rows, 1):
        key = tuple(row[k].strip() for k in (PID, BLOCK, CN, RECIPIENT))
        group = add_payment(groups, key, row, line, paths.get(key[:2], 'unknown'))
        group['code'] = row['法人種別'].strip()
        if not group['details'] or group['details'][-1]['row'] != line:
            continue
        detail = group['details'][-1]
        applicants = row.get('入札者数', '').strip()
        rate = row.get('落札率（％）', row.get('落札率', '')).strip()
        try:
            bid = float(rate)
        except ValueError:
            bid = 0
        # contract-method.ts の apiContractMethod と同じ範囲。空欄は 0 にしない。
        detail['ap'] = int(applicants) if applicants.isdecimal() else None
        detail['br'] = bid if 0 < bid <= 100 else None

    occurrences = Counter(key[:3] for key in groups if valid_number(key[2]))
    for key, group in groups.items():
        number = key[2]
        # 名簿照合済みの法人には、別名義や活動年度を確認できなかった交付を混ぜない。
        group['checked'] = (not group['conflict'] and occurrences[key[:3]] <= 1
                            and not check_amounts(group['totals'], group['details'])[1]
                            and (number not in organizations or key in verified))
        yield group


def grants_from_groups(groups):
    for group in groups:
        number = group['number']
        if not group['checked'] or group['route'] != 'direct' or not valid_number(number):
            continue
        amounts = [d['amount'] for d in group['details'] if d['kind'] == 'grant']
        if amounts:
            yield dict(pid=group['projectId'], block=group['block'], number=number,
                       ministry=group['ministry'], amounts=amounts)


def direct_grants(rows, paths, organizations, verified):
    return grants_from_groups(grouped_payments(rows, paths, organizations, verified))


def payment_index(groups, year):
    """住所等は出力しない。5-1 の行番号は見出しを除く通番。型は types/vendor-payments.ts。"""
    projects, lines = {}, []
    for g in groups:
        # 「その他支出先」にも固有名の契約がある。従来の名称集計を保ち、検算済みとは区別する。
        if not g['projectId'].isdecimal() or not g['block'] or not g['recipient']:
            continue
        pid = g['projectId']
        project = [g['project'], g['ministry']]
        if projects.setdefault(pid, project) != project:
            raise ValueError(f'事業 {pid} の名称・府省が一致しません')
        number = g['number'] if valid_number(g['number']) else ''
        for d in g['details']:
            # 契約は従来の契約方式集計と同様、番号なしの名称集計・訂正額も残す。
            # 補助金等の直接交付と名簿に基づく絞り込みには検算済みの明細だけを使う。
            if d['amount'] is None or (d['kind'] != 'contract' and (not number or not g['checked'])):
                continue
            lines.append([pid, g['block'], number, g['recipient'], g['code'] if number else '',
                          g['route'], d['row'], d['method'], d['amount'], d['purpose'],
                          d['ap'], d['br'], g['checked']])
    return dict(schemaVersion=1, sheetYear=year['fiscalYear'] + 1,
                paymentsSha256=year['paymentsSha256'], edgesSha256=year['edgesSha256'],
                projects=projects, rows=lines)


def generate():
    with gzip.open(ROOT / 'public/data/npo-spending.json.gz', 'rt', encoding='utf-8') as stream:
        report = json.load(stream)
    result = {}
    for sheet in SHEETS:
        year = next(y for y in report['years'] if y['fiscalYear'] == sheet - 1)
        payments, edges, paths, rows = read_payments(ROOT, sheet)
        if sha(payments) != year['paymentsSha256'] or sha(edges) != year['edgesSha256']:
            raise ValueError(f'{sheet}年版の原票がNPO法人の照合に使った版と一致しません')
        verified = {(g['projectId'], g['block'], g['number'], g['recipient']) for g in year['items']}
        groups = list(grouped_payments(rows, paths, report['organizations'], verified))
        result[sheet] = list(grants_from_groups(groups))
        if not result[sheet]:
            raise ValueError(f'{sheet}年版に直接交付がありません。原票を確認してください')
        index = payment_index(groups, year)
        path = ROOT / f'public/data/vendor-payments-{sheet}.json.gz'
        raw = json.dumps(index, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
        path.write_bytes(gzip.compress(raw, compresslevel=9, mtime=0))
        del groups, index, raw
    return result


if __name__ == '__main__':
    print(json.dumps(generate(), ensure_ascii=False, separators=(',', ':')))
