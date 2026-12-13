"""Validate Astra judgments and compare to the frozen 2026 scores after inference."""
import json
import math
import re
import sys
from pathlib import Path


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def combine(identify, purpose):
    if identify is None or purpose is None:
        return None
    return math.floor((identify * 55 + purpose * 45) / 100 + 0.5)


def transparency(rec, runs, paid):
    labels = []
    for count, pair in runs:
        if type(count) is not int or not 1 <= count <= len(rec) or not re.fullmatch("[0-3]{2}", pair):
            raise ValueError(f"Invalid run {count}, {pair}")
        labels.extend([pair] * count)
    if len(labels) != len(rec):
        raise ValueError(f"Expected {len(rec)} judgments, got {len(labels)}")
    if not rec:
        return 0 if paid else None
    weights = [max(0, r.get("a2") or 0) for r in rec]
    if not sum(weights):
        weights = [1] * len(rec)
    points = [0, 40, 70, 100]
    return combine(*(round(sum(w * points[int(pair[i])] for w, pair in zip(weights, labels))
                           / sum(weights), 1) for i in range(2)))


def compare(packet, results):
    baseline = {r["pid"]: r for r in read("public/data/project-quality-scores-2026.json")}
    expected = {p.stem for p in packet.glob("[0-9]*.json")}
    if len(results) != len(expected) or {str(r["pid"]) for r in results} != expected:
        raise ValueError("Missing, duplicated or unexpected project")
    for r in results:
        pid = str(r["pid"])
        source = read(packet / f"{pid}.json")
        b = baseline[pid]
        if b["name"] != source["name"]:
            raise ValueError(pid)
        before = [b["designClarity"], b["evidenceReadiness"], combine(b["axisIdentify"], b["axisPurpose"]),
                  b["budgetProportionality"], b["necessity"]]
        after = []
        for key in ("design", "evidence", "transparency", "proportionality", "necessity"):
            if key == "transparency":
                score = transparency(source["recipients"], r[key], b["execAmount"] > 0)
                reason = r["transparencyReason"]
            else:
                score, reason = r[key] if r[key] is not None else (None, "対象額なし")
                missing = key == "proportionality" and not (b["budgetAmount"] or b["execAmount"])
                if (score is not None if missing else type(score) is not int or not 0 <= score <= 10):
                    raise ValueError((pid, key, score))
            if not reason.strip():
                raise ValueError((pid, key))
            after.append(score)
        if not r["question"].strip() or any(not s["url"].startswith("https://") or not s["note"].strip()
                                             for s in r["sources"]):
            raise ValueError(pid)
        print(pid, before, "->", after)


if __name__ == "__main__":
    compare(Path(sys.argv[1]), read(sys.argv[2]))
