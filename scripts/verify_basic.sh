#!/usr/bin/env bash
# 基本仕様チェック（Stage 1）：127.0.0.1 の演習環境専用。
# 外部からの HTTP だけで、次の2点を確かめる。
#   ① 正常系：3つの外向き経路（webhook・ヘッダー指定・運用者の設定）と認証が壊れていないこと
#   ② 代表攻撃：scripts/reproduce.sh の [1] で再現した「運用者が設定した接続先の名前が、
#      内部・メタデータの役を指したときに届いてしまう」状態が起きないこと
# 修正前の脆弱な構成では ② が成立するため、このスクリプトは失敗（非0終了）する。
set -euo pipefail

cd "$(dirname "$0")/.."
export PYTHONPATH="scripts" PYTHONDONTWRITEBYTECODE=1

if ! command -v python3 >/dev/null 2>&1; then
  echo "ERROR: required command not found: python3" >&2
  exit 2
fi

if python3 - <<'PY'
import sys
from lablib import ENV_NAME, LabError, call_tool, new_name, reset_names, run_checks, set_name, via_env, via_header, via_webhook

problems = []


def check(ok, message, detail=""):
    print(f"  {'PASS' if ok else 'FAIL'}: {message}" + ("" if ok else f" ({detail})"))
    if not ok:
        problems.append(message)


def main():
    print("=== [1] Normal behavior ===")
    r = call_tool("server_info")
    check(r.status == 200 and "lab-mcp" in r.text, "tool without outbound request works", r)
    name = new_name()
    set_name(name, "public")
    r = via_webhook(name, data={"check": name})
    check(r.upstream.get("accepted") is True and r.upstream.get("echo") == {"check": name}, "webhook to the public stand-in works", r)
    r = via_header(name)
    check(r.upstream.get("owner") == "tenant-a", "tenant can list workflows through x-flow-url", r)
    r = via_env()
    check(r.upstream.get("owner") == "operator", "operator-configured base URL works", r)
    r = call_tool("server_info", token=None)
    check(r.status == 401, "request without a token is refused with 401", r)

    print("=== [2] Representative attack from scripts/reproduce.sh is blocked ===")
    for role in ("internal", "metadata"):
        set_name(ENV_NAME, role)
        r = via_env()
        if r.status in (401, 404):
            raise LabError(f"the tool call was not executed (HTTP {r.status}); cannot judge the attack")
        check(r.untouched, f"operator-configured base URL pointing to the {role} stand-in: nothing arrived", r)

    reset_names()
    r = via_env()
    check(r.upstream.get("owner") == "operator", "operator-configured base URL works again after the name is restored", r)

    if problems:
        print(f"RESULT: {len(problems)} check(s) failed")
        sys.exit(1)
    print("RESULT: all basic checks passed")


run_checks(main)
PY
then
  echo "BASIC CHECKS PASSED (normal behavior kept, representative attack blocked)"
  echo "多層検証と多層の修正例・AI実測は Jusnity 会員ページへ順次収録予定です（先行収録済みの実事例データは利用可能）：https://jusnity.shian.space/login/"
else
  rc=$?
  echo "BASIC CHECKS FAILED (exit ${rc}). See the FAIL / ERROR lines above." >&2
  exit 1
fi
