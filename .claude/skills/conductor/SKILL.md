---
name: conductor
description: Claude-led multi-engine conductor. Claude plans, delegates code to Codex (GPT), Gemini, or Claude sub-models in isolated git worktrees, verifies the patch, gets an author-excluded blind review, and decides what to merge. Also runs head-to-head benchmarks (same task, hidden acceptance tests, blind peer review) to compare engines. Use for "delegate this to codex/gemini", "have another model review this", "compare GPT vs Claude vs Gemini", or multi-engine waves.
---

# Conductor

Claude (this session) is the conductor: it plans, delegates, reviews, and decides. Engines do the
heavy reading and writing in throwaway worktrees, so their transcripts never enter this conversation.

This is the leaner successor of `quad-orch`. The changes come from the token-burn diagnosis:

| quad-orch problem | Conductor rule |
| --- | --- |
| 8-12 CLI calls per wave, one agent turn each | **One command per wave.** `delegate`, `bench` and `review` each do worktree, run, verify, review and cleanup internally. |
| Full `--json` output pasted into context | **Full results go to `.conductor/runs/<id>/`.** Stdout is at most about 15 lines. Open the detail file only if a line says FAIL. |
| Three waves in one conversation | **One wave or one PR per conversation.** Start a new conversation after merging. |
| Conductor also does the main build | **Conductor reads patches, not the codebase.** Delegate exploration-heavy work; read only the files a patch touches. |
| References loaded every time | **Open `references/engines.md` only when a command fails** (auth, network, flags). |

## Commands

Run from the repository root. Each one is a single Bash call.

```bash
node .claude/skills/conductor/conductor.mjs preflight --probe
```
Shows which engines are installed and answer a one-line ping. Run it once per conversation, not per wave.

```bash
node .claude/skills/conductor/conductor.mjs delegate --engine codex --task /path/task.md [--verify "npm run verify:quick"]
```
Creates a detached worktree, sends the task on stdin, collects the diff to `patch.diff`, runs the verify command,
removes the worktree. Exit 0 means the engine finished and verify passed; 3 means it did not.

```bash
node .claude/skills/conductor/conductor.mjs review --patch .conductor/runs/<id>/patch.diff --task /path/task.md --author codex
```
Blind review by every engine except the author. Each judge returns correctness, quality and tests scores (0-10).

```bash
node .claude/skills/conductor/conductor.mjs bench --spec .claude/skills/conductor/bench/dup-matcher/bench.json [--engines claude:opus,codex,gemini]
```
Same task to every engine in parallel, then: hidden acceptance tests (copied in only after the engine stops),
the engine's own tests, oxlint on changed files, `tsc --noEmit`, and blind cross-review where no judge sees its own engine.
Score: hidden 50 + own tests 10 + lint 5 + types 5 + peer review 30, minus 5 for touching files outside scope.

Engine refs are `name[:model]`: `claude:opus`, `claude:sonnet`, `claude:haiku`, `codex`, `codex:<model>`, `gemini`, `gemini:<model>`.
Without a model, Codex and Gemini use their CLI default and the run records which model actually answered.

## Wave procedure

1. **Plan (conductor).** Write the task as a self-contained spec file in the scratchpad: goal, files to touch, rules,
   and how to verify. Engines never see this conversation.
2. **Delegate.** Route by role, then run one `delegate`:
   - Large refactors, multi-file implementation: `codex` (or `claude:opus` if Codex is unavailable).
   - Wide read-only exploration, long-context summaries, Stitch/UI drafts: `gemini`.
   - Small, well-specified edits: `claude:sonnet` or `claude:haiku`.
   - Security- or architecture-critical work: do it as conductor or `claude:opus`, then `review`.
3. **Review.** Read `patch.diff` yourself. For non-trivial changes also run `review --author <engine>`.
   HIGH issues mean re-delegate once with the issues appended to the task; do not loop more than twice.
4. **Merge.** `git apply --index <patch>`, run `npm run verify:quick`, then the repository gates that apply
   (humanizer for UI copy, `upm:drift` for new routes). Commit with a conventional message.
5. **Close.** Report a 3-5 line summary. If more work remains, suggest a new conversation.

## Guardrails

- Never echo, log or commit API keys. Keys are injected by the network proxy; engines get placeholder env vars.
  Logs are redacted (`sk-`, `AIza`, bearer tokens).
- Engines run with permission bypass **only inside a disposable worktree** with the conductor skill folder removed,
  so they cannot read hidden tests or reference solutions.
- Do not relax `.oxlintrc.json` or other linter config to make a patch pass.
- Never report a quota or remaining-percentage figure you did not measure. The bench reports measured tokens and
  time only; cost is shown where the CLI reports it (Claude).

## Adding a benchmark

Create `bench/<id>/` with `task.md` (given to engines), `hidden.test.ts` (never shown), optionally `reference.ts`
(conductor-held answer used to validate the hidden tests), and `bench.json` listing `allowedFiles`, `ownTestFile`,
`hiddenTests` and `engines`. Validate the hidden tests against the reference before running engines.
