#!/usr/bin/env bash
# P3 + PH2 (pilot-perimeter-retention + pilot-db-roles-pool-backups):
# Creates a daily R2 backup (`kaida-backup-*`) and rotates expired bundles.
# - On a developer host with `pnpm` and `node_modules` (and KAIDA_BACKUP_MODE!=docker), uses `pnpm backup:create`.
# - On a clean Docker-only VPS host without Node.js/pnpm installed, exports one atomic MVCC REPEATABLE READ snapshot
#   via `docker exec` on PostgreSQL and packages/verifies the R2 bundle inside a one-off `--network none` `kaida-tools`
#   container (no `/var/run/docker.sock` mounted, 100% identical R2 bundle format).
# - Enforces `umask 077` and `0700` permissions on `KAIDA_BACKUP_ROOT` and created backup directories.
# - Safety invariant: NEVER deletes the newest valid bundle containing a non-empty manifest.json.
# - Never prints secrets.

set -euo pipefail
umask 077

DRY_RUN=0
PRUNE_ONLY=0
BACKUP_ROOT="${KAIDA_BACKUP_ROOT:-}"
RETENTION_DAYS="${KAIDA_BACKUP_RETENTION_DAYS:-14}"
DB_CONTAINER="${KAIDA_DB_CONTAINER:-kaida-deploy-check-postgres-1}"
PHOTOS_DIR="${KAIDA_PHOTOS_HOST_DIR:-}"
TOOLS_IMAGE="${KAIDA_TOOLS_IMAGE:-kaida-tools:local}"
BACKUP_MODE="${KAIDA_BACKUP_MODE:-auto}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="${KAIDA_REPO_DIR:-$(cd "${SCRIPT_DIR}/../../.." && pwd)}"
STAGE_DIR=""

cleanup_stage() {
  if [[ -n "${STAGE_DIR}" && -d "${STAGE_DIR}" ]]; then
    rm -rf -- "${STAGE_DIR}"
  fi
}
trap cleanup_stage EXIT

usage() {
  cat <<'EOF'
Usage: rotate-backups.sh [--dry-run] [--prune-only] [--backup-root <dir>] [--retention-days <N>] [--db-container <name>] [--photos <dir>] [--tools-image <image>] [--mode <auto|docker|host>]
Environment variables:
  KAIDA_BACKUP_ROOT            Destination root directory outside the repository (required; enforced 0700)
  KAIDA_BACKUP_RETENTION_DAYS  Retention window in days (default: 14; recommended: 14..30)
  KAIDA_DB_CONTAINER           PostgreSQL container name (default: kaida-deploy-check-postgres-1)
  KAIDA_PHOTOS_HOST_DIR        Host path to PHOTO_STORAGE_DIR (required unless --prune-only)
  KAIDA_TOOLS_IMAGE            Tools image for Docker-only VPS packaging (default: kaida-tools:local)
  KAIDA_BACKUP_MODE            auto (default) | docker | host
  KAIDA_REPO_DIR               Repository directory containing package.json
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --prune-only)
      PRUNE_ONLY=1
      shift
      ;;
    --backup-root)
      BACKUP_ROOT="${2:-}"
      shift 2
      ;;
    --retention-days)
      RETENTION_DAYS="${2:-}"
      shift 2
      ;;
    --db-container)
      DB_CONTAINER="${2:-}"
      shift 2
      ;;
    --photos)
      PHOTOS_DIR="${2:-}"
      shift 2
      ;;
    --tools-image)
      TOOLS_IMAGE="${2:-}"
      shift 2
      ;;
    --mode)
      BACKUP_MODE="${2:-}"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [[ -z "${BACKUP_ROOT}" ]]; then
  echo "REFUSED: KAIDA_BACKUP_ROOT (or --backup-root) is required." >&2
  exit 2
fi

if [[ ! "${RETENTION_DAYS}" =~ ^[1-9][0-9]*$ ]] || (( 10#${RETENTION_DAYS} < 1 || 10#${RETENTION_DAYS} > 365 )); then
  echo "REFUSED: KAIDA_BACKUP_RETENTION_DAYS must be a base-10 integer between 1 and 365 (no leading zeros)." >&2
  exit 2
fi

case "${BACKUP_MODE}" in
  auto|docker|host) ;;
  *)
    echo "REFUSED: KAIDA_BACKUP_MODE must be auto, docker, or host." >&2
    exit 2
    ;;
esac

mkdir -p -m 0700 "${BACKUP_ROOT}"
RESOLVED_ROOT="$(cd "${BACKUP_ROOT}" && pwd -P)"
RESOLVED_REPO="$(cd "${REPO_DIR}" && pwd -P)"

case "${RESOLVED_ROOT}" in
  /|/bin|/boot|/dev|/etc|/home|/lib|/lib64|/opt|/proc|/root|/run|/sbin|/srv|/sys|/tmp|/usr|/var)
    echo "REFUSED: backup root must be a dedicated subdirectory, never filesystem root or a top-level system directory." >&2
    exit 2
    ;;
  "${RESOLVED_REPO}"|"${RESOLVED_REPO}/"*)
    echo "REFUSED: backup root must be outside the repository working copy." >&2
    exit 2
    ;;
esac

chmod 0700 "${RESOLVED_ROOT}"

create_backup_via_docker() {
  local bundle_name="$1"
  if [[ ! -d "${PHOTOS_DIR}" ]]; then
    echo "REFUSED: photo directory ${PHOTOS_DIR} does not exist or is not a directory." >&2
    exit 2
  fi
  local resolved_photos
  resolved_photos="$(cd "${PHOTOS_DIR}" && pwd -P)"
  case "${resolved_photos}" in
    "${RESOLVED_REPO}"|"${RESOLVED_REPO}/"*)
      echo "REFUSED: photo directory must be outside the repository working copy." >&2
      exit 2
      ;;
  esac
  if [[ -e "${resolved_photos}/.restore-incomplete" ]]; then
    echo "REFUSED: photo directory carries .restore-incomplete — unfinished restore target." >&2
    exit 2
  fi

  local running
  if ! running="$(docker inspect -f '{{.State.Running}}' "${DB_CONTAINER}" 2>/dev/null)"; then
    echo "REFUSED: container ${DB_CONTAINER} was not found." >&2
    exit 2
  fi
  if [[ "${running}" != "true" ]]; then
    echo "REFUSED: container ${DB_CONTAINER} is not running." >&2
    exit 2
  fi

  local host_ports
  host_ports="$(docker inspect -f '{{range $p, $conf := .NetworkSettings.Ports}}{{range $conf}}{{.HostPort}} {{end}}{{end}}' "${DB_CONTAINER}")"
  local port_token
  for port_token in ${host_ports}; do
    if [[ "${port_token}" == "5432" ]]; then
      echo "REFUSED: container ${DB_CONTAINER} publishes host port 5432 (the development stack)." >&2
      exit 2
    fi
  done

  local compose_workdir
  compose_workdir="$(docker inspect -f '{{if .Config.Labels}}{{index .Config.Labels "com.docker.compose.project.working_dir"}}{{end}}' "${DB_CONTAINER}")"
  if [[ -n "${compose_workdir}" && -d "${compose_workdir}" ]]; then
    local resolved_workdir
    resolved_workdir="$(cd "${compose_workdir}" && pwd -P)"
    if [[ "${resolved_workdir}" == "${RESOLVED_REPO}" ]]; then
      echo "REFUSED: container ${DB_CONTAINER} belongs to the repository default compose project (the development stack)." >&2
      exit 2
    fi
  fi

  local env_lines db_user="" db_name="" line
  env_lines="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "${DB_CONTAINER}")"
  while IFS= read -r line; do
    case "${line}" in
      POSTGRES_USER=*) db_user="${line#POSTGRES_USER=}" ;;
      POSTGRES_DB=*) db_name="${line#POSTGRES_DB=}" ;;
    esac
  done <<< "${env_lines}"

  if [[ -z "${db_user}" || -z "${db_name}" ]]; then
    echo "REFUSED: POSTGRES_USER or POSTGRES_DB is missing on container ${DB_CONTAINER}." >&2
    exit 2
  fi
  if [[ "${db_name}" == "kaida" || "${db_name}" == "kaida_test" ]]; then
    echo "REFUSED: database ${db_name} is a development database." >&2
    exit 2
  fi

  STAGE_DIR="$(mktemp -d "${RESOLVED_ROOT}/.kaida-stage-XXXXXX")"
  chmod 0700 "${STAGE_DIR}"

  coproc PSQL_SNAP {
    docker exec -i "${DB_CONTAINER}" psql -U "${db_user}" -d "${db_name}" -v ON_ERROR_STOP=1 -qAt
  }

  cat >&"${PSQL_SNAP[1]}" <<'SQL'
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT 'KAIDA_SNAP:' || pg_export_snapshot();
SELECT 'KAIDA_META:' || json_build_object(
  'tableRows', (
    SELECT coalesce(
      json_object_agg(
        table_name,
        (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text::bigint
      ),
      '{}'::json
    )
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
  ),
  'migrations', (
    SELECT json_build_object(
      'count', count(*),
      'lastHash', (SELECT hash FROM drizzle.__drizzle_migrations ORDER BY id DESC LIMIT 1)
    )
    FROM drizzle.__drizzle_migrations
  ),
  'photoIds', (
    SELECT coalesce(json_agg(id ORDER BY id), '[]'::json)
    FROM public.photos
  ),
  'postgresVersion', current_setting('server_version')
)::text;
SQL

  local snap_line="" meta_line=""
  if ! IFS= read -r snap_line <&"${PSQL_SNAP[0]}" || [[ "${snap_line}" != KAIDA_SNAP:* ]]; then
    printf 'ROLLBACK;\n\\q\n' >&"${PSQL_SNAP[1]}" 2>/dev/null || true
    wait "${PSQL_SNAP_PID}" 2>/dev/null || true
    echo "FAILED: could not export PostgreSQL REPEATABLE READ snapshot." >&2
    exit 3
  fi
  if ! IFS= read -r meta_line <&"${PSQL_SNAP[0]}" || [[ "${meta_line}" != KAIDA_META:* ]]; then
    printf 'ROLLBACK;\n\\q\n' >&"${PSQL_SNAP[1]}" 2>/dev/null || true
    wait "${PSQL_SNAP_PID}" 2>/dev/null || true
    echo "FAILED: could not read KAIDA snapshot metadata." >&2
    exit 3
  fi

  local snap_id="${snap_line#KAIDA_SNAP:}"
  printf '%s\n' "${meta_line#KAIDA_META:}" > "${STAGE_DIR}/snapshot.json"

  if ! docker exec "${DB_CONTAINER}" pg_dump -U "${db_user}" -d "${db_name}" -Fc --no-owner --no-privileges --snapshot="${snap_id}" > "${STAGE_DIR}/db.dump"; then
    printf 'ROLLBACK;\n\\q\n' >&"${PSQL_SNAP[1]}" 2>/dev/null || true
    wait "${PSQL_SNAP_PID}" 2>/dev/null || true
    echo "FAILED: pg_dump for exported snapshot failed." >&2
    exit 3
  fi

  printf 'COMMIT;\n\\q\n' >&"${PSQL_SNAP[1]}"
  exec {PSQL_SNAP[1]}>&-
  wait "${PSQL_SNAP_PID}"

  local app_git_sha=""
  if command -v git >/dev/null 2>&1; then
    app_git_sha="$(git -C "${RESOLVED_REPO}" rev-parse HEAD 2>/dev/null || true)"
  fi

  local sha_args=()
  if [[ -n "${app_git_sha}" ]]; then
    sha_args=(--git-sha "${app_git_sha}")
  fi

  docker run --rm --network none \
    --user "$(id -u):$(id -g)" \
    -v "${resolved_photos}:/kaida-source-photos:ro" \
    -v "${STAGE_DIR}:/kaida-stage:ro" \
    -v "${RESOLVED_ROOT}:/kaida-backups" \
    "${TOOLS_IMAGE}" \
    node node_modules/tsx/dist/cli.mjs ops/backup-restore/cli.ts pack-staged \
      --staged /kaida-stage \
      --photos /kaida-source-photos \
      --out "/kaida-backups/${bundle_name}" \
      "${sha_args[@]}"

  cleanup_stage
  STAGE_DIR=""
}

TIMESTAMP="$(date -u +%Y%m%d-%H%M%S)"
BUNDLE_NAME="kaida-backup-${TIMESTAMP}"
NEW_BUNDLE="${RESOLVED_ROOT}/${BUNDLE_NAME}"

USE_HOST_PNPM=0
if [[ "${BACKUP_MODE}" == "host" ]]; then
  USE_HOST_PNPM=1
elif [[ "${BACKUP_MODE}" == "auto" ]] && command -v pnpm >/dev/null 2>&1 && [[ -d "${RESOLVED_REPO}/node_modules" ]]; then
  USE_HOST_PNPM=1
fi

if (( PRUNE_ONLY == 0 )); then
  if [[ -z "${PHOTOS_DIR}" ]]; then
    echo "REFUSED: KAIDA_PHOTOS_HOST_DIR (or --photos) is required unless --prune-only is set." >&2
    exit 2
  fi
  if (( DRY_RUN == 1 )); then
    if (( USE_HOST_PNPM == 1 )); then
      echo "[dry-run] Would run: pnpm backup:create --db-container ${DB_CONTAINER} --photos <photos-dir> --out ${NEW_BUNDLE}"
    else
      echo "[dry-run] Would export snapshot from ${DB_CONTAINER} and package ${NEW_BUNDLE} via ${TOOLS_IMAGE} (--network none, mode 0700)"
    fi
  else
    echo "Creating backup bundle: ${BUNDLE_NAME}"
    if (( USE_HOST_PNPM == 1 )); then
      (
        cd "${RESOLVED_REPO}"
        pnpm backup:create --db-container "${DB_CONTAINER}" --photos "${PHOTOS_DIR}" --out "${NEW_BUNDLE}"
      )
    else
      create_backup_via_docker "${BUNDLE_NAME}"
    fi
    if [[ ! -s "${NEW_BUNDLE}/manifest.json" ]]; then
      echo "FAILED: newly created bundle is missing non-empty manifest.json; skipping rotation to protect existing backups." >&2
      exit 3
    fi
    chmod -R go-rwx "${NEW_BUNDLE}"
    chmod 0700 "${RESOLVED_ROOT}" "${NEW_BUNDLE}"
  fi
fi

# Collect valid backup bundles (kaida-backup-* with non-empty manifest.json) ordered newest-first by mtime.
NOW_EPOCH="$(date -u +%s)"
CUTOFF_EPOCH="$(( NOW_EPOCH - 10#${RETENTION_DAYS} * 86400 ))"

VALID_BUNDLES=()
while IFS= read -r entry; do
  [[ -n "${entry}" ]] && VALID_BUNDLES+=("${entry}")
done < <(
  for dir in "${RESOLVED_ROOT}"/kaida-backup-*; do
    [[ -d "${dir}" && -s "${dir}/manifest.json" ]] || continue
    mtime="$(stat -c %Y "${dir}/manifest.json" 2>/dev/null || stat -f %m "${dir}/manifest.json")"
    printf '%s\t%s\n' "${mtime}" "${dir}"
  done | sort -rn -k1,1
)

if (( ${#VALID_BUNDLES[@]} == 0 )); then
  echo "Rotation: no valid backup bundles with manifest.json found; nothing deleted."
  exit 0
fi

# Always protect the newest valid bundle (index 0), regardless of age.
NEWEST_ENTRY="${VALID_BUNDLES[0]}"
NEWEST_BUNDLE="${NEWEST_ENTRY#*$'\t'}"

DELETED_COUNT=0
KEPT_COUNT=0

for entry in "${VALID_BUNDLES[@]}"; do
  bundle_mtime="${entry%%$'\t'*}"
  bundle_dir="${entry#*$'\t'}"
  bundle_name="$(basename "${bundle_dir}")"

  if [[ "${bundle_dir}" == "${NEWEST_BUNDLE}" ]]; then
    KEPT_COUNT=$(( KEPT_COUNT + 1 ))
    if (( DRY_RUN == 1 )); then
      echo "[dry-run] Keep latest valid bundle (protected): ${bundle_name}"
    fi
    continue
  fi

  if (( bundle_mtime < CUTOFF_EPOCH )); then
    if (( DRY_RUN == 1 )); then
      echo "[dry-run] Would delete expired bundle (> ${RETENTION_DAYS}d): ${bundle_name}"
    else
      rm -rf -- "${bundle_dir}"
      echo "Deleted expired bundle (> ${RETENTION_DAYS}d): ${bundle_name}"
    fi
    DELETED_COUNT=$(( DELETED_COUNT + 1 ))
  else
    KEPT_COUNT=$(( KEPT_COUNT + 1 ))
  fi
done

MODE_LABEL="rotated"
if (( DRY_RUN == 1 )); then
  MODE_LABEL="dry-run"
fi
echo "Backup rotation (${MODE_LABEL}, retention=${RETENTION_DAYS}d): kept=${KEPT_COUNT}, deleted=${DELETED_COUNT}."
