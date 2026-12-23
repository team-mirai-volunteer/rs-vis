"""2027年度の要求額と科目対応を、確認済みの公式2-1・2-2 ZIPから独立に検算する。"""
import argparse
from collections import Counter, defaultdict
import csv
import gzip
from hashlib import sha256
import io
import json
from pathlib import Path
import re
from unicodedata import normalize
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / 'public'
SOURCES = json.loads((PUBLIC / 'rs-csv-links.json').read_text(encoding='utf-8'))['files']


def read_data(path):
    with gzip.open(path, 'rt', encoding='utf-8') as stream:
        return json.load(stream)


def source_for(year, code):
    return next(f for f in SOURCES if f['sheetYear'] == year and f['code'] == code)


def official(year, code, path=None):
    source = source_for(year, code)
    path = path or ROOT / 'data' / 'download' / f'RS_{year}' / source['filename']
    if sha256(path.read_bytes()).hexdigest() != source['sha256']:
        raise ValueError(f'{path} は公式一覧と別の版です')
    with ZipFile(path) as archive:
        name, = [n for n in archive.namelist() if n.lower().endswith('.csv')]
        raw = archive.read(name)
    if sha256(raw).hexdigest() != source['csvSha256']:
        raise ValueError(f'{path} のCSVが一致しません')
    rows = csv.DictReader(io.StringIO(raw.decode('utf-8-sig'), newline=''))
    rows.fieldnames = [normalize('NFKC', name).strip() for name in rows.fieldnames]
    yield from rows


def yen(text):
    return int(text.replace(',', '')) if text.strip() not in ('', '-', '―', '－') else None


def check_requests():
    history = read_data(PUBLIC / 'data/rs2026-project-budget-history.json.gz')
    source = source_for(2026, '2-1')
    if (history['sheetYear'] != source['sheetYear'] or history['sourceSha256'] != source['sha256']
            or history['sourceUrl'] != source['sourcePage']):
        raise ValueError('2-1の年版・ZIP・配布元の情報が公式一覧と不一致')
    totals = defaultdict(set)
    for row in official(2026, '2-1'):
        values = totals[row['予算事業ID']]
        if row['予算年度'] == '2026':
            values.add(yen(row['翌年度要求額(一般会計・特別会計合計)']))
    omitted = history['omittedFiscalYears']
    if totals.keys() != history['projects'].keys() | omitted.keys():
        raise ValueError('2-1の事業IDが不一致')
    counts = Counter()
    for pid, values in totals.items():
        actual = [p['nextYearRequest'] for p in history['projects'].get(pid, []) if p['fiscalYear'] == 2026]
        if 2026 in omitted.get(pid, []):
            actual.append(None)
        if len(actual) > 1 or len(values) > 1 or set(actual) != values:
            raise ValueError(f'2-1の年度行または要求額が不一致 ID {pid}')
        status = ('年度行なし' if not actual else '空欄' if actual[0] is None else
                  '明記0円' if actual[0] == 0 else '正額' if actual[0] > 0 else '負額')
        counts[status] += 1
    return counts


def key(*parts):
    return tuple(re.sub(r'[\s・]', '', normalize('NFKC', p)) for p in parts)


def follow_up(summary_2025, path):
    """公式2-1から作例の候補、除外、当初予算と翌年度要求を再現する。"""
    html = (PUBLIC / 'examples/supplementary-budget/index.html').read_text(encoding='utf-8')
    listed = [r[0] for r in json.loads(re.search(r'^const D=(.+);$', html, re.M)[1])['reg']]
    # 作例の「使用データと変更点」で明示された編集上の除外。照合結果から逆算しない。
    excluded = '158 1312 1470 1607 1979 2024 2145 2810 2862 3663 3667 3668'.split()
    if '、'.join(excluded) not in html:
        raise ValueError('原作の除外条件を確認してください')
    names, points = {}, defaultdict(dict)
    current_rows = Counter()
    window = range(2021, 2026)
    for edition, source, years, second in (
        (2025, summary_2025, window, '補正予算'),
        (2026, None, (2026,), '翌年度要求額'),
    ):
        for row in official(edition, '2-1', source):
            year = int(row['予算年度'] or 0)
            if year not in years:
                continue
            pid = row['予算事業ID']
            names[pid, edition] = row['事業名']
            values = tuple(yen(row[field + '(一般会計・特別会計合計)']) for field in ('当初予算', second))
            if points[pid].setdefault(year, values) != values:
                raise ValueError(f'合計欄が一致しません ID {pid} / {year}')
            if edition == 2026:
                current_rows[pid] += 1

    selected = {}
    for pid, amounts in points.items():
        past = [amounts[y] for y in window if y in amounts]
        count = sum((v[1] or 0) > 0 for v in past)
        if count >= 4 and not any((v[0] or 0) > 0 for v in past):
            selected[pid] = count
    if len(set(listed)) != 73 or len(listed) != 73 or len(selected) != 85 or selected.keys() != set(listed + excluded):
        raise ValueError('公式2-1で作例の掲載73件と除外12件を再現できません')

    def cells(pid, year):
        pair = points[pid].get(year)
        if pair is None:
            return ['年度行なし'] * 2
        return ['空欄' if value is None else value for value in pair]

    def group(value):
        return '正額' if isinstance(value, int) and value > 0 else value

    distribution = Counter()
    for pid in listed:
        initial, request = cells(pid, 2026)
        distribution[group(initial), group(request)] += 1
    print('作例の候補', len(selected), '除外', len(excluded), '追跡', len(listed),
          '原票行数', sum(current_rows[p] for p in listed), '当初・要求', dict(distribution))
    with path.open('w', encoding='utf-8-sig', newline='') as file:
        writer = csv.writer(file)
        writer.writerow(['予算事業ID', '作例の扱い', '2025年版事業名', '2026年版事業名', '補正額が正の年数',
                         '2026年度当初（円）', '2027年度要求（円）', '2026年版の2026年度原票行数',
                         *(f'{y}年度{kind}（円）' for y in window for kind in ('当初', '補正'))])
        for pid in listed + excluded:
            writer.writerow([pid, '原作で除外' if pid in excluded else '掲載', names[pid, 2025],
                             names.get((pid, 2026), ''), selected[pid], *cells(pid, 2026), current_rows[pid],
                             *(value for y in window for value in cells(pid, y))])


def line_items(year):
    # 当初予算行がない場合と、行はあるが目が空欄の場合を分ける。
    fiscal, initial, items = set(), set(), defaultdict(dict)
    for row in official(year, '2-2'):
        if row['予算年度'] != str(year):
            continue
        pid = row['予算事業ID']
        fiscal.add(pid)
        if row['予算種別'] != '当初予算':
            continue
        initial.add(pid)
        if not row['目'].strip():
            continue
        k = key(row['所管'], row['組織・勘定'], row['項'], row['目'])
        amounts = items[pid].setdefault(k, [None, None])
        for i, field in enumerate(('予算額', '翌年度要求額')):
            value = yen(row[field + '(歳出予算項目ごと)'])
            if value is not None:
                amounts[i] = (amounts[i] or 0) + value
    return fiscal, initial, items


def item_key(item):
    return key(item['ministry'], item['organization'], item['kou'], item['moku'])


def check_lines(links, items):
    source = source_for(2026, '2-2')
    inputs = links['sources']
    if (inputs['rsZipSha256'] != source['sha256'] or inputs['rsCsvSha256'] != source['csvSha256']
            or inputs['rsUrl'] != source['url']):
        raise ValueError('2-2のZIP・CSV・配布元の情報が公式一覧と不一致')
    if links['sheetYear'] != 2026 or links['requestedFY'] != 2027 or items.keys() != links['byPid'].keys():
        raise ValueError('2-2の年版または事業IDが不一致')
    for pid, entry in links['byPid'].items():
        lines = entry['items'] + entry['unmatched']
        amounts = {item_key(i): [i['rsBudgetYen'], i['rsNextRequestYen']] for i in lines}
        if len(amounts) != len(lines) or amounts != items[pid]:
            raise ValueError(f'2-2の科目または記載額が不一致 ID {pid}')


def reason(pid, matched, ids, fiscal, initial, items):
    if pid not in ids:
        return '2-1に事業IDなし'
    if pid not in fiscal:
        return '2-2に当該年度行なし'
    if pid not in initial:
        return '当初予算行なし'
    if pid not in items:
        return '当初予算の目が空欄'
    before = {item_key(i) for i in matched}
    after = set(items[pid])
    if before & after:
        return '同じ照合キーで対応未確認'
    if {k[3] for k in before} & {k[3] for k in after}:
        return '同じ目の所管・組織・項に変更'
    if {k[:3] for k in before} & {k[:3] for k in after}:
        return '同じ所管・組織・項で目に変更'
    return '所管・組織・項と目の両方に変更'


def compare(previous, current, current_lines, summary_2025):
    if previous['sheetYear'] != 2025 or previous['requestedFY'] != 2027:
        raise ValueError('比較元は2025年版2-2で照合した2027年度対応表を指定してください')
    differences = []
    for side, other, year, lines, source in (
        (previous, current, 2026, current_lines, None),
        (current, previous, 2025, line_items(2025), summary_2025),
    ):
        ids = {r['予算事業ID'] for r in official(year, '2-1', source)}
        for pid, entry in side['byPid'].items():
            if entry['items'] and not other['byPid'].get(pid, {}).get('items'):
                differences.append((pid, side['sheetYear'], year, reason(pid, entry['items'], ids, *lines)))
    return differences


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--previous', type=Path, help='旧対応表のJSON.gzを指定すると差分も検算')
    parser.add_argument('--summary-2025', type=Path, help='2025年版2-1の公式ZIPを別の場所から読む')
    parser.add_argument('--csv', type=Path, help='差分の保存先')
    parser.add_argument('--cohort-csv', type=Path, help='作例の選定前85事業を両年版の2-1から再集計して保存')
    args = parser.parse_args()
    if args.csv and args.cohort_csv and args.csv.resolve() == args.cohort_csv.resolve():
        parser.error('--csv と --cohort-csv の保存先は分けてください')
    if args.csv and not args.previous:
        parser.error('--csv には --previous も指定してください')
    current = read_data(PUBLIC / 'data/budget-request-links-2027.json.gz')
    print('2-1', dict(check_requests()))
    current_lines = line_items(2026)
    check_lines(current, current_lines[2])
    print('2-2', len(current_lines[2]), '事業', sum(map(len, current_lines[2].values())), '科目対応')
    if args.cohort_csv:
        follow_up(args.summary_2025, args.cohort_csv)
    if args.previous:
        rows = compare(read_data(args.previous), current, current_lines, args.summary_2025)
        for year in (2025, 2026):
            print(f'{year}年版のみ', dict(Counter(r[3] for r in rows if r[1] == year)))
        if args.csv:
            with args.csv.open('w', encoding='utf-8-sig', newline='') as file:
                writer = csv.writer(file)
                writer.writerow(['予算事業ID', '候補ありの年版', '候補なしの年版', '候補なしの年版で確認した差'])
                writer.writerows(rows)
