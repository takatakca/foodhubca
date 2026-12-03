import argparse
import json
import time
from pathlib import Path


parser = argparse.ArgumentParser()
parser.add_argument("ledger", type=Path)
parser.add_argument("assertion", choices=("exact", "wait", "readonly", "heartbeat"))
parser.add_argument("scenario", nargs="?")
parser.add_argument("path", nargs="?")
parser.add_argument("statuses", nargs="?", default="")
parser.add_argument("--minimum-delay", type=float, default=0)
parser.add_argument("--maximum-delay", type=float, default=float("inf"))
parser.add_argument("--timeout", type=float, default=60)
parser.add_argument("--native", action="store_true")
args = parser.parse_args()
expected = [int(status) for status in args.statuses.split(",") if status]
deadline = time.monotonic() + args.timeout
while True:
    ledger = [json.loads(line) for line in args.ledger.read_text().splitlines()]
    if args.assertion == "heartbeat":
        # Examine every write, even a failed one from the wrong kitchen, page or process.
        writes = [entry for entry in ledger if entry["method"] != "GET"]
        assert writes and all(entry["scenario"] == "after-503" and entry["method"] == "POST"
                              and entry["path"] == "/api/foodhub/devices/heartbeat" and entry["status"] == 200
                              and entry["kitchen"] == "A" and not entry["native"] for entry in writes), writes
        assert all(entry.get("battery_requested") and entry.get("battery_unknown") for entry in writes), (
            "Expected the unresolved battery request to precede a heartbeat with unknown battery and charging", writes)
        pages = [entry for entry in ledger if entry["scenario"] == "after-503" and entry["path"] == "/kitchen"]
        assert [page["status"] for page in pages] == [503, 200]
        assert all(page["kitchen"] == "A" for page in pages), "Lost the enrolled tablet cookie during retry"
        asset = next(entry for entry in ledger if entry["scenario"] == "after-503" and entry["path"] == "/fixture/heartbeat.js")
        assert pages[1]["at"] <= asset["at"] <= writes[0]["at"], "Heartbeat preceded the restored kitchen"
        assert all(entry["tablet_page"] for entry in [*pages, asset, *writes]), "Missing the app WebView signature"
        other = [entry for entry in ledger if entry["path"] == "/fixture/other-site-loaded"]
        assert other and all(entry["kitchen"] is None for entry in other), "Opaque site used an enrolled session"
        print(f'503 → 200 → React heartbeat for A after {writes[0]["at"] - pages[1]["at"]:.3f}s. '
              f'{len(writes)} accepted browser signal(s) for A with the battery request pending and both readings null, '
              'none for B or other pages.')
        break
    if args.assertion == "readonly":
        assert ledger and all(entry["method"] == "GET" for entry in ledger), "Unexpected fixture mutation"
        print(f"{len(ledger)} fixture requests, all GET")
        break
    events = [entry for entry in ledger if (entry["scenario"], entry["path"]) == (args.scenario, args.path)]
    statuses = [entry["status"] for entry in events]
    if args.assertion == "exact" or len(statuses) >= len(expected) or time.monotonic() > deadline:
        actual = statuses if args.assertion == "exact" else statuses[:len(expected)]
        label = f"{args.scenario} {args.path} {args.assertion}"
        print(f"{label}: {statuses} (expected {expected})")
        assert actual == expected, f"{label}: expected {expected}, got {actual}"
        if args.native:
            assert events and all(entry["native"] for entry in events), "Expected native app traffic"
            print(f"{label}: native tablet request signature")
        if len(events) >= 2 and (args.minimum_delay or args.maximum_delay != float("inf")):
            seconds = events[1]["at"] - events[0]["at"]
            print(f"{label}: delay between first two requests {seconds:.3f}s")
            assert args.minimum_delay <= seconds <= args.maximum_delay, "Retry delay outside the expected window"
        break
    time.sleep(0.25)
