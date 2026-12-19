# Engine adapters (open only when a command fails)

| Engine | CLI | Install | Host | Auth in a cloud session |
| --- | --- | --- | --- | --- |
| claude | `claude -p` | preinstalled | session-provided | none needed |
| codex | `codex exec -` | `npm i -g @openai/codex` | api.openai.com | proxy-injected `Authorization: Bearer` for api.openai.com; `OPENAI_API_KEY` is a placeholder |
| gemini | `gemini -p` | `npm i -g @google/gemini-cli` | generativelanguage.googleapis.com | proxy-injected `x-goog-api-key`; `GEMINI_API_KEY` is a placeholder |

On a local machine with real logins (ChatGPT Business OAuth for Codex, Google login for Gemini) the same commands
work, with one caveat: the placeholder `OPENAI_API_KEY` makes Codex use API-key auth instead of a ChatGPT login.
`conductor.mjs` now detects subscription logins and drops the placeholder: Codex when `~/.codex/auth.json` has
`auth_mode: "chatgpt"` (`codex login --device-auth` works headless; needs `auth.openai.com` and `chatgpt.com`),
Gemini when `~/.gemini/settings.json` selects `oauth-personal` and `oauth_creds.json` exists.

- Codex `Your workspace is out of credits`: OAuth worked; the ChatGPT workspace needs credits or plan quota.
- Gemini `This client is no longer supported for Gemini Code Assist for individuals`: personal Google OAuth is
  refused for Gemini CLI. Use an API key, or a Google Cloud project with `GOOGLE_CLOUD_PROJECT` set.

## Symptoms

- `probe=fail: timeout` on codex: the host is blocked by the network policy (look for `[agent-proxy]` lines), or
  the key is missing so the CLI keeps retrying.
- `ab.chatgpt.com` blocked: Codex telemetry only; harmless.
- gemini `probe=fail` with an auth message: no key saved for generativelanguage.googleapis.com.
- `worktree add failed`: a stale worktree from a killed run. `git worktree prune` and remove `$TMPDIR/conductor-wt/<id>`.
- Hidden tests all fail with `ERR_MODULE_NOT_FOUND`: the engine named the file differently than the spec.

## Flags each adapter uses

- claude build: `--dangerously-skip-permissions --max-turns 80 --output-format json` with `IS_SANDBOX=1` (root container).
- claude judge: `--max-turns 1` and file/shell tools disallowed.
- codex build: `exec --json --dangerously-bypass-approvals-and-sandbox -C <worktree> -o <last.md> -`.
- codex judge: `exec --sandbox read-only` in an empty temp dir.
- gemini build: `--approval-mode yolo -o json`; judge: `--approval-mode plan` in an empty temp dir.
