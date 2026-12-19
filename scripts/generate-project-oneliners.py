#!/usr/bin/env python3
"""
事業ごとの「1行要約」（AI生成）を作る。評価一覧の事業詳細の見出しに出す。

  OPENROUTER_API_KEY=... python scripts/generate-project-oneliners.py
  python scripts/generate-project-oneliners.py --limit 40 --dry-run   # 試し（保存しない）

入力: public/data/rs{版}-project-details.json(.gz)（新しい版を優先。事業IDは年度をまたいで同じ）
出力: public/data/project-oneliners.json.gz（サーバ API だけが読むので raw は作らない）
       { metadata: {model, generatedAt, sheets, count}, items: { "<事業ID>": {text, sheetYear} } }
キャッシュ: data/cache/project-oneliner-cache-{モデル}.json（事業名・目的・概要が同じなら再利用）

要約は RS の記載（事業名・目的・現状・概要）だけから作り、評価や推測を足さない。
"""
import argparse
import gzip
import hashlib
import json
import os
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

parser = argparse.ArgumentParser(description='事業の1行要約（AI）')
parser.add_argument('--sheets', type=int, nargs='+', default=[2026, 2025, 2024], help='読む版（先に書いた版を優先）')
parser.add_argument('--model', default='google/gemini-3.5-flash-lite')
parser.add_argument('--base-url', default='https://openrouter.ai/api/v1')
parser.add_argument('--batch-size', type=int, default=20)
parser.add_argument('--concurrency', type=int, default=6)
parser.add_argument('--limit', type=int, default=0, help='先頭N事業だけ（0=全件）')
parser.add_argument('--pids', default='', help='カンマ区切りの事業IDだけ')
parser.add_argument('--dry-run', action='store_true', help='生成結果を表示するだけで出力ファイルを書かない')
parser.add_argument('--force', action='store_true', help='キャッシュを無視')
args = parser.parse_args()

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / 'public' / 'data'
OUT = DATA / 'project-oneliners.json.gz'
SLUG = re.sub(r'[^A-Za-z0-9._-]', '-', args.model.split('/')[-1])
CACHE = ROOT / 'data' / 'cache' / f'project-oneliner-cache-{SLUG}.json'
MAX_CHARS = 60  # これを超える応答は捨てる（画面では1行に収める）

SYSTEM = """あなたは国の行政事業レビューシートを一般の人向けに要約する編集者です。
各事業について「誰に（何に）対して、何をする事業か」を日本語の1文・40字以内で書いてください。

規則:
- 事業名・目的・現状・概要に書かれていることだけを使う。数値・評価・推測・意見を足さない
- 具体的な行為（補助する・研修する・調査する・整備する・運営する 等）と対象を書く。「〜を推進する事業」のような抽象語だけで終えない
- 府省名・局名、「本事業は」「〜のため」の前置き、目的の長い引用は書かない
- 文末は「〜する。」ではなく体言止めか「〜する」で終える（句点なし）
- 略語は記載どおりでよいが、一般に通じにくいものは短く言い換える
- 情報が足りず書けない場合は空文字列にする

出力は {"results":[{"pid":"事業ID","text":"要約"}, ...]} のJSONのみ。入力のすべての事業IDを含める。"""


def load_details(sheet):
    raw, gz = DATA / f'rs{sheet}-project-details.json', DATA / f'rs{sheet}-project-details.json.gz'
    if raw.exists():
        return json.loads(raw.read_text(encoding='utf-8'))
    if gz.exists():
        return json.loads(gzip.decompress(gz.read_bytes()).decode('utf-8'))
    print(f'skip: rs{sheet}-project-details が無い', file=sys.stderr)
    return {}


def clip(s, n):
    s = re.sub(r'\s+', ' ', (s or '').strip())
    return s if len(s) <= n else s[:n] + '…'


def source_of(d):
    return {
        'name': d.get('projectName') or '',
        'purpose': clip(d.get('purpose'), 400),
        'issues': clip(d.get('currentIssues'), 250),
        'overview': clip(d.get('overview'), 500),
    }


def key_of(src):
    return hashlib.sha256(json.dumps(src, ensure_ascii=False, sort_keys=True).encode('utf-8')).hexdigest()[:24]


def clean(text):
    t = re.sub(r'\s+', ' ', str(text or '')).strip().strip('「」"\'')
    t = re.sub(r'[。．.]$', '', t)
    return t if 0 < len(t) <= MAX_CHARS else ''


def main():
    projects = {}  # pid -> (sheetYear, source)
    for sheet in args.sheets:
        for pid, d in load_details(sheet).items():
            if pid not in projects:
                projects[pid] = (sheet, source_of(d))
    pids = sorted(projects, key=lambda p: int(p) if p.isdigit() else 0)
    if args.pids:
        want = {p.strip() for p in args.pids.split(',') if p.strip()}
        pids = [p for p in pids if p in want]
    if args.limit:
        pids = pids[:args.limit]

    cache = {} if args.force or not CACHE.exists() else json.loads(CACHE.read_text(encoding='utf-8'))
    todo = [p for p in pids if key_of(projects[p][1]) not in cache]
    print(f'事業 {len(pids):,} 件 / キャッシュ済み {len(pids) - len(todo):,} / 生成 {len(todo):,}', flush=True)

    if todo:
        if not os.environ.get('OPENROUTER_API_KEY'):
            sys.exit('OPENROUTER_API_KEY が未設定です')
        from openai import OpenAI
        client = OpenAI(base_url=args.base_url, api_key=os.environ['OPENROUTER_API_KEY'], timeout=120.0, max_retries=2,
                        default_headers={'HTTP-Referer': 'https://github.com/rs-vis', 'X-Title': 'rs-vis project one-liners'})
        chunks = [todo[i:i + args.batch_size] for i in range(0, len(todo), args.batch_size)]

        def work(chunk):
            items = [{'pid': p, **projects[p][1]} for p in chunk]
            for attempt in range(3):
                try:
                    resp = client.chat.completions.create(
                        model=args.model, temperature=0, max_tokens=4096,
                        response_format={'type': 'json_object'},
                        messages=[{'role': 'system', 'content': SYSTEM},
                                  {'role': 'user', 'content': json.dumps(items, ensure_ascii=False)}])
                    text = (resp.choices[0].message.content or '').strip()
                    text = re.sub(r'^```[a-zA-Z]*|```$', '', text).strip()
                    out = {str(r.get('pid')): r.get('text') for r in json.loads(text).get('results', [])}
                    return {p: out[p] for p in chunk if p in out}
                except Exception as e:  # noqa: BLE001  一時的な失敗は再試行、最後は諦めて次回に回す
                    err = e
            print(f'  失敗（次回再試行）: {chunk[0]}〜 {err}', file=sys.stderr, flush=True)
            return {}

        done = 0
        with ThreadPoolExecutor(max_workers=max(1, args.concurrency)) as ex:
            for result in ex.map(work, chunks):
                for p, t in result.items():
                    cache[key_of(projects[p][1])] = t if isinstance(t, str) else ''
                done += 1
                if done % 10 == 0 or done == len(chunks):
                    print(f'  {done}/{len(chunks)} チャンク', flush=True)
                    if not args.dry_run:
                        CACHE.parent.mkdir(parents=True, exist_ok=True)
                        CACHE.write_text(json.dumps(cache, ensure_ascii=False), encoding='utf-8')

    items = {}
    for p in pids:
        t = clean(cache.get(key_of(projects[p][1]), ''))
        if t:
            items[p] = {'text': t, 'sheetYear': projects[p][0]}
    print(f'要約あり {len(items):,} / {len(pids):,} 件', flush=True)

    if args.dry_run:
        for p in pids[:40]:
            print(p, projects[p][1]['name'], '→', items.get(p, {}).get('text', '（なし）'))
        return
    if args.pids or args.limit:
        sys.exit('--pids / --limit のときは出力ファイルを書きません（--dry-run で確認してください）')
    payload = {'metadata': {'model': args.model, 'generatedAt': datetime.now(timezone.utc).isoformat(),
                            'sheets': args.sheets, 'count': len(items)}, 'items': items}
    OUT.write_bytes(gzip.compress(json.dumps(payload, ensure_ascii=False).encode('utf-8'), compresslevel=9))
    print(f'wrote {OUT.relative_to(ROOT)}')


if __name__ == '__main__':
    main()
