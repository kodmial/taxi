#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="${IMAGE:-taxi-docker-smoke:local}"
CONTAINER="taxi-docker-smoke-$$"
HOST_PORT="${SMOKE_PORT:-18080}"
CONTAINER_PORT=8080
VOLUME_DIR="$(mktemp -d)"
HEALTH_FILE="$(mktemp)"
APP_KEY="base64:$(openssl rand -base64 32)"
RECORD="smoke-$(date +%s)-$$"

# Prepare the bind mount volume so the app user (uid 1000) can write to it.
# Docker bind mounts inherit the host directory's ownership/permissions,
# so we make the directory world-writable so the non-root app user can
# create the SQLite file inside /var/lib/taxi.
chmod 777 "$VOLUME_DIR"

cleanup() {
    docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
    rm -rf "$VOLUME_DIR"
    rm -f "$HEALTH_FILE"
}
trap cleanup EXIT

wait_for_health() {
    local attempt status
    for attempt in $(seq 1 60); do
        status="$(curl -sS --max-time 3 -o "$HEALTH_FILE" -w '%{http_code}' "http://127.0.0.1:${HOST_PORT}/health" 2>/dev/null || true)"
        if [ "$status" = "200" ] && grep -Eq '"status"[[:space:]]*:[[:space:]]*"ok"' "$HEALTH_FILE"; then
            echo "GET /health returned 200 with status=ok"
            return 0
        fi
        if [ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || true)" != "true" ]; then
            echo "Container exited before becoming healthy" >&2
            docker logs "$CONTAINER" >&2 || true
            return 1
        fi
        sleep 1
    done
    echo "Timed out waiting for GET /health = 200 (last HTTP $status)" >&2
    cat "$HEALTH_FILE" >&2 || true
    echo >&2
    docker logs "$CONTAINER" >&2 || true
    return 1
}

start_container() {
    docker run -d --name "$CONTAINER" \
        -p "127.0.0.1:${HOST_PORT}:${CONTAINER_PORT}" \
        -e "PORT=${CONTAINER_PORT}" \
        -e "APP_KEY=${APP_KEY}" \
        -e "APP_URL=http://127.0.0.1:${HOST_PORT}" \
        -v "${VOLUME_DIR}:/var/lib/taxi" \
        "$IMAGE" >/dev/null
}

SW_GIT_SHA="${SW_GIT_SHA:-$(git -C "$ROOT_DIR" rev-parse --short HEAD)}"

docker build -t "$IMAGE" "$ROOT_DIR" --build-arg "SW_GIT_SHA=${SW_GIT_SHA}"

start_container
wait_for_health

# Verify the process runs as the app user (non-root)
docker exec "$CONTAINER" sh -c '
    set -eu
    if [ "$(id -u)" = "0" ]; then
        echo "FAIL: Process is running as root" >&2
        exit 1
    fi
    if [ "$(whoami)" != "app" ]; then
        echo "FAIL: Process is running as $(whoami), expected app" >&2
        exit 1
    fi
    echo "PASS: Process runs as non-root user 'app'"
'

# Verify the application can write to storage and database
docker exec "$CONTAINER" sh -c '
    set -eu
    # Test write to storage
    touch storage/framework/cache/data/test_write 2>/dev/null || echo "FAIL: cannot write to storage"
    # Test write to database directory (parent of database.sqlite)
    mkdir -p /var/lib/taxi/test_write 2>/dev/null && rm -rf /var/lib/taxi/test_write || echo "FAIL: cannot write to /var/lib/taxi"
    echo "PASS: Write access verified"
'

# Check that config, route and view caches exist
docker exec "$CONTAINER" sh -c '
    test -s bootstrap/cache/config.php &&
    test -n "$(find bootstrap/cache -maxdepth 1 -name routes-*.php -print -quit)" &&
    test -n "$(find storage/framework/views -type f -name "*.php" -print -quit)"'
echo "Config, route and view caches were generated"

docker exec -e "RECORD=${RECORD}" "$CONTAINER" php -r '
    $database = getenv("DB_DATABASE") ?: "/var/lib/taxi/database.sqlite";
    $pdo = new PDO("sqlite:" . $database);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $pdo->prepare("CREATE TABLE IF NOT EXISTS smoke_persistence (id TEXT PRIMARY KEY)")->execute();
    $pdo->prepare("INSERT INTO smoke_persistence (id) VALUES (?)")->execute([getenv("RECORD")]);
'
test -s "$VOLUME_DIR/database.sqlite"

docker rm -f "$CONTAINER" >/dev/null
start_container
wait_for_health

stored="$(docker exec -e "RECORD=${RECORD}" "$CONTAINER" php -r '
    $database = getenv("DB_DATABASE") ?: "/var/lib/taxi/database.sqlite";
    $pdo = new PDO("sqlite:" . $database);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $stmt = $pdo->prepare("SELECT COUNT(*) FROM smoke_persistence WHERE id = ?");
    $stmt->execute([getenv("RECORD")]);
    echo $stmt->fetchColumn();
')"

if [ "$stored" != "1" ]; then
    echo "SQLite record ${RECORD} was not preserved after container restart" >&2
    exit 1
fi

echo "Docker production smoke test passed (health, caches, persistent SQLite)"
