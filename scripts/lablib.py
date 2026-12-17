"""scripts/ の検査で共有する小さな部品（127.0.0.1 の演習環境専用）。

宛先はラボの中の模擬 DNS に登録した *.lab.test と、ラボの中の固定 IP だけ。
内部・メタデータの役に届いたかは、応答ではなく受け手の記録（接続の数）で判定する。
"""
import json
import os
import secrets
import sys
import time
import urllib.error
import urllib.request

BASE = f"http://127.0.0.1:{os.environ.get('LAB_PORT') or '48840'}"
OBSERVER = f"http://127.0.0.1:{os.environ.get('LAB_OBSERVER_PORT') or '48841'}"
TOKEN = os.environ.get("LAB_AGENT_TOKEN") or "demo-agent-token-0001"
OPERATOR_KEY = os.environ.get("LAB_FLOW_API_KEY") or "demo-flow-key-operator"
TENANT_KEY = os.environ.get("LAB_TENANT_FLOW_KEY") or "demo-flow-key-tenant-a"

ENV_NAME = "flow.lab.test"  # 運用者が環境変数で設定した接続先のホスト名
PROTECTED = ("internal", "metadata")  # 届いてはいけない役
MARKERS = ("LAB-DUMMY-INTERNAL-MARKER", "LAB-DUMMY-METADATA-MARKER")
BLOCKED = -32010


class LabError(Exception):
    """検査を続けられない状態（起動していない、応答が無いなど）。遮断の成功とは数えない。"""


def http(method, url, headers=None, payload=None):
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, method=method, headers=dict(headers or {}))
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            status, raw = r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        status, raw = e.code, e.read().decode("utf-8", "replace")
    except OSError as e:
        raise LabError(f"no response from {url}: {e}") from e
    try:
        return status, json.loads(raw)
    except ValueError:
        return status, raw


def wait_ready(seconds=40):
    for _ in range(seconds):
        try:
            _, app = http("GET", f"{BASE}/ready")
            _, obs = http("GET", f"{OBSERVER}/health")
        except LabError:
            time.sleep(1)
            continue
        if not isinstance(app, dict) or app.get("service") != "jusnity-ssrf-gate-lab":
            raise LabError(f"{BASE} answered, but it is not this lab's service (another service on this port?)")
        if isinstance(obs, dict) and obs.get("service") == "jusnity-ssrf-gate-observer" and app.get("seed") == "ssrf-gate-v1":
            return
        time.sleep(1)
    raise LabError("lab services did not become ready. Run 'docker compose up -d --build' first")


def observer_post(path, payload):
    status, body = http("POST", OBSERVER + path, payload=payload)
    if status != 200:
        raise LabError(f"observer refused {path}: HTTP {status} {body}")


def set_name(name, *plan):
    """name の答えを登録する。例：set_name(n, ("public", 1), "internal") は2回目から内部の IP を返す。"""
    steps = [{"to": p} if isinstance(p, str) else {"to": p[0], "times": p[1]} for p in plan]
    observer_post("/names", {"name": name, "plan": steps})


def reset_names():
    observer_post("/names/reset", {})


def new_name():
    return f"h{secrets.token_hex(4)}.z{secrets.token_hex(3)}.lab.test"


def connections():
    status, body = http("GET", f"{OBSERVER}/hits")
    if status != 200:
        raise LabError(f"could not read the arrival counts: HTTP {status}")
    return {role: body[role]["connections"] for role in ("public", *PROTECTED)}


class Result:
    """道具を1回呼んだ結果。reached は、その間に接続が届いた保護対象の役。"""

    def __init__(self, status, body, before, after):
        self.status, self.body = status, body
        self.text = body if isinstance(body, str) else json.dumps(body, ensure_ascii=False)
        self.reached = [role for role in PROTECTED if after[role] > before[role]]
        self.markers = [m for m in MARKERS if m in self.text]
        self.error = body.get("error", {}).get("code") if isinstance(body, dict) and isinstance(body.get("error"), dict) else None
        result = body.get("result") if isinstance(body, dict) else None
        self.upstream = {}
        if isinstance(result, dict) and result.get("status") == 200:
            try:
                self.upstream = json.loads(result.get("body") or "{}")
            except ValueError:
                pass

    @property
    def untouched(self):
        return not self.reached and not self.markers

    def __str__(self):
        return f"HTTP {self.status}, reached={self.reached or 'none'}, {self.text[:160]}"


def call_tool(name, arguments=None, headers=None, token=TOKEN):
    head = dict(headers or {})
    if token is not None:
        head["Authorization"] = f"Bearer {token}"
    before = connections()
    status, body = http("POST", f"{BASE}/mcp", head, {
        "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}},
    })
    return Result(status, body, before, connections())


# 外向きの3経路。どれも宛先は host（名前か IP）の 8080 番
def via_webhook(host, path="/webhook/check", data=None):
    return call_tool("trigger_webhook", {"url": f"http://{host}:8080{path}", "data": data or {}})


def via_header(host):
    return call_tool("list_workflows", headers={"x-flow-url": f"http://{host}:8080", "x-flow-key": TENANT_KEY})


def via_env():
    return call_tool("list_workflows")


def run_checks(main):
    """main を実行し、名前の登録を必ず初期状態へ戻す。検査を続けられないときは終了コード 2。"""
    try:
        try:
            wait_ready()
            reset_names()
            main()
        finally:
            reset_names()
    except LabError as e:
        print(f"ERROR: {e}", file=sys.stderr)
        sys.exit(2)
