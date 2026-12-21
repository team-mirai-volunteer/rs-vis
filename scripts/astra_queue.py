"""Offline 2026 Astra queue. Run from the repository root with Python 3.10+."""
import argparse
import gzip
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

from astra_packet import build, rubric

ROOT = Path('data/astra-evaluation')
PUBLIC = Path('public/data')
BASE = PUBLIC / 'project-quality-scores-2026.json'
REC = PUBLIC / 'project-quality-recipients-2026.json'
RELEASE = PUBLIC / 'astra-quality-scores-2026.json.gz'
VERSION = 'v1'
MODEL = 'gpt-6.3-astra'
AXES = dict(design='designClarity', evidence='evidenceReadiness',
            proportionality='budgetProportionality', necessity='necessity')


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode()


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + '.tmp')
    tmp.write_bytes(value if isinstance(value, bytes) else encode(value))
    tmp.replace(path)


def check(ok, message):
    if not ok:
        raise ValueError(message)


def digest(value):
    return hashlib.sha256(value).hexdigest()


def text(value):
    return isinstance(value, str) and bool(value.strip())


def project(base, rows, result):
    """Validate and derive the compatibility fields from the original judgments."""
    check(result['pid'] == base['pid'], 'pid')
    item = dict(base)
    findings = {}
    for key, field in AXES.items():
        missing = key == 'proportionality' and not (base['execAmount'] or base['budgetAmount'])
        pair = result[key]
        if missing and pair is None:
            pair = [None, '対象年度の正の予算額・執行額なし']
        check(isinstance(pair, list) and len(pair) == 2 and text(pair[1]), key)
        score, findings[key] = pair
        check(score is None if missing else type(score) is int and 0 <= score <= 10, key)
        item[field] = score
    check(text(result['question']) and text(result['transparencyReason']), 'missing explanation')
    check(isinstance(result['sources'], list), 'sources')
    for source in result['sources']:
        url = urlsplit(source['url'])
        check(url.scheme == 'https' and url.hostname and text(source['note']), 'source')
    check(isinstance(result['transparency'], list), 'transparency')
    labels = []
    for count, pair in result['transparency']:
        check(type(count) is int and 0 < count <= len(rows) - len(labels)
              and re.fullmatch('[0-3]{2}', pair), 'recipient run')
        labels.extend([pair] * count)
    check(len(labels) == len(rows), 'recipient count')
    amounts = [max(0, r.get('a2') or 0) for r in rows]
    weights = amounts if sum(amounts) else [1] * len(rows)
    for i, axis, level in [(0,'axisIdentify','identifyLevelAvg'), (1,'axisPurpose','purposeLevelAvg')]:
        values = [int(pair[i]) for pair in labels]
        item[axis] = round(sum(w * (0,40,70,100)[v] for w,v in zip(weights,values))
                           / sum(weights), 1) if rows else None
        item[level] = round(sum(w*v for w,v in zip(amounts,values)) / sum(amounts), 2) if sum(amounts) else None
    item.update(aiSource=f'codex:{MODEL}:low:{VERSION}', effectiveLevel=item['designClarity'],
                axisEffective=item['designClarity']*10, effectiveReason=findings['design'],
                policyFindings=findings)
    weights = dict(axisIdentify=28, axisPurpose=22, axisBudget=15, axisEffective=35)
    active = [(item[k],w) for k,w in weights.items() if item.get(k) is not None]
    item['totalScore'] = round(sum(v*w for v,w in active)/sum(w for _,w in active),1)
    return item


def evaluate(prompt, rules, packet):
    cli = shutil.which('codex')
    check(cli, 'Codex CLI missing')
    env = {k:v for k,v in os.environ.items() if k not in ('OPENAI_API_KEY','CODEX_API_KEY','OPENROUTER_API_KEY')}
    auth = subprocess.run([cli,'login','status'], env=env, capture_output=True, timeout=30)
    check(auth.returncode == 0 and b'Logged in using ChatGPT' in auth.stdout + auth.stderr,
          'ChatGPT login required')
    with tempfile.TemporaryDirectory(prefix='rs-astra-') as tmp:
        folder = Path(tmp) / 'packet'
        save(folder / 'rubric.json', rules)
        for pid, data in packet.items():
            save(folder / (pid+'.json'), data)
        output = Path(tmp) / 'out.json'
        args = [cli,'exec','--skip-git-repo-check','-s','read-only','-m',MODEL,
                '-c','model_reasoning_effort="low"','-c','web_search="live"',
                '-o',str(output),'-']
        proc = subprocess.run(args, cwd=folder, env=env, input=prompt.encode(),
                              capture_output=True, timeout=1800)
        log = (proc.stdout+proc.stderr).decode('utf8','replace')
        check(proc.returncode == 0 and output.is_file(), 'Codex stopped: '+log[-350:])
        check(f'model: {MODEL}' in log and 'reasoning effort: low' in log, 'Unexpected model')
        return read(output)


def review(base, completed):
    """List the biggest movements first, keeping transparency on its own scale."""
    def axes(row):
        a, b = row['axisIdentify'], row['axisPurpose']
        t = 0 if row['execAmount'] else None
        if a is not None and b is not None:
            t = int((55*a + 45*b)/100 + 0.5)
        return {**{k:row.get(v) for k,v in AXES.items()}, 'transparency': t}

    changes = []
    for pid, item in completed.items():
        before, after = axes(base[pid]), axes(item)
        delta = {k:after[k]-before[k] for k in before if None not in (before[k], after[k])}
        largest = max((abs(v)/(10 if k=='transparency' else 1) for k,v in delta.items()), default=0)
        changes.append(dict(pid=pid, name=item['name'], before=before, after=after,
                            maxChangeOnTen=round(largest, 2)))
    return sorted(changes, key=lambda r:(-r['maxChangeOnTen'],int(r['pid'])))


def run(args):
    prompt = (ROOT / 'prompts' / (VERSION+'.md')).read_text(encoding='utf-8-sig')
    folder = ROOT / '2026' / VERSION
    scores = read(BASE)
    rows = read(REC)
    base = {s['pid']:s for s in scores}
    check(len(base)==len(scores)>0 and all(p.isdigit() and p in rows for p in base), 'Invalid cohort')
    files = [BASE, REC, Path('tests/fixtures/quality-evaluation-anchors.json')]
    files += [next(Path('data/year_2026').glob(key+'*.csv')) for key in ('1-2','2-1','3-1','4-1','5-2')]
    manifest = dict(year=2026, model=MODEL, effort='low', version=VERSION,
                    promptHash=digest(prompt.encode()), count=len(base),
                    files={p.name:digest(p.read_bytes()) for p in files})
    mpath = folder/'manifest.json'
    if mpath.exists():
        check(read(mpath)==manifest, 'Inputs changed. Restore snapshot or start a new version.')
    else:
        save(mpath, manifest)
    mid = digest(encode(manifest))
    results = folder/'results'
    errors = folder/'failures'
    completed = {}
    invalid = {}
    for path in results.glob('*.json'):
        pid = path.stem
        try:
            entry = read(path)
            check(entry['manifest']==mid and text(entry['evaluatedAt']), 'metadata')
            completed[pid] = project(base[pid], rows[pid], entry['result'])
        except (ValueError, KeyError, TypeError, AttributeError) as exc:
            invalid[pid] = str(exc)
    pending = [p for p in base if p not in completed]
    failed = {p.stem for p in errors.glob('*.json')} & set(pending)

    def progress():
        state = dict(total=len(base), done=len(completed), remaining=len(base)-len(completed),
                     failed=sorted(failed), invalid=invalid, ready=len(completed)==len(base) and not invalid)
        save(folder/'progress.json', state)
        print(json.dumps(state, ensure_ascii=False), flush=True)
        return state['ready']

    ready = progress()
    if args.action=='status':
        return
    check(not invalid, 'Quarantine invalid records before continuing')
    if args.action=='review':
        changes = review(base, completed)
        save(folder/'review.json', changes)
        for row in changes[:10]:
            print(row['pid'], row['name'], row['maxChangeOnTen'])
        return
    if args.action=='release':
        check(ready, 'Incomplete. No release written.')
        payload = dict(baseHash=manifest['files'][BASE.name], items=[completed[p] for p in base])
        save(RELEASE, gzip.compress(encode(payload), mtime=0))
        print(RELEASE)
        return
    pilot = args.action=='pilot'
    if pilot:
        initial = read(Path('docs/ai-review/astra-rescore-output.json'))
        selected = [r['pid'] for r in initial if r['pid'] in pending]
    else:
        selected = [p for p in pending if (p in failed)==(args.action=='retry')][:args.limit]
    if not selected:
        return
    # Read the large CSV files once per invocation. Construct anchors per batch.
    _, data = build(selected)
    for i in range(0,len(selected),args.batch):
        ids = selected[i:i+args.batch]
        batch = {p:data[p] for p in ids}
        print('PID', *ids, flush=True)
        try:
            for p in ids:
                check(data[p].get('name')==base[p]['name'], 'Name mismatch: '+p)
            answers = initial if pilot else evaluate(prompt, rubric(ids), batch)
            if not pilot:
                check(isinstance(answers, list) and all(
                    isinstance(r, dict) and str(r.get('pid')) in ids for r in answers), 'Unexpected PID')
        except Exception as exc:
            for p in ids:
                save(errors/(p+'.json'), {'error':str(exc)[:500]})
                failed.add(p)
            progress()
            raise
        for p in ids:
            try:
                answer, = [r for r in answers if str(r.get('pid'))==p]
                answer['pid'] = p
                item = project(base[p], rows[p], answer)
            except (ValueError, KeyError, TypeError, AttributeError) as exc:
                save(errors/(p+'.json'), {'error':str(exc)[:500]})
                failed.add(p)
                continue
            dt = '2026-12-13' if pilot else datetime.now(timezone.utc).isoformat()
            save(results/(p+'.json'), dict(manifest=mid, evaluatedAt=dt, batch=[r['pid'] for r in initial] if pilot else ids,
                                          result=answer))
            completed[p] = item
            failed.discard(p)
            (errors/(p+'.json')).unlink(missing_ok=True)
        progress()
        check(not failed.intersection(ids), 'Invalid response. Use retry.')


if __name__=='__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('action',choices=['pilot','status','run','retry','review','release'])
    parser.add_argument('--limit', type=int, default=5)
    parser.add_argument('--batch', type=int, choices=range(1,6), default=5)
    args = parser.parse_args()
    check(1 <= args.limit <= 100, 'limit: 1..100')
    lock = ROOT/'.lock'
    try:
        lock.mkdir()
    except FileExistsError:
        raise SystemExit(f'Queue locked: {lock}')
    try:
        run(args)
    except ValueError as exc:
        raise SystemExit(str(exc))
    finally:
        lock.rmdir()
