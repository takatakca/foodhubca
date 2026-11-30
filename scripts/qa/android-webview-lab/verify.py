import argparse
import json
import time
from pathlib import Path


parser = argparse.ArgumentParser()
parser.add_argument("ledger", type=Path)
parser.add_argument("assertion", choices=("exact", "wait", "readonly"))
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
