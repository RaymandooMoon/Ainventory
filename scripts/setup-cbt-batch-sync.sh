#!/usr/bin/env bash
# ==============================================================================
# scripts/setup-cbt-batch-sync.sh
#
# Idempotent one-shot bootstrapper that activates live CBT feedback automation:
#   1. Generates a fresh 64-hex-char token in memory (never logged or printed)
#      and stores it in GCP Secret Manager (`AINVENTORY_CBT_BATCH_API_TOKEN`)
#      and GitHub Actions Secrets (`CBT_BATCH_API_TOKEN`).
#   2. Attaches `CBT_BATCH_API_TOKEN=AINVENTORY_CBT_BATCH_API_TOKEN:latest`
#      directly onto Cloud Run (`ainventory-api`) — automatically preserved on
#      every subsequent deploy by `.github/workflows/deploy-cloud-run.yml`.
#   3. Grants least-privilege metadata-only `roles/secretmanager.viewer` to
#      the deploy SA so CI can auto-detect newly provisioned optional secrets.
#   4. Optionally enables Cloud Scheduler (`--enable-scheduler`) for exact
#      08:00 / 18:00 KST founder briefings and triggers an initial historical
#      CBT triage backfill (`--trigger-triage`).
# ==============================================================================

set -euo pipefail

DRY_RUN=false
ROTATE_TOKEN=false
ENABLE_SCHEDULER=false
TRIGGER_TRIAGE=false
GCP_PROJECT_ID="${GCP_PROJECT_ID:-ainventory-514018}"
GCP_REGION="${GCP_REGION:-asia-northeast3}"
RUN_SERVICE="${GCP_CLOUD_RUN_SERVICE:-ainventory-api}"
GITHUB_REPO="${GITHUB_REPO:-RaymandooMoon/Ainventory}"
SECRET_NAME="AINVENTORY_CBT_BATCH_API_TOKEN"

usage() {
  cat <<'EOF'
Usage: ./scripts/setup-cbt-batch-sync.sh [OPTIONS]

Idempotently provisions CBT_BATCH_API_TOKEN identically across GCP Secret Manager,
Cloud Run, and GitHub Actions Secrets without exposing the token in stdout or
shell history. Re-running skips token rotation unless `--rotate` is passed.

Options:
  -p, --project <PROJECT_ID>  GCP Project ID (default: ainventory-514018)
  -l, --region <REGION>       GCP Region (default: asia-northeast3)
  -s, --service <NAME>        Cloud Run service (default: ainventory-api)
  -r, --repo <OWNER/REPO>     GitHub repository (default: RaymandooMoon/Ainventory)
      --rotate                Force-rotate CBT_BATCH_API_TOKEN even if already provisioned
      --enable-scheduler      Enable cloudscheduler.googleapis.com, grant IAM, and sync jobs
      --trigger-triage        Dispatch cbt-daily-triage.yml with include_all_pending=true
  -n, --dry-run               Preview commands without mutating GCP or GitHub
  -h, --help                  Show this help message and exit

Examples:
  ./scripts/setup-cbt-batch-sync.sh --dry-run
  ./scripts/setup-cbt-batch-sync.sh --enable-scheduler --trigger-triage
EOF
}

log_info() { printf '[INFO] %s\n' "$*"; }
log_step() { printf '\n==> %s\n' "$*"; }
log_err()  { printf '[ERROR] %s\n' "$*" >&2; }

run_cmd() {
  if [[ "${DRY_RUN}" == "true" ]]; then
    printf '[DRY-RUN]'
    printf ' %q' "$@"
    printf '\n'
  else
    "$@"
  fi
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -p|--project)       GCP_PROJECT_ID="${2:?Missing value for $1}"; shift 2 ;;
    -l|--region)        GCP_REGION="${2:?Missing value for $1}"; shift 2 ;;
    -s|--service)       RUN_SERVICE="${2:?Missing value for $1}"; shift 2 ;;
    -r|--repo)          GITHUB_REPO="${2:?Missing value for $1}"; shift 2 ;;
    --rotate)           ROTATE_TOKEN=true; shift ;;
    --enable-scheduler) ENABLE_SCHEDULER=true; shift ;;
    --trigger-triage)   TRIGGER_TRIAGE=true; shift ;;
    -n|--dry-run)       DRY_RUN=true; shift ;;
    -h|--help)          usage; exit 0 ;;
    *)                  log_err "Unknown option: $1"; usage >&2; exit 1 ;;
  esac
done

DEPLOY_SA="${GCP_CLOUD_RUN_DEPLOY_SA:-github-cloudrun-cd@${GCP_PROJECT_ID}.iam.gserviceaccount.com}"
RUNTIME_SA="${GCP_CLOUD_RUN_RUNTIME_SA:-ainventory-api-run@${GCP_PROJECT_ID}.iam.gserviceaccount.com}"

PROJECT_RE='^[a-z][a-z0-9-]{4,28}[a-z0-9]$'
REPO_RE='^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'
REGION_RE='^[a-z]+-[a-z]+[0-9]+$'
SERVICE_RE='^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'
SA_EMAIL_RE='^[a-z0-9._-]+@[a-z0-9.-]+\.iam\.gserviceaccount\.com$'

if [[ ! "${GCP_PROJECT_ID}" =~ ${PROJECT_RE} ]]; then
  log_err "Invalid GCP_PROJECT_ID '${GCP_PROJECT_ID}'."
  exit 1
fi
if [[ ! "${GITHUB_REPO}" =~ ${REPO_RE} ]]; then
  log_err "Invalid GITHUB_REPO '${GITHUB_REPO}'."
  exit 1
fi
if [[ ! "${GCP_REGION}" =~ ${REGION_RE} ]]; then
  log_err "Invalid GCP_REGION '${GCP_REGION}'."
  exit 1
fi
if [[ ! "${RUN_SERVICE}" =~ ${SERVICE_RE} ]]; then
  log_err "Invalid RUN_SERVICE '${RUN_SERVICE}'."
  exit 1
fi
if [[ ! "${DEPLOY_SA}" =~ ${SA_EMAIL_RE} ]] || [[ ! "${RUNTIME_SA}" =~ ${SA_EMAIL_RE} ]]; then
  log_err "Invalid service account email format for DEPLOY_SA or RUNTIME_SA."
  exit 1
fi

if [[ "${DRY_RUN}" != "true" ]]; then
  for bin in gcloud gh openssl; do
    if ! command -v "${bin}" >/dev/null 2>&1; then
      log_err "Required command '${bin}' is missing from PATH."
      exit 1
    fi
  done
  if ! gcloud auth print-access-token >/dev/null 2>&1; then
    log_err "gcloud is not authenticated. Run 'gcloud auth login' first."
    exit 1
  fi
  if ! gh auth status >/dev/null 2>&1 || ! gh repo view "${GITHUB_REPO}" >/dev/null 2>&1; then
    log_err "gh CLI is not authenticated or cannot access '${GITHUB_REPO}'. Run 'gh auth login' first."
    exit 1
  fi
fi

SECRET_VERSION_REF="latest"

log_step "1/4 Checking/provisioning GCP Secret Manager secret '${SECRET_NAME}' (${GCP_REGION})"
if [[ "${DRY_RUN}" == "true" ]]; then
  run_cmd gcloud secrets create "${SECRET_NAME}" \
    --project="${GCP_PROJECT_ID}" \
    --replication-policy=user-managed \
    --locations="${GCP_REGION}"
  printf '[DRY-RUN] openssl rand -hex 32 | gcloud secrets versions add %q --project=%q --data-file=-\n' \
    "${SECRET_NAME}" "${GCP_PROJECT_ID}"
  printf '[DRY-RUN] printf <TOKEN> | gh secret set CBT_BATCH_API_TOKEN --repo %q\n' "${GITHUB_REPO}"
else
  if ! gcloud secrets describe "${SECRET_NAME}" --project="${GCP_PROJECT_ID}" >/dev/null 2>&1; then
    gcloud secrets create "${SECRET_NAME}" \
      --project="${GCP_PROJECT_ID}" \
      --replication-policy=user-managed \
      --locations="${GCP_REGION}"
  fi

  EXISTING_GCP_VERSION="$(gcloud secrets versions list "${SECRET_NAME}" \
    --project="${GCP_PROJECT_ID}" \
    --filter="state=ENABLED" \
    --sort-by="~createTime" \
    --limit=1 \
    --format="value(name)" 2>/dev/null | awk -F/ '{print $NF}' || true)"
  HAS_GH_SECRET="$(gh secret list --repo "${GITHUB_REPO}" --json name -q '.[].name' 2>/dev/null | grep -qx 'CBT_BATCH_API_TOKEN' && echo true || echo false)"

  if [[ -n "${EXISTING_GCP_VERSION}" && "${HAS_GH_SECRET}" == "true" && "${ROTATE_TOKEN}" != "true" ]]; then
    SECRET_VERSION_REF="${EXISTING_GCP_VERSION}"
    log_info "Both GCP '${SECRET_NAME}' (v${EXISTING_GCP_VERSION}) and GitHub 'CBT_BATCH_API_TOKEN' already exist; reusing without rotation (pass --rotate to force rotation)."
  else
    { set +x; } 2>/dev/null
    BATCH_TOKEN="$(openssl rand -hex 32)"
    trap 'unset BATCH_TOKEN' EXIT

    NEW_VERSION_NAME="$(printf '%s' "${BATCH_TOKEN}" | \
      gcloud secrets versions add "${SECRET_NAME}" \
        --project="${GCP_PROJECT_ID}" \
        --data-file=- \
        --format="value(name)")"
    SECRET_VERSION_REF="${NEW_VERSION_NAME##*/}"
    [[ -z "${SECRET_VERSION_REF}" ]] && SECRET_VERSION_REF="latest"

    log_step "2/4 Syncing CBT_BATCH_API_TOKEN to GitHub Actions Secrets (${GITHUB_REPO})"
    printf '%s' "${BATCH_TOKEN}" | gh secret set CBT_BATCH_API_TOKEN --repo "${GITHUB_REPO}"
    unset BATCH_TOKEN
  fi
fi

log_step "3/4 Binding ${SECRET_NAME}:${SECRET_VERSION_REF} onto Cloud Run (${RUN_SERVICE}) and granting scoped metadata read"
run_cmd gcloud run services update "${RUN_SERVICE}" \
  --project="${GCP_PROJECT_ID}" \
  --region="${GCP_REGION}" \
  --update-secrets="CBT_BATCH_API_TOKEN=${SECRET_NAME}:${SECRET_VERSION_REF}"

run_cmd gcloud secrets add-iam-policy-binding "${SECRET_NAME}" \
  --project="${GCP_PROJECT_ID}" \
  --member="serviceAccount:${DEPLOY_SA}" \
  --role="roles/secretmanager.viewer" \
  --quiet

if [[ "${ENABLE_SCHEDULER}" == "true" ]]; then
  log_step "Optional: Enabling Cloud Scheduler API and syncing 08:00 / 18:00 KST jobs"
  run_cmd gcloud services enable cloudscheduler.googleapis.com --project="${GCP_PROJECT_ID}"
  run_cmd gcloud projects add-iam-policy-binding "${GCP_PROJECT_ID}" \
    --member="serviceAccount:${DEPLOY_SA}" \
    --role="roles/cloudscheduler.admin" \
    --condition=None \
    --quiet
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  if [[ "${DRY_RUN}" == "true" ]]; then
    run_cmd bash "${SCRIPT_DIR}/setup-gcp-scheduler.sh"
  else
    GCP_PROJECT_ID="${GCP_PROJECT_ID}" \
    GCP_REGION="${GCP_REGION}" \
    GCP_CLOUD_RUN_SERVICE="${RUN_SERVICE}" \
    RUNTIME_SA="${RUNTIME_SA}" \
      bash "${SCRIPT_DIR}/setup-gcp-scheduler.sh"
  fi
fi

if [[ "${TRIGGER_TRIAGE}" == "true" ]]; then
  log_step "4/4 Triggering full historical CBT triage backfill via GitHub Actions"
  run_cmd gh workflow run cbt-daily-triage.yml \
    --repo "${GITHUB_REPO}" \
    -f include_all_pending=true \
    -f dry_run=false
else
  log_step "4/4 Done! Run initial historical CBT backfill whenever ready:"
  printf '   gh workflow run cbt-daily-triage.yml --repo %s -f include_all_pending=true\n' "${GITHUB_REPO}"
fi
