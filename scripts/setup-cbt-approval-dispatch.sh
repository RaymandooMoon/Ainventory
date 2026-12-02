#!/usr/bin/env bash
# ==============================================================================
# scripts/setup-cbt-approval-dispatch.sh
#
# Idempotently stores a scoped GitHub Fine-Grained PAT into GCP Secret Manager
# (`AINVENTORY_GITHUB_ACTIONS_DISPATCH_TOKEN`), binds it onto Cloud Run
# (`ainventory-api`), and grants metadata-only `roles/secretmanager.viewer` to
# the deploy SA so subsequent deploys automatically preserve it.
#
# Required GitHub PAT permissions (RaymandooMoon/Ainventory only):
#   - Actions: Read and write
#   - Issues:  Read and write
#   - Contents: Read
# ==============================================================================

set -euo pipefail

DRY_RUN=false
GCP_PROJECT_ID="${GCP_PROJECT_ID:-ainventory-514018}"
GCP_REGION="${GCP_REGION:-asia-northeast3}"
RUN_SERVICE="${GCP_CLOUD_RUN_SERVICE:-ainventory-api}"
SECRET_NAME="AINVENTORY_GITHUB_ACTIONS_DISPATCH_TOKEN"

usage() {
  cat <<'EOF'
Usage: ./scripts/setup-cbt-approval-dispatch.sh [OPTIONS]

Prompts securely (no echo) for a scoped GitHub PAT (or reads GITHUB_DISPATCH_PAT
from stdin/env without printing it), stores it in GCP Secret Manager, and mounts
GITHUB_ACTIONS_DISPATCH_TOKEN on Cloud Run so 1-click CBT approval triggers
`.github/workflows/cbt-approved-dev-deploy.yml` automatically.

Options:
  -p, --project <PROJECT_ID>  GCP Project ID (default: ainventory-514018)
  -l, --region <REGION>       GCP Region (default: asia-northeast3)
  -s, --service <NAME>        Cloud Run service (default: ainventory-api)
  -n, --dry-run               Preview commands without mutating GCP
  -h, --help                  Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -p|--project) GCP_PROJECT_ID="${2:?Missing value for $1}"; shift 2 ;;
    -l|--region)  GCP_REGION="${2:?Missing value for $1}"; shift 2 ;;
    -s|--service) RUN_SERVICE="${2:?Missing value for $1}"; shift 2 ;;
    -n|--dry-run) DRY_RUN=true; shift ;;
    -h|--help)    usage; exit 0 ;;
    *)            printf '[ERROR] Unknown option: %s\n' "$1" >&2; usage >&2; exit 1 ;;
  esac
done

DEPLOY_SA="${GCP_CLOUD_RUN_DEPLOY_SA:-github-cloudrun-cd@${GCP_PROJECT_ID}.iam.gserviceaccount.com}"

run_cmd() {
  if [[ "${DRY_RUN}" == "true" ]]; then
    printf '[DRY-RUN]'
    printf ' %q' "$@"
    printf '\n'
  else
    "$@"
  fi
}

if [[ "${DRY_RUN}" != "true" ]]; then
  if ! command -v gcloud >/dev/null 2>&1; then
    printf '[ERROR] gcloud CLI is required.\n' >&2
    exit 1
  fi
  if [[ -z "${GITHUB_DISPATCH_PAT:-}" ]]; then
    printf 'Paste scoped GitHub Fine-Grained PAT (input hidden): ' >&2
    read -r -s GITHUB_DISPATCH_PAT
    printf '\n' >&2
  fi
  if [[ -z "${GITHUB_DISPATCH_PAT}" ]]; then
    printf '[ERROR] Empty token provided.\n' >&2
    exit 1
  fi
  trap 'unset GITHUB_DISPATCH_PAT' EXIT

  if ! gcloud secrets describe "${SECRET_NAME}" --project="${GCP_PROJECT_ID}" >/dev/null 2>&1; then
    gcloud secrets create "${SECRET_NAME}" \
      --project="${GCP_PROJECT_ID}" \
      --replication-policy=user-managed \
      --locations="${GCP_REGION}"
  fi
  printf '%s' "${GITHUB_DISPATCH_PAT}" | \
    gcloud secrets versions add "${SECRET_NAME}" \
      --project="${GCP_PROJECT_ID}" \
      --data-file=- >/dev/null
  unset GITHUB_DISPATCH_PAT
else
  run_cmd gcloud secrets create "${SECRET_NAME}" \
    --project="${GCP_PROJECT_ID}" \
    --replication-policy=user-managed \
    --locations="${GCP_REGION}"
  printf '[DRY-RUN] printf <GITHUB_DISPATCH_PAT> | gcloud secrets versions add %q --project=%q --data-file=-\n' \
    "${SECRET_NAME}" "${GCP_PROJECT_ID}"
fi

run_cmd gcloud run services update "${RUN_SERVICE}" \
  --project="${GCP_PROJECT_ID}" \
  --region="${GCP_REGION}" \
  --update-secrets="GITHUB_ACTIONS_DISPATCH_TOKEN=${SECRET_NAME}:latest"

run_cmd gcloud secrets add-iam-policy-binding "${SECRET_NAME}" \
  --project="${GCP_PROJECT_ID}" \
  --member="serviceAccount:${DEPLOY_SA}" \
  --role="roles/secretmanager.viewer" \
  --quiet

printf '[INFO] Done! 1-click CBT approval emails will now trigger Antigravity dev & deploy automatically.\n'
