"""「自分で分析する」の作例と公開インターフェースを点検する。Python 3.10 以上。

引数なしでは手元のファイルだけを読む。--base-url は検証する政府予算ビューの URL。
--official-zip と --official-2026-zip には各年版の予算・執行サマリの ZIP を指定できる。
出力は比較用の観測値。--check では収録版の公開前検査に差があると終了コード 1 を返す。
--check と --base-url を併用すると、両方のMCP入口で全ツールを一度ずつ試す。
"""
import argparse
import csv
import gzip
import hashlib
import io
import json
import math
import re
import urllib.parse
import urllib.request
import zipfile
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"


def dataset(name):
    with gzip.open(PUBLIC / "data" / (name + ".json.gz"), "rt", encoding="utf-8") as stream:
        return json.load(stream)


def breakdown(value):
    if value is None:
        return "blank"
    return "zero" if value == 0 else "nonzero"


def example_counts(points, ids):
    """公開作例と同じ294件を取り出すため、他の予算項目が空欄または0円の行を選ぶ。"""
    amounts = []
    for rows in points.values():
        if 2024 not in rows:
            continue
        initial, supplement, carry, reserve, total, paid = rows[2024]
        if (supplement is not None and supplement > 0 and total == supplement
                and all(x in (None, 0) for x in (initial, carry, reserve))):
            amounts.append(paid)
    columns = [
        [breakdown(points[pid][y][0]) if y in points.get(pid, {}) else "no_row"
         for y in range(2021, 2026)]
        for pid in ids
    ]
    return {
        "supplement_only": len(amounts),
        "execution": dict(Counter(map(breakdown, amounts))),
        "listed_projects": len(ids),
        "initial": dict(Counter(x for column in columns for x in column)),
        "five_explicit_zeros": sum(column == ["zero"] * 5 for column in columns),
    }


def linked_points(archive):
    """配布リンク先の現行形式。会計別に反復する合計欄を事業・年度ごとに照合する。"""
    fields = [
        "当初予算（一般会計・特別会計合計）", "補正予算（一般会計・特別会計合計）",
        "前年度から繰越し（一般会計・特別会計合計）", "予備費等（一般会計・特別会計合計）",
        "計（一般会計・特別会計歳出予算現額合計）", "執行額（一般会計・特別会計合計）",
    ]
    result = {}
    with zipfile.ZipFile(io.BytesIO(archive)) as z:
        (name,) = [s for s in z.namelist() if s.lower().endswith(".csv") and not s.startswith("__MACOSX/")]
        with z.open(name) as stream:
            for row in csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig", newline="")):
                if not row["予算年度"].strip() and all(not row[f].strip() for f in fields):
                    continue  # 年度別の予算行を持たない事業の基本情報
                pid, year = row["予算事業ID"].strip(), int(row["予算年度"])
                values = tuple(int(v.replace(",", "")) if v else None for v in (row[f].strip() for f in fields))
                if result.setdefault(pid, {}).setdefault(year, values) != values:
                    raise ValueError(f"合計欄が一致しません {pid}/{year}")
    return result


def additional_counts(points, listed):
    """契約方式と応札者数は支出先の明細単位。問い2の「補正額＝予算現額」だけに絞らない。"""
    recurring = set()
    groups = {"initial": [], "supplementary": []}
    measured = 0
    for pid, rows in points.items():
        window = [v for y, v in rows.items() if 2021 <= y <= 2025]
        if not any((v[0] or 0) > 0 for v in window) and sum((v[1] or 0) > 0 for v in window) >= 4:
            recurring.add(pid)
        if 2024 not in rows or (rows[2024][4] or 0) <= 0:
            continue
        measured += 1
        initial, supplement = rows[2024][:2]
        if (initial or 0) > 0 and (supplement or 0) <= 0:
            groups["initial"].append(pid)
        elif initial in (0, None) and (supplement or 0) > 0:
            groups["supplementary"].append(pid)
    contracts = dataset("contract-methods-2025")
    results = {}
    for group, ids in groups.items():
        bids = [r["ap"] for pid in ids for r in contracts.get(pid, [])
                if (r.get("m") or "").startswith(("open-tendering-", "selective-tendering-"))
                and (r.get("ap") or 0) > 0]
        results[group] = {"projects": len(ids), "rows": len(bids), "single": bids.count(1)}
    return {"positive_total": measured, "recurring": len(recurring),
            "outside_criteria": sorted(set(listed) - recurring),
            "excluded": sorted(recurring - set(listed), key=int), "tenders": results}


def examples(official_zip):
    history = dataset("rs2025-project-budget-history")
    current = dataset("rs2026-project-budget-history")["projects"]
    fields = ("initialBudget", "supplementaryBudget", "carryoverFromPrevious",
              "reserveFund", "totalBudget", "executedAmount")
    old = {pid: {x["fiscalYear"]: tuple(x[f] for f in fields) for x in rows}
           for pid, rows in history["projects"].items() if rows}
    html = (PUBLIC / "examples/supplementary-budget/index.html").read_text("utf-8")

    def embedded(key):
        match = re.search(r"\bconst\s+" + key + r"\s*=\s*", html)
        if not match:
            raise ValueError(f"作例の埋め込みデータ {key} が見つかりません")
        return json.JSONDecoder().raw_decode(html[match.end():])[0]

    data = embedded("D")
    ids = [str(row[0]) for row in data["reg"]]
    details = dataset("rs2025-project-details")
    scores = {str(r["pid"]): r for r in dataset("project-quality-scores-2025")}
    flags = dataset("outcome-review")["2025"]
    groups = {"init": [], "supp": []}
    new_initial = 0
    for pid, rows in old.items():
        if 2024 not in rows or int(details.get(pid, {}).get("startYear") or 0) < 2024:
            continue
        initial, extra = rows[2024][:2]
        if (initial or 0) > 0:
            new_initial += 1
            if (extra or 0) <= 0:
                groups["init"].append(pid)
        elif (extra or 0) > 0:
            groups["supp"].append(pid)
    score_groups = {}
    for group, pids in groups.items():
        values = [scores[pid]["evidenceReadiness"] for pid in pids]
        buckets = Counter(max(1, math.ceil(v)) for v in values)
        held = [pid for pid in pids if flags.get(pid) == "evidence"
                and (scores[pid].get("outcomeSchema") or 0) < 2
                and (scores[pid].get("aiSource") or "").startswith("openrouter:")]
        checked = [scores[pid]["evidenceReadiness"] for pid in pids if pid not in held]
        score_groups[group] = {"count": len(values), "low": sum(v <= 4 for v in values), "review": len(held),
                               "checked": len(checked), "checked_low": sum(v <= 4 for v in checked),
                               "distribution_matches": data["dist"][group] == [buckets[i] for i in range(1, 11)]}
    minutes = {}
    for group, days in data["minutes"].items():
        for date, _, total, intervals in days:
            if len(intervals) % 2 or sum(b - a for a, b in zip(intervals[::2], intervals[1::2])) != total:
                raise ValueError(f"開議時間が一致しません {date}")
        minutes[group] = sum(row[2] for row in days)
    result = {
        "history_2025_zip_sha256": history["sourceSha256"],
        "history_2025": example_counts(old, ids),
        "cohorts_2025": additional_counts(old, ids),
        "only_in_previous_edition": sum(not current.get(pid) for pid in old),
        "minutes": minutes, "new_initial": new_initial, "scores": score_groups,
        "has_old_individual_findings": "const TH=" in html,
        "archive_matches": history["sourceSha256"] == data["source"]["archive"],
    }
    if official_zip:
        points, source = load_official(official_zip, 2025)
        result.update(source)
        result["linked_2025"] = example_counts(points, ids)
        result["linked_cohorts_equal"] = result["cohorts_2025"] == additional_counts(points, ids)
        result["linked_matches_article"] = source["linked_zip_sha256"] == data["source"]["linked"]
        mismatches = []
        for pid, _, _, extra, _, initial in data["reg"]:
            for j, y in enumerate(range(2021, 2026)):
                t = points.get(pid, {}).get(y)
                label = "rowMissing" if t is None else breakdown(t[0])
                value = None if t is None or t[1] is None else t[1] / 1e8
                if initial[j] != label or extra[j] != value:
                    mismatches.append([pid, y])
        for row in data["pj"]:
            t = points[row[0]][2024]
            if row[3:7] != [None if v is None else v / 1e8 for v in (t[0], t[1], t[4], t[5])]:
                mismatches.append([row[0], 2024])
        result["article_amount_mismatches"] = mismatches
    return result


def load_official(path, edition):
    payload = path.read_bytes()
    manifest = json.loads((PUBLIC / "rs-csv-links.json").read_text("utf-8"))
    target = next(x for x in manifest["files"] if x["sheetYear"] == edition and x["code"] == "2-1")
    digest = hashlib.sha256(payload).hexdigest()
    return linked_points(payload), {"linked_zip_sha256": digest, "matches_manifest": digest == target["sha256"]}


def budget_zero(official_zip):
    """予算0円の表示判定と支出先への接続条件を、金額の記載状態と別々に集計する。"""
    graph = dataset("sankey-svg-2026-graph")
    connected = {e["source"] for e in graph["edges"] if e["target"].startswith("r-")}
    budget = {str(n["projectId"]): n["value"] for n in graph["nodes"]
              if n["type"] == "project-budget" and not n.get("aggregated")}
    zero_ids = {p for p, amount in budget.items() if amount == 0}
    displayed = {p for p in zero_ids if f"project-spending-{p}" in connected}
    status = dataset("rs2026-quality-amount-status")["budget"]

    def classify(pids):
        return dict(Counter(status.get(pid, "unverified") for pid in pids))

    result = {"graph_zero": classify(zero_ids), "graph_zero_connected": classify(displayed)}
    if official_zip:
        points, source = load_official(official_zip, 2026)

        def original(pid):
            row = points.get(pid, {}).get(2025)
            return "no_row" if row is None else breakdown(row[4])

        result.update(source)
        result["official_all"] = dict(Counter(map(original, budget)))
        result["official_connected_match"] = dict(Counter(map(original, displayed)))
        result["mismatched_projects"] = [
            pid for pid, amount in budget.items()
            if amount != (points.get(pid, {}).get(2025, [None] * 6)[4] or 0)
            or (amount == 0 and status.get(pid) != {"zero": "reported", "blank": "blank",
                                                     "no_row": "no-row"}.get(original(pid)))
        ]
    return result


def smoke_all(rpc, path):
    """代表的な入力で実際の返り値を点検する。詳細のキーは直前の検索から取得する。"""
    rpc("initialize", {"protocolVersion": "2025-11-25", "capabilities": {},
                       "clientInfo": {"name": "rs-vis-guide-check", "version": "1"}}, path)
    tools = rpc("tools/list", {}, path)["tools"]
    names = {tool["name"] for tool in tools}
    results = {}

    def probe(name, expect, **args):
        reply = rpc("tools/call", {"name": name, "arguments": args}, path)
        if reply.get("isError"):
            raise ValueError(f"{path} {name} {reply['content'][0]['text'][:160]}")
        value = json.loads(reply["content"][0]["text"])
        results[name] = bool(value.get(expect)) and not (value.get("error") or value.get("errors"))
        return value

    year = "2025"
    project = probe("search_projects", "items", year=year, q="花粉")["items"][0]
    pid = project["pid"]
    probe("get_project_detail", "name", year=year, pid=pid)
    probe("get_project_budget_history", "projectName", pid=pid)
    probe("get_quality_scores", "items", year=year, pids=[pid])
    probe("get_project_recipients", "items", year=year, pid=pid)
    probe("get_project_indicators", "indicators", year=year, pid="1503")
    probe("get_stats", "rows", year=year, q="花粉", by="fiscal_year")
    probe("get_highlights", "entries", year=year, metric="subcontractDepth")
    probe("get_subcontract_chain", "topChains", year=year, pid="3649")
    probe("search_spending", "items", year=year, q="調査研究")
    recipient = probe("search_recipients", "items", year=year, q="協議会")["items"][0]
    probe("get_recipient_detail", "name", year=year, key=recipient["key"])
    query = {"filter": {"projectIds": [pid]}}
    probe("run_sankey_query", "summary", year=year, query=query)
    probe("compare_years", "diff", baseYear="2024", compareYear=year, query=query)
    fund = probe("search_funds", "items", q="基金")["items"][0]
    probe("get_fund", "name", key=fund["key"])
    policy = probe("search_rs_policies", "items", year=year, q="環境")["items"][0]
    probe("get_rs_policy", "projects", year=year, policyId=policy["policyId"])
    probe("get_vendor", "items", q="東京大学")
    request = probe("get_budget_request", "projectRequest", pid="5516")
    results["get_budget_request"] = (
        request.get("projectRequest", {}).get("amountYen") == 297_977_000
        and request.get("requestedFY") == request.get("rsNextRequestFY") == 2027
        and request.get("sheetYear") == 2026
    )
    probe("search_budget_requests", "records", q="教育")
    probe("search_tax_expenditures", "measures", year="2024", q="研究開発")
    probe("estimate_tax_burden", "input", income=5_000_000, household="single")
    return {"passed": sum(results.values()), "failed": [k for k, ok in results.items() if not ok],
            "catalog_difference": sorted(names.symmetric_difference(results))}


def verify_annual_totals(rest, mcp):
    """検索語なしの6年度を収録年版から検算する。空欄だけの列は合計も空欄。"""
    fields = ("initialBudget", "supplementaryBudget", "carryoverFromPrevious", "reserveFund",
              "totalBudget", "executedAmount", "carryoverToNext")
    expected, hashes = [], {}
    for edition, years in ((2024, (2021, 2022, 2023)), (2025, (2024,)), (2026, (2025, 2026))):
        history = dataset(f"rs{edition}-project-budget-history")
        hashes[edition] = history["sourceSha256"]
        for year in years:
            rows = [r for series in history["projects"].values() for r in series
                    if r["fiscalYear"] == year and any(r[f] is not None for f in fields)]
            total = {"fiscalYear": year, "sheetYear": edition, "projectCount": len(rows)}
            for field in fields:
                values = [r[field] for r in rows if r[field] is not None]
                total[field] = sum(values) if values else None
            expected.append(total)

    def matches(payload):
        sources = payload.get("meta", {}).get("sources", [])
        rows = payload.get("rows", [])
        return ({s["sheetYear"]: s["sourceSha256"] for s in sources} == hashes
                and len(sources) == len(hashes) and len(rows) == len(expected)
                and all(all(k in got and got[k] == v for k, v in want.items())
                        for got, want in zip(rows, expected)))

    return {"rest": matches(rest), "mcp": matches(mcp)}


def published_assets(read):
    """ローカルの作例や配布リストだけが更新され、公開先が取り残された場合も検出する。"""
    sample = read("/examples/supplementary-budget").decode("utf-8").replace("\r\n", "\n")
    published = read("/downloads/budget-requests-2027.json.gz")
    if published.startswith(b"\x1f\x8b"):
        published = gzip.decompress(published)
    data = json.loads(published)
    records = data["records"]
    document_ids = {d["id"] for d in data["documents"]}
    source = dataset("budget-requests-2027")
    source_ids = {r["id"] for r in source["records"]}
    return {
        "example": sample == (PUBLIC / "examples/supplementary-budget/index.html").read_text("utf-8"),
        "sources": json.loads(read("/rs-csv-links.json")) == json.loads((PUBLIC / "rs-csv-links.json").read_text("utf-8")),
        "records": len(records),
        "documents": len(document_ids),
        "all_rows": bool(records) and len(records) == len(source_ids) and {r["id"] for r in records} == source_ids,
        "references": (len(document_ids) == len(data["documents"])
                       and document_ids == {r["documentId"] for r in records}),
        "no_raw_quote": b'"rawQuote"' not in published,
    }


def endpoints(base, check=False):
    """GET と、データ読み取り専用の MCP 呼び出しだけを行う。"""
    parsed = urllib.parse.urlsplit(base)
    if (parsed.scheme not in ("http", "https") or not parsed.netloc or parsed.username is not None
            or parsed.query or parsed.fragment or parsed.path.strip("/")):
        raise ValueError("サイトの起点 URL を指定してください")
    base = base.rstrip("/")

    def read(path, body=None):
        request = urllib.request.Request(base + path, headers={"User-Agent": "rs-vis-guide-check/1"})
        if body is not None:
            request.data = json.dumps(body).encode("utf-8")
            request.add_header("Accept", "application/json, text/event-stream")
            request.add_header("Content-Type", "application/json")
            request.add_header("MCP-Protocol-Version", "2025-11-25")
        with urllib.request.urlopen(request, timeout=45) as res:
            return res.read()

    def rpc(method, params, path="/mcp"):
        raw = read(path, {"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
        if method == "initialize":
            read(path, {"jsonrpc": "2.0", "method": "notifications/initialized"})
        message = re.search(rb"^data:\s*(.+)$", raw, re.M)
        reply = json.loads(message.group(1) if message else raw)
        if "error" in reply:
            raise ValueError(reply["error"])
        return reply["result"]

    def call(tool, **args):
        result = rpc("tools/call", {"name": tool, "arguments": args})
        text = result["content"][0]["text"]
        return {"error": text[:180]} if result.get("isError") else json.loads(text)

    guide = read("/ai")
    with zipfile.ZipFile(io.BytesIO(read("/downloads/rs-vis-data.zip"))) as z:
        skill = z.read("rs-vis-data/SKILL.md").decode("utf-8")
    rpc("initialize", {"protocolVersion": "2025-11-25", "capabilities": {},
                       "clientInfo": {"name": "rs-vis-guide-check", "version": "1"}})
    tools = rpc("tools/list", {})["tools"]
    result = {
        "guide_equals_llms": guide == read("/llms.txt"),
        "tools": len(tools),
        "read_only": sum(t.get("annotations", {}).get("readOnlyHint") is True for t in tools),
        "missing_from_zip": [t["name"] for t in tools if not re.search(r"\b" + re.escape(t["name"]) + r"\b", skill)],
    }
    for by in ("ministry", "category", "fiscal_year"):
        params = {"by": by, "year": "2025"}
        if by == "fiscal_year":
            params["q"] = "花粉"
        rest = json.loads(read("/api/stats?" + urllib.parse.urlencode(params)))
        via_mcp = call("get_stats", **params)
        result[by] = {
            "rest_year": rest["meta"]["year"], "mcp_year": via_mcp.get("meta", {}).get("year"),
            "row_count": len(rest["rows"]),
            "rows_and_total_equal": all(rest.get(k) == via_mcp.get(k) for k in ("rows", "total")),
        }
        if by == "fiscal_year":
            result["pollen"] = {p["fiscalYear"]: p["totalBudget"] for p in rest["rows"]}
            result["pollen_sheet_years"] = {p["fiscalYear"]: p.get("sheetYear", rest["meta"]["year"])
                                            for p in rest["rows"]}
            result["pollen_sources_equal"] = rest["meta"].get("sources") == via_mcp.get("meta", {}).get("sources")
            result["matched_projects"] = rest["meta"]["matchedProjects"]
            result["projects_with_history"] = rest["meta"].get("projectsWithHistory")
    if check:
        result["annual_totals"] = verify_annual_totals(
            json.loads(read("/api/stats?by=fiscal_year")), call("get_stats", by="fiscal_year"))
    year = str(result["fiscal_year"]["rest_year"])
    query = {"filter": {"budget": {"min": 0, "max": 0}}}
    zero = call("run_sankey_query", year=year, query=query)
    result["zero_budget"] = {"year": year, "count": zero.get("summary", {}).get("projects", {}).get("count"),
                             "submit_result_hint": "submit_result" in zero.get("hint", "")}
    if year == "2026":
        for label, condition in (
            ("zero_connected", {"budget": {"min": 0, "max": 0}, "spending": {"min": 0}}),
            ("large", {"budget": {"min": 10_000_000_000}}),
        ):
            match = call("run_sankey_query", year=year, query={"filter": condition})
            result[label] = match.get("summary", {}).get("projects", {}).get("count")
        detail = call("get_project_detail", pid="11", year=year)
        subcontracts = json.loads(read("/api/subcontracts/11?year=2026"))
        stats = call("get_stats", q="第一期政府共通プラットフォーム", by="ministry", year=year)
        single = call("run_sankey_query", year=year, query={"filter": {"projectIds": ["11"]}})
        scores = call("get_quality_scores", pids=["11"], year=year).get("items", [{}])[0]
        policy = json.loads(read("/api/policy-summary?sheetYear=2026&pid=11"))["evaluation"]
        result["scores_11"] = {
            k: {"single": detail.get(k), "multiple": scores.get(k), "screen": policy.get(k)}
            for k in ("overallScore", "recommendation")
        }
        result["budget_11"] = {"detail": detail.get("budgetAmount"), "stats": stats.get("total", {}).get("budgetAmount"),
                               "sankey": single.get("summary", {}).get("projects"),
                               "subcontracts": subcontracts["budget"], "status": subcontracts.get("budgetAmountStatus"),
                               "execution": subcontracts.get("execution"), "exec_status": subcontracts.get("execAmountStatus")}
    old = json.loads(read("/api/project-budget-history/3352"))
    result["history_3352"] = [len(old["points"]), len(old.get("previousEdition", {}).get("points", []))]
    if check:
        source = dataset("rs2024-project-budget-history")
        result["project_requests"] = {}
        for pid, amount, status in (("5516", 297_977_000, "reported"), ("715", 75_220_560_000, "reported"),
                                    ("773", 0, "reported"), ("4347", None, "blank"), ("3954", None, "no-row")):
            rest = json.loads(read("/api/budget-request-links/" + pid))
            mcp = call("get_budget_request", pid=pid)
            req = rest.get("projectRequest", {})
            result["project_requests"][pid] = (
                req == mcp.get("projectRequest")
                and req.get("status") == status and req.get("amountYen") == amount
                and req.get("requestedFY") == rest.get("rsNextRequestFY") == mcp.get("rsNextRequestFY") == 2027
                and req.get("sheetYear") == req.get("fiscalYear") == rest.get("sheetYear") == mcp.get("sheetYear") == 2026
                and rest.get("coverage") == mcp.get("coverage")
            )
        result["archived_histories"] = {}
        for pid in ("42", "20124"):
            rest = json.loads(read("/api/project-budget-history/" + pid))
            mcp = call("get_project_budget_history", pid=pid)
            previous = rest.get("previousEdition", {})
            result["archived_histories"][pid] = (
                rest["points"] == mcp.get("points") == []
                and previous == mcp.get("previousEdition")
                and previous.get("sheetYear") == 2024
                and previous["projectId"] == int(pid)
                and previous["sourceSha256"] == source["sourceSha256"]
                and previous["points"] == source["projects"][pid]
            )
    sample = call("search_recipients", year="2025", q="協議会")
    row = next((r for r in sample.get("items", []) if not r.get("corporateNumber")), None)
    if row:
        detail = call("get_recipient_detail", year="2025", key=row.get("key") or row["name"])
        result["recipient_without_number"] = {"key_returned": bool(row.get("key")),
                                              "name_matches": detail.get("name") == row["name"]}
    for year in ("2022", "2023", "2024", "2025"):
        tax = call("search_tax_expenditures", q="研究開発", year=year)
        result["tax_" + year] = tax.get("year", tax.get("error"))
        if year == "2025":
            result["tax_2025_rejected"] = bool(tax.get("error"))
    request = call("search_budget_requests", q="ガバメントAI")
    result["request_headings"] = request.get("matchingHeadings")
    if check:
        result["smoke"] = {path: smoke_all(rpc, path) for path in ("/mcp", "/api/mcp")}
        result["published"] = published_assets(read)
        # ガイド掲載例を金額の下限なしで検索し、法人番号で取り直した内訳とも照合する。
        vendor_key = "6500001002963"
        funding_results = {}
        for funding in ("grantOnly", "both"):
            params = urllib.parse.urlencode({"q": "南海放送", "funding": funding})
            rows = json.loads(read("/api/vendors?" + params))["rows"]
            funding_results[funding] = [r["key"] for r in rows]
        vendor = json.loads(read("/api/vendors?key=" + vendor_key))["vendor"]
        result["vendor_funding"] = {
            "matches": funding_results,
            "matches_detail": (vendor is not None and vendor["name"] == "南海放送株式会社"
                               and vendor["total"]["contractCount"] == 0 and vendor["total"]["directGrantCount"] == 1),
        }
        params = urllib.parse.urlencode({"q": "教育", "sort": "request", "limit": 10})
        sorted_page = json.loads(read("/api/budget-requests?" + params))
        tool_page = call("search_budget_requests", q="教育")
        result["request_order"] = (
            tool_page["count"] == sorted_page["pagination"]["matchingRecords"] > 10
            and len(tool_page["records"]) == len(sorted_page["records"]) == 10
            and [(r["projectName"], r["requestYen"], r["aggregationFlag"], r["sourceUrl"], r["page"])
                 for r in tool_page["records"]]
            == [(r["projectName"], r["amounts"]["request"]["valueYen"], r["aggregationFlag"],
                 r["provenance"]["url"], r["provenance"]["page"]) for r in sorted_page["records"]]
        )
        result["recipient_counts"] = {}
        for text in ("NTTデータ", "ＮＴＴデータ"):
            counts = []
            for include in (False, True):
                name = {"query": text, "includeSubcontract": include}
                filtered = call("run_sankey_query", year="2026", query={"filter": {"recipientName": name}})
                counts.append(filtered["summary"]["projects"]["count"])
            result["recipient_counts"][text] = counts
        result["zip_matches"] = skill.replace("\r\n", "\n") == (ROOT / "skills/rs-vis-data/SKILL.md").read_text("utf-8")
    return result


def checks(report):
    """同じ取得版を引き続き使う場合の期待値。版を更新したら原票との突き合わせから行う。"""
    article, zero = report["local_examples"], report["local_zero_2026"]
    cohort = article["cohorts_2025"]
    yield "作例の取得版", article["archive_matches"] and not article["has_old_individual_findings"]
    yield "開議時間", article["minutes"] == {"initial": 4705, "supplementary": 1085}
    yield "新設事業の母数", article["new_initial"] == 183 and article["scores"]["supp"]["count"] == 261
    yield "取得時の補正・執行", (article["history_2025"]["execution"] == {"zero": 181, "nonzero": 113}
                             and article["history_2025"]["five_explicit_zeros"] == 61)
    yield "繰り返しの補正", cohort["recurring"] == 85 and len(cohort["excluded"]) == 12 and not cohort["outside_criteria"]
    yield "競争入札の明細", cohort["tenders"] == {
        "initial": {"projects": 3096, "rows": 8126, "single": 3887},
        "supplementary": {"projects": 490, "rows": 604, "single": 293},
    }
    yield "評価分布", all(r["distribution_matches"] for r in article["scores"].values())
    yield "個別所見の保留分を除く比較", [
        (r["checked"], r["checked_low"]) for r in article["scores"].values()
    ] == [(91, 22), (135, 60)]
    if "linked_2025" in article:
        yield "作例と再取得版", (article["matches_manifest"] and article["linked_matches_article"]
                               and not article["article_amount_mismatches"] and article["linked_cohorts_equal"]
                               and article["linked_2025"]["five_explicit_zeros"] == 4
                               and article["linked_2025"]["initial"] == {"blank": 267, "zero": 86, "no_row": 12}
                               and article["linked_2025"]["execution"] == {"zero": 95, "blank": 86, "nonzero": 113})
    yield "予算0円の記載状態", zero["graph_zero"] == {"reported": 91, "blank": 487, "no-row": 506}
    if "official_all" in zero:
        yield "2026年版と公式ZIP", (zero["matches_manifest"] and not zero["mismatched_projects"] and zero["official_all"] ==
                                {"nonzero": 4742, "zero": 91, "blank": 487, "no_row": 506})
    site = report.get("site")
    if not site:
        return
    for path, smoke in site["smoke"].items():
        yield path, smoke["passed"] == site["tools"] and not smoke["failed"] and not smoke["catalog_difference"]
    yield "MCP公開範囲", site["tools"] == site["read_only"] == 23
    yield "公開中の作例・出典・概算要求の配布", all(site["published"].values())
    yield "事業者検索と直接交付の条件", site["vendor_funding"] == {
        "matches": {"grantOnly": ["6500001002963"], "both": []}, "matches_detail": True,
    }
    yield "概算要求の要求額順", site["request_order"]
    yield "支出先の表記と再委託", site["recipient_counts"] == {"NTTデータ": [140, 220], "ＮＴＴデータ": [140, 220]}
    yield "案内とスキル", site["guide_equals_llms"] and site["zip_matches"] and not site["missing_from_zip"]
    yield "集計の一致", all(site[k]["rows_and_total_equal"] for k in ("ministry", "category", "fiscal_year"))
    yield "6年度の全事業と出典", site["annual_totals"] == {"rest": True, "mcp": True}
    yield "終了事業の参照版", (site["history_3352"] == [0, 5] and site["matched_projects"] == 6
                           and site["projects_with_history"] == 4 and site["pollen_sheet_years"] == {
                               2021: 2024, 2022: 2024, 2023: 2024, 2024: 2025, 2025: 2026, 2026: 2026})
    yield "概算要求の事業額・記載状態・年度", all(site["project_requests"].values())
    yield "最古の収録版にだけ残る事業", site["archived_histories"] == {"42": True, "20124": True}
    yield "租税特別措置の適用年度", (site["tax_2022"], site["tax_2023"], site["tax_2024"],
                                  site["tax_2025_rejected"]) == ("2022", "2023", "2024", True)
    yield "花粉の推移", site["pollen_sources_equal"] and site["pollen"] == {
        2021: 107000000, 2022: 109000000, 2023: 105000000, 2024: 11711642580, 2025: 11184511911, 2026: 5895995000,
    }
    yield "支出先と概算要求", all(site.get("recipient_without_number", {}).get(k) for k in ("key_returned", "name_matches")) and site["request_headings"] == 1
    yield "チャット専用の案内を返さない", not site["zero_budget"]["submit_result_hint"]
    yield "予算額の条件", (site["zero_budget"]["count"], site.get("zero_connected"), site.get("large")) == (91, 13, 621)
    pid = site.get("budget_11", {})
    yield "事業11の空欄", (pid.get("status") == "blank" and pid.get("execution") == 246336727
                        and pid["exec_status"] == "reported" and pid["subcontracts"] == 0
                        and pid["detail"] is None and pid["stats"] is None and pid["sankey"]["budgetTotal"] is None
                        and pid["sankey"]["budgetMissingCount"] == 1)
    fields = site.get("scores_11", {})
    yield "評価一覧との一致", bool(fields) and all(r["screen"] is not None and len(set(r.values())) == 1
                                             for r in fields.values())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--official-zip", type=Path, help="現在リンクしている2025年版2-1の公式 ZIP")
    parser.add_argument("--official-2026-zip", type=Path, help="現在リンクしている2026年版2-1の公式 ZIP")
    parser.add_argument("--base-url", help="接続確認用の政府予算ビューの起点 URL")
    parser.add_argument("--check", action="store_true", help="収録版の公開前検査を実行して差があれば失敗する")
    args = parser.parse_args()
    report = {"local_examples": examples(args.official_zip), "local_zero_2026": budget_zero(args.official_2026_zip)}
    if args.base_url:
        report["site"] = endpoints(args.base_url, args.check)
    if args.check:
        report["failed"] = [label for label, passed in checks(report) if not passed]
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if report.get("failed"):
        raise SystemExit(1)
