"""Optional local API-only check. Use fixtures/run.sh --api-only."""
import http.cookiejar
import json
import os
import re
import subprocess
import urllib.error
import urllib.request


class LocalOnly(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


base = os.environ["FH_FIXTURE_URL"]
if not re.fullmatch(r"http://127\.0\.0\.1:[0-9]+", base):
    raise ValueError("Expected the local fixture service")
client = urllib.request.build_opener(
    urllib.request.ProxyHandler({}), LocalOnly(),
    urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
)


def action(state):
    subprocess.run(["node", os.environ["FH_FIXTURE_CONTROL"], state], check=True)


def request(path, body=None, status=200):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(base + "/api/foodhub/" + path, data=data,
                                 headers={"Content-Type": "application/json"})
    try:
        response = client.open(req, timeout=10)
    except urllib.error.HTTPError as exc:
        response = exc
    with response:
        if response.code != status:
            raise RuntimeError(f"{path} returned {response.code} instead of {status}")
        return json.load(response)


def check(condition, label):
    if not condition:
        raise RuntimeError("Failed: " + label)
    print("PASS", label)


path = "orders?status=new,accepted,ready,dispatched&limit=400"
request(path, status=401)
request("auth/login", {"username": os.environ["FH_FIXTURE_USERNAME"],
                       "password": os.environ["FH_FIXTURE_PASSWORD"]})
check(request("auth/me")["ok"] and request(path)["orders"] == [], "login and empty board")
action("seed")
for state in ("new", "accepted", "ready"):
    if state != "new":
        action(state)
    rows = request(path)["orders"]
    check(len(rows) == 1 and rows[0]["displayId"] == "731" and rows[0]["status"] == state,
          "single marketplace order " + state)
action("offline")
request(path, status=503)
action("online")
action("completed")
check(request(path)["orders"] == [], "completed order leaves board")
action("direct")
for route, number, state in (("delivery/kitchen", "732", "in_kitchen"), ("website-orders", "733", "new")):
    rows = request(route)["orders"]
    check(len(rows) == 1 and rows[0]["number"] == number and rows[0]["status"] == state
          and not rows[0].get("seenAt"), route + " unseen ticket")
check(request("screens")["screens"] == [], "initial relay list")
action("relay-down")
check(request("screens")["screens"] == [{"status": "error", "platform": "doordash"}],
      "simulated relay warning")
action("online")
check(request("screens")["screens"] == [], "relay recovery")
action("expired")
request(path, status=401)
action("empty")
check(all(not request(route)["orders"] for route in [path, "delivery/kitchen", "website-orders"]),
      "empty clears all synthetic records and simulated outages")
request("auth/logout", {})
request(path, status=401)
print("PASS local logout, anonymous reads denied")
