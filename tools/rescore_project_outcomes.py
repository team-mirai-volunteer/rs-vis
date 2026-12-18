"""成果設計・検証可能性を分離して再採点する。既定は通信なしの点検のみ。

score-project-quality-ai.py --export-outcome-inputs DIR で作成した入力だけを使う。
処理中や通信断の料金は上限見積もりで予約し、実費を確認できた分だけ差額を解放する。
同じデータの続きは同じディレクトリを使うこと。公開データは一切変更しない。
"""
import argparse
import concurrent.futures
from contextlib import closing
from decimal import Decimal, ROUND_CEILING
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import urllib.error
import urllib.request

MODEL = 'openai/gpt-5.6-luna'
PROVIDER = 'OpenAI'
AXES = ('design', 'evidence')
NANO = 10**9
URL = 'https://openrouter.ai/api/v1/chat/completions'
PARAMS = dict(
    model=MODEL, temperature=0, max_tokens=8192, reasoning={'effort': 'low'},
    response_format={'type': 'json_object'},
    provider=dict(only=[PROVIDER], allow_fallbacks=False, data_collection='deny', zdr=True,
                  max_price={'prompt': 0.21, 'completion': 1.21}),
)


def encode(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def request_body(source, pids):
    text = '\n\n'.join(f"【事業ID {pid}】{source['inputs'][pid]}" for pid in pids)
    prompt = source['header'] + text + source['trailer']
    return encode(dict(**PARAMS, messages=[dict(role='system', content=source['system']),
                                           dict(role='user', content=prompt)]))


def reserve(body):
    # 1 byte あたり最大1 tokenに役割等の余白。入力単価はキャッシュ書込の割増を含む。
    # 予約単価は経路の上限 (0.21, 1.21 USD/M tokens) より高めに置く。
    return (len(body) + 1024) * 420 + PARAMS['max_tokens'] * 1500


def amount(cost):
    value = Decimal(str(cost))
    if not value.is_finite() or value < 0:
        raise ValueError('利用額が不明です')
    return int((value * NANO).to_integral_value(rounding=ROUND_CEILING))


def parse_response(raw, pids, *, recover=False):
    """事業IDと2軸が揃った判定だけを返す。IDが曖昧な応答は部分採用もしない。"""
    if raw['model'] != MODEL or raw['provider'] != PROVIDER:
        raise ValueError('想定外のモデル・提供元')
    choice, = raw['choices']
    if choice['finish_reason'] != 'stop':
        raise ValueError('採点が途中で終了')
    data = json.loads(choice['message']['content'])
    if not isinstance(data, dict) or set(data) != set(AXES) or len(set(pids)) != len(pids):
        raise ValueError('評価軸の過不足')
    accepted = {pid: {} for pid in pids}
    for axis in AXES:
        seen = set()
        if not isinstance(data[axis], list):
            raise ValueError('評価軸が配列ではありません')
        for item in data[axis]:
            pid = str(item['pid'])
            if pid not in accepted or pid in seen:
                raise ValueError('異なる事業IDまたは重複')
            seen.add(pid)
            score, nearest, finding = item.get('score'), item.get('nearestAnchor'), item.get('finding')
            if (type(score) is not int or not 0 <= score <= 10 or
                    type(nearest) is not int or nearest not in range(0, 11, 2) or
                    not isinstance(finding, str) or not 1 <= len(finding.strip()) <= 40 or
                    '\n' in finding or '\r' in finding):
                if recover:
                    continue
                raise ValueError(f'採点形式を確認してください PID {pid} {axis}')
            accepted[pid][axis] = dict(score=score, nearestAnchor=nearest, finding=finding.strip())
        if not recover and seen != set(pids):
            raise ValueError('事業IDの欠落')
    return {pid: row for pid, row in accepted.items() if len(row) == len(AXES)}


def init_db(db):
    db.execute('''CREATE TABLE IF NOT EXISTS calls (
                 id INTEGER PRIMARY KEY, fingerprint TEXT NOT NULL, pids TEXT NOT NULL,
                 cost INTEGER NOT NULL, status TEXT NOT NULL, response BLOB)''')


def used(db):
    return db.execute('SELECT COALESCE(SUM(cost),0) FROM calls').fetchone()[0]


def book(db, fingerprint, pids, bound, limit):
    # BEGIN IMMEDIATE で複数ワーカー・プロセス間でも未精算額を二重に使わない。
    with db:
        db.execute('BEGIN IMMEDIATE')
        if used(db) + bound > limit:
            return None
        cur = db.execute('INSERT INTO calls (fingerprint,pids,cost,status) VALUES (?,?,?,?)',
                         (fingerprint, ','.join(pids), bound, 'reserved'))
        return cur.lastrowid


def charge(db, call, status, raw=None):
    cost = amount(raw['usage']['cost']) if raw is not None else None
    with db:
        db.execute('UPDATE calls SET cost=COALESCE(?,cost), status=?, response=? WHERE id=?',
                   (cost, status, encode(raw) if raw is not None else None, call))


def fetch(body):
    request = urllib.request.Request(URL, data=body, headers={
        'Authorization': 'Bearer ' + os.environ['OPENROUTER_API_KEY'],
        'Content-Type': 'application/json', 'X-Title': 'rs-vis quality scoring',
    })
    with urllib.request.urlopen(request, timeout=180) as res:
        return json.load(res)


def run_group(database, source, pids, limit):
    body = request_body(source, pids)
    bound = reserve(body)
    with closing(sqlite3.connect(database, timeout=30)) as db:
        call = book(db, digest(body), pids, bound, limit)
        if call is None:
            return 'limit'
        try:
            raw = fetch(body)
            cost = amount(raw['usage']['cost'])
        except Exception as exc:
            # 送信後に結果を確認できなければ全額を予約したままにする。自動再送はしない。
            status = f'http {exc.code}' if isinstance(exc, urllib.error.HTTPError) else type(exc).__name__
            charge(db, call, status)
            return status
        try:
            parse_response(raw, pids)
        except (KeyError, TypeError, ValueError) as exc:
            charge(db, call, 'invalid', raw)
            return 'invalid ' + str(exc)[:90]
        charge(db, call, 'ok', raw)
        if cost > bound:
            raise RuntimeError('上限単価を再確認してください')
        return 'ok'


def collect(db, source):
    scores = {}
    for key, ids, response, status in db.execute(
            "SELECT fingerprint,pids,response,status FROM calls WHERE status IN ('ok','invalid') ORDER BY id"):
        pids = ids.split(',')
        if any(pid not in source['inputs'] for pid in pids) or digest(request_body(source, pids)) != key:
            continue
        try:
            valid = parse_response(json.loads(response), pids, recover=status == 'invalid')
        except (KeyError, TypeError, ValueError):
            if status == 'invalid':
                continue
            raise
        for pid, row in valid.items():
            scores.setdefault(pid, row)
    return scores


def drive(database, source, groups, workers, limit):
    # 進行中のリクエストをすべて精算してから次へ進める。連続エラー時の浪費を防ぐ。
    failures = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        for start in range(0, len(groups), workers):
            block = groups[start:start + workers]
            results = list(pool.map(lambda g: run_group(database, source, g, limit), block))
            with closing(sqlite3.connect(database)) as db:
                print(f'{start + len(block)}/{len(groups)} batches  予約含む累計 USD {used(db)/NANO:.8f}',
                      [result for result in results if result != 'ok'], flush=True)
            failures = failures + 1 if 'ok' not in results else 0
            if 'limit' in results or failures >= 2:
                return


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path)
    parser.add_argument('--live', action='store_true', help='有料の採点を実行')
    parser.add_argument('--limit-usd', type=Decimal, help='この台帳内の累計上限（米ドル）')
    parser.add_argument('--workers', type=int, default=5, choices=range(1, 17))
    parser.add_argument('--batch-size', type=int, default=10, choices=range(1, 16))
    parser.add_argument('--pids', help='対象の事業IDをカンマ区切りで指定')
    args = parser.parse_args()
    if args.live and (not os.environ.get('OPENROUTER_API_KEY') or args.limit_usd is None or
                      not args.limit_usd.is_finite() or args.limit_usd <= 0):
        parser.error('有料の実行には OPENROUTER_API_KEY と --limit-usd が必要です')
    content = args.input.read_bytes()
    source = json.loads(content)
    if source['schema'] != 2 or not source['inputs']:
        parser.error('成果データが空または未対応の形式です')
    pids = args.pids.split(',') if args.pids else sorted(source['inputs'], key=int)
    if len(set(pids)) != len(pids) or not set(pids).issubset(source['inputs']):
        parser.error('不明または重複する事業IDがあります')
    database = args.input.with_name(f"charges-{source['year']}.sqlite")
    with closing(sqlite3.connect(database, timeout=30)) as db:
        init_db(db)
        cached = collect(db, source)
        missing = [pid for pid in pids if pid not in cached]
        size = args.batch_size
        groups = [missing[i:i + size] for i in range(0, len(missing), size)]
        if args.live and groups:
            drive(database, source, groups, args.workers, int(args.limit_usd * NANO))
        rows = collect(db, source)
        output = args.input.with_name(f"scores-{source['year']}.json")
        result = dict(year=source['year'], schema=source['schema'], model=MODEL,
                      source=digest(content), scores=rows)
        temp = output.with_suffix('.tmp')
        temp.write_bytes(encode(result))
        temp.replace(output)
        print(f"{len(rows)}/{len(source['inputs'])}  台帳累計（未精算の予約含む） USD {used(db)/NANO:.9f}")
        if args.live and set(pids) - set(rows):
            raise SystemExit('未採点あり。台帳を確認してください。公開用データは未変更です。')


if __name__ == '__main__':
    main()
