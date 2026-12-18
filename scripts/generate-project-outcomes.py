#!/usr/bin/env python3
"""
成果目標・実績（3-1）と点検・評価（4-1）、関連事業（1-5）を事業単位に集約する。

背景:
  これまでパイプラインは 1系（基本情報）・2系（予算執行）・5系（支出先）しか取り込んでおらず、
  成果指標と点検所見を一切読んでいなかった。そのため AI 評価の「検証可能性」軸が
  事業概要の散文に数値が書かれているかで採点され、実際には達成率まで登録されている事業を
  「実績がない」と誤判定していた。

入力:
  data/year_{YEAR}/3-1_RS_{YEAR}_効果発現経路_目標・実績.csv   （long format・約13万行）
  data/year_{YEAR}/3-2_RS_{YEAR}_効果発現経路_目標のつながり.csv
  data/year_{YEAR}/4-1_RS_{YEAR}_点検・評価.csv
  data/year_{YEAR}/1-5_RS_{YEAR}_基本情報_関連事業.csv

出力:
  public/data/rs{YEAR}-project-outcomes.json   （AI 採点スクリプトの入力。点検・関連事業・ロジックモデル込み）
  public/data/rs{YEAR}-project-indicators.json （UI 用の軽量版。/api/project-indicators が読む。
                                                 成果目標・実績の指標だけに絞り、集計値も落とす。
                                                 前者は 50MB 超でサーバー関数に同梱しないため別出力にする）

3-1 の構造:
  指標1つにつき「1.目標年度 / 2.目標値 / 3.実績値 / 4.達成率」の4行があり、
  それぞれ 2007〜2060 の年度列に値が入る。番号は同じ段階内でも一意ではない。

実行:
  node scripts/download-rs-csv.mjs 2026 3-1 3-2 4-1 1-5
  python3 scripts/extract-rs-csv.py 2026
  python3 scripts/generate-project-outcomes.py --year 2026 --gzip
"""
import argparse
import csv
import gzip
import json
from collections import defaultdict
from pathlib import Path

from rs_project_indicators import OUTCOME_SCHEMA, read_indicators

parser = argparse.ArgumentParser(description='成果目標・実績／点検・評価の集約')
parser.add_argument('--year', type=int, default=2025)
parser.add_argument('--recent', type=int, default=6, help='保持する直近年度数（既定6）')
parser.add_argument('--gzip', action='store_true', help='配布用の .json.gz も更新する')
parser.add_argument('--output-dir', type=Path, help='照合用に出力先を変更する')
args = parser.parse_args()

YEAR = args.year
ROOT = Path(__file__).parent.parent
SRC = ROOT / 'data' / f'year_{YEAR}'
OUT_DIR = args.output_dir or ROOT / 'public' / 'data'
OUT = OUT_DIR / f'rs{YEAR}-project-outcomes.json'
OUT_SLIM = OUT_DIR / f'rs{YEAR}-project-indicators.json'

# UI 用の軽量版に残す指標の項目（types/project-indicators.ts と対応）
SLIM_KEYS = ('no', 'kind', 'period', 'goalType', 'goal', 'indicator', 'unit', 'direction',
             'source', 'qualitativeResult', 'target', 'actual', 'rate', 'variant')

GOALS_CSV = SRC / f'3-1_RS_{YEAR}_効果発現経路_目標・実績.csv'
LINKS_CSV = SRC / f'3-2_RS_{YEAR}_効果発現経路_目標のつながり.csv'
REVIEW_CSV = SRC / f'4-1_RS_{YEAR}_点検・評価.csv'
RELATED_CSV = SRC / f'1-5_RS_{YEAR}_基本情報_関連事業.csv'


def read_csv(path, *required):
    """採点材料の未取得・列変更を「未登録」として公開しない。"""
    with path.open(encoding='utf-8-sig', newline='') as f:
        reader = csv.reader(f, strict=True)
        header = next(reader, [])
        missing = {'予算事業ID', '事業年度', *required} - set(header)
        if missing or len(header) != len(set(header)):
            raise ValueError(f'{path.name} 列の重複・不足 {sorted(missing)}')
        pid, year = header.index('予算事業ID'), header.index('事業年度')
        rows = list(reader)
        if not rows:
            raise ValueError(f'{path.name} データ行がありません')
        for n, r in enumerate(rows, 2):
            if len(r) != len(header) or not r[pid].strip() or r[year].strip() != str(YEAR):
                raise ValueError(f'{path.name} レコード{n} 列数・事業ID・事業年度が不正です')
        return header, rows


def build_reviews():
    header, rows = read_csv(REVIEW_CSV, '事業所管部局による点検・改善ー点検結果', '外部有識者による点検ー所見', '行政事業レビュー推進チームの所見')
    idx = {name: i for i, name in enumerate(header)}

    def col(r, name):
        i = idx.get(name)
        return r[i].strip() if (i is not None and i < len(r)) else ''

    out = {}
    for r in rows:
        pid = r[idx['予算事業ID']].strip()
        out[pid] = {
            'selfCheck': col(r, '事業所管部局による点検・改善ー点検結果'),
            'improvementDirection': col(r, '事業所管部局による点検・改善ー改善の方向性'),
            'effectAssessment': col(r, '事業所管部局による点検・改善－目標年度における効果測定に関する評価'),
            'expertYear': col(r, '外部有識者による点検ー最終実施年度'),
            'expertTarget': col(r, '外部有識者による点検ー点検対象'),
            'expertReason': col(r, '外部有識者による点検ー対象の理由'),
            'expertOpinion': col(r, '外部有識者による点検ー所見'),
            'publicProcess': col(r, '公開プロセス結果概要'),
            'teamOpinion': col(r, '行政事業レビュー推進チームの所見'),
            'teamOpinionDetail': col(r, '行政事業レビュー推進チームの所見の詳細'),
            'reflection': col(r, '所見を踏まえた改善点／概算要求における反映状況'),
            'reflectionDetail': col(r, '所見を踏まえた改善点／概算要求における反映状況の詳細'),
        }
    return out


def build_related():
    """1-5 関連事業。列は 番号 / 関連事業の事業ID / 事業名 / 関連性。空行が多いので中身のある行だけ拾う。"""
    header, rows = read_csv(RELATED_CSV, '関連事業の事業ID', '関連事業の事業名', '関連性')
    idx = {name: i for i, name in enumerate(header)}
    ci = idx.get('関連事業の事業ID')
    cn = idx.get('関連事業の事業名')
    cr = idx.get('関連性')
    out = defaultdict(list)
    for r in rows:
        pid = r[idx['予算事業ID']].strip()
        rid = r[ci].strip() if (ci is not None and ci < len(r)) else ''
        rname = r[cn].strip() if (cn is not None and cn < len(r)) else ''
        rel = r[cr].strip() if (cr is not None and cr < len(r)) else ''
        if not (rid or rname):
            continue
        out[pid].append({'projectId': rid, 'name': rname, 'relation': rel})
    return out


def build_links(expected_pids):
    """3-2 目標のつながり。派生元→派生先の有向グラフ。成果設計のロジックモデルそのもの。"""
    header, rows = read_csv(
        LINKS_CSV, '派生元ー種別（アクティビティ・アウトプット・アウトカム）',
        '派生先ー種別（アクティビティ・アウトプット・アウトカム）',
        '派生元ーアクティビティ・アウトプット・アウトカムの番号',
        '派生先ーアクティビティ・アウトプット・アウトカムの番号',
        '派生元ーアクティビティの内容/ 活動目標／成果目標', '派生先ー 活動目標／成果目標',
        '後続アウトカムへのつながり', 'アウトカムを複数段階で設定できない理由',
    )
    idx = {name: i for i, name in enumerate(header)}
    seen_pids = {r[idx['予算事業ID']].strip() for r in rows}
    if seen_pids != expected_pids:
        raise ValueError(f'3-2 と4-1の事業IDが一致しません（差異 {len(seen_pids ^ expected_pids)}件）')

    def col(r, name):
        i = idx.get(name)
        return r[i].strip() if (i is not None and i < len(r)) else ''

    out = defaultdict(lambda: {'links': [], 'noMultiStageReason': ''})
    for r in rows:
        pid = r[idx['予算事業ID']].strip()
        src_kind = col(r, '派生元ー種別（アクティビティ・アウトプット・アウトカム）')
        dst_kind = col(r, '派生先ー種別（アクティビティ・アウトプット・アウトカム）')
        if not (src_kind or dst_kind):
            continue
        out[pid]['links'].append({
            'fromNo': col(r, '派生元ーアクティビティ・アウトプット・アウトカムの番号'),
            'fromKind': src_kind,
            'from': col(r, '派生元ーアクティビティの内容/ 活動目標／成果目標')[:80],
            'toNo': col(r, '派生先ーアクティビティ・アウトプット・アウトカムの番号'),
            'toKind': dst_kind,
            'to': col(r, '派生先ー 活動目標／成果目標')[:80],
            'toNextOutcome': col(r, '後続アウトカムへのつながり')[:80],
        })
        reason = col(r, 'アウトカムを複数段階で設定できない理由')
        if reason and not out[pid]['noMultiStageReason']:
            out[pid]['noMultiStageReason'] = reason[:200]

    # つながりの型を集計（活動→成果まで一本で通っているかを機械的に判定できるようにする）
    for pid, d in out.items():
        kinds = defaultdict(int)
        for l in d['links']:
            kinds[f"{l['fromKind']}→{l['toKind']}"] += 1
        d['counts'] = {
            'total': len(d['links']),
            'byPath': dict(kinds),
            'reachesOutcome': sum(1 for l in d['links'] if l['toKind'] == 'アウトカム'),
            'outcomeToOutcome': kinds.get('アウトカム→アウトカム', 0),
        }
    return out


def main():
    print(f'年度: {YEAR} / 入力: {SRC}')
    reviews = build_reviews()
    # 指標・接続が未記載でも3-1/3-2には事業の共通欄だけの行がある。
    # ファイル途中で取得が切れた場合に、収録外の事業を未登録として採点しない。
    goals = read_indicators(GOALS_CSV, YEAR, args.recent, expected_pids=set(reviews))
    related = build_related()
    links = build_links(set(reviews))

    if not links:
        raise ValueError('3-2 目標のつながりが全件空です')
    pids = set(goals) | set(reviews) | set(related) | set(links)
    result = {}
    for pid in sorted(pids, key=int):
        g = goals.get(pid, {'indicators': [], 'counts': {}})
        result[pid] = {
            'outcomeSchema': OUTCOME_SCHEMA,
            'indicators': g['indicators'],
            'indicatorCounts': g['counts'],
            'review': reviews.get(pid),
            'relatedProjects': related.get(pid, []),
            'logicModel': links.get(pid),
        }

    OUT.parent.mkdir(parents=True, exist_ok=True)

    # UI 用の軽量版。指標が 1 つも無い事業は載せない（API は 404 を返し、画面は節を出さない）
    slim = {}
    for pid, v in result.items():
        if not v['indicators']:
            continue
        slim[pid] = {'indicators': [{k: i[k] for k in SLIM_KEYS if k in i} for i in v['indicators']]}
    for path, data in ((OUT, result), (OUT_SLIM, slim)):
        raw = json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8')
        path.write_bytes(raw)
        if args.gzip:
            path.with_suffix('.json.gz').write_bytes(gzip.compress(raw, compresslevel=6, mtime=0))

    n_ind = sum(len(v['indicators']) for v in result.values())
    n_actual = sum(v['indicatorCounts'].get('withActual', 0) for v in result.values())
    n_outcome_actual = sum(v['indicatorCounts'].get('outcomeWithActual', 0) for v in result.values())
    n_expert = sum(1 for v in result.values() if (v['review'] or {}).get('expertOpinion'))
    size_mb = OUT.stat().st_size / 1e6
    print(f'  事業数        : {len(result):,}')
    print(f'  指標          : {n_ind:,}（実績値あり {n_actual:,} / うちアウトカム {n_outcome_actual:,}）')
    print(f'  外部有識者所見 : {n_expert:,}事業')
    n_link = sum(1 for v in result.values() if v.get('logicModel'))
    n_reach = sum(1 for v in result.values()
                  if ((v.get('logicModel') or {}).get('counts') or {}).get('reachesOutcome'))
    print(f'  関連事業      : {sum(1 for v in result.values() if v["relatedProjects"]):,}事業')
    print(f'  ロジックモデル : {n_link:,}事業（アウトカムまで到達 {n_reach:,}）')
    print(f'出力: {OUT.name} ({size_mb:.1f}MB)')
    print(f'出力: {OUT_SLIM.name} ({OUT_SLIM.stat().st_size / 1e6:.1f}MB・{len(slim):,}事業)')


if __name__ == '__main__':
    main()
