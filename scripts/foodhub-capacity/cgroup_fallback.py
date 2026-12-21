"""Read cgroup v2 directly when Docker is stalled. No Docker, network or process calls.
Ranks disjoint top-level cgroups and the immediate children of system.slice
and docker. Optional private role-to-ID-prefix map. All other names are redacted.
No inferred roles or restart counts. Cannot authorize a runtime plan.
"""
import argparse
import datetime as dt
import json
from pathlib import Path
import re
import sys
import time

from foodhub_capacity import aggregate, host, metrics

DOCKER = re.compile(r"docker-([0-9a-f]{64})\.scope|([0-9a-f]{64})")
ROLE = re.compile(r"s(?:01|02|09|10|15|16)(?:-agent)?|(?:build|coolify|foodhub|gateway|other)(?:-[0-9]{1,3})?")


def validate(pairs):
    out = {}
    for role, prefix in pairs:
        if (role in out or not ROLE.fullmatch(role) or not isinstance(prefix, str)
                or not re.fullmatch(r"[0-9a-f]{12,64}", prefix)
                or any(p.startswith(prefix) or prefix.startswith(p) for p in out.values())):
            raise ValueError("Invalid or overlapping role map")
        out[role] = prefix
    return out


def children(path):
    # Only kernel-owned paths in the local hierarchy. Never follow a symlink.
    return sorted(p for p in path.iterdir() if not p.is_symlink() and p.is_dir())


def snapshot(aliases, mapping, root=Path("/")):
    stamp = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    base = root / "sys/fs/cgroup"
    nodes, issues = [], set()
    residual = []
    try:
        for path in children(base):
            if path.name not in ("system.slice", "docker"):
                nodes.append(path)
                continue
            sub = children(path)
            if not sub:
                nodes.append(path)
                continue
            # Exclude parents from the ranking. Sample the parent for an
            # approximate difference since cgroups can change during the read.
            residual.append((path, sub))
            nodes.extend(sub)
    except OSError:
        issues.add("unreadable_hierarchy")
    if not nodes:
        issues.add("no_cgroups")
    ids = {}
    for path in nodes:
        match = DOCKER.fullmatch(path.name)
        if match:
            ids[path] = match[1] or match[2]
    assigned, missing = {}, []
    for role, prefix in mapping.items():
        matched = [p for p, value in ids.items() if value.startswith(prefix)]
        if len(matched) != 1:
            issues.add("unmatched_or_ambiguous_role")
            missing.append(role)
        else:
            assigned[matched[0]] = role
    rows = {}
    for path in nodes:
        if path in assigned:
            alias = assigned[path]
        else:
            key = (str(path), path in ids)
            alias = ("container" if path in ids else "host") + "-%03d" % aliases.setdefault(key, len(aliases)+1)
        row = {"alias": alias, "kind": "docker" if path in ids else "unclassified", **metrics(path)}
        if row["memory.current"] is None:
            issues.add("unmeasured_cgroup")
        rows[path] = row
    gaps = {}
    for parent, sub in residual:
        total = metrics(parent)["memory.current"]
        values = [rows[p]["memory.current"] for p in sub]
        gaps[parent.name] = None if total is None or None in values else total - sum(values)
        if gaps[parent.name] is None:
            issues.add("unmeasured_parent")
    evidence = host(root)
    if not {"MemTotal", "MemAvailable", "SwapTotal"} <= evidence["meminfo"].keys():
        issues.add("missing_host_memory")
    if evidence["vmstat"]["oom_kill"] is None:
        issues.add("missing_oom_counter")
    ranking = sorted(rows.values(), key=lambda row: -(row["memory.current"] if row["memory.current"] is not None else -1))
    return {"utc": stamp, "host": evidence, "mode": "direct_cgroups", "docker_error": "not_queried",
            "issues": sorted(issues), "unmatched_roles": sorted(missing),
            "parent_minus_children_bytes": gaps, "ranked": ranking,
            "measured_groups": aggregate(ranking) if ranking else None}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--role-map", action="store_true", help="Read a private JSON object on stdin")
    parser.add_argument("--count", type=int, default=1)
    parser.add_argument("--interval", type=int, default=60)
    args = parser.parse_args()
    if not 1 <= args.count <= 10000 or not 5 <= args.interval <= 86400:
        parser.error("Invalid count or interval")
    mapping = {}
    if args.role_map:
        try:
            mapping = json.load(sys.stdin, object_pairs_hook=validate)
            if not isinstance(mapping, dict):
                raise ValueError
        except (ValueError, TypeError, RecursionError):
            parser.error("Invalid role map. Check roles and unique local ID prefixes.")
    aliases = {}
    partial = False
    for i in range(args.count):
        if i:
            time.sleep(args.interval)
        report = snapshot(aliases, mapping)
        partial |= bool(report["issues"])
        print(json.dumps(report, separators=(",", ":")), flush=True)
    return 2 if partial else 0


if __name__ == "__main__":
    sys.exit(main())
