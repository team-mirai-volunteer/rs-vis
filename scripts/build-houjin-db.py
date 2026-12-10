#!/usr/bin/env python3
"""
国税庁 法人番号公表サイトの全件データ（CSV形式・Unicode・全国）から data/houjin.db を作る。

  1. https://www.houjin-bangou.nta.go.jp/download/zenken/ の「CSV形式・Unicode」→「全国」の zip を取得
     （フォームの POST でしか取れない。トークンをページから読んで event=download&selDlFileNo=<番号> を送る）
  2. python scripts/build-houjin-db.py <zip のパス>

出力: data/houjin.db（SQLite・約1GB。.gitignore 対象。Vercel の関数に同梱しないこと: scripts/check-function-traces.mjs）
  houjin(corporate_number PK, name, type_code, prefecture, city, street, closed_date, closed_reason,
         successor, furigana, assigned_date, updated_date)
  - type_code は国税庁の法人種別（3桁: 101 国の機関 / 201 地方公共団体 / 301 株式会社 / 399 その他の設立登記法人 …）
  - 閉鎖した法人も残す（RS の支出先には過去に閉鎖・合併した法人の番号も載るため）
  - name は公表どおりの商号（正規化しない。突合側で正規化する: generate-recipient-resolution.py）

使う側: scripts/generate-recipient-resolution.py（名寄せ・番号補完）、scripts/analyze-houjin-quality.py
列の定義: 法人番号公表サイト「法人番号システム Web-API のリクエストの設定方法及び提供データの内容について」の全件データの項目
"""
import csv
import io
import sqlite3
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'data' / 'houjin.db'

# 全件データ（ヘッダ無し）の列位置（0 始まり）
C_CN, C_UPDATED, C_NAME, C_KIND, C_PREF, C_CITY, C_STREET = 1, 4, 6, 8, 9, 10, 11
C_CLOSE_DATE, C_CLOSE_REASON, C_SUCCESSOR, C_ASSIGNED, C_LATEST, C_FURIGANA = 18, 19, 20, 22, 23, 28


def main():
    if len(sys.argv) != 2:
        sys.exit('使い方: python scripts/build-houjin-db.py <全件データ zip>')
    src = Path(sys.argv[1])
    tmp = OUT.with_suffix('.db.tmp')
    tmp.unlink(missing_ok=True)
    conn = sqlite3.connect(tmp)
    conn.executescript('''
      PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;
      CREATE TABLE houjin (
        corporate_number TEXT PRIMARY KEY, name TEXT NOT NULL, type_code TEXT, prefecture TEXT, city TEXT, street TEXT,
        closed_date TEXT, closed_reason TEXT, successor TEXT, furigana TEXT, assigned_date TEXT, updated_date TEXT
      );
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
    ''')
    with zipfile.ZipFile(src) as z:
        name = next(n for n in z.namelist() if n.endswith('.csv'))
        with z.open(name) as f:
            reader = csv.reader(io.TextIOWrapper(f, encoding='utf-8-sig', newline=''))
            batch, n = [], 0
            for r in reader:
                if len(r) <= C_FURIGANA or r[C_LATEST] not in ('1', ''):
                    continue
                batch.append((r[C_CN], r[C_NAME], r[C_KIND] or None, r[C_PREF] or None, r[C_CITY] or None, r[C_STREET] or None,
                              r[C_CLOSE_DATE] or None, r[C_CLOSE_REASON] or None, r[C_SUCCESSOR] or None,
                              r[C_FURIGANA] or None, r[C_ASSIGNED] or None, r[C_UPDATED] or None))
                if len(batch) >= 100_000:
                    conn.executemany('INSERT OR REPLACE INTO houjin VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', batch)
                    n += len(batch)
                    batch.clear()
                    print(f'  {n:,}', flush=True)
            conn.executemany('INSERT OR REPLACE INTO houjin VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', batch)
            n += len(batch)
    conn.executemany('INSERT INTO meta VALUES (?, ?)', [('source', src.name), ('csv', name), ('rows', str(n))])
    print('索引を作成中…', flush=True)
    conn.execute('CREATE INDEX houjin_name ON houjin(name)')
    conn.commit()
    conn.close()
    tmp.replace(OUT)
    print(f'wrote {OUT.relative_to(ROOT)}: {n:,} 法人（{name}）')


if __name__ == '__main__':
    main()
