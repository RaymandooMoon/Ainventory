---
description: Remove AI-writing tells (translationese, buzzwords, cookie-cutter cadence, cross-doc drift) from homepage, IR deck, and docs using the canonical humanizer skill.
argument-hint: "[target files or topic, e.g. homepage & IR deck]"
---

# Humanizer Workflow

**Input**: $ARGUMENTS

## Execution Steps

1. Read the canonical skill instructions at `.agent/skills/humanizer/SKILL.md` (symlinked at `.agents/skills/humanizer/SKILL.md`) and the mandatory UI gate rule at `.agent/rules/web/humanizer-ui-gate.md`.
2. Identify the target copy surfaces from `$ARGUMENTS` (covering App UI `src/App.jsx` + `src/components/**` + `src/utils/i18n.ts`, Stitch designs `.stitch/**`, homepage `site/index.html` + `src/data/content.ts` + `src/site/hud/`, and IR deck `docs/ir-deck/index.html` + `docs/ir-deck/ir-deck-i18n.js`).
3. Respect all **Ainventory Project Guardrails** in `.agent/skills/humanizer/SKILL.md`:
   - Never overwrite founder-authored Hero/Cover copy (`"어서 오세요, 당신의 인벤토리에"`, `"The CyberTrunk"`, etc.) unless explicitly requested.
   - Maintain `Three.js 3D` pairing, spaced Korean middots (` · `) in `src/data/content.ts`, no `"누끼"`, no confidential pricing/vendor leakage in public copy, and 100% KO/EN i18n parity in `src/utils/i18n.ts` and `docs/ir-deck/ir-deck-i18n.js`.
4. **Mode Selection**:
   - **UI Modification Gate** (`.agent/rules/web/humanizer-ui-gate.md`): Directly proofread newly authored or modified UI copy from the current task before uploading (Stitch, Git, PR, deploy) or sharing previews/screenshots/summaries with the user; still ask for approval before altering untouched existing copy or protected founder copy.
   - **Standalone Audit (Default — Approval First)**: Present a structured Before/After proposal grouped by priority (inconsistencies → app/homepage UI → IR deck → optional docs) and wait for user approval unless the user explicitly asks to apply edits immediately.
5. **Verify Before Share/Upload**: Run `npm run ir:sync` and `npm run ir:sync:check` if IR deck files changed, and verify `npm run verify:quick` (`tests/unit/siteContent.test.ts` and `tests/unit/syncIrDeck.test.ts`).
