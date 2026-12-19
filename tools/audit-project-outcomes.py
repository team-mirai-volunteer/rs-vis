"""3-1/3-2の原票と配布ファイルを照合し、旧採点時と資料が異なる軸を抽出する。

python tools/audit-project-outcomes.py [--data-dir public/data] [--before 退避先 --write-review]
採点や順位の変更は行わない。--before は旧 rs{年版}-project-outcomes.json[.gz] のディレクトリ。
"""
import argparse
import csv
import gzip
import json
import re
from collections import Counter, defaultdict
from pathlib import Path


def load(directory, name):
    path = directory / name
    if path.with_suffix('.json.gz').exists():
        raw = gzip.decompress(path.with_suffix('.json.gz').read_bytes())
        if path.exists() and raw != path.read_bytes():
            raise ValueError(f'{path} と .gz の不一致')
        return json.loads(raw)
    return json.loads(path.read_bytes())


def check_source(year, data, slim):
    """生成処理の列名マッピングに依存せず、既知の年版の列位置から逆照合する。"""
    src = Path(f'data/year_{year}')
    shift = int(year == 2026)
    fiscal = str(year - 1)
    fields = ('no', 'kind', 'period', 'goalType', 'goal', 'indicator', 'unit',
              'direction', 'source', 'qualitativeResult')
    series = ('targetYear', 'target', 'actual', 'rate')
    names = ('目標年度', '目標値', '実績値', '達成率')
    matched = defaultdict(set)
    raw_projects, outcome_projects = set(), set()
    raw_count = 0
    with next(src.glob('3-1_*.csv')).open(encoding='utf-8-sig', newline='') as f:
        reader = csv.reader(f)
        header = next(reader)
        years = [(i, y) for i, y in enumerate(header) if y.isdecimal() and int(y) >= year - 6]
        for row in reader:
            pid = row[2]
            if not row[17]:
                continue
            role = row[27 + shift].split('.')[-1]
            raw = row[16:20] + [''.join(row[20:21 + shift])] + row[21 + shift:25 + shift] + [row[26 + shift]]
            meta = dict(zip(fields, (v.strip() for v in raw)))
            for k in ('indicator', 'source', 'qualitativeResult'):
                if re.fullmatch('[-ー―－–—]+', meta[k]):
                    meta[k] = ''
            if role == '目標年度' or not role:
                candidates = {i for i, item in enumerate(data[pid]['indicators'])
                              if all(item[k] == v for k, v in meta.items())
                              and item['qualitativeReason'] == row[25 + shift].strip()}
            if role:
                key = series[names.index(role)]
                values = {y: row[j].strip() for j, y in years if row[j].strip()}
                candidates = {i for i in candidates if data[pid]['indicators'][i][key] == values}
                if key == 'actual' and fiscal in values:
                    raw_count += 1
                    raw_projects.add(pid)
                    if meta['kind'] == 'アウトカム':
                        outcome_projects.add(pid)
            if not role or role == '達成率':
                if len(candidates) != 1:
                    raise ValueError(f'{year} 3-1 事業{pid} 末尾行{reader.line_num} 対応先{len(candidates)}件')
                matched[pid].update(candidates)
    with next(src.glob('3-2_*.csv')).open(encoding='utf-8-sig', newline='') as f:
        reader = csv.reader(f)
        next(reader)
        links = Counter(r[2] for r in reader if r[14] or r[19])
    if set(matched) != set(slim) or (set(matched) | set(links)) - data.keys():
        raise ValueError(f'{year} 収録事業が一致しません')
    for pid, project in data.items():
        full = project['indicators']
        ui = slim.get(pid, {}).get('indicators', [])
        if len(full) != len(matched.get(pid, ())) or len(full) != len(ui):
            raise ValueError(f'{year} 事業{pid} 指標数の不一致')
        for i, j in zip(full, ui):
            if any(i.get(k) != j.get(k) for k in (*fields, *series[1:], 'variant')):
                raise ValueError(f'{year} 事業{pid} 表示用と採点用の不一致')
        if len((project['logicModel'] or {}).get('links', [])) != links[pid]:
            raise ValueError(f'{year} 事業{pid} 接続数の不一致')
    shown = sum(fiscal in i['actual'] for v in slim.values() for i in v['indicators'])
    print(f'{year}年版 {fiscal}年度実績 {raw_count}行 → {shown}件 / {len(raw_projects)}事業'
          f'（アウトカム {len(outcome_projects)}事業）/ 接続 {len(links)}事業')


def evidence(project):
    # 集計に使う3-1の内容。出現順・追加の識別番号・未使用の定性理由は比較に含めない。
    return sorted(json.dumps({k: v for k, v in i.items() if k not in ('variant', 'qualitativeReason')},
                             ensure_ascii=False, sort_keys=True) for i in project['indicators'])


def changes(before, current):
    # 3-2は登録の有無と接続の種類・件数を比較。文の切り詰めや抜粋順の差は保留対象外。
    design = (before.get('logicModel') or {}).get('counts') != (current.get('logicModel') or {}).get('counts')
    changed = evidence(before) != evidence(current)
    if design and changed:
        return 'both'
    return 'design' if design else 'evidence' if changed else None


def audit(year, directory, before):
    name = f'rs{year}-project-outcomes.json'
    data = load(directory, name)
    check_source(year, data, load(directory, f'rs{year}-project-indicators.json'))
    if before:
        old = load(before, name)
        if old.keys() != data.keys():
            raise ValueError(f'{year} 比較する年版の事業IDが一致しません')
        result = {pid: flag for pid, v in data.items()
                  if (flag := changes(old[pid], v))}
        print(f'  旧評価の要確認 {len(result)}件 {dict(Counter(result.values()))}')
        return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-dir', type=Path, default=Path('public/data'))
    parser.add_argument('--before', type=Path)
    parser.add_argument('--write-review', action='store_true')
    args = parser.parse_args()
    if args.write_review and not args.before:
        parser.error('--write-review には --before が必要です')
    if args.write_review and args.before.resolve() == args.data_dir.resolve():
        parser.error('旧評価の退避先と出力先が同じです')
    flags = {str(y): audit(y, args.data_dir, args.before) for y in (2024, 2025, 2026)}
    if args.write_review:
        if not any(flags.values()):
            parser.error('差分がありません。空の表で保留を解除せず、退避先を確認してください')
        out = args.data_dir / 'outcome-review.json.gz'
        out.write_bytes(gzip.compress(json.dumps(flags, sort_keys=True, separators=(',', ':')).encode(), mtime=0))
