#!/usr/bin/env bash
# Offline tests for scripts/test-hosting-tunnel.sh using mock providers.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUPERVISOR="$SCRIPT_DIR/test-hosting-tunnel.sh"
WORK="$(mktemp -d)"
SERVER_PID=""
cleanup() {
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }
assert_contains() { grep -Fq -- "$2" "$1" || fail "$1 does not contain: $2"; }
assert_eq() { [ "$1" = "$2" ] || fail "expected [$2], got [$1]"; }

# Mock providers -------------------------------------------------------------
cat > "$WORK/mock-cloudflared" <<'EOF'
#!/usr/bin/env bash
count_file="${MOCK_CF_COUNT:?}"
count=0
[ -f "$count_file" ] && count=$(cat "$count_file")
count=$((count + 1))
echo "$count" > "$count_file"
if [ "${MOCK_CF_FAIL_AFTER:-0}" = "1" ] && [ "$count" -gt 1 ]; then
  echo "ERR failed to start tunnel"
  exit 1
fi
echo "INF | https://mock-cf-${count}.trycloudflare.com |"
if [ "${MOCK_CF_STABLE:-0}" = "1" ]; then
  sleep 60
else
  sleep "${MOCK_CF_LIFE:-1}"
fi
exit 1
EOF
chmod +x "$WORK/mock-cloudflared"

cat > "$WORK/mock-tunnelmole" <<'EOF'
#!/usr/bin/env bash
count_file="${MOCK_TM_COUNT:?}"
count=0
[ -f "$count_file" ] && count=$(cat "$count_file")
count=$((count + 1))
echo "$count" > "$count_file"
echo "https://mock-tm-${count}.tunnelmole.net"
sleep 60
EOF
chmod +x "$WORK/mock-tunnelmole"

cat > "$WORK/server.py" <<'EOF'
import http.server, json, os, sys
state = os.environ.get("MOCK_STATE_DIR", ".")
class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass
    def do_GET(self):
        fail = os.path.exists(os.path.join(state, "fail-health"))
        if self.path == "/health":
            self.send_response(503 if fail else 200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"status": "down" if fail else "ok"}).encode())
        elif self.path == "/":
            self.send_response(502 if fail else 200)
            self.end_headers()
            self.wfile.write((b"bad gateway" if fail else b'<div id="main-content" data-role="app">ok</div>'))
        else:
            self.send_response(404)
            self.end_headers()
http.server.HTTPServer(("127.0.0.1", int(sys.argv[1])), Handler).serve_forever()
EOF

PORT="$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')"
MOCK_STATE_DIR="$WORK" python3 "$WORK/server.py" "$PORT" > "$WORK/server.log" 2>&1 &
SERVER_PID=$!
for _ in $(seq 1 50); do
  if curl -fsS "http://127.0.0.1:${PORT}/health" >/dev/null 2>&1; then break; fi
  sleep 0.1
done
BASE="http://127.0.0.1:${PORT}"

run_case() {
  local name="$1"
  CASE="$WORK/$name"
  mkdir -p "$CASE/logs" "$CASE/state"
  export TUNNEL_STATE_DIR="$CASE/state"
  export TUNNEL_LOG_DIR="$CASE/logs"
  export TUNNEL_URL_FILE="$CASE/.test-hosting/tunnel-url.txt"
  export GITHUB_STEP_SUMMARY="$CASE/summary.md"
  export GITHUB_ENV="$CASE/github-env"
  export GITHUB_OUTPUT="$CASE/github-output"
  export CLOUDFLARED_BIN="$WORK/mock-cloudflared"
  export TUNNELMOLE_BIN="$WORK/mock-tunnelmole"
  export TUNNEL_CHECK_BASE_URL="$BASE"
  export TUNNEL_SKIP_DNS=1
  export TUNNEL_WAIT_STEP=0.1
  export TUNNEL_POLL_INTERVAL=0.2
  export TUNNEL_HEALTH_RETRIES=1
  export TUNNEL_HEALTH_RETRY_DELAY=0.1
  export MOCK_STATE_DIR="$WORK"
  export MOCK_CF_COUNT="$CASE/cf-count"
  export MOCK_TM_COUNT="$CASE/tm-count"
  : > "$GITHUB_STEP_SUMMARY"
  : > "$GITHUB_ENV"
  : > "$GITHUB_OUTPUT"
}

echo "== case 1: cloudflare unavailable at start -> tunnelmole fallback =="
run_case fallback
TUNNEL_DISABLE_CLOUDFLARE=1 "$SUPERVISOR" start
assert_eq "$(cat "$CASE/.test-hosting/tunnel-url.txt")" "https://mock-tm-1.tunnelmole.net"
assert_contains "$CASE/github-output" "base_url=https://mock-tm-1.tunnelmole.net"
assert_contains "$CASE/github-env" "APP_URL=https://mock-tm-1.tunnelmole.net"
"$SUPERVISOR" stop

echo "== case 2: cloudflare dies mid-hold, restart falls back to tunnelmole =="
run_case crash
MOCK_CF_LIFE=0.3 DURATION_SECONDS=3 "$SUPERVISOR" start
assert_eq "$(cat "$CASE/.test-hosting/tunnel-url.txt")" "https://mock-cf-1.trycloudflare.com"
MOCK_CF_FAIL_AFTER=1 DURATION_SECONDS=3 "$SUPERVISOR" hold
assert_eq "$(cat "$CASE/.test-hosting/tunnel-url.txt")" "https://mock-tm-1.tunnelmole.net"
assert_contains "$CASE/summary.md" "Public URL updated after tunnel restart (tunnelmole): https://mock-tm-1.tunnelmole.net"
assert_eq "$(cat "$CASE/state/tunnel.provider")" "tunnelmole"
"$SUPERVISOR" stop

echo "== case 3: healthy tunnel dies and cloudflare recovers with a new URL =="
run_case restart_cf
MOCK_CF_STABLE=1 DURATION_SECONDS=3 "$SUPERVISOR" start
assert_eq "$(cat "$CASE/.test-hosting/tunnel-url.txt")" "https://mock-cf-1.trycloudflare.com"
# Kill the tunnel process to simulate a crash during hold.
kill "$(cat "$CASE/state/tunnel.pid")" 2>/dev/null || true
sleep 0.2
MOCK_CF_STABLE=1 DURATION_SECONDS=2 "$SUPERVISOR" hold
assert_eq "$(cat "$CASE/.test-hosting/tunnel-url.txt")" "https://mock-cf-2.trycloudflare.com"
assert_contains "$CASE/summary.md" "Public URL updated after tunnel restart"
"$SUPERVISOR" stop

echo "== case 4: public health error mid-hold -> restart and recovery =="
run_case health
MOCK_CF_STABLE=1 DURATION_SECONDS=3 "$SUPERVISOR" start
old_pid="$(cat "$CASE/state/tunnel.pid")"
touch "$WORK/fail-health"
# Clear the failure once the supervisor has restarted the tunnel process.
(while [ "$(cat "$CASE/state/tunnel.pid" 2>/dev/null || true)" = "$old_pid" ]; do sleep 0.05; done; rm -f "$WORK/fail-health") &
MOCK_CF_STABLE=1 DURATION_SECONDS=2 TUNNEL_POLL_INTERVAL=0.2 "$SUPERVISOR" hold
assert_contains "$CASE/summary.md" "Tunnel failure detected"
"$SUPERVISOR" stop

echo "== case 5: no provider can start =="
run_case none
MOCK_CF_LIFE=0.1 TUNNEL_DISABLE_CLOUDFLARE=1 TUNNELMOLE_BIN="$WORK/missing-bin" "$SUPERVISOR" start 2>/dev/null && fail "start should fail when no provider works"
echo "ALL TUNNEL SUPERVISOR TESTS PASSED"
