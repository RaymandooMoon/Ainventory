---
description: Detect new user-facing processes, update src/contracts/userProcessMap.ts via process-map-curator, verify via existing QC pr-test-analyzer, and regenerate Mermaid/HTML diagrams.
---

# /upm-sync — Executable User Process Map Update & QC Gate

1. Run `npm run upm:drift` to check whether the current diff introduces any new user-facing UI surfaces, routes, API endpoints, permissions, or telemetry events.
2. If `UPM_UPDATE_REQUIRED` is reported (or a journey's entry/exit changed):
   - Follow `.agent/agents/process-map-curator.md` to update `src/contracts/userProcessMap.ts` and implant `UPM-ID` anchors in affected tests.
   - Run `npm run upm:sync && npm run upm:check`.
3. Hand off to existing QC `.agent/agents/pr-test-analyzer.md` (Section 5: UPM QC Audit) for read-only verification (`UPM QC VERDICT: PASS`).
4. Optionally run affected Playwright tests only: `npx playwright test --grep "$(npm run -s upm:affected)"`.
