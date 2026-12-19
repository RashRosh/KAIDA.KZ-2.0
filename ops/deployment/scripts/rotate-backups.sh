#!/usr/bin/env bash
# P3 (pilot-perimeter-retention, O-ABUSE 2A, PO 1A):
# Creates a daily R2 backup via unmodified `pnpm backup:create` and rotates old `kaida-backup-*` bundles.
# Default retention: KAIDA_BACKUP_RETENTION_DAYS=14 (configurable 14..30).
# Safety invariant: NEVER deletes the newest valid bundle containing a non-empty manifest.json.
# Never prints secrets.

set -euo pipefail

DRY_RUN=0
PRUNE_ONLY=0
BACKUP_ROOT="${KAIDA_BACKUP_ROOT:-}"
RETENTION_DAYS="${KAIDA_BACKUP_RETENTION_DAYS:-14}"
DB_CONTAINER="${KAIDA_DB_CONTAINER:-kaida-deploy-check-postgres-1}"
PHOTOS_DIR="${KAIDA_PHOTOS_HOST_DIR:-}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="${KAIDA_REPO_DIR:-$(cd "${SCRIPT_DIR}/../../.." && pwd)}"

usage() {
  cat <<'EOF'
Usage: rotate-backups.sh [--dry-run] [--prune-only] [--backup-root <dir>] [--retention-days <N>] [--db-container <name>] [--photos <dir>]
Environment variables:
  KAIDA_BACKUP_ROOT            Destination root directory outside the repository (required)
  KAIDA_BACKUP_RETENTION_DAYS  Retention window in days (default: 14; recommended: 14..30)
  KAIDA_DB_CONTAINER           PostgreSQL container name (default: kaida-deploy-check-postgres-1)
  KAIDA_PHOTOS_HOST_DIR        Host path to PHOTO_STORAGE_DIR for backup:create (required unless --prune-only)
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

mkdir -p "${BACKUP_ROOT}"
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

TIMESTAMP="$(date -u +%Y%m%d-%H%M%S)"
NEW_BUNDLE="${RESOLVED_ROOT}/kaida-backup-${TIMESTAMP}"

if (( PRUNE_ONLY == 0 )); then
  if [[ -z "${PHOTOS_DIR}" ]]; then
    echo "REFUSED: KAIDA_PHOTOS_HOST_DIR (or --photos) is required unless --prune-only is set." >&2
    exit 2
  fi
  if (( DRY_RUN == 1 )); then
    echo "[dry-run] Would run: pnpm backup:create --db-container ${DB_CONTAINER} --photos <photos-dir> --out ${NEW_BUNDLE}"
  else
    echo "Creating backup bundle: kaida-backup-${TIMESTAMP}"
    (
      cd "${RESOLVED_REPO}"
      pnpm backup:create --db-container "${DB_CONTAINER}" --photos "${PHOTOS_DIR}" --out "${NEW_BUNDLE}"
    )
    if [[ ! -s "${NEW_BUNDLE}/manifest.json" ]]; then
      echo "FAILED: newly created bundle is missing non-empty manifest.json; skipping rotation to protect existing backups." >&2
      exit 3
    fi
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
