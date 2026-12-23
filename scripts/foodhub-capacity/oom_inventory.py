#!/usr/bin/env python3
"""Offline Linux kernel OOM inventory from journalctl -k -o short-iso on stdin.

Pass --page-bytes from the source host's getconf PAGESIZE, or leave pages as
pages. RSS is an estimate and can count shared mappings repeatedly. A task
table covers only tasks the kernel listed. Gaps with no log marker cannot
be detected. A victim is not necessarily the largest task or the cause.
Generic process families are not container identities. No service inference.
"""
import argparse
from collections import defaultdict
from datetime import datetime, timezone
import json
import re
import sys


STAMP = re.compile(
    r"^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:?\d\d))"
    r"\s+(?:\S+\s+)?kernel(?:\[\d+\])?:\s*(?:\[\s*\d+\.\d+\]\s*)?(.*)$", re.ASCII)
UNITS = re.compile(r"^Tasks state \(memory values in ([A-Za-z]+)\):\s*$", re.I)
HEADER = re.compile(r"^\[\s*pid\s*\]\s+(.+)$", re.I)
ROW = re.compile(r"^\[\s*([0-9]{1,10})\s*\]\s+(.+)$")
KILL = re.compile(r"^(?:(?:Memory cgroup )?out of memory:\s+)?Killed process "
                  r"([0-9]{1,10}) \((.*)\)(?:\s+(.*))?$", re.I)
COMPONENTS = ("rss", "anon", "file", "shmem")
FACTORS = {"kb": 1024, "kib": 1024, "bytes": 1, "b": 1}
FAMILIES = {
    "browser": r"chrome|chromium|chromium-browse|google-chrome|firefox",
    "browser_helper": r"chrome_crashpad|chrome-sandbox|chromium-sandbox",
    "desktop": r"xorg|xvnc|xkasmvnc|xvfb|kasmvnc(?:server)?|xfce4-session",
    "node": r"node(?:js)?|node main",
    "next": r"next-server(?: \(v[0-9.]+\)?)?|next-router-wor|next",
    "build_tool": r"buildkitd|buildkit-runc|buildx|docker-buildx|esbuild|vitest(?: \d+)?|webpack|tsc",
    "package_manager": r"npm(?: (?:ci|install|run build))?|pnpm|yarn",
    "container_runtime": r"dockerd|containerd(?:-shim)?|docker-proxy|runc|docker",
    "database": r"postgres|mysqld|mariadbd|mongod",
    "cache": r"redis-server|valkey-server|memcached",
    "proxy": r"traefik|nginx|caddy|haproxy",
    "python": r"python(?:[0-9.]+)?",
    "php": r"php(?:-fpm(?:[0-9.]+)?)?",
    "system": r"systemd(?:-journal)?|journald|rsyslogd|sshd|dbus-daemon",
}


def family(name):
    name = name.strip().lower()
    return next((label for label, pattern in FAMILIES.items() if re.fullmatch(pattern, name)), "unmapped")


def timestamp(value):
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def parse_header(raw):
    # Ignore page-table sizes, virtual mappings and swap. Their units differ.
    cols = [re.sub(r"^(?:rss_(anon|file|shmem))$", r"\1", c)
            for c in raw.lower().replace("-", "_").split()]
    cols = [re.sub(r"^(anon|file|shmem)_rss$", r"\1", c) for c in cols]
    if (cols[:3] != ["uid", "tgid", "total_vm"] or "rss" not in cols
            or cols[-1] != "name" or len(set(cols)) != len(cols)):
        return None
    return cols[:-1]


def victim_data(name, detail):
    # Kernel kB for killed-process fields denotes 1024 bytes, independently of table pages.
    item = {"family": family(name), "unit": "bytes"}
    for key in ("anon", "file", "shmem"):
        values = re.findall(r"(?:^|[,\s])" + key + r"-rss:\s*([0-9]{1,18})\s*(KiB|kB|B)\b",
                            detail, re.I | re.ASCII)
        item[key] = int(values[0][0]) * FACTORS[values[0][1].lower()] if len(values) == 1 else None
    parts = [item[k] for k in ("anon", "file", "shmem")]
    item["rss"] = sum(parts) if None not in parts else None
    return item


class Event:
    def __init__(self, at):
        self.start = self.last = at
        self.unit = self.columns = self.victim = self.victim_pid = None
        self.scope = "unknown"
        self.rows = {}
        self.issues = set()
        self.summary = False

    def add_row(self, match):
        if self.columns is None or self.summary or not match:
            self.issues.add("unparsed_row")
            return
        pid, text = match.groups()
        parts = text.split(None, len(self.columns))
        if len(parts) != len(self.columns) + 1 or any(
                not re.fullmatch(r"-?[0-9]{1,18}", s) for s in parts[:-1]):
            self.issues.add("unparsed_row")
            return
        fields = dict(zip(self.columns, map(int, parts[:-1])))
        rss = {k: fields.get(k) for k in COMPONENTS}
        if any(v is not None and v < 0 for v in rss.values()):
            self.issues.add("invalid_rss")
        if int(pid) in self.rows:
            self.issues.add("duplicate_pid")
        self.rows[int(pid)] = {"family": family(parts[-1]), **rss}

    def result(self, page_bytes, top):
        if not self.columns or not self.rows:
            self.issues.add("missing_table")
        if self.unit not in ("pages", *FACTORS):
            self.issues.add("unknown_table_units")
        if self.victim is None:
            self.issues.add("missing_kill_record")
        elif self.victim_pid not in self.rows:
            self.issues.add("victim_not_in_table")
        factor = page_bytes if self.unit == "pages" else FACTORS.get(self.unit)
        out = {
            "start_utc": timestamp(self.start), "end_utc": timestamp(self.last),
            "scope": self.scope, "victim": self.victim, "task_count_seen": len(self.rows),
            "issues": sorted(self.issues), "table": None,
        }
        if self.issues:
            return out
        rows = [{"family": r["family"], "victim": pid == self.victim_pid,
                 **{k: r[k] * (factor or 1) if r[k] is not None else None for k in COMPONENTS}}
                for pid, r in self.rows.items()]
        groups = defaultdict(list)
        for task in rows:
            groups[task["family"]].append(task)
        by_family = []
        for role, members in groups.items():
            totals = {k: sum(m[k] for m in members) if k in self.columns else None for k in COMPONENTS}
            by_family.append({"family": role, "count": len(members), **totals})
        out["table"] = {
            "source_unit": "pages" if self.unit == "pages" else "bytes" if factor == 1 else "KiB",
            "unit": "bytes" if factor else "pages",
            "top_processes": sorted(rows, key=lambda x: -x["rss"])[:top],
            "by_family": sorted(by_family, key=lambda x: -x["rss"]),
        }
        return out


def inventory(lines, page_bytes=None, top=10):
    if page_bytes not in (None, 4096, 8192, 16384, 32768, 65536) or not 1 <= top <= 50:
        raise ValueError("Invalid sampling options")
    events = []
    event = None
    for raw in lines:
        line = STAMP.fullmatch(raw.rstrip("\r\n"))
        try:
            when = datetime.strptime(line[1].replace("Z", "+0000"),
                                     "%Y-%m-%dT%H:%M:%S" + (".%f" if "." in line[1] else "") + "%z") if line else None
            if when:
                when = when.astimezone(timezone.utc)
        except (ValueError, OverflowError):
            when = None
        if when is None:
            if event and raw.strip():
                event.issues.add("unrecognized_record")
            continue
        msg = line[2].strip()
        starts = " invoked oom-killer:" in msg
        units = UNITS.fullmatch(msg)
        header = HEADER.fullmatch(msg)
        kill = KILL.fullmatch(msg)
        summary = msg.startswith("oom-kill:")
        proposal = bool(re.match(r"^(?:Memory cgroup )?out of memory: Kill process ", msg, re.I))
        if event and (starts or (units and (event.unit or event.columns or event.summary))
                      or (header and (event.columns or event.summary)) or (summary and event.summary)
                      or not 0 <= (when - event.last).total_seconds() <= 30):
            events.append(event.result(page_bytes, top))
            event = None
        if event is None:
            if not (starts or units or header or summary or proposal or kill):
                continue
            event = Event(when)
        event.last = when
        if units:
            event.unit = units[1].lower()
        elif header:
            event.columns = parse_header(header[1])
            if not event.columns:
                event.issues.add("unsupported_header")
        elif kill:
            if msg.lower().startswith("memory cgroup"):
                event.scope = "cgroup"
            event.victim_pid = int(kill[1])
            event.victim = victim_data(kill[2], kill[3] or "")
            events.append(event.result(page_bytes, top))
            event = None
        elif summary or proposal:
            event.summary = True
            if "CONSTRAINT_MEMCG" in msg or "oom_memcg=" in msg or msg.lower().startswith("memory cgroup"):
                event.scope = "cgroup"
            elif "CONSTRAINT_CPUSET" in msg or "CONSTRAINT_MEMORY_POLICY" in msg:
                event.scope = "constrained"
            elif "global_oom" in msg:
                event.scope = "global"
        elif msg.startswith("[") and event.columns:
            event.add_row(ROW.fullmatch(msg))
        elif (event.columns and not event.summary) or re.search(r"suppressed|dropped|messages lost|truncated", msg, re.I):
            event.issues.add("possible_gap")
    if event:
        events.append(event.result(page_bytes, top))
    return {"status": "no_events" if not events else "partial" if any(e["issues"] for e in events) else "parsed",
            "rss_is_estimate": True, "shared_pages_may_repeat": True, "page_bytes": page_bytes,
            "event_count": len(events), "events": events}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--page-bytes", type=int, choices=(4096, 8192, 16384, 32768, 65536))
    parser.add_argument("--top", type=int, default=10)
    args = parser.parse_args()
    if not 1 <= args.top <= 50:
        parser.error("--top must be between 1 and 50")
    report = inventory(sys.stdin, args.page_bytes, args.top)
    print(json.dumps(report, separators=(",", ":")))
    return 0 if report["status"] == "parsed" else 2


if __name__ == "__main__":
    sys.exit(main())
