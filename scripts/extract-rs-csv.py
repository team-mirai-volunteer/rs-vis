"""RSシステムのCSV ZIP（data/download/RS_{年度}/）を data/year_{年度}/ に UTF-8 CSV として展開する。

使用法: python scripts/extract-rs-csv.py <RS年度>
ZIP内CSVは UTF-8(BOM) または Shift_JIS。文字コードを判定して UTF-8（BOM無し）で書き出す。
ヘッダの括弧は全角のまま残す（読み取り側 scripts/csv-reader.ts が NFKC で吸収する）。
"""
import csv, io, sys, zipfile
from pathlib import Path

# Windows のコンソール（cp932）でも ✅ などを出力できるようにする
sys.stdout.reconfigure(encoding='utf-8')


def entry_name(info: zipfile.ZipInfo) -> str:
    """ZIP 内のファイル名。UTF-8 フラグの無い名前は Python が cp437 として読むので、Shift_JIS として読み直す"""
    if info.flag_bits & 0x800:
        return info.filename
    try:
        return info.filename.encode('cp437').decode('cp932')
    except (UnicodeEncodeError, UnicodeDecodeError):
        return info.filename

# 年度によって列名だけが変わった列を、パイプラインが参照する従来の名前に戻す（ヘッダ行のみ）。
# 2026年版で 2-1 の合計列が「（合計）」→「（一般会計・特別会計合計）」、5-1 の「落札率」→「落札率（％）」に改名された。
# なお 2026年版の 2-1 には「翌年度への繰越し（合計）」列が無い（読み取り側では 0 扱いになる）。
HEADER_ALIASES = {
    '当初予算（一般会計・特別会計合計）': '当初予算（合計）',
    '補正予算（一般会計・特別会計合計）': '補正予算（合計）',
    '前年度から繰越し（一般会計・特別会計合計）': '前年度からの繰越し（合計）',
    '予備費等（一般会計・特別会計合計）': '予備費等（合計）',
    '計（一般会計・特別会計歳出予算現額合計）': '計（歳出予算現額合計）',
    '執行額（一般会計・特別会計合計）': '執行額（合計）',
    '翌年度要求額（一般会計・特別会計合計）': '翌年度要求額（合計）',
    '落札率（％）': '落札率',
}


def canonicalize_header(text: str) -> str:
    """1行目（ヘッダ）の列名だけを HEADER_ALIASES で置き換える。列名に改行やカンマは無い前提"""
    head, sep, rest = text.partition('\n')
    cr = head.endswith('\r')
    cols = (head[:-1] if cr else head).split(',')
    cols = [HEADER_ALIASES.get(c.strip('"'), c) for c in cols]
    return ','.join(cols) + ('\r' if cr else '') + sep + rest


# 2-1（予算・執行サマリ）の事業×予算年度ごとの合計列。
# 2025年版までは「合計行（会計の内訳は空）＋会計ごとの内訳行（合計列は空）」の形だったが、
# 2026年版は会計ごとの行それぞれに同じ合計値が重ねて入っている。合計列を行ごとに足す読み取り側が
# 二重計上しないよう、同じ事業×予算年度の2行目以降の合計列を空にして従来の形に揃える。
SUMMARY_TOTAL_COLUMNS = [
    '当初予算（合計）', '補正予算（合計）', '前年度からの繰越し（合計）', '予備費等（合計）',
    '計（歳出予算現額合計）', '執行額（合計）', '執行率', '翌年度への繰越し(合計）', '翌年度要求額（合計）',
    '主な増減理由', 'その他特記事項',
]


def dedupe_summary_totals(text: str) -> tuple[str, int]:
    """2-1 の合計列を事業×予算年度ごとに1回だけ残す。戻り値は（CSV本文, 空にした行数）"""
    rows = list(csv.reader(io.StringIO(text, newline='')))
    header = rows[0]
    key_idx = [header.index('予算事業ID'), header.index('予算年度')]
    total_idx = [header.index(c) for c in SUMMARY_TOTAL_COLUMNS if c in header]
    seen, cleared = set(), 0
    for row in rows[1:]:
        if len(row) != len(header):
            continue
        key = tuple(row[i] for i in key_idx)
        if key in seen:
            if any(row[i] != '' for i in total_idx):
                cleared += 1
            for i in total_idx:
                row[i] = ''
        seen.add(key)
    out = io.StringIO(newline='')
    csv.writer(out, lineterminator='\r\n').writerows(rows)
    return out.getvalue(), cleared


# 5-1（支出情報）の行の種類と、それぞれが持つ列（2025年版までの形）。
# 2025年版まで: ブロック行（支出先名が空）・支出先行（支出先の合計支出額あり）・契約行（契約概要・金額あり）が別々の行。
# 2026年版: 1行目にブロック・支出先・最初の契約がまとめて入り、2件目以降の契約だけが別行になる。
# 読み取り側は空欄の有無で行の種類を見分けているので、2025年版までの3種類の行に分け直す。
SPEND_BLOCK_COLUMNS = ['支出先ブロック番号', '支出先ブロック名', '支出先の数', '事業を行う上での役割', 'ブロックの合計支出額']
SPEND_RECIPIENT_ID_COLUMNS = ['支出先名', '法人番号', '所在地', '法人種別', 'その他支出先']
SPEND_CONTRACT_COLUMNS = [
    '契約概要', '金額', '契約方式等', '具体的な契約方式等', '入札者数', '落札率',
    '一者応札・一者応募又は競争性のない随意契約となった理由及び改善策（支出額10億円以上）', 'その他の契約',
]


def split_spending_rows(text: str) -> tuple[str, int]:
    """2026年版以降の 5-1 を2025年版までの行構成に分け直す。戻り値は（CSV本文, 分けた元行の数）"""
    rows = list(csv.reader(io.StringIO(text, newline='')))
    header = rows[0]
    idx = {c: i for i, c in enumerate(header)}
    name, block_total, recipient_total = idx['支出先名'], idx['ブロックの合計支出額'], idx['支出先の合計支出額']
    # 共通列 = ブロック番号より前の列
    common = list(range(idx['支出先ブロック番号']))
    if not any(len(r) == len(header) and r[name] and r[block_total] for r in rows[1:]):
        return text, 0  # 従来の形（ブロック行と支出先行が別）なら触らない

    def make(src, cols):
        out = [''] * len(header)
        for i in common:
            out[i] = src[i]
        for c in cols:
            out[idx[c]] = src[idx[c]]
        return out

    result, split = [header], 0
    for r in rows[1:]:
        if len(r) != len(header):
            result.append(r)
            continue
        has_contract = any(r[idx[c]] for c in ('契約概要', '金額'))
        parts = []
        if r[block_total] or not r[name]:
            parts.append(make(r, SPEND_BLOCK_COLUMNS))
        if r[name] and (r[recipient_total] or not has_contract):
            parts.append(make(r, ['支出先ブロック番号', *SPEND_RECIPIENT_ID_COLUMNS, '支出先の合計支出額']))
        if r[name] and has_contract:
            parts.append(make(r, ['支出先ブロック番号', *SPEND_RECIPIENT_ID_COLUMNS, *SPEND_CONTRACT_COLUMNS]))
        if len(parts) > 1:
            split += 1
        result.extend(parts)
    out = io.StringIO(newline='')
    csv.writer(out, lineterminator='\r\n').writerows(result)
    return out.getvalue(), split


year = sys.argv[1] if len(sys.argv) > 1 else None
if not year or not year.isdigit():
    print('使用法: python scripts/extract-rs-csv.py <RS年度>'); sys.exit(1)
src = Path('data/download') / f'RS_{year}'
dst = Path('data') / f'year_{year}'
dst.mkdir(parents=True, exist_ok=True)
zips = sorted(src.glob('*.zip'))
if not zips:
    print(f'{src} に ZIP がありません'); sys.exit(1)
for z in zips:
    with zipfile.ZipFile(z) as zf:
        csvs = [i for i in zf.infolist() if entry_name(i).lower().endswith('.csv')]
        for info in zf.infolist():
            name = entry_name(info)
            if not name.lower().endswith('.csv'):
                continue
            raw = zf.read(info)
            for enc in ('utf-8-sig', 'cp932'):
                try:
                    text = raw.decode(enc); break
                except UnicodeDecodeError:
                    text = None
            if text is None:
                print(f'  ❌ {name}: 文字コード判定失敗'); continue
            text = canonicalize_header(text)
            if z.stem.startswith('2-1_'):
                text, cleared = dedupe_summary_totals(text)
                if cleared:
                    print(f'  ℹ️ {z.stem}: 会計ごとに重複していた合計列を {cleared} 行で空にした')
            if z.stem.startswith('5-1_'):
                text, split = split_spending_rows(text)
                if split:
                    print(f'  ℹ️ {z.stem}: ブロック・支出先・契約がまとまった {split} 行を従来の行構成に分けた')
            # Shift_JIS の2バイト目が 0x5C（\）の文字（「予」など）は ZIP 読み込みで区切り文字として扱われ名前が切れるので、
            # CSV が1つだけの ZIP は ZIP 自体の名前（ダウンロード時の正しい日本語名）を使う
            out = dst / (f'{z.stem}.csv' if len(csvs) == 1 else Path(name).name)
            out.write_text(text, encoding='utf-8', newline='')
            print(f'  ✅ {out.name} ({len(raw)/1024/1024:.1f} MB, {enc})')
