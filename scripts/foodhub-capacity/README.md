# VPS2 memory evidence and runtime configuration

This folder can be reviewed without merging or deploying. None of the tools modify Docker, host settings or the order queue. Run the unit tests here with Python 3.10 or newer.

```sh
python3 -B -m unittest -v
```

## Collect on an authorized Linux cgroup v2 host

Use an existing operator session with read access to local Docker. Verify the live application and relay identity in Coolify first. Use the existing app container ID when Docker uses an opaque app name. Keep raw snapshots private.

```sh
umask 077
sample_dir="$(mktemp -d)" || exit 1
python3 -B foodhub_capacity.py --app-id "$FOODHUB_CONTAINER_ID" --count 31 --interval 20 > "$sample_dir/inventory.jsonl"
```

Compare early, peak and late readings across several scheduled syncs and an active orders interval. The first role is derived from Docker metadata, so verify role counts and aliases. A missing collector, empty list or unavailable counter is unknown. The host can also have non-container workers and transient build steps. Check the native deployment queue and host process groups separately. The absence of a running build container cannot rule out an earlier build.

- Rank by memory.current and compare anonymous bytes, shared memory, swap, process count and OOM events. File bytes already include shared memory. Do not add working set to total.
- Compare host MemAvailable, memory pressure, swap activity and major faults. Docker JSON logs and persistent journal sizes measure disk allocation. Socket memory uses kernel pages. Large disk logs alone do not explain memory exhaustion.
- Cross-check container IDs with kernel OOM timestamps locally. An OOM victim can be in an otherwise running container. Only attribute a leak after repeatable growth under comparable load. Do not stop, restart or resize a live service from a single reading.

## If the Docker daemon stalls

Use the existing authorized host shell. The direct collector reads the local cgroup v2 hierarchy and /proc without starting the Docker CLI. Collect one sample first. If there is adequate headroom to continue, use repeated observations. Keep the files private. No access to the host means there is no current inventory.

```sh
umask 077
sample_dir="$(mktemp -d)" || exit 1
python3 -B cgroup_fallback.py > "$sample_dir/direct.json"
```

To assign roles, use a private JSON object on standard input with verified lowercase container ID prefixes of 12 to 64 hex characters. Use a unique prefix for each role. Never put the map in the repository. Accepted roles include foodhub, s01, s02, s09, s10, s15, s16, their -agent services, gateway, build, coolify and other. Multiple non-screen services may use numeric suffixes such as coolify-2. A missing or ambiguous prefix leaves the cgroup unnamed. Exit 2 means incomplete evidence. Omit the map when identities are uncertain.

```sh
python3 -B cgroup_fallback.py --role-map --count 11 --interval 60 < "$PRIVATE_ROLE_MAP" > "$sample_dir/direct.jsonl"
```

The ranking uses memory.current for each top-level cgroup, expanding system.slice and docker by one level when they have children. The difference between parent and child readings includes parent-local memory and sampling drift. Other hierarchies appear as grouped totals. Unknown names remain private. Compare host and cgroup counters between readings. A negative difference or a change in service identity requires a fresh sample. Direct snapshots cannot certify restart counts, build status, application identity or safe limits. The runtime planner requires the full Docker inventory.

## Reconstruct each historical out-of-memory event

Use the source host's page size. Preserve the entire kernel task table around each event. The UTC interval below covers the 19:43–19:44 and 19:55 EST outages and the three later observed kills on 20 December 2026. Check boot history and journal retention first. Use the matching boot ID if needed. No logs should leave the host. Start with a small window around a known kill if memory remains scarce.

```sh
set -o pipefail
journalctl -k --no-pager -o short-iso --since '2026-12-21 00:40:00 UTC' --until '2026-12-21 03:00:00 UTC' |
  python3 -B oom_inventory.py --page-bytes "$(getconf PAGESIZE)" --top 15 > "$sample_dir/oom.json"
```

Run in Bash. Omit --page-bytes for an export from a host with unknown page size. In that case use the unit supplied with each table. The victim record uses bytes. RSS can count shared mappings more than once. Use the family ranking to identify leads and confirm them against cgroups. A Chromium victim alone cannot identify the dominant allocator. Missing, damaged or unrecognized events can leave the record incomplete. An exit of 2 indicates missing or partial evidence. A parsed log cannot exclude silent gaps or events outside the retained interval.

## Prepare an offline plan

Use the existing application and relay definitions. Work from private, unexpanded JSON with no secrets. The accepted service names are foodhub, gateway, the six rollout slots and their corresponding -agent services. A separate application and relay definition are both supported. The output is for review only. Never start another app or scheduler to test this plan.

Use a single uninterrupted collection from the current host. Each invocation generates a random series tag independent of host identity. A container alias can recur after a migration. The tag prevents accidental joins between invocations. Older snapshots remain useful for diagnosis and need a fresh collection for sizing.

Supply a JSON settings object with five fields.

- **images** maps foodhub, chromium, agent and gateway to independently verified, fully qualified OCI image references pinned by digest. Build the app, gateway and agent on an isolated builder. Verify the embedded revision, architecture and registry digest before any rollout.
- **limits_mib** assigns a positive integer for each of the 14 services. Base the inputs on measurements during representative load. The planner requires at least 25% over the observed peak or resident-plus-swap measurement. This minimum is a review guard, not a recommended production cap.
- **other_and_host_mib** includes all unrelated workloads, Docker, the OS and a free memory reserve. Budget against physical memory. Do not treat swap as added RAM.
- **free_floor_mib** is the reviewed minimum available RAM to keep within that reserve after accounting for other work. Every sample must meet it. Select the floor using the workload's observed bursts and recovery needs.
- **max_full_psi60_pct** is the reviewed ceiling for full memory stalls over the preceding 60 seconds, in percent. Each sample must contain a valid reading at or below this ceiling. Missing readings withhold the plan. Establish the ceiling from representative healthy operation. The observed outage values and synthetic test data are unsuitable for setting production limits.

```sh
python3 -B runtime_plan.py unexpanded.json settings.json "$sample_dir/inventory.jsonl" > "$sample_dir/runtime.review.json"
```

The planner removes service builds, requires immutable images, preserves volumes and environment references and proposes per-service limits with the unless-stopped policy. Review existing Coolify-managed settings against the result. The planner rejects partial inventory, an observed builder, replacement or restart, new OOM counts, conflicting controls and an overcommitted budget. The minimum sample window only tests input continuity. It does not certify stability.

Keep native app build hooks and any retired deployment target out of the runtime path. A future authorized rollout must use a single writer and a prebuilt image. Check the release SHA, all seven health indicators, Hub, screen gateway, advancing heartbeats and order reconciliation independently. Retain the previous image, profiles and settings. No production commands are generated by these tools.

— signé : Codex (FoodHub VPS2) @ ChatGPT · 2026-12-20 22:24 EST
