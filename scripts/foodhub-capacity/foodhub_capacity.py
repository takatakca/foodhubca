#!/usr/bin/env python3
"""Read-only Linux cgroup v2 inventory. Example: python3 foodhub_capacity.py --count 30 --interval 20

One JSON object per sample, sizes in bytes. file includes shmem. Working set is
current minus inactive_file, not process RSS. Peaks and counters are cumulative
since cgroup creation. Only running Docker containers are included in sums.
Host metrics cover other processes, transient build steps and kernel usage too.
No names, identifiers, log contents, environment values or addresses are emitted.
"""
import argparse
import datetime as dt
import json
import os
from pathlib import Path
import re
import subprocess
import time
import uuid


ID = re.compile(r"[a-f0-9]{64}")
SLOT = re.compile(r"(?:^|[-_/.])(s(?:01|02|09|10|15|16))([-_.]agent)?(?=$|[-_/.])")
GROUPS = ("foodhub", "screens", "agents", "gateway", "build", "coolify", "other")
FIELDS = {
    "id": ".Id", "pid": ".State.Pid", "name": ".Name", "image": ".Config.Image",
    "restarts": ".RestartCount", "oom_killed": ".State.OOMKilled",
    "docker_limit": ".HostConfig.Memory", "docker_reservation": ".HostConfig.MemoryReservation",
    "docker_memory_swap": ".HostConfig.MemorySwap", "docker_shm_size": ".HostConfig.ShmSize",
    "policy": ".HostConfig.RestartPolicy.Name", "docker_retries": ".HostConfig.RestartPolicy.MaximumRetryCount",
    "docker_nano_cpus": ".HostConfig.NanoCpus", "docker_pids_limit": ".HostConfig.PidsLimit",
    "service": 'index .Config.Labels "com.docker.compose.service"',
    "project": 'index .Config.Labels "com.docker.compose.project"',
    "app": 'index .Config.Labels "coolify.name"',
}
FORMAT = "\t".join("{{json (" + field + ")}}" for field in FIELDS.values())


def docker(*args):
    # Fixed local socket, no remote context or CLI arguments from container labels.
    binary = "/usr/bin/docker" if Path("/usr/bin/docker").exists() else "/usr/local/bin/docker"
    return subprocess.run([binary, "--host", "unix:///var/run/docker.sock", "container", *args],
                          env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"}, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=15,
                          encoding="utf-8", check=False).stdout


def inventory(run):
    ids = sorted({s for s in run("ls", "--quiet", "--no-trunc").splitlines() if ID.fullmatch(s)})
    for start in range(0, len(ids), 64):
        batch = ids[start:start + 64]
        for line in run("inspect", "--format", FORMAT, *batch).splitlines():
            try:
                values = [json.loads(x) for x in line.split("\t")]
                rec = dict(zip(FIELDS, values))
                if len(values) == len(FIELDS) and rec["id"] in batch:
                    batch.remove(rec["id"])
                    yield rec
            except (ValueError, TypeError):
                continue
        for cid in batch:
            yield {"id": cid}


def classify(rec, app_id):
    if app_id and rec["id"].startswith(app_id):
        return "foodhub", "foodhub"
    text = " ".join(str(rec.get(k, "")).lower() for k in ("service", "name", "app", "image", "project"))
    if any(s in text for s in ("buildkit", "buildx_buildkit", "coolify-helper", "coolify-build")):
        return "build", "build"
    slot = SLOT.search(text.replace(" ", "/"))
    if slot:
        return ("agents", slot[1] + "-agent") if slot[2] else ("screens", slot[1])
    if rec.get("service") == "gateway" or ("gateway" in text and ("foodhub" in text or "screens" in text)):
        return "gateway", "gateway"
    if re.search(r"food[-_ ]?hub", text):
        return "foodhub", "foodhub"
    if "coolify" in text:
        return "coolify", "coolify"
    return "other", "other"


def read(path):
    try:
        return path.read_text(encoding="ascii", errors="replace")
    except OSError:
        return ""


def number(value):
    return int(value) if re.fullmatch(r"[0-9]{1,20}", value) else None


def pairs(path):
    return {p[0].rstrip(":"): number(p[1]) for line in read(path).splitlines()
            if len(p := line.split()) >= 2}


def pressure(path):
    return {p[0]: {k: float(v) for k, v in re.findall(r"\b(avg10|avg60|avg300|total)=([0-9]+(?:\.[0-9]+)?)\b", line)}
            for line in read(path).splitlines() if (p := line.split()) and p[0] in ("some", "full")}


def log_usage(directory, pattern, depth=0):
    """Allocated disk bytes via stat only. Missing/inaccessible trees return null."""
    try:
        if directory.is_symlink():
            return None
        total = 0
        for f in directory.iterdir():
            if f.is_symlink():
                continue
            if depth and f.is_dir():
                sub = log_usage(f, pattern, depth - 1)
                if sub is None:
                    return None
                total += sub
            elif re.fullmatch(pattern, f.name) and f.is_file():
                total += f.stat().st_blocks * 512
        return total
    except OSError:
        return None


def host(root):
    proc = root / "proc"
    mem = pairs(proc / "meminfo")
    vm = pairs(proc / "vmstat")
    socks = {}
    for suffix in ("", "6"):
        for line in read(proc / "net" / ("sockstat" + suffix)).splitlines():
            words = line.replace(":", "").split()
            if words and words[0] in ("sockets", "TCP", "UDP", "TCP6", "UDP6"):
                socks[words[0]] = {k: number(v) for k, v in zip(words[1::2], words[2::2])
                                   if k in ("used", "inuse", "orphan", "tw", "alloc", "mem")}
    return {
        "meminfo": {k: mem[k] * 1024 for k in ("MemTotal", "MemAvailable", "MemFree", "Cached", "Buffers",
                    "Shmem", "AnonPages", "Slab", "SReclaimable", "SUnreclaim", "SwapTotal", "SwapFree",
                    "Dirty", "Writeback", "PageTables") if mem.get(k) is not None},
        "vmstat": {k: vm.get(k) for k in ("oom_kill", "pswpin", "pswpout", "pgmajfault")},
        "psi": {k: pressure(proc / "pressure" / k) for k in ("memory", "cpu", "io")},
        "sockstat": socks, "socket_mem_page_bytes": os.sysconf("SC_PAGE_SIZE"),
        "persistent_journal": log_usage(root / "var/log/journal", r".*\.journal~?", 1),
        "runtime_journal": log_usage(root / "run/log/journal", r".*\.journal~?", 1),
    }


def cgroup(root, rec):
    pid = rec.get("pid")
    if type(pid) is not int or pid <= 0:
        return None
    base = root / "sys/fs/cgroup"
    for line in read(root / "proc" / str(pid) / "cgroup").splitlines():
        if not line.startswith("0::/"):
            continue
        parts = line[4:].split("/")
        if any(not part or part in (".", "..") for part in parts):
            continue
        if parts[-1] not in (rec["id"], "docker-" + rec["id"] + ".scope"):
            continue
        path = base.joinpath(*parts)
        if path.resolve().is_relative_to(base.resolve()):
            return path
    return None


def metrics(path):
    result = {}
    for k in ("memory.current", "memory.peak", "memory.high", "memory.max", "memory.swap.current",
              "memory.swap.max", "pids.current", "pids.max"):
        raw = read(path / k).strip()
        result[k] = "max" if raw == "max" and k.endswith((".max", ".high")) else number(raw)
    stat = pairs(path / "memory.stat")
    for k in ("anon", "file", "shmem", "inactive_file", "kernel", "sock"):
        result[k] = stat.get(k)
    current, inactive = result["memory.current"], result["inactive_file"]
    result["working_set"] = max(0, current - inactive) if None not in (current, inactive) else None
    events = pairs(path / "memory.events")
    for k in ("high", "max", "oom", "oom_kill", "oom_group_kill"):
        result["events." + k] = events.get(k)
    result["memory_psi"] = pressure(path / "memory.pressure")
    return result


def aggregate(rows):
    result = {"count": len(rows), "measured": sum(r.get("memory.current") is not None for r in rows)}
    for k in ("memory.current", "working_set", "anon", "file", "shmem", "kernel", "sock", "memory.swap.current",
              "pids.current", "events.oom", "events.oom_kill", "restarts", "json_log_disk"):
        values = [r.get(k) for r in rows]
        result[k] = sum(values) if None not in values else None
    return result


def sample(aliases, root=Path("/"), run=docker, app_id=None):
    stamp = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    rows = []
    error = None
    try:
        for rec in inventory(run):
            group, role = classify(rec, app_id)
            serial = aliases.setdefault(rec["id"], len(aliases) + 1)
            row = {"alias": f"{role}-{serial:02}", "group": group}
            for k in FIELDS:
                if k.startswith("docker_") or k == "restarts":
                    row[k] = rec[k] if type(rec.get(k)) is int else None
            if rec.get("policy") in ("no", "always", "on-failure", "unless-stopped"):
                row["restart_policy"] = rec["policy"]
            row["oom_killed"] = rec.get("oom_killed") if type(rec.get("oom_killed")) is bool else None
            folder = root / "var/lib/docker/containers" / rec["id"]
            row["json_log_disk"] = log_usage(folder, rec["id"] + r"-json\.log(?:\.\d+)?(?:\.gz)?")
            path = cgroup(root, rec)
            if path:
                row.update(metrics(path))
            if row.get("memory.current") is None:
                row["missing"] = "inspect" if "pid" not in rec else "cgroup"
            rows.append(row)
    except (OSError, subprocess.SubprocessError, UnicodeError):
        error = "docker_unavailable"
    if not rows and not error:
        error = "no_running_containers_or_access_denied"
    ranking = sorted((r for r in rows if r.get("memory.current") is not None),
                     key=lambda item: item["memory.current"], reverse=True)
    return {"utc": stamp, "host": host(root), "docker_error": error, "totals": aggregate(rows) if not error else None,
            "groups": {g: aggregate([r for r in rows if r["group"] == g]) for g in GROUPS} if not error else {},
            "containers": rows, "largest_first": [r["alias"] for r in ranking]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--count", type=int, default=1)
    parser.add_argument("--interval", type=int, default=30, help="seconds between samples")
    parser.add_argument("--app-id", help="optional local-only container ID prefix for an opaque FoodHub name")
    opts = parser.parse_args()
    if not 1 <= opts.count <= 10000 or not 5 <= opts.interval <= 86400:
        parser.error("count must be 1–10000 and interval 5–86400 seconds")
    if opts.app_id is not None and not re.fullmatch("[0-9a-f]{12,64}", opts.app_id):
        parser.error("the optional app ID must be 12–64 lowercase hexadecimal characters")
    aliases = {}
    # Aliases are only unique inside a single collector. Never join separate
    # invocations by alias, especially after host replacement or migration.
    series = uuid.uuid4().hex
    for i in range(opts.count):
        if i:
            time.sleep(opts.interval)
        observation = sample(aliases, app_id=opts.app_id)
        observation["series"] = series
        print(json.dumps(observation, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    main()
