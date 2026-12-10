# 하네스 Unhobbling 감사 보고서

출처: [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/) (Lance Martin, 2026-12-08).
범위: `AGENTS.md`, `.agent/rules/`, `.agent/agents/`. **이 PR은 제안만 담으며 기존 파일은 수정하지 않습니다.**

글의 핵심: 모델이 좋아질수록 하네스는 얇아져야 합니다. 목표·이유·완료 기준을 주고, 절차는 모델에 맡깁니다.
글의 수치는 저자들이 장난감 벤치마크에서 직접 낸 "예시"입니다. 변경 전후로 직접 eval을 돌려 확인해야 합니다.

## 발견 항목

| # | 안티패턴 (글 기준) | 이 저장소의 위치 | 제안 | 위험도 |
|---|---|---|---|---|
| 1 | 강조어 부스터(`MUST`, `반드시`, `필수 법칙`) | `AGENTS.md` §0-3 항목 1~10, "Core Principles" | 강조어를 빼고 "왜 필요한지 + 언제 적용되는지"를 한 줄씩 적습니다. 정말 필요한 게이트(시크릿, 린터 설정 보호)만 유지합니다. | 낮음 |
| 2 | 고정 절차 지시 (매 작업 텔레메트리 발신) | `AGENTS.md` §0-3 항목 10 | "첫 도구 호출과 병행해 발송" 대신 목표만 남깁니다 (예: 작업 시작·완료가 `/dev`에 보이면 된다). 지금은 토큰이 없으면 `NO_TOKEN_OR_SESSION`으로 건너뜁니다. | 낮음 |
| 3 | 의무 서브에이전트 위임 / 조직도식 역할 고정 | `AGENTS.md` "Agent-First & Parallel Delegation", `.agent/rules/common/agents.md` "Immediate Agent Usage", 에이전트 36개 | "No user prompt needed" 의무를 "언제 위임이 이득인지"(독립적이고 컨텍스트가 큰 작업) 기준으로 바꿉니다. `PROACTIVELY`/`MUST BE USED`가 들어간 description 16개를 완화합니다. | 중간 |
| 4 | 단계별/호출별 리뷰 | `code-reviewer`·`react-reviewer`·`typescript-reviewer`·`pr-test-analyzer` 상시 호출, Humanizer·UPM 게이트 | 매 수정마다가 아니라 작업 완료 시점에 완료 기준(`npm run verify:quick`)으로 한 번 검증합니다. | 중간 |
| 5 | 중복 규칙 | `.agent/rules/{common,typescript,react,web}` 32개, `AGENTS.md` 요약과 겹침 | 겹치는 규칙을 합치고, 코드 스타일처럼 모델이 이미 따르는 항목은 삭제합니다. 글의 Claude Code 사례에서는 프롬프트의 80% 이상을 걷어내도 평가 점수가 떨어지지 않았습니다. | 중간 |
| 6 | 외부 ECC 원문 잔재 | `rules/common/agents.md`의 `ecc:rust-reviewer`, `ecc:harmonyos-app-resolver`, "69 agents" 표기 | 이 프로젝트와 무관한 에이전트와 문구를 삭제합니다. 컨텍스트만 차지합니다. | 낮음 |
| 7 | 전략 규칙을 규칙 파일에 박제 | "대표님 카피 보호", "Stitch-First" | 유지합니다. 모델이 알 수 없는 제품 결정이라 안티패턴이 아닙니다. | 유지 |

## 유지해야 할 항목 (글에서도 가드레일은 남기라고 함)
시크릿 노출 금지·린터 설정 보호·승인이 필요한 작업·하드 리소스 한도처럼 경계를 지키는 규칙은 그대로 둡니다.

## 추가 제안
- 무인 실행(GitHub Actions 등)에서 Claude가 환경 오류(자격 증명 누락, 도구 무응답)를 보고할 도구나 로그 채널을 두면, 다음 감사 때 근거로 쓸 수 있습니다.
- Claude Code에서 `claude update` 후 `/doctor prompt-audit`(지침·스킬), `/claude-api harness-audit`(하네스 코드)를 돌려 이 보고서와 교차 검증합니다.
- 단계: (1) 항목 1·2·6 적용 → `npm run verify:quick`, (2) 항목 3~5는 별도 PR로 나눠 적용하고 전후 비용·정확도를 비교합니다.
