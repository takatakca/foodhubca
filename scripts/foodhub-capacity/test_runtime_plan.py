import copy
import unittest
import runtime_plan as p


class PlanTests(unittest.TestCase):
    def setUp(self):
        self.doc = {"services": {s: {"build": "./local", "volumes": ["keep:/config"], "environment": {"TEST":"placeholder"}} for s in p.EXPECTED}}
        self.cfg = {"limits_mib": {s:256 for s in p.EXPECTED}, "other_and_host_mib": 2048,
                    "images": {p.role(s): "registry.example/"+p.role(s)+"@sha256:"+"a"*64 for s in p.EXPECTED}}
        self.samples = []
        for i in range(3):
            rows = [{"alias":s+"-11", "group":"screens" if s in p.SLOTS else "agents" if s.endswith("-agent") else s,
                     "memory.current":150*p.MIB,"memory.peak":190*p.MIB, "memory.swap.current":0, "working_set":140*p.MIB,
                     "events.oom_kill":0,"restarts":0} for s in p.EXPECTED]
            self.samples.append({"utc": f"2026-12-20T20:0{i}:00+00:00", "docker_error": None, "groups":{"build":{"count":0}}, "containers":rows,
                "totals":{"measured":14,"count":14}, "host":{"vmstat":{"oom_kill":3},
                "meminfo":{"MemTotal":8000*p.MIB,"MemAvailable":5000*p.MIB}}})

    def expect_hold(self):
        with self.assertRaises(ValueError):
            p.plan(self.doc, self.cfg, self.samples)

    def test_offhost_only(self):
        for selection in [p.EXPECTED, p.EXPECTED-{"foodhub"}, {"foodhub"}]:
            doc={"services":{k:self.doc["services"][k] for k in selection}}
            before=copy.deepcopy(doc)
            result=p.plan(doc,self.cfg,self.samples)
            self.assertEqual(before,doc)
            for name, service in result["services"].items():
                self.assertNotIn("build",service)
                self.assertEqual("256m", service["mem_limit"])
                self.assertEqual("unless-stopped",service["restart"])
                self.assertEqual(self.cfg["images"][p.role(name)],service["image"])
                self.assertEqual(before["services"][name]["volumes"],service["volumes"])
                self.assertEqual(before["services"][name]["environment"],service["environment"])

    def test_host_or_service_would_be_overcommitted(self):
        self.cfg["limits_mib"]["s01"]=200
        self.expect_hold()
        self.cfg["limits_mib"]["s01"]=5000
        self.expect_hold()
        self.cfg["limits_mib"]["s01"]=256
        self.cfg["other_and_host_mib"]=800
        self.expect_hold()

    def test_no_partial_or_unstable_sample(self):
        s=self.samples[1]
        for obj, key, val in [(s, "docker_error", "unavailable"), (s["groups"]["build"],"count",1),(s["totals"],"measured",13),
                (s["host"]["vmstat"], "oom_kill", 4), (s["containers"][0],"restarts",1),
                (s["containers"][0],"events.oom_kill",1),(s["containers"][0],"memory.peak",None),
                (s["containers"][0],"memory.swap.current",130*p.MIB),
                (s,"utc",self.samples[0]["utc"]), (s,"containers",s["containers"][:-1])]:
            old=obj[key]
            obj[key]=val
            self.expect_hold()
            obj[key]=old

    def test_inherited_controls_and_floating_images(self):
        for key in ["extends","deploy","memswap_limit","provider","develop","mem_limit"]:
            self.doc["services"]["foodhub"][key]={}
            self.expect_hold()
            self.doc["services"]["foodhub"].pop(key)
        self.cfg["images"]["chromium"]="bad:latest"
        self.expect_hold()

if __name__ == "__main__":
    unittest.main()
