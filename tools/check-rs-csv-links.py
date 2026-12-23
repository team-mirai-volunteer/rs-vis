"""公式ZIPと配布先一覧を照合する。--save-zip 年版 コードの指定時だけ確認済みの原本を保存する。"""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile, BadZipFile


def verify(entry):
    url = entry["url"]
    if not url.startswith("https://rssystem.go.jp/files/"):
        raise ValueError("配布元が異なります")
    with urlopen(url, timeout=45) as response:
        data = response.read(entry["bytes"] + 1)
    if len(data) != entry["bytes"] or sha256(data).hexdigest() != entry["sha256"]:
        raise ValueError("確認時のZIPと異なります")
    with ZipFile(BytesIO(data)) as archive:
        names = [n for n in archive.namelist() if n.lower().endswith(".csv")]
        if len(names) != 1 or sha256(archive.read(names[0])).hexdigest() != entry["csvSha256"]:
            raise ValueError("確認時のCSVと異なります")
    return data


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--save-zip", nargs=2, metavar=("YEAR", "CODE"))
    args = parser.parse_args()
    path = Path(__file__).resolve().parents[1] / "public" / "rs-csv-links.json"
    entries = json.loads(path.read_text(encoding="utf-8"))["files"]
    if args.save_zip:
        year, code = args.save_zip
        entries = [entry for entry in entries if str(entry["sheetYear"]) == year and entry["code"] == code]
        if len(entries) != 1:
            parser.error("配布先一覧に対象のZIPが見つかりません")
    failed = 0
    for entry in entries:
        try:
            data = verify(entry)
            if args.save_zip:
                target = Path("data/download") / f"RS_{entry['sheetYear']}" / Path(entry["filename"]).name
                target.parent.mkdir(parents=True, exist_ok=True)
                if target.exists():
                    if target.read_bytes() != data:
                        raise ValueError(f"既存の {target} は別の版です")
                else:
                    target.write_bytes(data)
                print(target)
        except (OSError, ValueError, BadZipFile) as error:
            failed += 1
            print(entry["filename"], error, entry["sourcePage"], flush=True)
    print(f"{len(entries)}件中{len(entries) - failed}件が一致")
    raise SystemExit(1 if failed else 0)
