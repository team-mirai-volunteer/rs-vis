"""行政事業レビュー 5-1・5-2 と NPO法人ポータル・国税庁の名簿から、照合できた明細を作る。

使い方は docs/npo-spending.md を参照。名前による番号補完を使わない。
元の ZIP、国税庁の DB、未確認の支出先名は配布しない。
"""
from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import io
import json
import re
import sqlite3
import unicodedata
import zipfile
from collections import Counter, defaultdict
from datetime import date, datetime
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SHEETS = (2024, 2025, 2026)
PORTAL = 'https://www.npo-homepage.go.jp/npoportal/'
CONTRACTS = {
    '一般競争契約(最低価格)', '一般競争契約(総合評価)', '指名競争契約(最低価格)', '指名競争契約(総合評価)',
    '随意契約(少額)', '随意契約(企画競争)', '随意契約(公募)', '随意契約(不落・不調)', '随意契約(その他)',
    '国庫債務負担行為等',
}
GRANTS = {'補助金等交付', '運営費交付金交付'}
LEGAL = r'(?:(?:特例|仮)?認定)?(?:特定非営利活動法人|NPO法人)'
CN = '法人番号'
PID = '予算事業ID'
RECIPIENT = '支出先名'
BLOCK = '支出先ブロック番号'
TOTAL = '支出先の合計支出額'
METHOD = '契約方式等'
AMOUNT = '金額'


def norm(s: str) -> str:
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', s)).upper()


def short_name(s: str) -> str:
    return re.sub(f'^{LEGAL}|{LEGAL}$', '', norm(s))


def valid_number(s: str) -> bool:
    # app/lib/recipient-key.ts と同じ検査用数字。12桁の番号を推測で補わない。
    if not re.fullmatch('[0-9]{13}', s) or len(set(s)) == 1:
        return False
    return int(s[0]) == 9 - sum(int(digit) * (2 - i % 2) for i, digit in enumerate(s[1:])) % 9


def category(method: str) -> str:
    label = norm(method)
    if label in CONTRACTS:
        return 'contract'
    if label in GRANTS:
        return 'grant'
    if label == 'その他':
        return 'other'
    if not label:
        return 'unspecified'
    raise ValueError(f'未知の契約方式等 {method!r}')


def yen(value: str) -> int | None:
    text = value.strip()
    if not text:
        return None
    if not re.fullmatch(r'-?[0-9]+', text):
        raise ValueError(f'金額の書式が不正 {value!r}')
    return int(text)


def csv_rows(path, encoding, required, expected_name=None, *, sheet=None):
    with zipfile.ZipFile(path) as zipped:
        files = [f for f in zipped.namelist() if f.lower().endswith('.csv')]
        if len(files) != 1 or (expected_name and files[0] != expected_name):
            raise ValueError(f'{path.name} のCSVを特定できません')
        with zipped.open(files[0]) as data, io.TextIOWrapper(data, encoding=encoding, newline='') as f:
            reader = csv.DictReader(f)
            if sheet is not None:
                required = required | {'事業年度'}
            missing = required.difference(reader.fieldnames or [])
            if missing:
                raise ValueError(f'{path.name} で必要な列が見つかりません {missing}')
            if len(reader.fieldnames) != len(set(reader.fieldnames)):
                raise ValueError(f'{path.name} の列名が重複しています')
            for row in reader:
                if None in row or None in row.values():
                    raise ValueError(f'{path.name} の列数が不正 {reader.line_num}')
                if sheet is not None and row['事業年度'].strip() != str(sheet):
                    raise ValueError(f'{path.name} の事業年度が{sheet}と一致しません {reader.line_num}')
                yield row


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def registry(path, retrieved_at):
    with zipfile.ZipFile(path) as z:
        match = re.fullmatch(r'000_AdministrativeInputData_(\d{8})\.csv',
                             next((n for n in z.namelist() if n.endswith('.csv')), ''))
    if not match:
        raise ValueError('全所轄庁の行政入力情報を指定してください')
    as_of = datetime.strptime(match[1], '%Y%m%d').date()
    retrieved = datetime.fromisoformat(retrieved_at.replace('Z', '+00:00'))
    if not retrieved.tzinfo or retrieved.date() < as_of:
        raise ValueError('取得日時にタイムゾーンを含め、基準日を確認してください')
    required = {CN, '法人名称', '法人設立認証年月日', '設立年月日', '解散情報', '法人情報URL'}
    rows = defaultdict(list)
    missing = invalid = count = 0
    for row in csv_rows(path, 'cp932', required, match[0]):
        count += 1
        number = row[CN].strip()
        if not number:
            missing += 1
        elif not valid_number(number):
            invalid += 1
        else:
            link = re.fullmatch(re.escape(PORTAL) + r'detail/([0-9]{9})', row['法人情報URL'])
            if not link:
                raise ValueError('法人情報URLの形式を確認してください')
            rows[number].append({
                'name': row['法人名称'].strip(), 'id': link[1],
                'certified': row['法人設立認証年月日'].strip(), 'established': row['設立年月日'].strip(),
                'dissolution': row['解散情報'].strip(),
            })
    if not rows:
        raise ValueError('照合に使える法人番号がありません')
    return rows, dict(asOf=as_of.isoformat(), retrievedAt=retrieved_at, sha256=sha(path),
                      rows=count, missing=missing, invalid=invalid, numbers=len(rows),
                      duplicateNumbers=sum(len(entries) > 1 for entries in rows.values()))


def active_during(entry, tax, year):
    """年度中の境界をまたぐ場合は、明細に支払日がないため判定を留保する。"""
    start, end = date(year, 4, 1), date(year + 1, 3, 31)
    try:
        starts = [date.fromisoformat(s.replace('/', '-')) for s in (entry['certified'], entry['established']) if s]
        if not starts or max(starts) > start:
            return False
        # 法人番号指定日は法人設立日の代用にしない。年度初めの時点での番号の存在を確認する。
        if not tax['assigned_date'] or date.fromisoformat(tax['assigned_date']) > start:
            return False
        if tax['closed_date'] and date.fromisoformat(tax['closed_date']) <= end:
            return False
        if entry['dissolution']:
            match = re.match(r'(\d{4})年(\d{1,2})月(\d{1,2})日', entry['dissolution'])
            if not match or date(*map(int, match.groups())) <= end:
                return False
    except ValueError:
        return False
    return True


def identify(number, name, entries, tax, year):
    if not number:
        return 'missing'
    if not valid_number(number):
        return 'invalid'
    if not entries:
        return 'unmatched'
    if len(entries) != 1:
        return 'duplicate'
    if not tax or tax['type_code'] != '399' or not re.search(LEGAL, norm(tax['name'])):
        return 'identity'
    # RSの誤記がたまたま別団体の検査用数字を通る場合がある。名前だけの合流も禁止する。
    key = short_name(name)
    entry = entries[0]
    if not key or key not in (short_name(entry['name']), short_name(tax['name'])):
        return 'identity'
    if not active_during(entry, tax, year):
        return 'period'
    return None


def routes(rows):
    """5-2 の同じ行先への辺をまとめる。混在・参照・循環・経路切れを直接支出と推定しない。"""
    incoming = defaultdict(set)
    for r in rows:
        project = r[PID].strip()
        to = r['支出先の支出先ブロック'].strip()
        if not to:
            continue
        src = r['支出元の支出先ブロック'].strip()
        flag = r['担当組織からの支出'].strip().upper()
        parent = None
        if not re.search('参考|移替', r['資金の流れの補足情報']):
            if flag == 'TRUE' and not src:
                parent = ''
            elif flag == 'FALSE' and src:
                parent = src
        incoming[project, to].add(parent)

    found = {}
    visiting = set()

    def walk(key):
        if key in found:
            return found[key]
        if key in visiting:
            return 'unknown'
        visiting.add(key)
        sources = incoming.get(key)
        result = 'unknown'
        if sources == {''}:
            result = 'direct'
        elif sources and all(sources) and all(walk((key[0], s)) != 'unknown' for s in sources):
            result = 'onward'
        visiting.remove(key)
        found[key] = result
        return result

    for key in incoming:
        walk(key)
    return found


def tally(dest, key, amount):
    row = dest.setdefault(key, {'count': 0, 'amount': 0, 'unreported': 0})
    row['count'] += 1
    if amount is None:
        row['unreported'] += 1
    else:
        row['amount'] += amount


def read_payments(root, sheet):
    folder = root / f'data/download/RS_{sheet}'
    payments = folder / f'5-1_RS_{sheet}_支出先_支出情報.zip'
    edges = folder / f'5-2_RS_{sheet}_支出先_支出ブロックのつながり.zip'
    paths = routes(csv_rows(edges, 'utf-8-sig', {
        PID, '支出先の支出先ブロック', '支出元の支出先ブロック', '担当組織からの支出', '資金の流れの補足情報',
    }, sheet=sheet))
    raw = csv_rows(payments, 'utf-8-sig', {
        CN, PID, RECIPIENT, TOTAL, AMOUNT, BLOCK, METHOD, '事業名', '府省庁', 'その他支出先', '法人種別', '契約概要',
    }, sheet=sheet)
    return payments, edges, paths, raw


def add_payment(grouped, key, r, line, route):
    """契約と補助金が混在する支出先も、原票の合計と全明細で照合する。"""
    project, block, number, name = key
    amount, total = yen(r[AMOUNT]), yen(r[TOTAL])
    item = grouped.setdefault(key, {
        'projectId': project, 'project': r['事業名'].strip(), 'ministry': r['府省庁'].strip(),
        'block': block, 'route': route, 'number': number, 'recipient': name,
        'totals': [], 'details': [], 'conflict': False,
    })
    if (not project.isdecimal() or not block or not name or not item['project'] or not item['ministry']
            or r['その他支出先'].strip().upper() != 'FALSE'
            or r['事業名'].strip() != item['project'] or r['府省庁'].strip() != item['ministry']):
        item['conflict'] = True
    if total is not None:
        item['totals'].append(total)
    method, purpose = r[METHOD].strip(), r['契約概要'].strip()
    if amount is not None or method or purpose:
        item['details'].append(dict(row=line, kind=category(method), method=method,
                                    amount=amount, purpose=purpose))
    return item


def group_payments(rows, register, paths, audit):
    grouped = {}
    for line, r in enumerate(rows, 1):
        number = r[CN].strip()
        name = r[RECIPIENT].strip()
        project, block = r[PID].strip(), r[BLOCK].strip()
        route = paths.get((project, block), 'unknown')
        if number not in register and not re.search(LEGAL, norm(name)):
            # 集約行を含む母集団の監査用。未一致を「非NPO」に読み替えない。
            amount = yen(r[AMOUNT])
            if amount is not None:
                reason = 'missing' if not number else 'unmatched' if valid_number(number) else 'invalid'
                tally(audit[route], reason, amount)
            continue
        item = add_payment(grouped, (project, block, number, name), r, line, route)
        if r['法人種別'].strip() not in ('', '399'):
            item['conflict'] = True
    return list(grouped.values())


def check_amounts(totals, details):
    # 2024/2025年版は合計行と明細行、2026年版は先頭の明細に合計も記録される。
    if not details or any(r['amount'] is None for r in details):
        return None, 'unreported'
    amount = sum(r['amount'] for r in details)
    # 同じ合計行が反復している場合、明細ごと二重に取り込まれた可能性を除外できない。
    if (not totals or len(set(totals)) != len(totals) or min(totals) < 0
            or sum(totals) != amount or any(r['amount'] < 0 for r in details)):
        return amount, 'amount'
    return amount, None


def select_items(groups, register, tax_lookup, year, organizations):
    included = []
    excluded = {'direct': {}, 'onward': {}, 'unknown': {}}
    occurrences = Counter((g['projectId'], g['block'], g['number']) for g in groups)
    for g in groups:
        number = g['number']
        entries = register.get(number, [])
        tax = tax_lookup(number) if len(entries) == 1 else None
        issue = identify(number, g['recipient'], entries, tax, year)
        if not issue and (g['conflict'] or occurrences[g['projectId'], g['block'], number] != 1):
            issue = 'identity'
        amount, amount_issue = check_amounts(g['totals'], g['details'])
        if issue or amount_issue:
            tally(excluded[g['route']], issue or amount_issue, amount)
            continue
        entry = entries[0]
        # 金額の記載がある年と、法人の状態を確認できた年は区別する。
        # 事業者別の一覧では全契約年度について後者を検査する。
        if number not in organizations:
            active = [s - 1 for s in SHEETS if active_during(entry, tax, s - 1)]
            organizations[number] = dict(name=tax['name'], portalId=entry['id'], portalName=entry['name'],
                                         prefecture=tax['prefecture'] or '', activeFiscalYears=active)
        included.append({k: v for k, v in g.items() if k not in ('conflict', 'totals')})
    assert sum(m['count'] for stats in excluded.values() for m in stats.values()) + len(included) == len(groups)
    return included, excluded


def generate(portal_zip, retrieved_at, root=ROOT):
    register, portal_meta = registry(portal_zip, retrieved_at)
    organizations, years, audit = {}, [], {}
    db = sqlite3.connect((root / 'data/houjin.db').as_uri() + '?mode=ro', uri=True)
    db.row_factory = sqlite3.Row
    try:
        file_name = db.execute("SELECT value FROM meta WHERE key='csv'").fetchone()[0]
        tax_date = datetime.strptime(file_name, '00_zenkoku_all_%Y%m%d.csv').date().isoformat()

        @lru_cache(maxsize=None)
        def tax_lookup(number):
            return db.execute('SELECT name,type_code,prefecture,assigned_date,closed_date FROM houjin '
                              'WHERE corporate_number=?', (number,)).fetchone()

        for sheet in SHEETS:
            year = sheet - 1
            if min(tax_date, portal_meta['asOf']) < f'{sheet}-03-31':
                raise ValueError('名簿の基準日が対象年度の末日より前です')
            payments, edges, paths, raw = read_payments(root, sheet)
            audit[year] = {'direct': {}, 'onward': {}, 'unknown': {}}
            groups = group_payments(raw, register, paths, audit[year])
            items, excluded = select_items(groups, register, tax_lookup, year, organizations)
            if not any(item['route'] == 'direct' for item in items):
                raise ValueError(f'{year}年度に直接支出の一致がありません。入力資料を確認してください')
            years.append(dict(fiscalYear=year, items=items, excluded=excluded,
                              paymentsSha256=sha(payments), edgesSha256=sha(edges)))
    finally:
        db.close()
    return dict(schemaVersion=1, portal=portal_meta, taxListAsOf=tax_date,
                organizations=organizations, years=years), audit


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--registry', type=Path, required=True, help='全所轄庁の行政入力情報ZIP')
    parser.add_argument('--retrieved-at', required=True, help='取得日時（タイムゾーン付き）')
    parser.add_argument('--verify', action='store_true', help='既存の配布ファイルと照合するだけで上書きしない')
    parser.add_argument('--audit', type=Path, help='照合候補外の明細数・記載額の点検用JSONを保存')
    args = parser.parse_args()
    report, audit = generate(args.registry, args.retrieved_at)
    output = ROOT / 'public/data/npo-spending.json.gz'
    raw = json.dumps(report, ensure_ascii=False, separators=(',', ':')).encode('utf8')
    if args.verify:
        if gzip.decompress(output.read_bytes()) != raw:
            raise SystemExit('再生成した内容が配布ファイルと一致しません')
    else:
        tmp = output.with_suffix('.tmp')
        tmp.write_bytes(gzip.compress(raw, mtime=0))
        tmp.replace(output)
        # API専用のため通常はgzipだけを置く。手動で展開されていたら古い値を残さない。
        if output.with_suffix('').exists():
            output.with_suffix('').write_bytes(raw)
    if args.audit:
        args.audit.write_text(json.dumps(audit, indent=2), encoding='utf8')
    for period in report['years']:
        direct = [g for g in period['items'] if g['route'] == 'direct']
        print(period['fiscalYear'], '年度', len({g['number'] for g in direct}), '法人',
              sum(d['amount'] for g in direct for d in g['details']), '円（直接分）')
    print('照合完了' if args.verify else '生成完了', output)


if __name__ == '__main__':
    main()
