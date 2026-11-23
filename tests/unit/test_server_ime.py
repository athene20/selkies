#!/usr/bin/env python3
"""What the client puts on the wire while the session's own input method composes.

The page's IME reports a composing key as keyCode 229 and names no character,
so under the server IME mode each key goes out as the key at its physical
position and nothing the page's IME composed may reach the session as well.
The checks live in tests/tools/server_ime_audit.mjs, because the paths under
test are JavaScript.
"""
import os
import shutil
import subprocess
import sys

TESTS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AUDIT = os.path.join(TESTS, "tools", "server_ime_audit.mjs")

node = shutil.which("node")
if not node:
    # Reported as a skip, never as a pass: the audit is the whole suite, so
    # exiting 0 here would announce that every key reaches the session's
    # input method without having looked at one.
    print("SKIP node not found, so the server IME audit cannot run", flush=True)
    # helpers.SKIP_EXIT, without importing the e2e helper module
    sys.exit(77)

r = subprocess.run([node, AUDIT], capture_output=True, text=True, timeout=120)
lines = [ln for ln in r.stdout.splitlines() if ln.startswith(("PASS", "FAIL"))]
for line in lines:
    print(line, flush=True)
if not lines:
    print(f"FAIL  [server-ime] audit ran  {r.stderr.strip()[:400]}", flush=True)
    sys.exit(1)

passed = sum(1 for ln in lines if ln.startswith("PASS"))
print(f"[server-ime] {passed}/{len(lines)} passed")
sys.exit(r.returncode)
