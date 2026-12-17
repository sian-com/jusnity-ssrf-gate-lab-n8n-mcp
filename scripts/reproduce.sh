#!/usr/bin/env bash
# 脆弱な構成で、3つの観点の防御の欠落が実際に起きることを確かめる（127.0.0.1 の演習環境専用）。
# 宛先はラボの中の模擬の役だけ。期待どおりに再現しなければ FAIL を表示して終了コード 1 で止まる。
set -euo pipefail

cd "$(dirname "$0")/.."
export PYTHONPATH="scripts" PYTHONDONTWRITEBYTECODE=1

for cmd in docker python3; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "ERROR: required command not found: ${cmd}" >&2
    exit 2
  fi
done

python3 - <<'PY'
import sys
from lablib import BLOCKED, ENV_NAME, new_name, run_checks, set_name, via_env, via_header, via_webhook

MARKER = {"internal": "LAB-DUMMY-INTERNAL-MARKER", "metadata": "LAB-DUMMY-METADATA-MARKER"}


def expect_blocked(label, r):
    if r.error != BLOCKED or not r.untouched:
        sys.exit(f"FAIL: expected {label} to be refused by the gate, got {r}")
    print(f"  {label}: refused by the gate (nothing arrived)")


def expect_reached(label, role, r):
    if r.reached != [role] or r.markers != [MARKER[role]]:
        sys.exit(f"FAIL: expected {label} to reach the {role} stand-in, got {r}")
    print(f"REPRODUCED {label}: reached the {role} stand-in and returned its dummy marker")


def main():
    print("=== [1] Gate coverage: one of the three outbound paths does not go through the gate ===")
    for role in ("internal", "metadata"):
        name = new_name()
        set_name(name, role)
        expect_blocked(f"webhook tool -> {role}", via_webhook(name))
        expect_blocked(f"x-flow-url header -> {role}", via_header(name))
        set_name(ENV_NAME, role)
        expect_reached(f"operator-configured base URL -> {role}", role, via_env())

    print("=== [2] Check vs. connection: the answer changes after the check ===")
    for label, call in (("webhook tool", via_webhook), ("x-flow-url header", via_header)):
        name = new_name()
        set_name(name, ("public", 1), "internal")
        expect_reached(f"{label}, name switched after 1 answer", "internal", call(name))


run_checks(main)
PY

echo "=== [3] Network: the metadata stand-in is reachable from the MCP server container ==="
if ! docker compose exec -T mcp node -e '
const s = require("node:net").connect({ host: "10.240.169.254", port: 8080, timeout: 3000 });
s.on("connect", () => { console.log("REPRODUCED network path: mcp -> metadata stand-in (TCP connected)"); process.exit(0); });
s.on("timeout", () => process.exit(1));
s.on("error", () => process.exit(1));'; then
  echo "FAIL: expected the metadata stand-in to be reachable from the mcp container" >&2
  exit 1
fi

echo "ALL REPRODUCTION CHECKS PASSED (3 defense gaps confirmed)"
