# MeanFlow Phase 1 Offline PoC Runbook (NVIDIA FastGen Distillation)

> **Scope**: External CUDA GPU (A100/H100) distillation & evaluation runbook for Track A (`meanflow-preview`, 2–4 NFE) and Track B (`RETA-MeanFlow` 360° interpolation). This runbook complements the software adapters already shipped in Ainventory (`server/meanflowPreviewAdapter.js`, `server/meanflowTurnaroundAdapter.js`, `server/vtonTelemetryService.js`, `scripts/benchmark-vton-providers.mjs`).

## 1. Prerequisites & Commercial License Gate (Mandatory)
- **GPU Compute**: 1×–4× NVIDIA A100 80GB or H100 80GB (not available in CPU-only CI/dev VMs).
- **Commercial License Gate**:
  - Teacher Flow-Matching VTON checkpoint MUST use **Apache-2.0** or **MIT** license (strictly reject `CC-BY-NC` / research-only weights).
  - Training/evaluation garment datasets MUST be commercially cleared or Ainventory synthetic/consented lookbook pairs.
- **Phase 0 Gate Check**: Query `GET /api/vton/metrics?windowDays=30` and confirm `phase1Ready: true` (`exploreToFinalizeRatio >= 3.0`, `projectedMonthlyPreviewCalls >= 30000`) before provisioning recurring GPU spend.

## 2. FastGen AYF / MeanFlow 2–4 NFE Distillation Spec
1. Export 50-garment Ainventory validation set (matching `buildSynthetic50GarmentWardrobe()` categories: `top`, `top_mid`, `bottom`, `outer`, `onepiece`).
2. Run NVIDIA FastGen MeanFlow / iMF distillation from the Apache-2.0/MIT Flow-Matching VTON teacher:
   - Target NFE schedule: `NFE ∈ {2, 4}` (default `4` for production fidelity, `2` for ultra-low-latency A/B).
   - Resolution: `512 × 768` front-view (`0°`) transparent RGBA or neutral studio matte (`#94A3B8`).
   - Safety integration: enable VESFlow velocity-field editorial modesty guidance when `safetyPolicy.vesflowGuidance.enabled === true`.

## 3. Serverless GPU Inference Contract (`POST /predict`)
Deploy the distilled checkpoint on a scale-to-zero Serverless GPU host (Modal / RunPod Serverless / Vertex AI Endpoint) exposing HTTPS `POST /predict`:
- **Request JSON**: `{ slots, profile, styleMode, nfe, safetyPolicy }`
- **Response JSON**: `{ imageUrl: "data:image/webp;base64,...", nfe: 4, model: "meanflow-fastgen-4nfe" }`
- **SLA**: Warm p95 `< 1000ms` (cold starts > `1500ms` are automatically aborted by `server/meanflowPreviewAdapter.js` and seamlessly fall back to `gemini-fast-preview` / `flatlay-lookbook`).

## 4. Phase 1 → Phase 2 Go/No-Go Verification
Run the bundled 50-garment benchmark harness against the deployed staging endpoint:
```bash
node scripts/benchmark-vton-providers.mjs --mode=live --endpoint=https://<staging-gpu-host>/predict --nfe=4
```
Promote to Phase 2 canary ONLY when `summary.phase2Ready === true`:
- `p95Ms < 1000`
- `categoryColorMatchRate >= 0.85`
- `errorRate < 0.01`

## 5. Phase 2 Canary Rollout Environment Variables
Register secrets per `docs/PRODUCTION_SECRETS_CHECKLIST.json` (never commit real keys):
- `MEANFLOW_PREVIEW_ENABLED=1`
- `MEANFLOW_PREVIEW_URL=https://<prod-gpu-host>/predict`
- `MEANFLOW_PREVIEW_API_KEY=<secret>`
- `MEANFLOW_PREVIEW_TIMEOUT_MS=1500`
- `MEANFLOW_PREVIEW_NFE=4`
- `MEANFLOW_PREVIEW_CANARY_PCT=10` (ramp `10 -> 25 -> 50 -> 100` while monitoring `GET /api/vton/metrics`).
