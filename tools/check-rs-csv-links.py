"""公式ZIPと配布先一覧を照合する。原本を保存せず、更新や差し替えは手動で確認する。"""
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


if __name__ == "__main__":
    path = Path(__file__).resolve().parents[1] / "public" / "rs-csv-links.json"
    entries = json.loads(path.read_text(encoding="utf-8"))["files"]
    failed = 0
    for entry in entries:
        try:
            verify(entry)
        except (OSError, ValueError, BadZipFile) as error:
            failed += 1
            print(entry["filename"], error, entry["sourcePage"], flush=True)
    print(f"{len(entries)}件中{len(entries) - failed}件が一致")
    raise SystemExit(1 if failed else 0)
