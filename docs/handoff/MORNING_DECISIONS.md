# 의장님 아침 결정 목록

> 밤사이 작업 중 의장님이 정하셔야 하는 항목을 임시 결정으로 진행하고 여기에 쌓았습니다.
> 형식: 선택지 / 추천 / 임시로 적용한 것 / 되돌리는 방법

## D1. 제품명 (결정 #14)
- **선택지**: Deskling · Crewbit · Mooncrew · Agentrium · Cubie (근거와 검색 결과: [PRODUCT_NAME_PROPOSAL.md](PRODUCT_NAME_PROPOSAL.md))
- **추천**: Deskling (차선 Crewbit)
- **임시로 적용한 것**: 코드는 `hq` / `com.ainvtry.hq` / `/api/hq/v1` 그대로. 브랜드 문자열은 설정 한 곳에서 읽습니다.
- **되돌리는 방법**: 이름이 정해지면 브랜드 설정 파일 두 곳만 바꿉니다. 지금은 바꾼 것이 없으므로 되돌릴 것도 없습니다.
- **추가로 필요한 것**: 도메인 구매 가능 여부, KIPRIS·USPTO 상표 조회(이 세션에서는 네트워크 정책 때문에 직접 확인 불가)

## D2. PR #83 머지 승인
- **선택지**: 지금 머지 / W0만 먼저 분리 / 밤사이 커밋까지 리뷰 후 머지
- **추천**: 커밋이 워크스트림별로 나뉘어 있으니 리뷰 후 한 번에 머지. W0만 먼저 원하시면 `c9544e3`까지를 별도 PR로 옮길 수 있습니다.
- **임시로 적용한 것**: 모든 작업을 `claude/sleepy-mccarthy-yflmur` 브랜치와 PR #83에 계속 쌓고 있습니다(다른 브랜치 push 권한 없음).
- **되돌리는 방법**: 특정 워크스트림 커밋을 빼려면 `git revert <커밋>`.

## D3. /connect 화면 시안 (Stitch 키 없음 → HTML 시안 2종)
- **선택지**: A 한 화면 목록형(`mockups/connect-a-list.html`) / B 도구별 탭형(`mockups/connect-b-tabs.html`). 각각 데스크톱·모바일 스크린샷이 `docs/handoff/mockups/`에 있습니다.
- **추천**: A. 도구 5개가 한 화면에 보여 고르는 단계가 하나 줄고, 모바일에서 가로 넘침이 없습니다.
- **임시로 적용한 것**: A를 `src/hq/connect/ConnectPage.tsx` + `connect.css`로 구현. 연결 문구와 동작은 `connectSnippets.ts`·`hqCopy.ts`에 분리돼 있어 화면 껍데기만 바꾸면 됩니다.
- **되돌리는 방법**: B로 가려면 `ConnectPage.tsx`의 목록 렌더링만 탭으로 바꿉니다(데이터·API 변경 없음). Stitch 키가 생기면 두 시안을 Stitch로 다시 만들어 비교할 수 있습니다.

## D4. ChatGPT 연결
- **선택지**: 지금은 "곧 지원" 표시 / 토큰 붙여넣기 방식 임시 허용
- **추천**: "곧 지원" 유지. ChatGPT 커넥터는 OAuth 2.1 로그인이 필요해 Worker 쪽 OAuth 서버(F 단계)가 있어야 합니다.
- **임시로 적용한 것**: 버튼 비활성 + "Coming soon / 곧 지원".
- **되돌리는 방법**: `connectSnippets.ts`의 chatgpt 항목 `action`을 `unavailable`에서 바꿈.

## D5. 기존 실행기(executor)의 테넌트 제한
- **선택지**: 우리 테넌트만 서버 실행 허용 / 전체 허용(기존 동작)
- **추천**: 우리 테넌트만. 외부 워크스페이스 승인은 AI가 자기 환경에서 실행합니다.
- **임시로 적용한 것**: `OFFICE_PLATFORM_EXECUTOR_TENANTS`(기본 `invtry-hq`)에 없는 테넌트의 github_merge·github_workflow·cbt_approve 실행은 네트워크 호출 전에 거절됩니다. 기존 우리 테넌트 동작은 그대로입니다.
- **되돌리는 방법**: 환경변수에 테넌트 ID를 쉼표로 추가.
