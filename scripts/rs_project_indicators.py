"""RS 3-1 の年版差を吸収して、原票の指標ごとに年度系列を復元する。"""
import csv
import re
from collections import Counter, defaultdict
from pathlib import Path


# 採点時に旧形式（番号だけで集約・3-2未取得）のファイルを拒否するための版。
OUTCOME_SCHEMA = 2
PID = '予算事業ID'
ROLE = '目標年度／目標値／実績値／達成率'
COMBINED = 'アクティビティ／活動目標／成果目標'
ACTIVITY = 'アクティビティの内容'
GOAL = '活動目標／成果目標'
FIELDS = {
    'no': 'アクティビティ・アウトプット・アウトカムの番号',
    'kind': '種別（アクティビティ・アウトプット・アウトカム）',
    'period': 'アウトカムの期間',
    'goalType': '成果目標の種類',
    'indicator': '活動指標／成果指標',
    'unit': '単位',
    'direction': '改善の上向き／下向き',
    'source': '成果実績及び目標値の根拠として用いた統計・データ名（出典）',
    'qualitativeReason': '定性的なアウトカム目標を設定している理由',
    'qualitativeResult': '定性的なアウトカムに関する成果実績',
}
SERIES = ('targetYear', 'target', 'actual', 'rate')
ROLES = {
    label: field
    for n, (name, field) in enumerate(zip(('目標年度', '目標値', '実績値', '達成率'), SERIES), 1)
    for label in (name, f'{n}.{name}')
}


def _latest(series, *, numeric=False):
    if not series:
        return None
    year = max(series)
    value = series[year]
    return {'year': int(year), 'value': float(value.replace(',', '')) if numeric else value}


def _counts(items):
    return {
        'total': len(items),
        'byKind': dict(Counter(i['kind'] for i in items)),
        'withIndicatorName': sum(bool(i['indicator']) for i in items),
        'withTarget': sum(bool(i['target']) for i in items),
        'withActual': sum(bool(i['actual']) for i in items),
        'withRate': sum(bool(i['rate']) for i in items),
        'withSource': sum(bool(i['source']) for i in items),
        'outcomeWithActual': sum(i['kind'] == 'アウトカム' and bool(i['actual']) for i in items),
    }


def _blocks(reader, year, recent, expected_pids):
    header = next(reader, [])
    names = {name: idx for idx, name in enumerate(header)}
    required = {PID, '事業年度', ROLE, *FIELDS.values(), str(year - 1)}
    required.update([COMBINED] if COMBINED in names else [ACTIVITY, GOAL])
    if len(names) != len(header) or required - names.keys() or (COMBINED in names and (ACTIVITY in names or GOAL in names)):
        raise ValueError(f'3-1 列名の重複・不一致。必須列の不足 {sorted(required - names.keys())}')
    years = [(idx, y) for y, idx in names.items() if re.fullmatch(r'[0-9]{4}', y) and int(y) >= year - recent]
    pending = {}
    seen_pids = set()
    for record, row in enumerate(reader, 2):
        loc = f'3-1 レコード{record}'
        if len(row) != len(header):
            raise ValueError(f'{loc} 列数が不正です')
        pid = row[names[PID]].strip()
        if not pid or row[names['事業年度']].strip() != str(year):
            raise ValueError(f'{loc} 事業IDまたは事業年度が不正です')
        seen_pids.add(pid)
        meta = {key: row[names[col]].strip() for key, col in FIELDS.items()}
        if COMBINED in names:
            meta['goal'] = row[names[COMBINED]].strip()
        else:
            activity, goal = row[names[ACTIVITY]].strip(), row[names[GOAL]].strip()
            if activity and goal:
                raise ValueError(f'{loc} 活動と目標が同じ行にあります')
            meta['goal'] = activity or goal
        label = row[names[ROLE]].strip()
        values = {y: row[j].strip() for j, y in years if row[j].strip()}
        if not label and not pending and not values:
            if not any(meta.values()):  # 事業の共通欄だけが入った空行
                continue
            if meta['kind'] == 'アクティビティ' and meta['goal']:
                yield pid, meta, {k: {} for k in SERIES}
                continue
        role = ROLES.get(label)
        if role != SERIES[len(pending)] or meta['kind'] not in ('アウトプット', 'アウトカム'):
            raise ValueError(f'{loc} 事業{pid} 行種別・順序が不正です {label!r}（想定 {SERIES[len(pending)]}）')
        # 同じ番号・同じ名称でも目標値や達成率が異なる原票がある。4行の境界を越えて結合しない。
        if not pending:
            first = (pid, meta)
        elif first != (pid, meta):
            raise ValueError(f'{loc} 事業{pid} 指標の4行内で項目が一致しません')
        pending[role] = values
        if len(pending) == len(SERIES):
            yield pid, meta, pending
            pending = {}
    if pending:
        raise ValueError('3-1 最後の指標の4行がそろっていません')
    if expected_pids is not None and seen_pids != expected_pids:
        raise ValueError(f'3-1 と4-1の事業IDが一致しません（差異 {len(seen_pids ^ expected_pids)}件）')


def read_indicators(path: Path, year: int, recent: int = 6, *, expected_pids=None):
    if recent < 1:
        raise ValueError('--recent は1以上を指定してください')
    out = defaultdict(list)
    seen = defaultdict(list)
    duplicates = 0
    with path.open(encoding='utf-8-sig', newline='') as f:
        for pid, meta, series in _blocks(csv.reader(f, strict=True), year, recent, expected_pids):
            # 記載事項と保持する全年度系列が同じものだけを1件にまとめる。
            same = seen[(pid, *meta.values())]
            if any(all(item[k] == series[k] for k in SERIES) for item in same):
                duplicates += 1
                continue
            for key in ('indicator', 'source', 'qualitativeResult'):
                if re.fullmatch(r'[-ー―－–—]+', meta[key]):
                    meta[key] = ''
            item = {**meta, **series, 'latestActual': _latest(series['actual']),
                    'latestRate': _latest(series['rate'], numeric=True)}
            if same:
                same[0]['variant'] = 1
                item['variant'] = len(same) + 1
            same.append(item)
            out[pid].append(item)
    if not any(str(year - 1) in i['actual'] for items in out.values() for i in items):
        raise ValueError(f'3-1 {year - 1}年度の実績値が全件空です')
    print(f'  3-1 同一内容の重複 {duplicates}件 / 同じ項目で異なる系列 {sum(len(v) > 1 for v in seen.values())}組')
    return {pid: {'indicators': items, 'counts': _counts(items)} for pid, items in out.items()}
