#!/usr/bin/env bash
# Test-hosting tunnel supervisor: start, health-check, auto-restart, URL update.
# Usage: test-hosting-tunnel.sh start|hold|stop|health|restart
set -euo pipefail

APP_PORT="${APP_PORT:-8000}"
MOBILE_USER_AGENT="${MOBILE_USER_AGENT:-Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36}"
STATE_DIR="${TUNNEL_STATE_DIR:-${RUNNER_TEMP:-/tmp}}"
LOG_DIR="${TUNNEL_LOG_DIR:-storage/logs}"
LOG_FILE="$LOG_DIR/tunnel.log"
URL_FILE="${TUNNEL_URL_FILE:-.test-hosting/tunnel-url.txt}"
SUMMARY_FILE="${GITHUB_STEP_SUMMARY:-}"
DURATION_SECONDS="${DURATION_SECONDS:-0}"
CLOUDFLARED_VERSION="${CLOUDFLARED_VERSION:-2026.12.2}"
CLOUDFLARED_SHA256="${CLOUDFLARED_SHA256:-758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2}"
CLOUDFLARED_BIN="${CLOUDFLARED_BIN:-$STATE_DIR/cloudflared}"
TUNNELMOLE_BIN="${TUNNELMOLE_BIN:-}"
TUNNELMOLE_PORT="${TUNNELMOLE_PORT:-$APP_PORT}"
PID_FILE="$STATE_DIR/tunnel.pid"
URL_STATE="$STATE_DIR/tunnel.url"
HEALTH_RETRIES="${TUNNEL_HEALTH_RETRIES:-12}"
HEALTH_RETRY_DELAY="${TUNNEL_HEALTH_RETRY_DELAY:-15}"
STOP_ATTEMPTS="${TUNNEL_STOP_ATTEMPTS:-25}"
STOP_STEP="${TUNNEL_STOP_STEP:-0.2}"
POLL_INTERVAL="${TUNNEL_POLL_INTERVAL:-60}"
URL_WAIT_ATTEMPTS="${TUNNEL_URL_WAIT_ATTEMPTS:-30}"
TUNNELMOLE_URL_WAIT_ATTEMPTS="${TUNNELMOLE_URL_WAIT_ATTEMPTS:-60}"
DNS_WAIT_ATTEMPTS="${TUNNEL_DNS_WAIT_ATTEMPTS:-120}"
CHECK_BASE_OVERRIDE="${TUNNEL_CHECK_BASE_URL:-}"

mkdir -p "$STATE_DIR" "$LOG_DIR" "$(dirname "$URL_FILE")"

log() {
  printf '[tunnel-supervisor] %s\n' "$*" >&2
}

emit_url_notice() {
  local url="$1"
  printf '::notice title=Test hosting URL::%s\n' "$url"
}

SLEEP_PID=""

interruptible_sleep() {
  sleep "$1" &
  SLEEP_PID=$!
  log "Sleeping ${1}s before next tunnel health poll"
  wait "$SLEEP_PID" 2>/dev/null || true
  SLEEP_PID=""
}

stop_interruptible_sleep() {
  if [ -n "$SLEEP_PID" ]; then
    kill "$SLEEP_PID" 2>/dev/null || true
    wait "$SLEEP_PID" 2>/dev/null || true
    SLEEP_PID=""
  fi
}

summary() {
  if [ -n "$SUMMARY_FILE" ]; then
    printf '%s\n' "$*" >> "$SUMMARY_FILE"
  fi
}

dump_diagnostics() {
  local title="${1:-Tunnel failure diagnostics}" tail_output
  log "$title"
  if [ ! -f "$LOG_FILE" ]; then
    summary "- $title (no tunnel log available)"
    return 0
  fi
  tail_output="$(tail -n 60 "$LOG_FILE" 2>/dev/null || true)"
  if [ -z "$tail_output" ]; then
    summary "- $title (tunnel log empty)"
    return 0
  fi
  printf '%s\n' "$tail_output" >&2
  if [ -n "$SUMMARY_FILE" ]; then
    {
      echo ""
      echo "### $title"
      echo '```'
      printf '%s\n' "$tail_output"
      echo '```'
    } >> "$SUMMARY_FILE"
  fi
}

current_pid() {
  cat "$PID_FILE" 2>/dev/null || true
}

pid_alive() {
  local pid="$1" state
  [ -n "$pid" ] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  state="$(ps -o stat= -p "$pid" 2>/dev/null | tr -d '[:space:]' || true)"
  case "$state" in
    ""|Z*) return 1 ;;
  esac
  return 0
}

terminate_pid() {
  local pid="$1" attempt
  if ! pid_alive "$pid"; then
    wait "$pid" 2>/dev/null || true
    return 0
  fi
  kill -TERM "$pid" 2>/dev/null || true
  for ((attempt = 0; attempt < STOP_ATTEMPTS; attempt++)); do
    if ! pid_alive "$pid"; then
      break
    fi
    sleep "$STOP_STEP"
  done
  if pid_alive "$pid"; then
    log "Process $pid did not stop after SIGTERM; sending SIGKILL"
    kill -KILL "$pid" 2>/dev/null || true
    sleep "$STOP_STEP"
  fi
  wait "$pid" 2>/dev/null || true
}

provider_alive() {
  local pid
  pid="$(current_pid)"
  pid_alive "$pid"
}

stop_provider() {
  local pid
  pid="$(current_pid)"
  if [ -n "$pid" ]; then
    terminate_pid "$pid"
  fi
  rm -f "$PID_FILE"
}

stop_laravel() {
  local pidfile="${LARAVEL_PID_FILE:-$STATE_DIR/laravel.pid}" pid
  pid="$(cat "$pidfile" 2>/dev/null || true)"
  if [ -n "$pid" ]; then
    terminate_pid "$pid"
  fi
  rm -f "$pidfile"
}

cleanup_resources() {
  stop_provider || true
  stop_laravel || true
}

prepare_cloudflared() {
  if [ -x "$CLOUDFLARED_BIN" ]; then
    return 0
  fi
  if ! curl -fsSL --proto =https --tlsv1.2 \
    --connect-timeout 10 --max-time 120 --retry 3 --retry-delay 2 \
    "https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}/cloudflared-linux-amd64" \
    -o "$CLOUDFLARED_BIN" \
    || ! echo "${CLOUDFLARED_SHA256}  $CLOUDFLARED_BIN" | sha256sum -c -; then
    rm -f "$CLOUDFLARED_BIN"
    log "Unable to download or verify cloudflared; using Tunnelmole fallback"
    summary "- Unable to download or verify cloudflared; using Tunnelmole fallback"
    return 1
  fi
  chmod +x "$CLOUDFLARED_BIN"
}

dns_resolves() {
  local host="$1" dns
  dns=$(curl -fsS --max-time 10 -H 'accept: application/dns-json' \
    "https://cloudflare-dns.com/dns-query?name=${host}&type=A" || true)
  echo "$dns" | grep -Eq '"Status"[[:space:]]*:[[:space:]]*0'
}

start_cloudflared() {
  stop_provider
  if [ "${TUNNEL_DISABLE_CLOUDFLARE:-0}" = "1" ]; then
    return 1
  fi
  prepare_cloudflared || return 1
  : > "$LOG_FILE"
  "$CLOUDFLARED_BIN" tunnel --url "http://127.0.0.1:${APP_PORT}" --no-autoupdate \
    >> "$LOG_FILE" 2>&1 &
  echo $! > "$PID_FILE"
  local candidate="" i
  for ((i = 0; i < URL_WAIT_ATTEMPTS; i++)); do
    if ! provider_alive; then
      log "Cloudflare tunnel exited before publishing a public URL"
      dump_diagnostics "Cloudflare tunnel startup diagnostics"
      stop_provider
      return 1
    fi
    candidate=$(grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG_FILE" \
      | grep -Ev '^https://api\.trycloudflare\.com$' | head -n 1 || true)
    [ -n "$candidate" ] && break
    sleep "${TUNNEL_WAIT_STEP:-2}"
  done
  if [ -z "$candidate" ]; then
    log "Timed out waiting for Cloudflare tunnel to publish a public URL"
    dump_diagnostics "Cloudflare tunnel URL timeout diagnostics"
    stop_provider
    return 1
  fi
  local host="${candidate#https://}" resolved=false
  log "Waiting for Cloudflare quick tunnel DNS to resolve: $candidate"
  if [ "${TUNNEL_SKIP_DNS:-0}" != "1" ]; then
    for ((i = 0; i < DNS_WAIT_ATTEMPTS; i++)); do
      if ! provider_alive; then
        log "Cloudflare tunnel exited while waiting for DNS"
        dump_diagnostics "Cloudflare tunnel DNS failure diagnostics"
        stop_provider
        return 1
      fi
      if dns_resolves "$host"; then
        resolved=true
        break
      fi
      sleep "${TUNNEL_DNS_STEP:-3}"
    done
    if [ "$resolved" != "true" ]; then
      log "Cloudflare quick tunnel DNS did not resolve in time"
      dump_diagnostics "Cloudflare tunnel DNS timeout diagnostics"
      stop_provider
      return 1
    fi
  fi
  echo "cloudflare" > "$STATE_DIR/tunnel.provider"
  echo "$candidate" > "$URL_STATE"
  log "Tunnel provider: cloudflare"
  log "Tunnel URL: $candidate"
}

prepare_tunnelmole() {
  if [ -z "$TUNNELMOLE_BIN" ]; then
    if ! command -v tunnelmole >/dev/null 2>&1; then
      if ! npm install -g tunnelmole >> "$LOG_DIR/tunnelmole-install.log" 2>&1; then
        log "Unable to install Tunnelmole"
        summary "- Unable to install Tunnelmole"
        return 1
      fi
    fi
    TUNNELMOLE_BIN="$(command -v tunnelmole || true)"
  fi
  [ -n "$TUNNELMOLE_BIN" ] && [ -x "$TUNNELMOLE_BIN" ]
}

start_tunnelmole() {
  stop_provider
  if ! prepare_tunnelmole; then
    log "Tunnelmole is not available"
    summary "- Tunnelmole is not available"
    return 1
  fi
  : > "$LOG_FILE"
  "$TUNNELMOLE_BIN" "$TUNNELMOLE_PORT" >> "$LOG_FILE" 2>&1 &
  echo $! > "$PID_FILE"
  local url="" i
  for ((i = 0; i < TUNNELMOLE_URL_WAIT_ATTEMPTS; i++)); do
    if ! provider_alive; then
      log "Tunnelmole tunnel exited before publishing a public URL"
      dump_diagnostics "Tunnelmole startup diagnostics"
      stop_provider
      return 1
    fi
    url=$(grep -Eo 'https://[a-zA-Z0-9.-]+\.tunnelmole\.net' "$LOG_FILE" | head -n 1 || true)
    [ -n "$url" ] && break
    sleep "${TUNNEL_WAIT_STEP:-2}"
  done
  if [ -z "$url" ]; then
    log "Timed out waiting for Tunnelmole tunnel to publish a public URL"
    dump_diagnostics "Tunnelmole URL timeout diagnostics"
    stop_provider
    return 1
  fi
  echo "tunnelmole" > "$STATE_DIR/tunnel.provider"
  echo "$url" > "$URL_STATE"
  log "Tunnel provider: tunnelmole"
  log "Tunnel URL: $url"
}

start_provider() {
  if start_cloudflared; then
    return 0
  fi
  log "Cloudflare quick tunnel unavailable; falling back to Tunnelmole"
  start_tunnelmole
}

current_url() {
  cat "$URL_STATE" 2>/dev/null || true
}

publish_url() {
  local url="$1" provider="$2" changed="${3:-false}"
  mkdir -p "$(dirname "$URL_FILE")"
  printf '%s\n' "$url" > "$URL_FILE"
  if [ -n "${GITHUB_ENV:-}" ]; then
    echo "APP_URL=$url" >> "$GITHUB_ENV"
  fi
  summary "- Public URL: $url"
  if [ "$changed" = "true" ]; then
    summary "- Public URL updated after tunnel restart ($provider): $url"
    summary "- Live step log notice reflects the new URL immediately; the job summary is rendered when the hold step finishes and the tunnel-url artifact is overwritten by the final workflow upload when the job ends."
  fi
  emit_url_notice "$url"
  echo "Public URL: $url"
}

check_base() {
  if [ -n "$CHECK_BASE_OVERRIDE" ]; then
    echo "$CHECK_BASE_OVERRIDE"
    return
  fi
  current_url
}

health_ok() {
  local base="$1" status code body
  body="$STATE_DIR/public-health.json"
  rm -f "$body"
  code=$(curl -sS -A "$MOBILE_USER_AGENT" -o "$body" -w '%{http_code}' \
    --connect-timeout 10 --max-time 20 "$base/health" || true)
  status="$code"
  [ "$status" = "200" ] && grep -Eq '"status"[[:space:]]*:[[:space:]]*"ok"' "$body"
}

root_ok() {
  local base="$1" code body
  body="$STATE_DIR/public-root.html"
  rm -f "$body"
  code=$(curl -sS -A "$MOBILE_USER_AGENT" -o "$body" -w '%{http_code}' \
    --connect-timeout 10 --max-time 20 "$base/" || true)
  [ "$code" = "200" ] && grep -Eq 'data-role=|id="main-content"|app-shell' "$body"
}

wait_for_health() {
  local base="$1" attempt
  for ((attempt = 1; attempt <= HEALTH_RETRIES; attempt++)); do
    if health_ok "$base" && root_ok "$base" && provider_alive; then
      return 0
    fi
    if ! provider_alive; then
      log "Tunnel provider exited while waiting for public health"
      return 1
    fi
    if [ "$attempt" -lt "$HEALTH_RETRIES" ]; then
      log "Public health check not ready (attempt ${attempt}/${HEALTH_RETRIES}); retrying in ${HEALTH_RETRY_DELAY}s"
      sleep "$HEALTH_RETRY_DELAY"
    fi
  done
  return 1
}

restart_tunnel() {
  local previous url base provider attempt
  previous="$(current_url)"
  log "Restarting tunnel after failure (previous URL: ${previous:-none})"
  summary "- Tunnel failure detected (previous URL: ${previous:-none}); restarting..."
  for attempt in 1 2; do
    if ! start_provider; then
      log "Tunnel restart attempt ${attempt} failed to start a provider"
      summary "- Tunnel restart attempt ${attempt} failed to start a provider"
      dump_diagnostics "Tunnel restart attempt ${attempt} diagnostics"
      continue
    fi
    url="$(current_url)"
    base="$(check_base)"
    if wait_for_health "$base"; then
      provider="$(cat "$STATE_DIR/tunnel.provider" 2>/dev/null || true)"
      if [ "$url" != "$previous" ]; then
        log "Tunnel recovered with new URL: $url"
        publish_url "$url" "$provider" true
      else
        log "Tunnel recovered with the same URL: $url"
        publish_url "$url" "$provider" false
      fi
      return 0
    fi
    log "Health check failed after restart attempt ${attempt}"
    summary "- Health check failed after tunnel restart attempt ${attempt}"
    dump_diagnostics "Tunnel restart attempt ${attempt} health failure diagnostics"
    stop_provider
  done
  summary "- Tunnel restart failed after 2 attempts; previous URL: ${previous:-none}"
  log "Tunnel restart failed after 2 attempts"
  return 1
}

cmd_start() {
  if ! start_provider; then
    log "Unable to start any tunnel provider"
    summary "- Unable to start any tunnel provider"
    dump_diagnostics "Tunnel startup failure diagnostics"
    return 1
  fi
  local url provider
  url="$(current_url)"
  provider="$(cat "$STATE_DIR/tunnel.provider" 2>/dev/null || true)"
  mkdir -p "$(dirname "$URL_FILE")"
  printf '%s\n' "$url" > "$URL_FILE"
  if [ -n "${GITHUB_ENV:-}" ]; then
    echo "APP_URL=$url" >> "$GITHUB_ENV"
  fi
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    echo "base_url=$url" >> "$GITHUB_OUTPUT"
  fi
  log "Tunnel provider: $provider"
  log "Tunnel URL: $url"
  if ! wait_for_health "$(check_base)"; then
    log "Public health check failed after starting tunnel"
    summary "- Public health check failed after starting tunnel ($url)"
    dump_diagnostics "Tunnel startup health diagnostics"
    stop_provider
    return 1
  fi
  emit_url_notice "$url"
}

cmd_health() {
  local base
  base="$(check_base)"
  health_ok "$base"
}

cleanup_on_exit() {
  local rc=$?
  trap - EXIT TERM INT
  stop_interruptible_sleep
  log "Cleaning up tunnel and Laravel processes"
  cleanup_resources
  exit "$rc"
}

on_hold_signal() {
  local signal="$1" rc=143
  if [ "$signal" = "INT" ]; then
    rc=130
  fi
  log "Received SIG${signal}; stopping test hosting"
  exit "$rc"
}

cmd_hold() {
  local end base
  LARAVEL_PID_FILE="${LARAVEL_PID_FILE:-$STATE_DIR/laravel.pid}"
  end=$(( $(date +%s) + DURATION_SECONDS ))
  trap cleanup_on_exit EXIT
  trap 'on_hold_signal TERM' TERM
  trap 'on_hold_signal INT' INT
  log "Test hosting hold active (duration ${DURATION_SECONDS}s, poll ${POLL_INTERVAL}s)"
  while [ "$(date +%s)" -lt "$end" ]; do
    if [ -f "$LARAVEL_PID_FILE" ] && ! pid_alive "$(cat "$LARAVEL_PID_FILE" 2>/dev/null || true)"; then
      log "Laravel server exited unexpectedly; stopping test hosting"
      summary "- Laravel server exited unexpectedly; stopping test hosting"
      dump_diagnostics "Laravel exit diagnostics"
      return 1
    fi
    if ! provider_alive; then
      log "Public tunnel exited unexpectedly; attempting restart"
      summary "- Public tunnel exited unexpectedly; attempting restart"
      if ! restart_tunnel; then
        log "Tunnel restart failed; stopping test hosting"
        summary "- Tunnel restart failed; stopping test hosting"
        dump_diagnostics "Tunnel failure diagnostics"
        return 1
      fi
    fi
    base="$(check_base)"
    if ! health_ok "$base" || ! root_ok "$base"; then
      log "Public health check failed with HTTP error; attempting tunnel restart"
      summary "- Public health check failed with HTTP error; attempting tunnel restart"
      if ! restart_tunnel; then
        log "Tunnel restart failed; stopping test hosting"
        summary "- Tunnel restart failed; stopping test hosting"
        dump_diagnostics "Tunnel failure diagnostics"
        return 1
      fi
    fi
    interruptible_sleep "$POLL_INTERVAL"
  done
  log "Test hosting duration elapsed; cleaning up"
}

cmd_stop() {
  stop_provider
  stop_laravel
}

cmd_restart() {
  restart_tunnel
}

case "${1:-}" in
  start) cmd_start ;;
  hold) cmd_hold ;;
  stop) cmd_stop ;;
  health) cmd_health ;;
  restart) cmd_restart ;;
  *) echo "usage: $0 start|hold|stop|health|restart" >&2; exit 2 ;;
esac
