"""Offline tests. No host inventory, socket or Docker daemon is used."""
from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import foodhub_capacity as cap


class CapacityTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir=Path(__file__).parent)
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.data = {}
        self.aliases = {}
        self.write("proc/meminfo", "MemTotal: 12582912 kB\nMemAvailable: 512 kB\nShmem: 32 kB\n")
        self.write("proc/vmstat", "oom_kill 3\npswpout 123\n")
        self.write("proc/pressure/memory", "some avg10=2.30 avg60=0.70 avg300=0.45 total=56789\n")
        self.write("proc/net/sockstat", "sockets: used 18\nTCP: inuse 5 orphan 3 tw 8 alloc 22 mem 17\n")

    def write(self, path, value):
        target = self.root / path
        target.parent.mkdir(exist_ok=True, parents=True)
        target.write_text(str(value))
        return target

    def add(self, service, scope=True, **extra):
        pid = len(self.data) + 101
        cid = f"{pid:064x}"
        self.data[cid] = dict(id=cid, pid=pid, service=service, name="sensitive-name",
                              restarts=2, docker_limit=2048, oom_killed=False, **extra)
        suffix = f"system.slice/docker-{cid}.scope" if scope else "docker/" + cid
        self.write(f"proc/{pid}/cgroup", "0::/" + suffix + "\n")
        group = Path("sys/fs/cgroup") / suffix
        for k, v in {"memory.current": 1024, "memory.peak": 1800, "memory.high": "max",
                     "memory.max": 2048, "memory.swap.current": 20, "memory.swap.max": "max",
                     "memory.stat": "anon 500\nfile 400\nshmem 300\ninactive_file 100\nkernel 124\nsock 3",
                     "memory.events": "high 2\nmax 1\noom 1\noom_kill 1\n",
                     "pids.current": 3, "pids.max": 100}.items():
            self.write(group / k, v)
        return cid, group

    def fake(self, *args):
        if args == ("ls", "--quiet", "--no-trunc"):
            return "\n".join([*self.data, "--invalid", "$(sensitive-name)"])
        self.assertEqual(args[:3], ("inspect", "--format", cap.FORMAT))
        self.assertNotIn(".Config.Env", cap.FORMAT)
        for cid in args[3:]:
            self.assertIn(cid, self.data)
        return "\n".join("\t".join(json.dumps(self.data[cid].get(k)) for k in cap.FIELDS)
                         for cid in args[3:])

    def sample(self, **options):
        return cap.sample(self.aliases, self.root, self.fake, **options)

    def test_top_memory_and_restart_policy(self):
        self.add("s02", policy="unless-stopped")
        _, group = self.add("s09", policy="sensitive_name")
        self.write(group / "memory.current", "1536")
        result = self.sample()
        self.assertEqual(result["largest_first"], ["s09-02", "s02-01"])
        self.assertEqual(result["containers"][0]["restart_policy"], "unless-stopped")
        self.assertNotIn("sensitive_name", json.dumps(result))

    def test_grouping_memory_and_redaction(self):
        self.add("foodhub", False)
        for s in ("s01", "s02", "s09", "s10", "s15", "s16"):
            self.add(s)
            self.add(s + "-agent")
        self.add("gateway", project="foodhub-screens")
        self.add("builder", image="ghcr.io/coollabsio/coolify-helper:1")
        self.add("coolify-proxy")
        self.add("sensitive-name\n--help", image="private:secret@192.0.2.100")
        result = self.sample()
        self.assertEqual(result["totals"]["measured"], 17)
        self.assertEqual(result["totals"]["memory.current"], 17 * 1024)
        self.assertEqual(result["totals"]["working_set"], 17 * 924)
        self.assertEqual(result["totals"]["file"], 17 * 400)
        self.assertEqual(result["totals"]["shmem"], 17 * 300)
        self.assertEqual(result["totals"]["events.oom_kill"], 17)
        self.assertEqual(result["totals"]["memory.swap.current"], 340)
        self.assertEqual(result["totals"]["restarts"], 34)
        self.assertEqual([v["count"] for v in result["groups"].values()], [1, 6, 6, 1, 1, 1, 1])
        row = result["containers"][0]
        self.assertEqual(row["memory.high"], "max")
        self.assertEqual(row["memory.peak"], 1800)
        self.assertEqual(row["docker_limit"], 2048)
        self.assertEqual(row["pids.current"], 3)
        encoded = json.dumps(result)
        for token in ("sensitive-name", "secret", "192.0.2.100", "--help", *self.data):
            self.assertNotIn(token, encoded)

    def test_host_and_file_metadata(self):
        cid, _ = self.add("s15")
        log = self.write(f"var/lib/docker/containers/{cid}/{cid}-json.log", "private-body")
        journal = self.write("var/log/journal/machine/private.journal", "private-body")
        (journal.parent / "untrusted.journal").symlink_to(log)
        result = self.sample()
        host = result["host"]
        self.assertEqual(host["meminfo"]["MemTotal"], 12 * 1024**3)
        self.assertEqual(host["psi"]["memory"]["some"]["avg10"], 2.3)
        self.assertEqual(host["vmstat"]["oom_kill"], 3)
        self.assertEqual(host["sockstat"]["TCP"]["inuse"], 5)
        self.assertEqual(host["persistent_journal"], journal.stat().st_blocks * 512)
        self.assertEqual(result["totals"]["json_log_disk"], log.stat().st_blocks * 512)
        self.assertNotIn("private", json.dumps(result))

    def test_disappeared_cgroup_is_unknown_and_alias_is_stable(self):
        cid, group = self.add("opaque")
        first = self.sample(app_id=cid)
        self.assertEqual(first["groups"]["foodhub"]["count"], 1)
        (self.root / group / "memory.current").unlink()
        self.add("s02")
        next_sample = self.sample(app_id=cid)
        self.assertEqual(first["containers"][0]["alias"], next_sample["containers"][0]["alias"])
        self.assertEqual(next_sample["totals"]["measured"], 1)
        self.assertIsNone(next_sample["totals"]["memory.current"])
        self.assertEqual(next_sample["containers"][0]["missing"], "cgroup")

    def test_reused_pid_and_invalid_path_do_not_expose_another_container(self):
        self.add("s01")
        cid, _ = self.add("s02")
        self.write("proc/101/cgroup", f"0::/system.slice/docker-{cid}.scope")
        self.write("proc/102/cgroup", f"0::/../../docker-{cid}.scope")
        self.assertEqual(self.sample()["totals"]["measured"], 0)

    def test_no_daemon_or_failed_inspection(self):
        cid, _ = self.add("s02")
        result = cap.sample({}, self.root, lambda *args: cid if args[0] == "ls" else "")
        self.assertEqual(result["containers"][0]["missing"], "inspect")
        def unavailable(*args):
            raise subprocess.TimeoutExpired("private", timeout=1)
        failed = cap.sample({}, self.root, unavailable)
        self.assertEqual(failed["docker_error"], "docker_unavailable")
        self.assertIsNone(failed["totals"])
        self.assertNotIn("private", json.dumps(failed))

    def test_repeat_mode_uses_stdout_only(self):
        output = io.StringIO()
        with patch("sys.argv", ["helper", "--count", "2", "--interval", "5"]), \
                patch.object(cap, "sample", side_effect=[{"utc": "first"}, {"utc": "second"}]), \
                patch.object(cap.time, "sleep") as sleep, redirect_stdout(output):
            cap.main()
        sleep.assert_called_once_with(5)
        self.assertEqual([json.loads(s)["utc"] for s in output.getvalue().splitlines()], ["first", "second"])
        series = [json.loads(s)["series"] for s in output.getvalue().splitlines()]
        self.assertEqual(series[0], series[1])
        self.assertRegex(series[0], r"^[0-9a-f]{32}$")

    def test_separate_collectors_do_not_share_a_series(self):
        output = io.StringIO()
        with patch("sys.argv", ["helper"]), patch.object(cap, "sample", side_effect=[{}, {}]), redirect_stdout(output):
            cap.main()
            cap.main()
        self.assertEqual(len({json.loads(s)["series"] for s in output.getvalue().splitlines()}), 2)


if __name__ == "__main__":
    unittest.main()
