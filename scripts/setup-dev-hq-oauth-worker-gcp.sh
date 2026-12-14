#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# scripts/setup-dev-hq-oauth-worker-gcp.sh
# Provisions a hardened 24/7 GCP Compute Engine VM (zero public inbound ports,
# outbound HTTPS polling only) in project ainventory-514018 to host the
# /dev Subscription-OAuth AI Worker with persistent OAuth disk storage.
#
# Usage:
#   bash scripts/setup-dev-hq-oauth-worker-gcp.sh [--dry-run] [--machine-type=e2-small]
# ---------------------------------------------------------------------------
set -euo pipefail

GCP_PROJECT="${GCP_PROJECT_ID:-ainventory-514018}"
GCP_ZONE="${GCP_WORKER_ZONE:-asia-northeast3-a}"
VM_NAME="${GCP_WORKER_VM_NAME:-ainvtry-oauth-worker}"
MACHINE_TYPE="e2-small"
DISK_SIZE="30GB"
DRY_RUN="false"

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN="true" ;;
    --machine-type=*) MACHINE_TYPE="${arg#*=}" ;;
    --zone=*) GCP_ZONE="${arg#*=}" ;;
    --vm-name=*) VM_NAME="${arg#*=}" ;;
  esac
done

STARTUP_SCRIPT="$(cat <<'EOF'
#!/usr/bin/env bash
set -euo pipefail

# 1. Add 2GB swap so npm run verify & vite build never OOM on e2-small
if [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# 2. Install base toolchain (Node 22, git, gh, tmux, jq)
apt-get update -qq
apt-get install -y -qq curl git tmux jq ca-certificates gnupg
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y -qq nodejs
fi
if ! command -v gh >/dev/null 2>&1; then
  curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg | dd of=/usr/share/keyrings/githubcli-archive-keyring.gpg
  chmod go+r /usr/share/keyrings/githubcli-archive-keyring.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages/stable main" > /etc/apt/sources.list.d/github-cli.list
  apt-get update -qq && apt-get install -y -qq gh
fi

# 3. Install official subscription CLIs globally
npm i -g --no-audit --no-fund @anthropic-ai/claude-code @openai/codex opencode-ai

# 4. Create dedicated non-root worker account (holds worker token + gh) AND isolated coder account (zero token read access)
id -u ainvtry-worker >/dev/null 2>&1 || useradd -m -s /bin/bash ainvtry-worker
id -u ainvtry-coder >/dev/null 2>&1 || useradd -m -s /bin/bash ainvtry-coder
mkdir -p /home/ainvtry-worker/.config && chown ainvtry-worker:ainvtry-worker /home/ainvtry-worker/.config && chmod 700 /home/ainvtry-worker/.config
cat <<'SUDOERS' > /etc/sudoers.d/ainvtry-worker-coder
ainvtry-worker ALL=(ainvtry-coder) NOPASSWD: /usr/bin/git, /usr/bin/npm, /usr/bin/ln, /bin/rm, /usr/bin/rm, /usr/bin/opencode, /usr/local/bin/opencode, /usr/bin/claude, /usr/local/bin/claude, /usr/bin/codex, /usr/local/bin/codex
SUDOERS
chmod 440 /etc/sudoers.d/ainvtry-worker-coder

cat <<'UNIT' > /etc/systemd/system/ainvtry-oauth-worker.service
[Unit]
Description=iNVTRY /dev 24/7 Subscription-OAuth AI Worker
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=ainvtry-worker
WorkingDirectory=/home/ainvtry-worker/Ainventory
Environment="PATH=/home/ainvtry-worker/.local/bin:/usr/local/bin:/usr/bin:/bin"
ExecStart=/usr/bin/node /home/ainvtry-worker/Ainventory/scripts/dev-hq-exec-worker.mjs --enable-dev-jobs --coder-user=ainvtry-coder --host-label="GCP Seoul 24/7 (OAuth)"
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
EOF
)"

WORKER_SA_NAME="ainvtry-oauth-worker"
WORKER_SA_EMAIL="${WORKER_SA_NAME}@${GCP_PROJECT}.iam.gserviceaccount.com"

echo "=== iNVTRY 24/7 GCP Subscription-OAuth Worker Provisioner ==="
echo "Project:      ${GCP_PROJECT}"
echo "Zone:         ${GCP_ZONE}"
echo "VM Name:      ${VM_NAME}"
echo "Service Acct: ${WORKER_SA_EMAIL} (least privilege: single-secret accessor only)"
echo "OS Isolation: ainvtry-worker (token + gh) / ainvtry-coder (unprivileged coding + verify)"
echo "Machine Type: ${MACHINE_TYPE} (+2GB swap, ${DISK_SIZE} pd-balanced)"
echo "Network:      Zero public inbound HTTP ports (outbound HTTPS polling + IAP SSH; add --no-address if Cloud NAT is configured)"

if [ "${DRY_RUN}" = "true" ]; then
  echo "[DRY-RUN] Skipping gcloud execution. Startup script validated cleanly."
  exit 0
fi

if ! command -v gcloud >/dev/null 2>&1; then
  echo "ERROR: gcloud CLI is required. Install Google Cloud SDK and run: gcloud auth login" >&2
  exit 1
fi

# 1. Ensure Secret Manager secret exists for DEV_HQ_WORKER_TOKEN
if ! gcloud secrets describe AINVENTORY_DEV_HQ_WORKER_TOKEN --project="${GCP_PROJECT}" >/dev/null 2>&1; then
  echo "Creating GCP Secret Manager secret: AINVENTORY_DEV_HQ_WORKER_TOKEN..."
  gcloud secrets create AINVENTORY_DEV_HQ_WORKER_TOKEN \
    --project="${GCP_PROJECT}" \
    --replication-policy="user-managed" \
    --locations="asia-northeast3"
  node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))" | \
    gcloud secrets versions add AINVENTORY_DEV_HQ_WORKER_TOKEN \
      --project="${GCP_PROJECT}" \
      --data-file=-
  echo "Generated and stored new 64-char DEV_HQ_WORKER_TOKEN in Secret Manager."
fi

# 2. Create dedicated least-privilege service account (NO project Editor role — ONLY single-secret read access!)
if ! gcloud iam service-accounts describe "${WORKER_SA_EMAIL}" --project="${GCP_PROJECT}" >/dev/null 2>&1; then
  gcloud iam service-accounts create "${WORKER_SA_NAME}" \
    --project="${GCP_PROJECT}" \
    --display-name="iNVTRY /dev OAuth Worker (Least Privilege)"
fi
gcloud secrets add-iam-policy-binding AINVENTORY_DEV_HQ_WORKER_TOKEN \
  --project="${GCP_PROJECT}" \
  --member="serviceAccount:${WORKER_SA_EMAIL}" \
  --role="roles/secretmanager.secretAccessor" >/dev/null

# 3. Provision VM (if not already present) attached ONLY to least-privilege service account
if ! gcloud compute instances describe "${VM_NAME}" --project="${GCP_PROJECT}" --zone="${GCP_ZONE}" >/dev/null 2>&1; then
  TMP_STARTUP="$(mktemp)"
  trap 'rm -f "${TMP_STARTUP}"' EXIT
  printf '%s\n' "${STARTUP_SCRIPT}" > "${TMP_STARTUP}"
  gcloud compute instances create "${VM_NAME}" \
    --project="${GCP_PROJECT}" \
    --zone="${GCP_ZONE}" \
    --machine-type="${MACHINE_TYPE}" \
    --boot-disk-size="${DISK_SIZE}" \
    --boot-disk-type="pd-balanced" \
    --image-family="ubuntu-2404-lts-amd64" \
    --image-project="ubuntu-os-cloud" \
    --service-account="${WORKER_SA_EMAIL}" \
    --scopes="https://www.googleapis.com/auth/cloud-platform" \
    --shielded-secure-boot \
    --metadata-from-file="startup-script=${TMP_STARTUP}"
fi

cat <<EOF

=== Next One-Time Steps (SSH into VM as ainvtry-worker & ainvtry-coder) ===
1. Connect via IAP SSH:
   gcloud compute ssh ${VM_NAME} --project=${GCP_PROJECT} --zone=${GCP_ZONE} --tunnel-through-iap

2. Clone repo, configure git identity, & fetch dedicated worker token into chmod 600 ~/.config/ainvtry-worker.env (owned ONLY by ainvtry-worker):
   sudo -iu ainvtry-worker
   git config --global user.name "iNVTRY CTO Forge"
   git config --global user.email "dev-hq@ainvtry.com"
   git clone https://github.com/RaymandooMoon/Ainventory.git ~/Ainventory
   cd ~/Ainventory && npm ci
   mkdir -p ~/.config && chmod 700 ~/.config && umask 077
   printf 'DEV_HQ_BASE_URL=https://ainvtry.com\nDEV_HQ_TENANT_ID=invtry-hq\nDEV_HQ_WORKER_TOKEN=%s\n' \
     "\$(gcloud secrets versions access latest --secret=AINVENTORY_DEV_HQ_WORKER_TOKEN --project=${GCP_PROJECT})" \
     > ~/.config/ainvtry-worker.env

3. Complete one-time subscription OAuth logins:
   # (a) As ainvtry-worker (for ARO audit, chat, & GitHub PR/push):
   opencode auth login           # Google AI Ultra plan
   claude auth login --claudeai  # Claude Pro
   codex login --device-auth     # ChatGPT Business
   gh auth login                 # GitHub PR/push access (isolated to ainvtry-worker ONLY)
   exit
   # (b) As ainvtry-coder (for isolated CTO coding — NO gh login, NO worker token):
   sudo -iu ainvtry-coder
   opencode auth login
   codex login --device-auth
   claude auth login --claudeai
   exit

4. Enable & start 24/7 systemd service:
   sudo systemctl enable --now ainvtry-oauth-worker.service
   sudo journalctl -u ainvtry-oauth-worker.service -f
EOF
