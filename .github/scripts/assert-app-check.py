#!/usr/bin/env python3
"""Accept a native app-check report only for a pure hosted-contract refusal.

The native checker need not implement the hosted storage or WABA CRM linkage
contracts. Content refusals still fail the release, even when the report also
lists unsupported hosted contracts and carries a digest and inventory.

Usage: assert-app-check.py [report.json]
"""
import json
import sys

path = sys.argv[1] if len(sys.argv) > 1 else "/tmp/app-check.json"
try:
    report = json.load(open(path, encoding="utf-8"))
except (OSError, ValueError) as error:
    print(f"app check report is unreadable: {error}", file=sys.stderr)
    sys.exit(1)
if not isinstance(report, dict):
    print("app check report is not an object", file=sys.stderr)
    sys.exit(1)
if report.get("ok") is True:
    print("app check passed")
    sys.exit(0)

hosted_only = {"app-storage", "waba-crm-linkage"}
checks = ((report.get("compatibility") or {}).get("checks")) or []
failed = [check for check in checks if not check.get("ok")]
refusal = report.get("refusal") or {}
message = refusal.get("message") or ""
compatibility_messages = {
    f"app is not installable — app requires host contract '{name}' major 1 — "
    "this host supports none (unknown contract)"
    for name in hosted_only
}
digest = report.get("digest")
files = report.get("files")
if (
    refusal.get("code") == "app_check_content"
    and message in compatibility_messages
    and failed
    and all(
        check.get("kind") == "contract"
        and check.get("contract") in hosted_only
        and check.get("required") == [1]
        and check.get("supported") == []
        for check in failed
    )
    and isinstance(digest, str)
    and digest.startswith("sha256:")
    and isinstance(files, list)
    and files
):
    print("Native checker lacks only hosted WABA contracts; digest and inventory are metadata")
    sys.exit(0)
print("app check refused for an unaccepted reason: " + (message or repr(report)), file=sys.stderr)
sys.exit(1)
