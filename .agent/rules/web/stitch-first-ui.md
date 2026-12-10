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

1. **Design in Stitch first** — Create the design via the Stitch MCP (`https://stitch.googleapis.com/mcp`) in project `projects/11505180160165595336` (`A inventory UI rev`) using `generate_screen_from_text` or `generate_variants`.
2. **Bind the design system** — Always pass the Ainventory design system generated from [.stitch/DESIGN.md](../../../.stitch/DESIGN.md) (`assets/98bc4c44edea4f0898f4a037ca720090`). Keep `.stitch/DESIGN.md` in sync with real tokens (`src/contracts/carbonDesignContract.ts`, `src/styles/atelierTokens.css`, `src/index.css`, `src/site/styles/tokensAndShell.css`) when tokens change. When passing the bound design system to `generate_screen_from_text`, keep generation prompts strictly structural (layout, sections, interactions, copy) and omit raw hex codes, font names, or radius values; reserve exact hex codes for targeted `edit_screens` calls only. *(See skill: `generate-design`, `manage-design-system`, `enhance-prompt`)*
3. **Non-destructive** — Never overwrite or edit existing Stitch screens or design systems; generate new screens/variants instead (propose 2 variants by default).
4. **Download, audit & report for review** — Download generated HTML and full-resolution screenshots (`screenshot.downloadUrl` with `=w{width}` appended) into `.stitch/designs/` via shell/curl (`fetch-stitch.sh`), visually inspect each `.png` before coding, and persist updated screen IDs and sync timestamps in `.stitch/metadata.json`. Run `/humanizer` ([`humanizer-ui-gate.md`](humanizer-ui-gate.md)) on any visible UI copy before sharing variant previews or summaries with the user. Give the user each variant's Screen ID, title, and key layout changes so they can preview at stitch.google.com. *(See skill: `generate-design`, `react-components`, `stitch-loop`, `humanizer`)*
5. **User picks, then implement** — Do not change React/CSS source until the user selects a design. Implement on a separate branch, matching the chosen Stitch screen and the Ainventory design contract (monochrome, 8pt grid, `tabular-nums`, 44–48px hit targets), and complete the mandatory `/humanizer` copy pass ([`humanizer-ui-gate.md`](humanizer-ui-gate.md)) before committing, uploading, or sharing the implemented UI.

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
- Stitch 시안을 수정할 때는 기존 화면을 덮어쓰지 말고 새 변형을 만듭니다.

## Checkpoints & Artifact Hygiene

- Pause and obtain explicit user approval (showing file paths, sizes, and types) before uploading local HTML/images/`DESIGN.md` to Stitch or creating a new Stitch design system, and confirm UI copy has passed `/humanizer` ([`humanizer-ui-gate.md`](humanizer-ui-gate.md)) before uploading.
- If `.stitch/designs/{page}.{html,png}` already exists locally, ask whether to refresh from Stitch MCP or reuse local files before overwriting.
- Confirm the local dev server URL/port before running automated HTML/DOM snapshot capture, and terminate temporary capture servers immediately after extraction. *(See skill: `upload-to-stitch`, `manage-design-system`, `extract-static-html`, `react-components`)*

## Security

- Never print, log, or commit the Stitch API key. Read `STITCH_API_KEY` from gitignored `.env.local` (or private MCP config) in memory and send it only in the `X-Goog-Api-Key` header.
- Never pass large files (>5 KB, including `.stitch/DESIGN.md` and extracted HTML/images) as inline base64 through MCP tool arguments; upload via `.agent/skills/upload-to-stitch/scripts/upload_to_stitch.py` reading `STITCH_API_KEY` from the environment rather than `--api-key` CLI arguments. *(See skill: `upload-to-stitch`, `manage-design-system`, `code-to-design`)*
- Run `npm run verify:secrets` before committing any Stitch-related change.

## Internalized Stitch Skills (`google-labs-code/stitch-skills`)

All 16 official skills from `google-labs-code/stitch-skills` (Apache-2.0 — [.agent/LICENSE-STITCH-SKILLS.md](../../LICENSE-STITCH-SKILLS.md)) are internalized under `.agent/skills/`. Prefer these local skills at each stage of the Stitch-First workflow:

| Workflow Stage | Local Skill(s) in `.agent/skills/` |
| :--- | :--- |
| **Prompt Polishing** | `enhance-prompt` |
| **Screen & Variant Generation** | `generate-design` |
| **Design System Sync & Authoring** | `manage-design-system`, `design-md`, `extract-design-md`, `taste-design` *(Ainventory `.stitch/DESIGN.md` takes precedence)* |
| **Code → Stitch Migration & Asset Upload** | `code-to-design`, `extract-static-html`, `upload-to-stitch` |
| **Stitch → Code & Multi-Page Build** | `react-components`, `react-vite-dashboard`, `shadcn-ui`, `site-md`, `stitch-loop`, `remotion` *(+ `react-native` retained for upstream parity)* |

Verify internalized Stitch skills and helper scripts at any time with `npm run verify:stitch-skills`.

## Exceptions

If Stitch is unreachable (auth/quota/outage), stop and report to the user; do not silently fall back to ad-hoc UI design. Proceed without Stitch only with explicit user approval.
