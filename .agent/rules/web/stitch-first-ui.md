---
trigger: always_on
---
> This file extends [design-quality.md](design-quality.md) with the project-wide **Stitch-First UI Design** mandate.

# Stitch-First UI Design Rule (필수 법칙)

**앞으로 Ainventory의 모든 UI 디자인은 반드시 Google Stitch를 통해 진행한다.**
All new or changed UI design (screens, layouts, components, visual redesigns) MUST be designed in Google Stitch first. Code is written only after a design has been chosen by the user. Before starting, ask the user which tool to use (Stitch, `apple-design` build mode, or both); see 시안 도구 선택 게이트 below. The Mandatory Workflow applies when Stitch is chosen.

## Scope

- Applies to: new screens, layout changes, component redesigns, theme/visual-direction changes, responsive variants.
- Does not apply to: pure bug fixes, accessibility/logic fixes, or copy tweaks that do not alter layout or visual design.

## Mandatory Workflow

1. **Design in Stitch first** — Use the Stitch MCP (`https://stitch.googleapis.com/mcp`), project `projects/11505180160165595336` (`A inventory UI rev`), via `generate_screen_from_text` or `generate_variants`.
2. **Bind the design system** — Always pass the design system from [.stitch/DESIGN.md](../../../.stitch/DESIGN.md) (`assets/98bc4c44edea4f0898f4a037ca720090`), kept in sync with real tokens (`carbonDesignContract.ts`, `atelierTokens.css`, `src/index.css`, `tokensAndShell.css`). Keep `generate_screen_from_text` prompts structural (layout, sections, interactions, copy) with no hex/font/radius values; use exact hex only in targeted `edit_screens`. *(Skills: `generate-design`, `manage-design-system`, `enhance-prompt`)*
3. **Non-destructive** — Never overwrite existing Stitch screens or design systems; generate new variants (2 by default).
4. **Download, audit & report** — Save HTML and full-res screenshots (`screenshot.downloadUrl` + `=w{width}`) to `.stitch/designs/` (`fetch-stitch.sh`), inspect each `.png` before coding, and record screen IDs/sync times in `.stitch/metadata.json`. Run `/humanizer` ([`humanizer-ui-gate.md`](humanizer-ui-gate.md)) on visible copy before sharing; give the user each variant's Screen ID, title, and key layout changes. *(Skills: `generate-design`, `react-components`, `stitch-loop`, `humanizer`)*
5. **User picks, then implement** — No React/CSS changes until the user selects a design. Implement on a separate branch, matching the chosen screen and the design contract (monochrome, 8pt grid, `tabular-nums`, 44–48px hit targets), and finish the `/humanizer` pass before committing or sharing.

## 시안 도구 선택 게이트 (Stitch / `apple-design` 빌드 모드)

새 UI 디자인 작업(위 Scope에 해당)을 시작하기 전에, **어떤 도구로 시안을 만들지 사용자에게 먼저 묻고** 답을 받은 뒤 진행합니다. 사용자가 이미 도구를 지정했다면 다시 묻지 않습니다.

| 선택 | 진행 방식 |
| :--- | :--- |
| **Stitch** | 위 Mandatory Workflow 그대로 진행합니다. |
| **`apple-design` 빌드 모드** | HIG 기반 HTML/CSS 시안을 만들고, 사용자가 고른 뒤에 구현합니다. 이 경우 Stitch 단계(1~4)는 사용자 승인 하에 생략합니다. |
| **둘 다** | 같은 요구사항으로 양쪽 시안을 만들어 나란히 비교하고, 사용자가 하나를 고릅니다. |

- 외부 플러그인 `apple-design`(`dickwu/apple-design-skill`)은 저장소가 아닌 사용자 환경(`~/.gemini/config/plugins/`)에 설치됩니다. 없으면 Stitch만 선택지로 제시합니다.
- 어느 쪽이든 시안을 사용자가 고르기 전에는 React/CSS 소스를 바꾸지 않습니다.
- **리뷰 용도**: 선택과 무관하게 `/apple-design` 리뷰 모드는 시안 공개 전(스크린샷)과 구현 후 커밋 전(코드)에 HIG 위반을 점검하는 데 쓸 수 있습니다.
- **충돌 시 우선순위**: Ainventory 디자인 계약(무채색, 8pt 그리드, `tabular-nums`, `.stitch/DESIGN.md`)이 먼저입니다. Liquid Glass 같은 Apple 시각 언어 제안이 계약과 충돌하면 계약을 따르고, 충돌 사실만 알립니다.

## Checkpoints & Artifact Hygiene

- Get explicit user approval (file paths, sizes, types) before uploading local HTML/images/`DESIGN.md` to Stitch or creating a design system; copy must have passed `/humanizer` first.
- If `.stitch/designs/{page}.{html,png}` exists, ask whether to refresh or reuse before overwriting.
- Confirm the dev server URL/port before DOM snapshot capture; stop temporary capture servers right after. *(Skills: `upload-to-stitch`, `extract-static-html`)*

## Security

- Never print, log, or commit the Stitch API key. Read `STITCH_API_KEY` from gitignored `.env.local` (or private MCP config) in memory and send it only in the `X-Goog-Api-Key` header.
- Never pass files >5 KB (incl. `DESIGN.md`, HTML, images) as inline base64 in MCP arguments; use `.agent/skills/upload-to-stitch/scripts/upload_to_stitch.py` with `STITCH_API_KEY` from the environment, never `--api-key`.
- Run `npm run verify:secrets` before committing any Stitch-related change.

## Internalized Stitch Skills

All 16 `google-labs-code/stitch-skills` (Apache-2.0 — [.agent/LICENSE-STITCH-SKILLS.md](../../LICENSE-STITCH-SKILLS.md)) live in `.agent/skills/`: prompt `enhance-prompt`; generation `generate-design`; design system `manage-design-system`, `design-md`, `extract-design-md`, `taste-design` (`.stitch/DESIGN.md` wins); code→Stitch `code-to-design`, `extract-static-html`, `upload-to-stitch`; Stitch→code `react-components`, `react-vite-dashboard`, `shadcn-ui`, `site-md`, `stitch-loop`, `remotion`, `react-native`. Check with `npm run verify:stitch-skills`.

## Exceptions

If Stitch is unreachable (auth/quota/outage), stop and report to the user; do not silently fall back to ad-hoc UI design. Proceed without Stitch only with explicit user approval.
