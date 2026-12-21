"""Offline only. Transform a reviewed, unexpanded Compose JSON into a digest-pinned
runtime configuration. No Docker calls, changes to live limits or deployments.
"""
import argparse
import copy
import json
import math
import re
import sys

SLOTS = ("s01", "s02", "s09", "s10", "s15", "s16")
EXPECTED = set(SLOTS) | {s + "-agent" for s in SLOTS} | {"gateway", "foodhub"}
MIB = 1024 * 1024
PIN = re.compile(r"[a-z0-9][a-z0-9._/-]*@sha256:[a-f0-9]{64}")


def require(test, reason):
    if not test:
        raise ValueError(reason)


def role(service):
    if service in SLOTS:
        return "chromium"
    if service.endswith("-agent"):
        return "agent"
    return service


def plan(source, settings, samples):
    """Inputs must be from one host. Validate all 14 services even for separate manifests."""
    from datetime import datetime
    require(len(samples) >= 3, "insufficient observations")
    series = samples[0].get("series")
    require(isinstance(series, str) and re.fullmatch(r"[0-9a-f]{32}", series)
            and all(s.get("series") == series for s in samples), "unknown or mixed collection runs")
    stamps = [datetime.fromisoformat(s["utc"]) for s in samples]
    require((stamps[-1]-stamps[0]).total_seconds() >= 120 and all(
        0 < (b-a).total_seconds() <= 75 for a,b in zip(stamps, stamps[1:])), "short or discontinuous sample")
    services = source["services"]
    require(set(services) in (EXPECTED, EXPECTED-{"foodhub"}, {"foodhub"}), "unexpected service set")
    require(set(source) <= {"name", "networks", "volumes", "configs", "secrets", "services"},
            "use a self-contained, unexpanded input")
    budgets = settings["limits_mib"]
    require(set(budgets) == EXPECTED, "limits must cover the complete runtime")
    require(all(type(n) is int and n > 0 for n in budgets.values()), "invalid limit")
    reserve = settings["other_and_host_mib"]
    require(type(reserve) is int and reserve > 0, "host and other-service reserve required")
    floor = settings.get("free_floor_mib")
    ceiling = settings.get("max_full_psi60_pct")
    require(type(floor) is int and 0 < floor <= reserve, "review the free memory floor")
    require(type(ceiling) in (float, int) and math.isfinite(ceiling) and 0 <= ceiling < 100,
            "review the full memory pressure ceiling")
    aliases = set()
    last = {}
    initial_oom = samples[0]["host"]["vmstat"]["oom_kill"]
    require(type(initial_oom) is int, "missing OOM baseline")
    for s in samples:
        require(s.get("groups", {}).get("build", {}).get("count") == 0, "active builder or unknown build state")
        require(not s["docker_error"] and s["totals"]["measured"] == s["totals"]["count"], "partial inventory")
        require(s["host"]["vmstat"]["oom_kill"] == initial_oom, "new OOM in sample")
        mem = s["host"]["meminfo"]
        require(type(mem.get("MemAvailable")) is int and floor*MIB <= mem["MemAvailable"] <= mem["MemTotal"],
                "available memory below floor or unavailable")
        full = s["host"].get("psi", {}).get("memory", {}).get("full", {}).get("avg60")
        require(type(full) in (int, float) and math.isfinite(full) and 0 <= full <= ceiling,
                "full memory pressure above ceiling or unavailable")
        require((reserve + sum(budgets.values())) * MIB <= mem["MemTotal"], "runtime exceeds physical budget")
        rows = [r for r in s["containers"] if r["group"] in ("screens","agents","foodhub","gateway")]
        by_id = {r["alias"].rsplit("-",1)[0]: r for r in rows}
        require(len(rows)==len(EXPECTED) and set(by_id)==EXPECTED, "missing or duplicate role")
        ids = {r["alias"] for r in rows}
        require(not aliases or aliases==ids, "container changed during sample")
        aliases = ids
        for name, r in by_id.items():
            require(type(r["memory.peak"]) is int and type(r["memory.current"]) is int, "missing peak or usage")
            peak = max(r["memory.peak"],r["memory.current"]+r["memory.swap.current"])
            require(peak*5 <= budgets[name]*MIB*4, "less than 25 percent margin on " + name)
            counters = (r["restarts"],r["events.oom_kill"])
            require(None not in counters and last.get(name,counters)==counters, "unstable service " + name)
            last[name]=counters
        outside = mem["MemTotal"] - mem["MemAvailable"] - sum(r["working_set"] for r in rows)
        require((reserve-floor)*MIB >= max(0, outside), "reserve cannot cover outside usage and free memory floor")
    result = copy.deepcopy(source)
    for name, svc in result["services"].items():
        require(not set(svc).intersection({"extends","deploy","provider","develop","mem_reservation","mem_swappiness","oom_kill_disable"}),
                "review conflicting or inherited controls before generating")
        pin = settings["images"][role(name)]
        require(isinstance(pin,str) and PIN.fullmatch(pin), "reviewed immutable image digest required")
        expected_limit = str(budgets[name]) + "m"
        if "mem_limit" in svc:
            require(svc["mem_limit"] == expected_limit, "review existing limit separately")
        # Docker Compose's memswap_limit is the combined RAM+swap ceiling.
        # Equality with mem_limit is the explicit no-swap configuration.
        if "memswap_limit" in svc:
            require(svc["memswap_limit"] == expected_limit,
                    "memswap_limit must equal mem_limit to preserve no-swap policy")
        svc.pop("build", None)
        svc.update(image=pin, mem_limit=expected_limit, restart="unless-stopped")
        if "memswap_limit" in svc:
            svc["memswap_limit"] = expected_limit
    return result


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    for key in ("unexpanded_compose_json", "settings_json", "inventory_jsonl"):
        ap.add_argument(key, type=argparse.FileType("r"))
    args=ap.parse_args()
    try:
        out=plan(json.load(args.unexpanded_compose_json), json.load(args.settings_json),
                 [json.loads(row) for row in args.inventory_jsonl if row.strip()])
    except (KeyError, TypeError, ValueError, AttributeError) as exc:
        sys.exit("Plan withheld. " + (str(exc) if type(exc) is ValueError and "isoformat" not in str(exc) else "Invalid or incomplete inputs."))
    print(json.dumps(out, indent=2))
