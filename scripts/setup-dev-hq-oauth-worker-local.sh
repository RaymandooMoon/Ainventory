#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# scripts/setup-dev-hq-oauth-worker-local.sh
# Sets up the /dev Subscription-OAuth AI Worker on a personal Mac or Linux PC
# ($0 extra API cost — reuses local OpenCode Ultra, Claude Pro, Codex Business OAuth).
# ---------------------------------------------------------------------------
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_DIR="${HOME}/.config"
ENV_FILE="${ENV_DIR}/ainvtry-worker.env"
BASE_URL="${DEV_HQ_BASE_URL:-https://ainvtry.com}"
INSTALL_SERVICE="false"

for arg in "$@"; do
  case "$arg" in
    --install-service) INSTALL_SERVICE="true" ;;
    --base-url=*) BASE_URL="${arg#*=}" ;;
  esac
done

echo "=== iNVTRY /dev Subscription-OAuth Worker (Local Mac/PC Setup) ==="
echo "Repo: ${REPO_ROOT}"
echo "Base URL: ${BASE_URL}"

# 1. Verify official subscription CLIs
missing=()
for bin in node git gh opencode claude codex; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    missing+=("$bin")
  fi
done
if [ "${#missing[@]}" -gt 0 ]; then
  echo "WARNING: Missing CLI(s): ${missing[*]}"
  echo "Install missing CLIs before running the worker:"
  echo "  npm i -g @anthropic-ai/claude-code @openai/codex @opencode/cli"
fi

echo ""
echo "=== Checking local subscription OAuth status (tokens never leave this machine) ==="
opencode auth list 2>/dev/null || echo "opencode: not logged in (run: opencode auth login)"
claude auth status 2>/dev/null | grep -E '"loggedIn"|"subscriptionType"' || echo "claude: not logged in (run: claude auth login --claudeai)"
codex login status 2>/dev/null || echo "codex: not logged in (run: codex login --device-auth)"
gh auth status 2>/dev/null | head -3 || echo "gh: not logged in (run: gh auth login)"

# 2. Create or verify secure 0600 worker env file (dedicated DEV_HQ_WORKER_TOKEN only)
mkdir -p "${ENV_DIR}"
if [ ! -f "${ENV_FILE}" ]; then
  GENERATED_TOKEN="$(node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))")"
  umask 077
  cat <<EOF > "${ENV_FILE}"
# Dedicated /dev Subscription-OAuth Worker token (NEVER commit or share with OFFICE_PLATFORM_API_KEY)
DEV_HQ_BASE_URL=${BASE_URL}
DEV_HQ_TENANT_ID=invtry-hq
DEV_HQ_WORKER_TOKEN=${GENERATED_TOKEN}
DEV_HQ_WORKER_LABEL=$(hostname -s) (Local OAuth)
EOF
  chmod 600 "${ENV_FILE}"
  echo ""
  echo "Created ${ENV_FILE} (chmod 600) with a new 64-char DEV_HQ_WORKER_TOKEN."
  echo "Next: register the SAME token value in GCP Secret Manager as AINVENTORY_DEV_HQ_WORKER_TOKEN"
  echo "      (never paste tokens in chat or git):"
  echo "  grep '^DEV_HQ_WORKER_TOKEN=' \"${ENV_FILE}\" | cut -d= -f2 | tr -d '\\n' | \\"
  echo "    gcloud secrets versions add AINVENTORY_DEV_HQ_WORKER_TOKEN --project=ainventory-514018 --data-file=-"
else
  chmod 600 "${ENV_FILE}"
  echo ""
  echo "Using existing ${ENV_FILE} (chmod 600 preserved)."
fi

# 3. Optional background service installation (macOS launchd or Linux systemd --user)
if [ "${INSTALL_SERVICE}" = "true" ]; then
  NODE_BIN="$(command -v node)"
  SERVICE_PATH="${HOME}/.local/bin:$(dirname "${NODE_BIN}"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
  if [ "$(uname -s)" = "Darwin" ]; then
    PLIST="${HOME}/Library/LaunchAgents/com.ainventory.dev-hq-oauth-worker.plist"
    mkdir -p "${HOME}/Library/LaunchAgents" "${HOME}/Library/Logs"
    cat <<EOF > "${PLIST}"
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.ainventory.dev-hq-oauth-worker</string>
  <key>ProgramArguments</key>
  <array>
    <string>${NODE_BIN}</string>
    <string>${REPO_ROOT}/scripts/dev-hq-exec-worker.mjs</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>${SERVICE_PATH}</string>
  </dict>
  <key>WorkingDirectory</key><string>${REPO_ROOT}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${HOME}/Library/Logs/ainvtry-oauth-worker.log</string>
  <key>StandardErrorPath</key><string>${HOME}/Library/Logs/ainvtry-oauth-worker.err.log</string>
</dict>
</plist>
EOF
    launchctl unload "${PLIST}" 2>/dev/null || true
    launchctl load -w "${PLIST}"
    echo "Installed & started macOS launchd service: ${PLIST}"
  else
    UNIT_DIR="${HOME}/.config/systemd/user"
    UNIT_FILE="${UNIT_DIR}/ainvtry-oauth-worker.service"
    mkdir -p "${UNIT_DIR}"
    cat <<EOF > "${UNIT_FILE}"
[Unit]
Description=iNVTRY /dev Subscription-OAuth AI Worker
After=network-online.target

[Service]
Type=simple
WorkingDirectory=${REPO_ROOT}
Environment="PATH=${SERVICE_PATH}"
ExecStart=${NODE_BIN} ${REPO_ROOT}/scripts/dev-hq-exec-worker.mjs
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
EOF
    systemctl --user daemon-reload
    systemctl --user enable --now ainvtry-oauth-worker.service
    echo "Installed & started Linux systemd user service: ${UNIT_FILE}"
  fi
else
  echo ""
  echo "Run interactively now:"
  echo "  npm run dev-hq:worker"
  echo "Or install as an auto-start background daemon:"
  echo "  bash scripts/setup-dev-hq-oauth-worker-local.sh --install-service"
fi
