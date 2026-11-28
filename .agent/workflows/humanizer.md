---
description: Remove AI-writing tells (translationese, buzzwords, cookie-cutter cadence, cross-doc drift) from homepage, IR deck, and docs using the canonical humanizer skill.
argument-hint: "[target files or topic, e.g. homepage & IR deck]"
---

# Humanizer Workflow

**Input**: $ARGUMENTS

## Execution Steps

1. Read the canonical skill instructions at `.agent/skills/humanizer/SKILL.md` (symlinked at `.agents/skills/humanizer/SKILL.md`).
2. Identify the target copy surfaces from `$ARGUMENTS` (defaulting to homepage `site/index.html` + `src/data/content.ts` + `src/site/hud/` and IR deck `docs/ir-deck/index.html` + `docs/ir-deck/ir-deck-i18n.js` when unspecified).
3. Respect all **Ainventory Project Guardrails** in `.agent/skills/humanizer/SKILL.md`:
   - Never overwrite founder-authored Hero/Cover copy (`"어서 오세요, 당신의 인벤토리에"`, `"The CyberTrunk"`, etc.) unless explicitly requested.
   - Maintain `Three.js 3D` pairing, spaced Korean middots (` · `) in `src/data/content.ts`, no `"누끼"`, no confidential pricing/vendor leakage in public copy, and 100% KO/EN i18n parity in `docs/ir-deck/ir-deck-i18n.js`.
4. **Pass 1 (Default — Approval First)**: Present a structured Before/After proposal grouped by priority (inconsistencies → homepage → IR deck → optional docs) and wait for user approval unless the user explicitly asks to apply edits immediately.
5. **Pass 2 (After Approval)**: Apply approved edits, run `npm run ir:sync` and `npm run ir:sync:check` if IR deck files changed, and verify `tests/unit/siteContent.test.ts` and `tests/unit/syncIrDeck.test.ts`.
