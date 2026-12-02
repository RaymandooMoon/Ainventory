---
trigger: model_decision
description: "Executable User Process Map (UPM) SSOT drift pre-check, process-map-curator Maker update, and pr-test-analyzer QC gate"
---
# Executable User Process Map (UPM) Governance & Maker-Checker Gate

## Purpose
Keep [`src/contracts/userProcessMap.ts`](../../../src/contracts/userProcessMap.ts) as the live Single Source of Truth (SSOT) for every user-facing capability across iNVTRY — serving simultaneously as the whole-service diagram (`docs/USER_PROCESS_MAP.md`, `docs/user-process-map.html`) and the Entry/Exit boundary contract implanted into Playwright E2E, API, and Unit tests.

## 2-Tier Optimized Trigger Rule
1. **Zero-Cost Pre-Check (`0.2s`)**: Before committing or pushing feature changes, run `npm run upm:drift` (automatically integrated into `npm run verify:staged`).
2. **Skip When Unchanged**: For pure CSS polish, copy tweaks, or internal refactors with zero new process signals, **do NOT invoke any subagent** (0 extra tokens).
3. **Maker (`process-map-curator`)**: When `UPM_UPDATE_REQUIRED` triggers (new View/Modal/Sheet/Wizard/Overlay, new route/tab, new API endpoint, new RBAC permission, or new telemetry event), invoke `.agent/agents/process-map-curator.md` to update `src/contracts/userProcessMap.ts`, implant `UPM-ID` test anchors, and run `npm run upm:sync && npm run upm:check`.
4. **Checker (Existing QC — `pr-test-analyzer`)**: Whenever `process-map-curator` updates the process map, have `.agent/agents/pr-test-analyzer.md` (Section 5: UPM QC Audit) independently verify Entry/Exit accuracy and real behavioral test assertions (`UPM QC VERDICT: PASS`). For multi-feature Waves, include `npm run upm:check` evidence in `.agent/agents/agent-evaluator.md`.

## Fast Incremental E2E Execution
To test only the user journeys impacted by the current diff:
```bash
GREP_PATTERN="$(npm run -s upm:affected)"
[ -n "$GREP_PATTERN" ] && npx playwright test --grep "$GREP_PATTERN"
```
