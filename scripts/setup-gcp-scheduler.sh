#!/usr/bin/env bash
# scripts/setup-gcp-scheduler.sh
# ---------------------------------------------------------------------------
# Idempotently creates or updates up to 6 GCP Cloud Scheduler jobs (4 always-on
# plus 2 flag-gated; free tier covers 3 jobs/month = $0) in Seoul
# (asia-northeast3) with exact Asia/Seoul timing:
#   1. ainventory-founder-briefing-morning  -> 08:00 KST daily
#   2. ainventory-founder-briefing-evening  -> 18:00 KST daily
#   3. ainventory-health-watchdog           -> every 15 minutes
#   4. ainventory-dev-hq-hourly-ceo-report  -> every hour
#   5. ainventory-hq-maintenance            -> every 15 minutes, only when
#      HQ_ENABLED=1 (Spatial AI HQ retention + usage sweep; the route 404s
#      while HQ is off, so the job is not created then)
#   6. ainventory-daily-weather-push        -> 07:30 KST daily, only when
#      PUSH_SCHEDULE_ENABLED is exactly 'true' (deleted otherwise)
#
# Required env vars (or pass via flags/defaults):
#   GCP_PROJECT_ID   (default: ainventory-514018)
#   GCP_REGION       (default: asia-northeast3)
#   SERVICE_URL      (auto-discovered from Cloud Run service if omitted)
#   RUNTIME_SA       (default: ainventory-api-run@ainventory-514018.iam.gserviceaccount.com)

set -euo pipefail

GCP_PROJECT_ID="${GCP_PROJECT_ID:-ainventory-514018}"
GCP_REGION="${GCP_REGION:-asia-northeast3}"
RUN_SERVICE="${GCP_CLOUD_RUN_SERVICE:-ainventory-api}"
RUNTIME_SA="${RUNTIME_SA:-ainventory-api-run@${GCP_PROJECT_ID}.iam.gserviceaccount.com}"
SERVICE_URL="${SERVICE_URL:-}"

if [[ -z "${SERVICE_URL}" ]]; then
  SERVICE_URL="$(gcloud run services describe "${RUN_SERVICE}" \
    --project="${GCP_PROJECT_ID}" \
    --region="${GCP_REGION}" \
    --format='value(status.url)')"
fi

SERVICE_URL="${SERVICE_URL%/}"
if [[ -z "${SERVICE_URL}" ]]; then
  echo "ERROR: Unable to resolve Cloud Run SERVICE_URL." >&2
  exit 1
fi

upsert_http_job() {
  local job_name="$1"
  local schedule="$2"
  local path="$3"
  local body="$4"
  local description="$5"
  local attempt_deadline="${6:-60s}"
  local target_uri="${SERVICE_URL}${path}"

  if gcloud scheduler jobs describe "${job_name}" \
    --project="${GCP_PROJECT_ID}" \
    --location="${GCP_REGION}" >/dev/null 2>&1; then
    echo "[scheduler] Updating ${job_name} (${schedule} Asia/Seoul -> ${target_uri})"
    gcloud scheduler jobs update http "${job_name}" \
      --project="${GCP_PROJECT_ID}" \
      --location="${GCP_REGION}" \
      --schedule="${schedule}" \
      --time-zone="Asia/Seoul" \
      --uri="${target_uri}" \
      --http-method="POST" \
      --update-headers="Content-Type=application/json" \
      --message-body="${body}" \
      --oidc-service-account-email="${RUNTIME_SA}" \
      --oidc-token-audience="${SERVICE_URL}" \
      --attempt-deadline="${attempt_deadline}" \
      --max-retry-attempts=2 \
      --description="${description}" \
      --quiet
  else
    echo "[scheduler] Creating ${job_name} (${schedule} Asia/Seoul -> ${target_uri})"
    gcloud scheduler jobs create http "${job_name}" \
      --project="${GCP_PROJECT_ID}" \
      --location="${GCP_REGION}" \
      --schedule="${schedule}" \
      --time-zone="Asia/Seoul" \
      --uri="${target_uri}" \
      --http-method="POST" \
      --headers="Content-Type=application/json" \
      --message-body="${body}" \
      --oidc-service-account-email="${RUNTIME_SA}" \
      --oidc-token-audience="${SERVICE_URL}" \
      --attempt-deadline="${attempt_deadline}" \
      --max-retry-attempts=2 \
      --description="${description}" \
      --quiet
  fi
}

upsert_http_job \
  "ainventory-founder-briefing-morning" \
  "0 8 * * *" \
  "/api/ops/founder-briefing" \
  '{"slot":"morning"}' \
  "iNVTRY Founder Morning Executive Briefing (08:00 KST exact)"

upsert_http_job \
  "ainventory-founder-briefing-evening" \
  "0 18 * * *" \
  "/api/ops/founder-briefing" \
  '{"slot":"evening"}' \
  "iNVTRY Founder Evening Executive Briefing (18:00 KST exact)"

upsert_http_job \
  "ainventory-health-watchdog" \
  "*/15 * * * *" \
  "/api/ops/health-watchdog" \
  '{}' \
  "iNVTRY Live Production Health Watchdog (15-min interval)"

upsert_http_job \
  "ainventory-dev-hq-hourly-ceo-report" \
  "0 * * * *" \
  "/api/ops/dev-hq-hourly-report" \
  '{}' \
  "iNVTRY Hourly [CEO 직보] Progress Report (every hour on the hour KST, idempotent)"

JOB_COUNT=4
if [[ "${HQ_ENABLED:-}" == "1" ]]; then
  upsert_http_job \
    "ainventory-hq-maintenance" \
    "*/15 * * * *" \
    "/api/hq/v1/internal/maintenance" \
    '{}' \
    "Spatial AI HQ maintenance: retention purge + usage sweep (15-min interval)"
  JOB_COUNT=5
else
  if gcloud scheduler jobs describe "ainventory-hq-maintenance" \
    --project="${GCP_PROJECT_ID}" --location="${GCP_REGION}" >/dev/null 2>&1; then
    echo "[scheduler] HQ_ENABLED is not 1; deleting ainventory-hq-maintenance."
    gcloud scheduler jobs delete "ainventory-hq-maintenance" \
      --project="${GCP_PROJECT_ID}" --location="${GCP_REGION}" --quiet
  else
    echo "[scheduler] HQ_ENABLED is not 1; skipping ainventory-hq-maintenance."
  fi
fi

if [[ "${PUSH_SCHEDULE_ENABLED:-}" == "true" ]]; then
  upsert_http_job \
    "ainventory-daily-weather-push" \
    "30 7 * * *" \
    "/api/ops/daily-reminders" \
    '{"kind":"daily_weather"}' \
    "iNVTRY Daily Weather Outfit Push (07:30 KST exact)" \
    "120s"
  JOB_COUNT=$((JOB_COUNT + 1))
else
  if gcloud scheduler jobs describe "ainventory-daily-weather-push" \
    --project="${GCP_PROJECT_ID}" --location="${GCP_REGION}" >/dev/null 2>&1; then
    echo "[scheduler] PUSH_SCHEDULE_ENABLED is not 'true'; deleting ainventory-daily-weather-push."
    gcloud scheduler jobs delete "ainventory-daily-weather-push" \
      --project="${GCP_PROJECT_ID}" --location="${GCP_REGION}" --quiet
  else
    echo "[scheduler] PUSH_SCHEDULE_ENABLED is not 'true'; skipping ainventory-daily-weather-push."
  fi
fi

echo "[scheduler] All ${JOB_COUNT} Cloud Scheduler jobs verified in ${GCP_PROJECT_ID}/${GCP_REGION}."
