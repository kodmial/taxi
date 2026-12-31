#!/usr/bin/env bash
# Offline tests for scripts/test-hosting-tunnel.sh using mock providers.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUPERVISOR="$SCRIPT_DIR/test-hosting-tunnel.sh"
WORKFLOW="$SCRIPT_DIR/../.github/workflows/test-hosting.yml"
README="$SCRIPT_DIR/../README.md"
WORK="$(mktemp -d)"
SERVER_PID=""
cleanup() {
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }
assert_contains() { grep -Fq -- "$2" "$1" || fail "$1 does not contain: $2"; }
assert_not_contains() { if grep -Fq -- "$2" "$1"; then fail "$1 unexpectedly contains: $2"; fi; }
assert_eq() { [ "$1" = "$2" ] || fail "expected [$2], got [$1]"; }
is_running() {
  local pid="$1" state
  kill -0 "$pid" 2>/dev/null || return 1
  state="$(ps -o stat= -p "$pid" 2>/dev/null | tr -d '[:space:]' || true)"
  case "$state" in
    ""|Z*) return 1 ;;
  esac
  return 0
}

REAL_CURL="$(command -v curl)"
export REAL_CURL

mkdir -p "$WORK/curl-bin" "$WORK/npm-bin" "$WORK/tools" "$WORK/sha-ok-bin"

# Mock providers -------------------------------------------------------------
cat > "$WORK/mock-cloudflared" <<'EOF'
#!/usr/bin/env bash
set -u
count_file="${MOCK_CF_COUNT:?}"
count=0
[ -f "$count_file" ] && count=$(cat "$count_file")
count=$((count + 1))
echo "$count" > "$count_file"
if [ "${MOCK_CF_START_FAIL:-0}" = "1" ] || { [ "${MOCK_CF_FAIL_AFTER:-0}" = "1" ] && [ "$count" -gt 1 ]; }; then
  echo "ERR failed to start tunnel"
  exit 1
fi
if [ "${MOCK_CF_IGNORE_TERM:-0}" = "1" ]; then
  trap '' TERM
fi
if [ "${MOCK_CF_NO_URL:-0}" = "1" ]; then
  echo "INF started without a public url"
  sleep 60
  exit 1
fi
if [ "${MOCK_CF_SAME_URL:-0}" = "1" ]; then
  echo "INF | https://mock-cf-stable.trycloudflare.com |"
else
  echo "INF | https://mock-cf-${count}.trycloudflare.com |"
fi
if [ "${MOCK_CF_STABLE:-0}" = "1" ] || [ "${MOCK_CF_SAME_URL:-0}" = "1" ]; then
  sleep 60
else
  sleep "${MOCK_CF_LIFE:-1}"
fi
exit 1
EOF
chmod +x "$WORK/mock-cloudflared"
export MOCK_CF_TEMPLATE="$WORK/mock-cloudflared"

cat > "$WORK/mock-tunnelmole" <<'EOF'
#!/usr/bin/env bash
set -u
count_file="${MOCK_TM_COUNT:?}"
count=0
[ -f "$count_file" ] && count=$(cat "$count_file")
count=$((count + 1))
echo "$count" > "$count_file"
if [ "${MOCK_TM_START_FAIL:-0}" = "1" ]; then
  echo "ERR failed to start tunnelmole"
  exit 1
fi
if [ "${MOCK_TM_NO_URL:-0}" = "1" ]; then
  echo "INF started without a public url"
  sleep 60
  exit 1
fi
echo "https://mock-tm-${count}.tunnelmole.net"
sleep 60
EOF
chmod +x "$WORK/mock-tunnelmole"
export MOCK_TM_TEMPLATE="$WORK/mock-tunnelmole"

cat > "$WORK/curl-bin/curl" <<'EOF'
#!/usr/bin/env bash
out=""
prev=""
had_dns=0
had_download=0
for arg in "$@"; do
  if [ "$prev" = "-o" ]; then
    out="$arg"
  fi
  case "$arg" in
    *cloudflare-dns.com/dns-query*) had_dns=1 ;;
    *cloudflared/releases/download*) had_download=1 ;;
  esac
  prev="$arg"
done
if [ "$had_dns" = "1" ] && [ -n "${MOCK_DNS_STATUS:-}" ]; then
  [ -n "${MOCK_CURL_LOG:-}" ] && printf '%s\n' "$*" >> "$MOCK_CURL_LOG"
  printf '{"Status":%s,"Answer":[{"name":"x","type":1,"data":"127.0.0.1"}]}\n' "$MOCK_DNS_STATUS"
  exit 0
fi
if [ "$had_download" = "1" ] && [ -n "${MOCK_CURL_DOWNLOAD_EXIT:-}" ]; then
  [ -n "${MOCK_CURL_LOG:-}" ] && printf '%s\n' "$*" >> "$MOCK_CURL_LOG"
  if [ "$MOCK_CURL_DOWNLOAD_EXIT" != "0" ]; then
    exit "$MOCK_CURL_DOWNLOAD_EXIT"
  fi
  if [ -n "$out" ]; then
    if [ "${MOCK_CURL_COPY_MOCK:-0}" = "1" ]; then
      cp "$MOCK_CF_TEMPLATE" "$out"
    else
      printf '%s' "${MOCK_CURL_PAYLOAD:-mock-binary}" > "$out"
    fi
  fi
  exit 0
fi
exec "$REAL_CURL" "$@"
EOF
chmod +x "$WORK/curl-bin/curl"

cat > "$WORK/npm-bin/npm" <<'EOF'
#!/usr/bin/env bash
if [ "${MOCK_NPM_FAIL:-0}" = "1" ]; then
  echo "npm error: offline mock failure" >&2
  exit 1
fi
cp "$MOCK_TM_TEMPLATE" "$(dirname "$0")/tunnelmole"
chmod +x "$(dirname "$0")/tunnelmole"
echo "installed tunnelmole"
EOF
chmod +x "$WORK/npm-bin/npm"

cat > "$WORK/sha-ok-bin/sha256sum" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
chmod +x "$WORK/sha-ok-bin/sha256sum"

if ! command -v sha256sum >/dev/null 2>&1; then
  cat > "$WORK/tools/sha256sum" <<'EOF'
#!/usr/bin/env bash
if command -v gsha256sum >/dev/null 2>&1; then exec gsha256sum "$@"; fi
if command -v shasum >/dev/null 2>&1; then exec shasum -a 256 "$@"; fi
echo "sha256sum unavailable" >&2
exit 127
EOF
  chmod +x "$WORK/tools/sha256sum"
fi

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
http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), Handler).serve_forever()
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
  mkdir -p "$CASE/logs" "$CASE/state" "$CASE/bin"
  rm -f "$WORK/fail-health" "$WORK/npm-bin/tunnelmole"
  unset TUNNEL_DISABLE_CLOUDFLARE MOCK_CF_FAIL_AFTER MOCK_CF_STABLE MOCK_CF_LIFE \
    MOCK_CF_NO_URL MOCK_CF_START_FAIL MOCK_CF_SAME_URL MOCK_CF_IGNORE_TERM \
    MOCK_TM_NO_URL MOCK_TM_START_FAIL MOCK_NPM_FAIL MOCK_DNS_STATUS \
    MOCK_CURL_DOWNLOAD_EXIT MOCK_CURL_PAYLOAD MOCK_CURL_COPY_MOCK MOCK_CURL_LOG \
    LARAVEL_PID_FILE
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
  export TUNNEL_WAIT_STEP=0.05
  export TUNNEL_POLL_INTERVAL=0.2
  export TUNNEL_HEALTH_RETRIES=1
  export TUNNEL_HEALTH_RETRY_DELAY=0.05
  export TUNNEL_STOP_ATTEMPTS=3
  export TUNNEL_STOP_STEP=0.05
  export TUNNEL_URL_WAIT_ATTEMPTS=40
  export TUNNELMOLE_URL_WAIT_ATTEMPTS=40
  export TUNNEL_DNS_WAIT_ATTEMPTS=2
  export TUNNEL_DNS_STEP=0.02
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
MOCK_CF_LIFE=1 DURATION_SECONDS=3 "$SUPERVISOR" start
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
[ ! -f "$CASE/state/tunnel.pid" ] || fail "hold EXIT cleanup left tunnel pid file"
"$SUPERVISOR" stop

echo "== case 4: public health error mid-hold -> restart and recovery =="
run_case health
MOCK_CF_STABLE=1 DURATION_SECONDS=3 "$SUPERVISOR" start
old_pid="$(cat "$CASE/state/tunnel.pid")"
touch "$WORK/fail-health"
# Clear the failure once the supervisor has restarted the tunnel process.
(while [ "$(cat "$CASE/state/tunnel.pid" 2>/dev/null || true)" = "$old_pid" ]; do sleep 0.02; done; rm -f "$WORK/fail-health") &
MOCK_CF_STABLE=1 DURATION_SECONDS=2 TUNNEL_POLL_INTERVAL=0.1 TUNNEL_HEALTH_RETRIES=10 TUNNEL_HEALTH_RETRY_DELAY=0.05 "$SUPERVISOR" hold
assert_contains "$CASE/summary.md" "Tunnel failure detected"
assert_contains "$CASE/summary.md" "Public URL updated after tunnel restart"
assert_eq "$(cat "$CASE/.test-hosting/tunnel-url.txt")" "https://mock-cf-2.trycloudflare.com"
"$SUPERVISOR" stop

echo "== case 5: no provider can start =="
run_case none
if TUNNEL_DISABLE_CLOUDFLARE=1 TUNNELMOLE_BIN="$WORK/missing-bin" "$SUPERVISOR" start 2>"$CASE/start.err"; then
  fail "start should fail when no provider works"
fi
assert_contains "$CASE/start.err" "Unable to start any tunnel provider"
assert_contains "$CASE/summary.md" "Unable to start any tunnel provider"

echo "== case 6: cloudflared DNS resolves via DoH =="
run_case dns_ok
MOCK_DNS_STATUS=0 MOCK_CURL_LOG="$CASE/curl.log" TUNNEL_SKIP_DNS=0 \
  PATH="$WORK/curl-bin:$PATH" "$SUPERVISOR" start
assert_eq "$(cat "$CASE/.test-hosting/tunnel-url.txt")" "https://mock-cf-1.trycloudflare.com"
assert_contains "$CASE/curl.log" "cloudflare-dns.com/dns-query?name=mock-cf-1.trycloudflare.com&type=A"
"$SUPERVISOR" stop

echo "== case 7: cloudflared DNS timeout -> tunnelmole fallback with diagnostics =="
run_case dns_timeout
MOCK_DNS_STATUS=2 MOCK_CURL_LOG="$CASE/curl.log" TUNNEL_SKIP_DNS=0 \
  TUNNEL_DNS_WAIT_ATTEMPTS=2 PATH="$WORK/curl-bin:$PATH" \
  "$SUPERVISOR" start 2>"$CASE/start.err"
assert_eq "$(cat "$CASE/.test-hosting/tunnel-url.txt")" "https://mock-tm-1.tunnelmole.net"
assert_contains "$CASE/start.err" "Cloudflare quick tunnel DNS did not resolve in time"
assert_contains "$CASE/summary.md" "### Cloudflare tunnel DNS timeout diagnostics"
assert_contains "$CASE/curl.log" "cloudflare-dns.com/dns-query"
"$SUPERVISOR" stop

echo "== case 8: cloudflared download failure -> tunnelmole fallback =="
run_case download_fail
CLOUDFLARED_BIN="$CASE/bin/cloudflared" MOCK_CURL_DOWNLOAD_EXIT=1 MOCK_CURL_LOG="$CASE/curl.log" \
  PATH="$WORK/curl-bin:$WORK/tools:$PATH" "$SUPERVISOR" start 2>"$CASE/start.err"
assert_eq "$(cat "$CASE/.test-hosting/tunnel-url.txt")" "https://mock-tm-1.tunnelmole.net"
assert_contains "$CASE/start.err" "Unable to download or verify cloudflared; using Tunnelmole fallback"
assert_contains "$CASE/summary.md" "Unable to download or verify cloudflared"
[ ! -e "$CASE/bin/cloudflared" ] || fail "failed download left cloudflared binary behind"
"$SUPERVISOR" stop

echo "== case 9: cloudflared checksum failure -> tunnelmole fallback =="
run_case checksum_fail
CLOUDFLARED_BIN="$CASE/bin/cloudflared" MOCK_CURL_DOWNLOAD_EXIT=0 MOCK_CURL_PAYLOAD="not-cloudflared" \
  PATH="$WORK/tools:$WORK/curl-bin:$PATH" "$SUPERVISOR" start 2>"$CASE/start.err"
assert_eq "$(cat "$CASE/.test-hosting/tunnel-url.txt")" "https://mock-tm-1.tunnelmole.net"
assert_contains "$CASE/start.err" "Unable to download or verify cloudflared; using Tunnelmole fallback"
[ ! -e "$CASE/bin/cloudflared" ] || fail "checksum failure left cloudflared binary behind"
"$SUPERVISOR" stop

echo "== case 10: cloudflared download and checksum success =="
run_case download_ok
CLOUDFLARED_BIN="$CASE/bin/cloudflared" MOCK_CURL_DOWNLOAD_EXIT=0 MOCK_CURL_COPY_MOCK=1 \
  MOCK_CF_STABLE=1 PATH="$WORK/sha-ok-bin:$WORK/curl-bin:$PATH" \
  "$SUPERVISOR" start 2>"$CASE/start.err"
assert_eq "$(cat "$CASE/.test-hosting/tunnel-url.txt")" "https://mock-cf-1.trycloudflare.com"
[ -x "$CASE/bin/cloudflared" ] || fail "successful download was not executable"
"$SUPERVISOR" stop

echo "== case 11: cloudflared URL timeout -> tunnelmole fallback =="
run_case url_timeout
MOCK_CF_NO_URL=1 TUNNEL_URL_WAIT_ATTEMPTS=2 "$SUPERVISOR" start 2>"$CASE/start.err"
assert_eq "$(cat "$CASE/.test-hosting/tunnel-url.txt")" "https://mock-tm-1.tunnelmole.net"
assert_contains "$CASE/start.err" "Timed out waiting for Cloudflare tunnel to publish a public URL"
assert_contains "$CASE/start.err" "falling back to Tunnelmole"
assert_contains "$CASE/summary.md" "### Cloudflare tunnel URL timeout diagnostics"
"$SUPERVISOR" stop

echo "== case 12: tunnelmole URL timeout =="
run_case tm_url_timeout
if TUNNEL_DISABLE_CLOUDFLARE=1 MOCK_TM_NO_URL=1 TUNNELMOLE_URL_WAIT_ATTEMPTS=2 \
  "$SUPERVISOR" start 2>"$CASE/start.err"; then
  fail "start should fail when tunnelmole times out"
fi
assert_contains "$CASE/start.err" "Timed out waiting for Tunnelmole tunnel to publish a public URL"
assert_contains "$CASE/start.err" "Unable to start any tunnel provider"

echo "== case 13: tunnelmole exits before publishing URL =="
run_case tm_exit
if TUNNEL_DISABLE_CLOUDFLARE=1 MOCK_TM_START_FAIL=1 \
  "$SUPERVISOR" start 2>"$CASE/start.err"; then
  fail "start should fail when tunnelmole exits"
fi
assert_contains "$CASE/start.err" "Tunnelmole tunnel exited before publishing a public URL"

echo "== case 14: npm install fallback for tunnelmole =="
run_case npm_ok
TUNNEL_DISABLE_CLOUDFLARE=1 TUNNELMOLE_BIN="" PATH="$WORK/npm-bin:$PATH" \
  "$SUPERVISOR" start 2>"$CASE/start.err"
assert_eq "$(cat "$CASE/.test-hosting/tunnel-url.txt")" "https://mock-tm-1.tunnelmole.net"
[ -x "$WORK/npm-bin/tunnelmole" ] || fail "mock npm did not install tunnelmole"
"$SUPERVISOR" stop

echo "== case 15: npm install failure =="
run_case npm_fail
rm -f "$WORK/npm-bin/tunnelmole"
if TUNNEL_DISABLE_CLOUDFLARE=1 TUNNELMOLE_BIN="" MOCK_NPM_FAIL=1 PATH="$WORK/npm-bin:$PATH" \
  "$SUPERVISOR" start 2>"$CASE/start.err"; then
  fail "start should fail when npm install tunnelmole fails"
fi
assert_contains "$CASE/start.err" "Unable to install Tunnelmole"
assert_contains "$CASE/start.err" "Tunnelmole is not available"

echo "== case 16: restart final failure appends summary and diagnostics =="
run_case restart_fail
MOCK_CF_STABLE=1 "$SUPERVISOR" start
kill "$(cat "$CASE/state/tunnel.pid")" 2>/dev/null || true
sleep 0.1
if MOCK_CF_FAIL_AFTER=1 DURATION_SECONDS=3 TUNNELMOLE_BIN="$WORK/missing-bin" TUNNEL_POLL_INTERVAL=0.1 \
  "$SUPERVISOR" hold >"$CASE/hold.out" 2>"$CASE/hold.err"; then
  fail "hold should fail when restart fails"
fi
assert_contains "$CASE/hold.err" "Tunnel restart failed; stopping test hosting"
assert_contains "$CASE/summary.md" "Tunnel restart attempt 1 failed to start a provider"
assert_contains "$CASE/summary.md" "Tunnel restart failed after 2 attempts"
assert_contains "$CASE/summary.md" "Tunnel restart attempt 1 diagnostics"
assert_contains "$CASE/summary.md" "Cloudflare tunnel startup diagnostics"
assert_contains "$CASE/summary.md" "ERR failed to start tunnel"
assert_contains "$CASE/hold.err" "ERR failed to start tunnel"
assert_eq "$(cat "$CASE/.test-hosting/tunnel-url.txt")" "https://mock-cf-1.trycloudflare.com"

echo "== case 17: hold unrecoverable failure exit 1 on persistent health failure =="
run_case health_fail
MOCK_CF_STABLE=1 "$SUPERVISOR" start
touch "$WORK/fail-health"
if MOCK_CF_STABLE=1 DURATION_SECONDS=3 TUNNEL_POLL_INTERVAL=0.1 \
  TUNNEL_HEALTH_RETRIES=2 TUNNEL_HEALTH_RETRY_DELAY=0.05 \
  "$SUPERVISOR" hold >"$CASE/hold.out" 2>"$CASE/hold.err"; then
  fail "hold should fail when health never recovers"
fi
assert_contains "$CASE/hold.err" "Public health check failed with HTTP error"
assert_contains "$CASE/summary.md" "Health check failed after tunnel restart attempt 2"
assert_contains "$CASE/summary.md" "Tunnel restart failed after 2 attempts"
assert_contains "$CASE/summary.md" "### Tunnel restart attempt 2 health failure diagnostics"
rm -f "$WORK/fail-health"
"$SUPERVISOR" stop

echo "== case 18: Laravel exit stops hold with exit 1 =="
run_case laravel_exit
MOCK_CF_STABLE=1 "$SUPERVISOR" start
(exit 0) &
dead_laravel_pid=$!
wait "$dead_laravel_pid" || true
echo "$dead_laravel_pid" > "$CASE/laravel.pid"
if MOCK_CF_STABLE=1 DURATION_SECONDS=5 LARAVEL_PID_FILE="$CASE/laravel.pid" \
  "$SUPERVISOR" hold >"$CASE/hold.out" 2>"$CASE/hold.err"; then
  fail "hold should fail when Laravel exits"
fi
assert_contains "$CASE/hold.err" "Laravel server exited unexpectedly; stopping test hosting"
assert_contains "$CASE/summary.md" "Laravel server exited unexpectedly"
tunnel_pid="$(cat "$CASE/state/tunnel.pid" 2>/dev/null || true)"
if [ -n "$tunnel_pid" ] && kill -0 "$tunnel_pid" 2>/dev/null; then
  fail "hold failure cleanup left tunnel $tunnel_pid running"
fi

echo "== case 19: wait for health after start; health and restart subcommands =="
run_case subcommands
MOCK_CF_STABLE=1 "$SUPERVISOR" start
"$SUPERVISOR" health
touch "$WORK/fail-health"
if "$SUPERVISOR" health; then fail "health should fail while app is unhealthy"; fi
rm -f "$WORK/fail-health"
old_pid="$(cat "$CASE/state/tunnel.pid")"
MOCK_CF_STABLE=1 "$SUPERVISOR" restart >"$CASE/restart.out" 2>"$CASE/restart.err"
new_pid="$(cat "$CASE/state/tunnel.pid")"
[ "$old_pid" != "$new_pid" ] || fail "restart did not spawn a new tunnel process"
assert_eq "$(cat "$CASE/.test-hosting/tunnel-url.txt")" "https://mock-cf-2.trycloudflare.com"
assert_contains "$CASE/summary.md" "Public URL updated after tunnel restart (cloudflare): https://mock-cf-2.trycloudflare.com"
sleep 0.1
if kill -0 "$old_pid" 2>/dev/null; then fail "restart left old tunnel $old_pid running"; fi
"$SUPERVISOR" stop

echo "== case 20: no-change publish_url on same-URL restart =="
run_case same_url
MOCK_CF_SAME_URL=1 "$SUPERVISOR" start
assert_eq "$(cat "$CASE/.test-hosting/tunnel-url.txt")" "https://mock-cf-stable.trycloudflare.com"
old_pid="$(cat "$CASE/state/tunnel.pid")"
MOCK_CF_SAME_URL=1 "$SUPERVISOR" restart >"$CASE/restart.out" 2>"$CASE/restart.err"
assert_contains "$CASE/restart.err" "Tunnel recovered with the same URL: https://mock-cf-stable.trycloudflare.com"
assert_contains "$CASE/restart.out" "::notice title=Test hosting URL::https://mock-cf-stable.trycloudflare.com"
assert_contains "$CASE/summary.md" "- Public URL: https://mock-cf-stable.trycloudflare.com"
assert_not_contains "$CASE/summary.md" "Public URL updated after tunnel restart"
assert_eq "$(cat "$CASE/.test-hosting/tunnel-url.txt")" "https://mock-cf-stable.trycloudflare.com"
assert_contains "$CASE/github-env" "APP_URL=https://mock-cf-stable.trycloudflare.com"
"$SUPERVISOR" stop

echo "== case 21: stop escalates TERM to KILL and reaps non-child tunnel pid =="
run_case kill_escalation
MOCK_CF_IGNORE_TERM=1 MOCK_CF_STABLE=1 "$SUPERVISOR" start
stubborn_pid="$(cat "$CASE/state/tunnel.pid")"
TUNNEL_STOP_ATTEMPTS=2 TUNNEL_STOP_STEP=0.05 "$SUPERVISOR" stop 2>"$CASE/stop.err"
assert_contains "$CASE/stop.err" "did not stop after SIGTERM; sending SIGKILL"
sleep 0.05
if kill -0 "$stubborn_pid" 2>/dev/null; then fail "stubborn tunnel $stubborn_pid survived SIGKILL escalation"; fi
[ ! -f "$CASE/state/tunnel.pid" ] || fail "stop did not remove tunnel pid file"

echo "== case 22: hold trap cleans up tunnel and Laravel on TERM and interrupts long sleep =="
run_case hold_trap
MOCK_CF_STABLE=1 "$SUPERVISOR" start >"$CASE/start.out" 2>"$CASE/start.err"
tunnel_pid="$(cat "$CASE/state/tunnel.pid")"
sleep 60 &
laravel_pid=$!
echo "$laravel_pid" > "$CASE/laravel.pid"
MOCK_CF_STABLE=1 DURATION_SECONDS=60 TUNNEL_POLL_INTERVAL=30 LARAVEL_PID_FILE="$CASE/laravel.pid" \
  "$SUPERVISOR" hold >"$CASE/hold.out" 2>"$CASE/hold.err" &
hold_pid=$!
sentinel_seen=false
for _ in $(seq 1 250); do
  if grep -Fq "Test hosting hold active" "$CASE/hold.err" 2>/dev/null; then
    sentinel_seen=true
    break
  fi
  if ! is_running "$hold_pid"; then
    fail "hold exited before emitting startup sentinel"
  fi
  sleep 0.02
done
[ "$sentinel_seen" = "true" ] || fail "hold did not emit startup sentinel"
sleep_seen=false
for _ in $(seq 1 250); do
  if grep -Fq "Sleeping 30s before next tunnel health poll" "$CASE/hold.err" 2>/dev/null; then
    sleep_seen=true
    break
  fi
  if ! is_running "$hold_pid"; then
    fail "hold exited before entering the long poll sleep"
  fi
  sleep 0.02
done
[ "$sleep_seen" = "true" ] || fail "hold did not enter the long poll sleep"
kill -TERM "$hold_pid"
exited=false
for _ in $(seq 1 100); do
  if ! is_running "$hold_pid"; then
    exited=true
    break
  fi
  sleep 0.05
done
if [ "$exited" != "true" ]; then
  kill -KILL "$hold_pid" 2>/dev/null || true
  fail "hold did not exit promptly after SIGTERM during long sleep"
fi
if wait "$hold_pid"; then hold_status=0; else hold_status=$?; fi
assert_eq "$hold_status" "143"
assert_contains "$CASE/hold.err" "Test hosting hold active"
assert_contains "$CASE/hold.err" "Received SIGTERM; stopping test hosting"
sleep 0.1
if kill -0 "$tunnel_pid" 2>/dev/null; then fail "hold TERM trap left tunnel $tunnel_pid running"; fi
wait "$laravel_pid" 2>/dev/null || true
if kill -0 "$laravel_pid" 2>/dev/null; then fail "hold TERM trap left Laravel $laravel_pid running"; fi
[ ! -f "$CASE/laravel.pid" ] || fail "hold TERM trap left Laravel pid file"

echo "== case 23: final workflow step and YAML static checks =="
assert_contains "$WORKFLOW" "Upload final tunnel URL artifact"
assert_contains "$WORKFLOW" "overwrite: true"
assert_contains "$WORKFLOW" "if: always()"
assert_contains "$WORKFLOW" "name: tunnel-url"
assert_contains "$WORKFLOW" "path: .test-hosting/tunnel-url.txt"
assert_contains "$README" "Upload final tunnel URL artifact"
assert_contains "$README" "live hold step log notice"
assert_contains "$README" "::notice title=Test hosting URL::<url>"
assert_not_contains "$README" "job summary for the current URL"
assert_contains "$WORKFLOW" "live hold step log"
assert_not_contains "$WORKFLOW" "appends the new URL to the job summary immediately"
hold_line="$(grep -n 'name: Keep test hosting alive for requested duration' "$WORKFLOW" | head -n 1 | cut -d: -f1)"
final_line="$(grep -n 'name: Upload final tunnel URL artifact' "$WORKFLOW" | head -n 1 | cut -d: -f1)"
stop_line="$(grep -n 'name: Stop tunnel and remove ephemeral database' "$WORKFLOW" | head -n 1 | cut -d: -f1)"
[ -n "$hold_line" ] && [ -n "$final_line" ] && [ -n "$stop_line" ] || fail "missing workflow step positions"
[ "$hold_line" -lt "$final_line" ] || fail "final upload must run after hold"
[ "$final_line" -lt "$stop_line" ] || fail "final upload must run before cleanup"
php_step_line="$(grep -n 'name: Start Laravel application' "$WORKFLOW" | head -n 1 | cut -d: -f1)"
tunnel_step_line="$(grep -n 'name: Start tunnel with Cloudflare quick tunnel and Tunnelmole fallback' "$WORKFLOW" | head -n 1 | cut -d: -f1)"
[ "$php_step_line" -lt "$tunnel_step_line" ] || fail "Laravel must start before tunnel health wait"
if command -v ruby >/dev/null 2>&1; then
  ruby -ryaml -e 'YAML.load_file(ARGV[0])' "$WORKFLOW" || fail "workflow YAML does not parse"
fi

echo "== case 24: live URL notice on start and tunnel switch =="
run_case live_notice
MOCK_CF_STABLE=1 "$SUPERVISOR" start >"$CASE/start.out" 2>"$CASE/start.err"
assert_contains "$CASE/start.out" "::notice title=Test hosting URL::https://mock-cf-1.trycloudflare.com"
kill "$(cat "$CASE/state/tunnel.pid")" 2>/dev/null || true
sleep 0.1
MOCK_CF_FAIL_AFTER=1 DURATION_SECONDS=2 TUNNEL_POLL_INTERVAL=0.1 \
  "$SUPERVISOR" hold >"$CASE/hold.out" 2>"$CASE/hold.err"
assert_contains "$CASE/hold.out" "::notice title=Test hosting URL::https://mock-tm-1.tunnelmole.net"
assert_contains "$CASE/summary.md" "Public URL updated after tunnel restart (tunnelmole): https://mock-tm-1.tunnelmole.net"
assert_contains "$CASE/summary.md" "Live step log notice reflects the new URL immediately"
assert_not_contains "$CASE/summary.md" "Live summary reflects the new URL immediately"
"$SUPERVISOR" stop

echo "== case 25: tunnel log preserved outside provider start and truncated on provider start =="
run_case log_lifecycle
printf 'sentinel-health\n' > "$CASE/logs/tunnel.log"
if "$SUPERVISOR" health >"$CASE/health.out" 2>"$CASE/health.err"; then :; fi
assert_contains "$CASE/logs/tunnel.log" "sentinel-health"
"$SUPERVISOR" stop
assert_contains "$CASE/logs/tunnel.log" "sentinel-health"
MOCK_CF_STABLE=1 DURATION_SECONDS=0 "$SUPERVISOR" hold >"$CASE/hold.out" 2>"$CASE/hold.err"
assert_contains "$CASE/logs/tunnel.log" "sentinel-health"
MOCK_CF_STABLE=1 "$SUPERVISOR" start >"$CASE/start.out" 2>"$CASE/start.err"
assert_not_contains "$CASE/logs/tunnel.log" "sentinel-health"
assert_contains "$CASE/logs/tunnel.log" "mock-cf-1.trycloudflare.com"
"$SUPERVISOR" stop
printf 'sentinel-tunnelmole\n' > "$CASE/logs/tunnel.log"
TUNNEL_DISABLE_CLOUDFLARE=1 "$SUPERVISOR" start >"$CASE/tm-start.out" 2>"$CASE/tm-start.err"
assert_not_contains "$CASE/logs/tunnel.log" "sentinel-tunnelmole"
assert_contains "$CASE/logs/tunnel.log" "mock-tm-1.tunnelmole.net"
"$SUPERVISOR" stop

echo "ALL TUNNEL SUPERVISOR TESTS PASSED"
