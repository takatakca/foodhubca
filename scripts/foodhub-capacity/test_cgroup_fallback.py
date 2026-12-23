"""Synthetic cgroup fixtures. Does not contact a Docker daemon or VPS."""
import json
from pathlib import Path
import tempfile
import unittest

from cgroup_fallback import snapshot, validate


class DirectTests(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.root = Path(d.name)
        self.base = self.root / "sys/fs/cgroup"
        proc = self.root / "proc"
        proc.mkdir()
        (proc / "meminfo").write_text("MemTotal: 1000 kB\nMemAvailable: 100 kB\nSwapTotal: 0 kB\n")
        (proc / "vmstat").write_text("oom_kill 17\n")

    def add(self, name, amount):
        p = self.base / name
        p.mkdir(parents=True, exist_ok=True)
        if amount is not None:
            (p / "memory.current").write_text(str(amount))
        return p

    def test_no_parent_or_nested_double_count_or_names(self):
        self.add("system.slice", 85)
        a = "system.slice/docker-" + "a"*64 + ".scope"
        self.add(a, 40)
        self.add(a + "/private-name", 30)
        self.add("system.slice/private-name.service", 41)
        self.add("docker", 10)
        self.add("docker/" + "b"*64, 10)
        self.add("user.slice", 1)
        got = snapshot({}, validate([("foodhub","b"*12),("s01","a"*12)]), self.root)
        self.assertEqual(got["issues"], [])
        self.assertEqual(got["parent_minus_children_bytes"], {"docker":0,"system.slice":4})
        self.assertEqual(got["measured_groups"]["memory.current"], 92)
        self.assertEqual([r["memory.current"] for r in got["ranked"]], [41,40,10,1])
        self.assertEqual([r["alias"] for r in got["ranked"][1:3]], ["s01","foodhub"])
        for key in ("a"*12,"b"*12,"private-name","user.slice"):
            self.assertNotIn(key,json.dumps(got))
        self.assertTrue(got["docker_error"])

    def test_bad_role_and_prefix_maps_fail_without_echo(self):
        for rows in [[("customer","a"*12)], [("s01","xxxx")], [("s01","a"*12),("s02","a"*13)],
                     [("s01","a"*12),("s01","b"*12)], [("foodhub","c"*65)]]:
            with self.assertRaisesRegex(ValueError,"^Invalid or overlapping role map$"):
                validate(rows)

    def test_stale_alias_or_collision_is_unknown(self):
        self.add("docker", 3)
        for suffix in ("1","2"):
            self.add("docker/" + "a"*63 + suffix, 1)
        got = snapshot({}, {"s02":"a"*12,"s16":"c"*12}, self.root)
        self.assertEqual(got["unmatched_roles"], ["s02","s16"])
        self.assertTrue(all(r["alias"].startswith("container-") for r in got["ranked"]))

    def test_no_fake_zero_or_following_links(self):
        self.assertIsNone(snapshot({}, {}, self.root)["measured_groups"])
        p = self.add("another.service",None)
        (self.base/"private").symlink_to(p, target_is_directory=True)
        got = snapshot({}, {}, self.root)
        self.assertIn("unmeasured_cgroup",got["issues"])
        self.assertEqual(len(got["ranked"]),1)
        self.assertIsNone(got["measured_groups"]["memory.current"])

    def test_stable_alias_over_multiple_samples(self):
        self.add("zzz.service",10)
        aliases = {}
        x = snapshot(aliases,{},self.root)
        self.add("aaa.service",20)
        y = snapshot(aliases,{},self.root)
        self.assertEqual(x["ranked"][0]["alias"],y["ranked"][1]["alias"])
        self.assertEqual(y["host"]["vmstat"]["oom_kill"],17)
        self.assertEqual(y["host"]["meminfo"]["SwapTotal"],0)
