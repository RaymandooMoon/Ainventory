---
trigger: model_decision
description: "Agent orchestration guidelines, parallel execution, and proactive delegation triggers"
---
# Agent Orchestration

## Available Agents

Project agents live in `.agent/agents/` and are invoked by bare name (`<name>`) via `invoke_subagent`.

| Agent | Purpose | When It Helps |
|-------|---------|---------------|
| planner | Implementation planning | Multi-file features or risky refactors |
| architect | System design | Cross-layer architectural decisions |
| tdd-guide | Test-driven development | Non-trivial features or bug fixes |
| code-reviewer | Code review | Final pass on large changes |
| security-reviewer | Security analysis | Auth, input, secrets, or API changes |
| build-error-resolver | Fix build errors | Persistent type/build failures |
| e2e-runner | E2E testing | Critical user journey verification |
| refactor-cleaner | Dead code cleanup | Large cleanup sweeps |
| doc-updater | Documentation | Codemap and doc synchronization |

## When to Delegate

Delegate when an independent task benefits from a separate context (broad codebase exploration, parallel audits, or isolated review). Keep small, direct edits inline instead of spawning extra turns.

Examples worth parallelizing:
- Independent security audit + performance review + doc check across disjoint directories.
- Separate research lookup while editing unrelated code in the main thread.

## Delegation Completion Contract

Applies to every agent at every depth (parent, child, grandchild):

1. **Your final message IS the deliverable.** Never end your turn with "waiting for background agents" — a spawned task is not a completed task. Ending your turn while children are running orphans their results (completed children cannot notify a parent whose turn has ended).
2. **If you delegate, you own collection.** Wait for results, integrate them, then return. Fire-and-forget delegation is forbidden.
3. **Decompose only when the work cannot fit in one context.** Do not re-delegate a task already sized for a single agent — depth is an outcome, not a plan.

> Rationale: observed failure mode — research agents followed parallel execution blindly, spawned children, and returned "waiting" as their final answer. All children completed successfully but their results were orphaned. The parallel rule without a completion contract produces zombie tasks.

## Multi-Perspective Analysis

For high-risk decisions, split independent review lenses across parallel subagents (e.g., factual accuracy, engineering maintainability, security, redundancy).
