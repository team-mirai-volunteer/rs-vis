"""最新版のレビューシートCSVに記載された過年度値から、事業の予算推移を生成する。

node scripts/download-rs-csv.mjs 2026 2-1
python scripts/extract-rs-csv.py 2026
python scripts/generate-project-budget-history.py --year 2026

展開済みCSV（data/year_{年}/）を読む。展開時に2026年版の列名の変更と、会計ごとに重なった合計列を
2025年版までの形に揃えている（scripts/extract-rs-csv.py）。ハッシュは取得元のZIPで取る。
過年度版のシートは混在させない。会計内訳は合計行に加算しない。
"""
import argparse
import csv
import gzip
import hashlib
import json
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

DEFAULT_SHEET_YEAR = 2026
FIELDS = {
    'initialBudget': '当初予算(合計)',
    'supplementaryBudget': '補正予算(合計)',
    'carryoverFromPrevious': '前年度からの繰越し(合計)',
    'reserveFund': '予備費等(合計)',
    'totalBudget': '計(歳出予算現額合計)',
    'executedAmount': '執行額(合計)',
    'carryoverToNext': '翌年度への繰越し(合計)',
    # その予算年度の行にある翌年度要求額（= 予算年度+1 の要求額）。評価一覧の要求年度に使う
    'nextYearRequest': '翌年度要求額(合計)',
}


def amount(value):
    value = value.strip().replace(',', '')
    if value in ('', '-', '―', '－'):
        return None
    # Fail on unexpected values rather than silently manufacturing a zero.
    from decimal import Decimal
    number = Decimal(value)
    if not number.is_finite() or number != number.to_integral_value():
        raise ValueError(f'Invalid yen amount: {value}')
    return int(number)


def build_projects(rows, sheet_year=2025, project_names=None):
    projects = {}
    seen = set()
    for raw in rows:
        row = {unicodedata.normalize('NFKC', k).strip(): v for k, v in raw.items()}
        if row.get('事業年度') != str(sheet_year):
            raise ValueError('Unexpected RS sheet year')
        if not any(row.get(field, '').strip() for field in FIELDS.values()):
            continue  # 会計内訳行。合計を二重計上しない。
        pid, year = row['予算事業ID'], int(row['予算年度'])
        if not pid.isdigit() or not sheet_year - 5 <= year <= sheet_year:
            raise ValueError(f'Unexpected project/year: {pid}/{year}')
        if (pid, year) in seen:
            raise ValueError(f'Duplicate project/year: {pid}/{year}')
        seen.add((pid, year))
        if project_names is not None:
            name = row['事業名'].strip()
            if not name or project_names.setdefault(pid, name) != name:
                raise ValueError(f'Missing or inconsistent project name: {pid}')
        point = {'fiscalYear': year, **{key: amount(row.get(field, '')) for key, field in FIELDS.items()}}
        if year >= sheet_year:
            # 当年度の実績欄の 0 は確定値ではない。翌年の繰入額から逆算もしない。
            point['executedAmount'] = None
            point['carryoverToNext'] = None
        projects.setdefault(pid, []).append(point)
    for points in projects.values():
        points.sort(key=lambda point: point['fiscalYear'])
    return projects


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--year', type=int, default=DEFAULT_SHEET_YEAR, help='レビューシートの年版')
    sheet_year = parser.parse_args().year
    name = f'2-1_RS_{sheet_year}_予算・執行_サマリ'
    source_zip = Path(f'data/download/RS_{sheet_year}/{name}.zip')
    source_csv = Path(f'data/year_{sheet_year}/{name}.csv')
    project_names = {}
    with source_csv.open(encoding='utf-8-sig', newline='') as f:
        rows = csv.DictReader(f)
        headers = {unicodedata.normalize('NFKC', k).strip() for k in rows.fieldnames}
        # 2026年版には翌年度への繰越しの列自体がない。空欄との違いも伝える。
        missing = set(FIELDS.values()) - headers - {FIELDS['carryoverToNext']}
        if missing:
            raise ValueError(f'Missing summary columns: {sorted(missing)}')
        projects = build_projects(rows, sheet_year, project_names)
    if not projects:
        raise ValueError('No project history found')
    data = {
        'sheetYear': sheet_year,
        'sourceUrl': f'https://rssystem.go.jp/download-csv/{sheet_year}',
        'retrievedAt': datetime.fromtimestamp(source_zip.stat().st_mtime, timezone.utc).isoformat(),
        'sourceSha256': hashlib.sha256(source_zip.read_bytes()).hexdigest(),
        'hasCarryoverToNextColumn': FIELDS['carryoverToNext'] in headers,
        'projectNames': project_names,
        'projects': projects,
    }
    output = Path(f'public/data/rs{sheet_year}-project-budget-history.json')
    encoded = json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8')
    output.write_bytes(encoded)
    output.with_suffix('.json.gz').write_bytes(gzip.compress(encoded, mtime=0))
    print(f'Generated {len(projects)} projects / {sum(map(len, projects.values()))} fiscal-year records')

if __name__ == '__main__':
    main()
