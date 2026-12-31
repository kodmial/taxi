#!/usr/bin/env bash
# Test-hosting tunnel supervisor: start, health-check, auto-restart, URL update.
# Usage: test-hosting-tunnel.sh start|hold|stop|health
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
POLL_INTERVAL="${TUNNEL_POLL_INTERVAL:-60}"
URL_WAIT_ATTEMPTS="${TUNNEL_URL_WAIT_ATTEMPTS:-30}"
DNS_WAIT_ATTEMPTS="${TUNNEL_DNS_WAIT_ATTEMPTS:-120}"
CHECK_BASE_OVERRIDE="${TUNNEL_CHECK_BASE_URL:-}"

mkdir -p "$STATE_DIR" "$LOG_DIR" "$(dirname "$URL_FILE")"
: > "$LOG_FILE"

log() {
  printf '[tunnel-supervisor] %s\n' "$*" >&2
}

summary() {
  if [ -n "$SUMMARY_FILE" ]; then
    printf '%s\n' "$*" >> "$SUMMARY_FILE"
  fi
}

current_pid() {
  cat "$PID_FILE" 2>/dev/null || true
}

provider_alive() {
  local pid
  pid="$(current_pid)"
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null
}

stop_provider() {
  local pid
  pid="$(current_pid)"
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  rm -f "$PID_FILE"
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
  : > "$LOG_FILE"
  if [ "${TUNNEL_DISABLE_CLOUDFLARE:-0}" = "1" ]; then
    return 1
  fi
  prepare_cloudflared || return 1
  local marker="$STATE_DIR/tunnel.marker"
  : > "$marker"
  "$CLOUDFLARED_BIN" tunnel --url "http://127.0.0.1:${APP_PORT}" --no-autoupdate \
    >> "$LOG_FILE" 2>&1 &
  echo $! > "$PID_FILE"
  local candidate="" i
  for ((i = 0; i < URL_WAIT_ATTEMPTS; i++)); do
    if ! provider_alive; then
      log "Cloudflare tunnel exited before publishing a public URL"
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
    stop_provider
    return 1
  fi
  local host="${candidate#https://}" resolved=false
  log "Waiting for Cloudflare quick tunnel DNS to resolve: $candidate"
  if [ "${TUNNEL_SKIP_DNS:-0}" != "1" ]; then
    for ((i = 0; i < DNS_WAIT_ATTEMPTS; i++)); do
      if ! provider_alive; then
        log "Cloudflare tunnel exited while waiting for DNS"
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
        return 1
      fi
    fi
    TUNNELMOLE_BIN="$(command -v tunnelmole || true)"
  fi
  [ -n "$TUNNELMOLE_BIN" ] && [ -x "$TUNNELMOLE_BIN" ]
}

start_tunnelmole() {
  stop_provider
  : > "$LOG_FILE"
  if ! prepare_tunnelmole; then
    log "Tunnelmole is not available"
    return 1
  fi
  "$TUNNELMOLE_BIN" "$TUNNELMOLE_PORT" >> "$LOG_FILE" 2>&1 &
  echo $! > "$PID_FILE"
  local url="" i
  for ((i = 0; i < 60; i++)); do
    if ! provider_alive; then
      log "Tunnelmole tunnel exited before publishing a public URL"
      stop_provider
      return 1
    fi
    url=$(grep -Eo 'https://[a-zA-Z0-9.-]+\.tunnelmole\.net' "$LOG_FILE" | head -n 1 || true)
    [ -n "$url" ] && break
    sleep "${TUNNEL_WAIT_STEP:-2}"
  done
  if [ -z "$url" ]; then
    log "Timed out waiting for Tunnelmole tunnel to publish a public URL"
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
  fi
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
  code=$(curl -sS -A "$MOBILE_USER_AGENT" -o "$body" -w '%{http_code}' \
    --connect-timeout 10 --max-time 20 "$base/health" || true)
  status="$code"
  [ "$status" = "200" ] && grep -Eq '"status"[[:space:]]*:[[:space:]]*"ok"' "$body"
}

root_ok() {
  local base="$1" code body
  body="$STATE_DIR/public-root.html"
  code=$(curl -sS -A "$MOBILE_USER_AGENT" -o "$body" -w '%{http_code}' \
    --connect-timeout 10 --max-time 20 "$base/" || true)
  [ "$code" = "200" ] && grep -Eq 'data-role=|id="main-content"|app-shell' "$body"
}

restart_tunnel() {
  local previous url base provider attempt
  previous="$(current_url)"
  log "Restarting tunnel after failure (previous URL: ${previous:-none})"
  summary "- Tunnel failure detected (previous URL: ${previous:-none}); restarting..."
  for attempt in 1 2; do
    if ! start_provider; then
      log "Tunnel restart attempt ${attempt} failed"
      continue
    fi
    url="$(current_url)"
    base="$(check_base)"
    if health_ok "$base"; then
      provider="$(cat "$STATE_DIR/tunnel.provider" 2>/dev/null || true)"
      if [ "$url" != "$previous" ]; then
        log "Tunnel recovered with new URL: $url"
        publish_url "$url" "$provider" true
      else
        log "Tunnel recovered with the same URL: $url"
      fi
      return 0
    fi
    log "Health check failed after restart attempt ${attempt}"
    stop_provider
  done
  return 1
}

cmd_start() {
  if ! start_provider; then
    log "Unable to start any tunnel provider"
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
}

cmd_health() {
  local base
  base="$(check_base)"
  health_ok "$base"
}

cmd_hold() {
  local end base restart_ok
  end=$(( $(date +%s) + DURATION_SECONDS ))
  LARAVEL_PID_FILE="${LARAVEL_PID_FILE:-$STATE_DIR/laravel.pid}"
  while [ "$(date +%s)" -lt "$end" ]; do
    if [ -f "$LARAVEL_PID_FILE" ] && ! kill -0 "$(cat "$LARAVEL_PID_FILE")" 2>/dev/null; then
      log "Laravel server exited unexpectedly; stopping test hosting"
      return 1
    fi
    if ! provider_alive; then
      log "Public tunnel exited unexpectedly; attempting restart"
      restart_tunnel || { log "Tunnel restart failed; stopping test hosting"; return 1; }
    fi
    base="$(check_base)"
    if ! health_ok "$base" || ! root_ok "$base"; then
      log "Public health check failed with HTTP error; attempting tunnel restart"
      restart_tunnel || { log "Tunnel restart failed; stopping test hosting"; return 1; }
    fi
    sleep "$POLL_INTERVAL"
  done
  log "Test hosting duration elapsed; cleaning up"
}

case "${1:-}" in
  start) cmd_start ;;
  hold) cmd_hold ;;
  stop) stop_provider ;;
  health) cmd_health ;;
  restart) restart_tunnel ;;
  *) echo "usage: $0 start|hold|stop|health|restart" >&2; exit 2 ;;
esac
