"""Synthetic journal records only. No journal, service or filesystem access."""
from contextlib import redirect_stdout
import io
import json
import unittest
from unittest.mock import patch

import oom_inventory as oom


TIME = "2026-12-20T19:43:11-0500"
HEAD = "[  pid  ] uid tgid total_vm rss rss_anon rss_file rss_shmem pgtables_bytes swapents oom_score_adj name"
TASKS = [
    "private-account invoked oom-killer: gfp_mask=0, order=0",
    "Tasks state (memory values in pages):",
    HEAD,
    "[   81234] 312 81234 900 100 50 20 30 99999 0 -50 chromium",
    "[   81235] 312 81235 480 200 90 90 20 79099 0 0 chrome",
    "[   81236] 312 81236 780 10 4 3 3 79099 0 0 node",
    "[   81237] 312 81237 800 20 17 2 1 79099 0 0 private-account --password sensitive",
    "oom-kill:constraint=CONSTRAINT_NONE,nodemask=(null),global_oom,task_memcg=/docker/private-id,task=node,pid=81236,uid=312",
    "Out of memory: Killed process 81236 (node) total-vm:3120kB, anon-rss:16kB, file-rss:12kB, shmem-rss:12kB, UID:312 pgtables:44kB oom_score_adj:0",
]


def journal(messages, stamp=TIME):
    return [stamp + " private-host kernel: " + s + "\n" for s in messages]


class OomTests(unittest.TestCase):
    def test_modern_page_table_estimates_and_separate_victim(self):
        parsed = oom.inventory(journal(TASKS), 4096, top=2)
        self.assertEqual(parsed["status"], "parsed")
        self.assertTrue(parsed["shared_pages_may_repeat"])
        event = parsed["events"][0]
        self.assertEqual(event["start_utc"], "2026-12-21T00:43:11Z")
        self.assertEqual(event["scope"], "global")
        self.assertEqual(event["task_count_seen"], 4)
        self.assertEqual(event["victim"], {"family": "node", "unit": "bytes", "rss": 40960,
                                           "anon": 16384, "file": 12288, "shmem": 12288})
        ranked = event["table"]["top_processes"]
        self.assertEqual([r["rss"] for r in ranked], [200 * 4096, 100 * 4096])
        self.assertFalse(any(r["victim"] for r in ranked))
        browser, unknown, node = event["table"]["by_family"]
        self.assertEqual(browser["count"], 2)
        self.assertEqual(browser["anon"], 140 * 4096)
        self.assertEqual(browser["rss"], 300 * 4096)
        self.assertEqual(browser["file"], 110 * 4096)
        self.assertEqual(browser["shmem"], 50 * 4096)
        self.assertEqual((unknown["family"], node["family"]), ("unmapped", "node"))
        for raw in ("private", "81236", "password", "sensitive", "3120", "/docker", "chromium"):
            self.assertNotIn(raw, json.dumps(parsed))

    def test_older_table_without_components_or_page_size(self):
        records = journal([
            TASKS[1], "[ pid ] uid tgid total_vm rss nr_ptes nr_pmds swapents oom_score_adj name",
            "[   11] 0 11 2000000 48 27 12 4 -100 redis-server",
            "Memory cgroup out of memory: Kill process 709 (postgres) score 788 or sacrifice child",
            "Killed process 11 (redis-server) total-vm:880kB, anon-rss:144kB, file-rss:48kB",
        ], "2026-12-21T00:01:02.123456+00:00")
        event = oom.inventory(records)["events"][0]
        self.assertEqual(event["scope"], "cgroup")
        self.assertEqual(event["table"]["unit"], "pages")
        task = event["table"]["top_processes"][0]
        self.assertTrue(task["victim"])
        self.assertEqual(task["rss"], 48)
        self.assertEqual(task["family"], "cache")
        self.assertIsNone(task["file"])
        self.assertIsNone(event["victim"]["rss"])
        self.assertIsNone(event["victim"]["shmem"])
        self.assertEqual(event["victim"]["anon"], 144 * 1024)

    def test_events_do_not_merge_and_kiB_tables_are_not_converted_as_pages(self):
        second = [
            "Tasks state (memory values in kB):",
            "[pid] uid tgid total_vm rss anon-rss file-rss shmem-rss pgtables_bytes swapents oom_score_adj name",
            "[ 10] 0 10 1000 96 48 44 4 1212 0 10 next-server (v1",
            "oom-kill:constraint=CONSTRAINT_MEMCG,oom_memcg=/sensitive,task=process,pid=10",
            "Memory cgroup out of memory: Killed process 10 (next-server (v1) total-vm:1000kB, anon-rss:48kB, file-rss:44kB, shmem-rss:4kB",
        ]
        more = journal(["[ 1234.503411] " + s for s in second], "2026-12-21T01:30:00Z")
        parsed = oom.inventory(journal(TASKS) + more, 65536)
        self.assertEqual(parsed["event_count"], 2)
        self.assertEqual(parsed["status"], "parsed")
        item = parsed["events"][1]
        self.assertEqual(item["scope"], "cgroup")
        self.assertEqual(item["table"]["source_unit"], "KiB")
        self.assertEqual(item["table"]["by_family"][0]["rss"], 96 * 1024)
        self.assertEqual(item["victim"]["family"], "next")
        self.assertEqual(item["victim"]["rss"], 96 * 1024)

    def test_partial_or_unrecognized_input_does_not_produce_rankings(self):
        for bad in (TASKS[2:], TASKS[:-1], TASKS[-1:], TASKS[:3] + TASKS[7:],
                    TASKS[:3] + ["[ 41] 0 4 9"] + TASKS[3:],
                    TASKS[:4] + TASKS[3:], TASKS[:3] + ["callbacks suppressed"] + TASKS[3:],
                    TASKS[:1] + ["Tasks state (memory values in blocks):"] + TASKS[2:],
                    TASKS[:2] + [HEAD.replace("rss ", "bad ")] + TASKS[3:],
                    TASKS[:3] + [TASKS[3].replace(" 100 ", " -100 ")] + TASKS[4:],
                    TASKS[:5] + TASKS[6:]):
            with self.subTest(bad_size=len(bad)):
                report = oom.inventory(journal(bad))
                self.assertEqual(report["status"], "partial")
                self.assertIsNone(report["events"][0]["table"])
                self.assertTrue(report["events"][0]["issues"])
        self.assertEqual(oom.inventory(journal(["No problems"]))["status"], "no_events")

    def test_time_gap_or_repeated_invocation_closes_an_incomplete_event(self):
        partial = journal(TASKS[:-1])
        report = oom.inventory(partial + journal(TASKS))
        self.assertEqual(report["event_count"], 2)
        self.assertIn("missing_kill_record", report["events"][0]["issues"])
        self.assertEqual(report["events"][1]["issues"], [])
        separated = oom.inventory(partial + journal(TASKS[-1:], "2026-12-21T01:02:03Z"))
        self.assertEqual(separated["event_count"], 2)
        self.assertTrue(all(e["table"] is None for e in separated["events"]))

    def test_stdin_only_cli_and_redaction(self):
        for records, code in ((TASKS, 0), (TASKS[-1:], 2), ([], 2)):
            lines = io.StringIO("".join(journal(records)))
            out = io.StringIO()
            with patch("sys.stdin", lines), patch("sys.argv", ["inventory", "--page-bytes", "4096"]), redirect_stdout(out):
                self.assertEqual(oom.main(), code)
            self.assertNotIn("private", out.getvalue())
            self.assertEqual(json.loads(out.getvalue())["page_bytes"], 4096)

    def test_unmapped_victim_and_malformed_timestamp_cannot_echo_data(self):
        changed = journal(TASKS[:-1] + [TASKS[-1].replace("(node)", "(private-key:token)")])
        changed.insert(4, "2026-44-88T12:00:01Z private-host kernel: secret-unparseable\n")
        report = oom.inventory(changed)
        self.assertEqual(report["status"], "partial")
        self.assertEqual(report["events"][0]["victim"]["family"], "unmapped")
        self.assertNotIn("private", json.dumps(report))
        self.assertNotIn("token", json.dumps(report))


if __name__ == "__main__":
    unittest.main()
