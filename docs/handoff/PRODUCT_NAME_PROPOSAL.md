# 제품명 제안 (Spatial AI HQ)

> 작성 2026-12-10 · 결정 #14 · 의장님 선택 전까지 코드는 임시명 `hq.ainvtry.com` / `com.ainvtry.hq` / `/api/hq/v1`을 씁니다.

## 이 이름이 담아야 할 것
- AI 한 명 = 캐릭터 한 명. 내 AI들이 작은 사무실에서 일하는 모습을 본다.
- 참(Charm) 뷰: 귀엽고 손에 쥐고 싶은 느낌. 영어 기본, 한국어 발음도 자연스러워야 함.
- 경쟁 이름과 겹치지 않을 것: 같은 영역에 이미 **Agents Office**(오픈소스), **AgentsRoom**, **TinyOffice**(TinyAGI), **AI Office**·**ClawOffice**(Product Hunt), 기업명 **TinyHQ**가 있습니다. 그래서 "Office/Room/HQ/Agent" 단어 조합은 피했습니다.

## 후보 5개

| # | 이름 | 한국어 | 뜻 | 검색 결과 (2026-12-10 웹 검색) | 위험 |
|---|---|---|---|---|---|
| 1 | **Deskling** ⭐ | 데스클링 | desk + -ling(작은 것). 책상 앞의 작은 AI 동료 | 같은 이름의 앱·서비스 없음. 비슷한 이름은 Desk AI, DeskSense, Deskbird(데스크 예약) — 영역이 다름 | 낮음 |
| 2 | **Crewbit** | 크루빗 | crew + bit(픽셀·조금씩). 픽셀 크루 | 같은 이름 없음. Crew App, CrewTraka(현장 인력 관리) — 영역 다름 | 낮음 |
| 3 | **Mooncrew** | 문크루 | Moon(창업자·브랜드 계보) + crew | 같은 이름 없음. Moon AI, Moon Private AI Chat 등 "Moon" 접두 앱이 많아 검색 묻힘 | 중간(검색 노출) |
| 4 | **Agentrium** | 에이전트리움 | agent + atrium(건물 중앙 홀) | 같은 이름 없음. 그러나 Agentium(TS 런타임, Product Hunt), Agentria(엔터프라이즈 AI)와 철자가 한 글자 차이 | 높음(혼동) |
| 5 | **Cubie** | 큐비 | cubicle + cutie | 같은 이름의 AI 앱은 없음. Cube.ai, CubeClaw(AI Agent Remote), Cubeo AI가 같은 AI 에이전트 영역 | 높음(혼동) |

## 추천: **Deskling**
1. **제품을 한 단어로 설명합니다.** "책상 앞의 작은 AI" — 참 뷰 캐릭터와 사옥 뷰가 모두 이 그림에 들어갑니다.
2. **겹치는 이름이 없습니다.** 같은 영역(AI 에이전트 대시보드)의 경쟁 제품과 단어를 공유하지 않습니다.
3. **발음이 쉽습니다.** 영어 2음절, 한국어 "데스클링" 4음절. Product Hunt·Reddit에서 철자를 묻지 않아도 됩니다.
4. **확장이 쉽습니다.** 캐릭터 하나하나를 "a deskling"이라고 부를 수 있습니다(예: "Your Claude deskling needs approval").

| 항목 | 제안 값 (Deskling) | 임시 값 (지금 코드) |
|---|---|---|
| 웹 | `deskling.app` (구매 필요) 또는 `deskling.ainvtry.com` | `hq.ainvtry.com` |
| 앱 ID | `app.deskling` | `com.ainvtry.hq` |
| API | `/api/hq/v1` 유지 (내부 이름은 바꾸지 않음) | `/api/hq/v1` |
| MCP 서버 이름 | `deskling` | `ainvtry-hq` |

차선: **Crewbit** (팀·협업 느낌이 더 강함, 개인 사용자에게는 덜 귀여움).

## 확인하지 못한 것 (의장님 확인 필요)
- **도메인 구매 가능 여부**: 이 세션의 네트워크 정책이 WHOIS/RDAP와 각 도메인 접속을 막아 직접 확인하지 못했습니다. 등록 대행사에서 `deskling.app`, `deskling.com`, `crewbit.app`를 조회해 주세요.
- **상표**: 웹 검색 기준으로는 충돌을 찾지 못했지만, KIPRIS(한국)·USPTO TESS(미국)·EUIPO 공식 조회는 하지 못했습니다. 9류(소프트웨어)·42류(SaaS)로 조회가 필요합니다.
- **앱스토어**: 검색 결과에 같은 이름 앱은 없었습니다. Play Console에서 이름 예약 시 최종 확인됩니다.

## 이름을 정한 뒤 바꿀 곳
코드는 임시명 상수 한 곳에서 읽도록 만들고 있습니다(`server/hq/hqConfig.js`, `src/hq/hqBrand.ts` 예정). 이름이 정해지면 그 두 파일, `capacitor` 앱 ID, `site/hq/index.html` 제목, 시크릿 체크리스트의 도메인 항목만 바꾸면 됩니다.

## 참고한 검색 결과
- Agents Office: https://towardsdatascience.com/agents-office/
- AgentsRoom: https://agentsroom.dev/multi-agent-dashboard
- TinyAGI / TinyOffice: https://github.com/TinyAGI/tinyagi
- TinyHQ: https://www.everydev.ai/developers/tinyhq
- AI Office: https://www.producthunt.com/products/ai-office/reviews
- Agentium: https://www.producthunt.com/products/agentium-typescript/makers
- Agentria: https://agentria.ai/enterprise
- CubeClaw: https://apps.apple.com/us/app/cube-ai-ai-assistant/id6449476217
- Cubeo AI: https://www.producthunt.com/products/cubeo-ai
- Officely: https://getofficely.com/
- MoonRoom: https://apps.apple.com/cz/app/moonroom/id1610168811
