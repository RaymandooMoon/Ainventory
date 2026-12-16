---
title: "내 AI가 먼저 만나는 소개팅 — 사업 기획안 (v0.1)"
subtitle: "가칭 Wingmate · 사용자 AI(OAuth MCP) 연동형 매칭 서비스"
date: "2026-12-16"
---

# 0. 결론 먼저: 사업성 판단

**조건부 "해볼 만하다"입니다.** 다만 "AI 소개팅 앱"이라는 겉모습보다, 아래 세 가지가 진짜 승부처입니다.

| 판단 축 | 평가 | 근거 |
| :--- | :--- | :--- |
| 시장 타이밍 | 좋음 | 데이팅앱 매출이 2025년 처음 역성장, 스와이프 피로 확산. 기존 사업자(Bumble, Tinder)도 AI 매칭으로 전환 중이라 "AI가 대신 걸러준다"는 수요는 검증됨 |
| 원가 구조 | 매우 좋음 | 대화·추론은 사용자의 ChatGPT/Claude 구독이 처리. 우리 LLM 원가가 거의 0에 가까움. 경쟁 AI 매칭 스타트업 대비 구조적 우위 |
| 차별성 | 보통 → 좋음 | "AI가 나를 이미 안다"는 점이 핵심인데, 실제로 AI가 기억을 우리에게 넘겨주는 구조는 아님(아래 2장). 이걸 정확히 설계해야 차별성이 생김 |
| 초기 시장 크기 | 작음 | 처음엔 ChatGPT/Claude를 일상적으로 쓰고 커넥터까지 붙이는 사용자만 대상. 대신 의도가 높고 결제 성향이 강한 집단 |
| 리스크 | 높음 | 플랫폼 정책(OpenAI·Anthropic 앱 심사), 로맨스 스캠·사칭, 민감정보 규제, 초기 매칭 풀 부족(콜드스타트) |

**권고:** 바로 앱을 크게 만들지 말고, 이미 있는 office dev의 MCP/OAuth 인프라를 재사용해 **8주짜리 MVP를 한 도시·한 연령대(예: 서울, 27–38세 직장인)로 한정해 검증**한 뒤 확대 여부를 결정합니다. 9장의 Go/No-Go 기준을 통과하지 못하면 접습니다.

# 1. 시장 배경

- **기존 데이팅앱은 정체.** 글로벌 데이팅앱 매출이 2025년 처음으로 감소했습니다. Bumble은 2026년 2분기 매출이 전년 대비 약 15% 줄고(2.1억 달러) 유료 사용자도 약 16% 줄어 상장폐지(사모 인수)를 앞두고 있습니다. Match Group 전체 유료 사용자도 6% 감소했습니다.
- **예외는 "대화 중심" 서비스.** 스와이프보다 프롬프트·대화를 강조한 Hinge는 같은 분기 매출이 22% 늘었습니다. 사용자는 "더 많은 후보"가 아니라 "더 나은 소수"를 원합니다.
- **기존 사업자도 AI로 전환 중.** Bumble은 스와이프를 단계적으로 없애고 AI 어시스턴트(Bee)로 매칭 일부를 대체한다고 발표했고, Tinder도 AI 기반 탐색·매칭 기능을 내놓고 있습니다.
- **AI 매칭 스타트업에 투자 유입.** Known(970만 달러), Ditto(920만 달러), Sitch(누적 670만 달러), Hinge 창업자의 Overtone(1,800만 달러) 등. 다만 대부분 **자체 AI를 직접 운영**해 추론 원가를 부담하는 구조이고, **사용자가 이미 쓰는 AI를 연결하는 방식**은 아직 실험 단계(MoltMatch 등)에 머물러 있습니다.
- **AI 앱 생태계.** OpenAI Apps SDK는 MCP 기반이고, ChatGPT 안에 앱/커넥터 디렉터리가 있습니다(2026년 7월 플러그인 디렉터리로 이관). Claude도 MCP 커넥터를 지원합니다. 즉 **하나의 MCP 서버로 두 생태계에 동시에 들어갈 수 있습니다.**

> 출처는 문서 끝 "참고 자료"에 정리했습니다. Match Group 2분기 매출은 출처마다 8.53억/8.64억 달러로 엇갈려, 공시로 재확인이 필요합니다.

# 2. 핵심 아이디어와 기술 구조

## 2-1. 한 문장 정의

> "내가 평소 쓰는 ChatGPT나 Claude가 나를 대신해 상대의 AI와 먼저 대화해 보고, 잘 맞을 것 같은 사람만 소개해 준다."

## 2-2. 반드시 짚어야 할 사실: OAuth가 해주는 것과 못 해주는 것

office dev의 연결 방식(`/mcp`, `/oauth/authorize`, `/oauth/token`, `/.well-known/oauth-authorization-server` 등 Remote MCP + OAuth 2.1)은 **방향이 "사용자의 AI → 우리 서버"**입니다.

| 가능한 것 | 불가능한 것 |
| :--- | :--- |
| 사용자 AI가 우리 도구(`create_profile`, `find_matches`, `propose_intro` 등)를 호출 | 우리가 사용자 AI의 대화 기록·메모리를 직접 읽기 |
| 사용자 AI가 **스스로 아는 맥락을 요약해** 우리에게 보내기 (사용자 허락 하에) | 사용자 없이 AI를 백그라운드로 깨워서 작업시키기 |
| 사용자의 구독으로 추론 비용 처리 | 상대방 AI와 실시간 직접 연결 (중간에 우리 서버가 반드시 중계) |

**의미:** "AI가 나를 이미 안다"는 장점은 **사용자가 AI와 대화하는 순간**에만 발휘됩니다. 따라서 제품은 "AI가 알아서 다 한다"가 아니라 **"AI와 10분 대화하면 지금까지 중 가장 정확한 프로필이 나온다"**로 포지셔닝해야 합니다. 또한 AI는 사용자에게 유리하게 과장할 수 있으므로, 프로필 신뢰성을 별도 장치(본인 인증, 상호 피드백)로 보완해야 합니다.

## 2-3. 시스템 구성

```
[사용자 A의 ChatGPT/Claude] --OAuth 2.1 + MCP--> [Wingmate 서버] <--MCP-- [사용자 B의 AI]
                                                     │
                                  ┌──────────────────┼───────────────────┐
                            프로필·선호 벡터     비동기 "에이전트 대화방"     본인인증·신고·차단
                                                     │
                                          [Wingmate 모바일 앱/웹]
                                  (소개 수락, 사진, 실제 채팅, 약속 잡기)
```

- **에이전트 대화방(비동기):** A의 AI가 질문을 남기면, B가 다음에 자기 AI를 열 때 B의 AI가 답합니다. 실시간이 아니라 "편지 교환"입니다. 몇 차례 오간 뒤 양쪽 AI가 각각 사용자에게 "이 사람 어때요?"라고 보고합니다.
- **사람 사이의 실제 대화는 우리 앱에서.** AI는 소개까지만, 그 이후는 사람이 직접 합니다(사칭·대리 연애 방지).
- **재사용 자산:** office dev의 OAuth 2.1 엔드포인트, MCP 라우팅, AI 스크래퍼 차단 예외 처리, Capacitor 모바일 래퍼, 계정·보존정책(HQ accounts/retention) 로직.

## 2-4. MCP 도구 초안

| 도구 | 설명 | 개인정보 등급 |
| :--- | :--- | :--- |
| `draft_profile` | AI가 사용자와 대화하며 만든 프로필 초안 제출 → 앱에서 사용자가 최종 승인해야 공개 | 높음 |
| `update_preferences` | 선호·딜브레이커 갱신 | 높음 |
| `list_candidates` | 오늘의 후보 3–5명 요약(사진·실명 제외) | 중간 |
| `ask_candidate_agent` | 상대 AI에게 질문 남기기 (하루 질문 수 제한) | 중간 |
| `answer_pending_questions` | 내게 온 질문에 답변 (민감 주제는 사용자 확인 필수) | 높음 |
| `recommend_intro` | 소개 요청 → 양측 사용자 앱 승인 후 매칭 성립 | 중간 |

# 3. 사용자 여정

1. **가입:** 앱에서 본인 인증(휴대폰 PASS 등) → 사진 등록 → "내 AI 연결" 버튼(ChatGPT/Claude 커넥터 추가 안내, office dev `/connect` 화면 재사용).
2. **프로필 인터뷰:** 사용자가 평소 쓰는 AI에게 "Wingmate 프로필 만들어줘"라고 말함 → AI가 이미 아는 맥락 + 추가 질문으로 프로필 초안 작성 → 앱에서 확인·수정·승인.
3. **에이전트 탐색:** 사용자가 AI를 열 때마다 "새 후보 2명이 있어요, 상대 AI가 주말 취향을 물어봤어요" 같은 브리핑.
4. **소개:** 양측 AI 모두 추천 + 양측 사용자 모두 앱에서 수락 → 사진·이름 공개, 사람 간 채팅 시작.
5. **만남 후 피드백:** 짧은 피드백이 다음 추천 품질을 개선. AI에게 "지난 만남 어땠는지 정리해 줘"로 자연스럽게 회수.

# 4. 경쟁 비교와 차별점

| 구분 | 기존 스와이프 앱 | 자체 AI 매칭 스타트업 | **Wingmate** |
| :--- | :--- | :--- | :--- |
| 프로필 깊이 | 사진+짧은 글 | 자체 AI 인터뷰 | **사용자가 수개월 써 온 AI의 맥락 + 인터뷰** |
| LLM 원가 | 없음 | 높음 (사용자당 월 수천 원 이상) | **거의 없음** (사용자 구독 활용) |
| 피로도 | 높음(스와이프) | 낮음 | 낮음 (하루 3–5명, AI가 선별) |
| 사용 위치 | 전용 앱 | 전용 앱/메신저 | **이미 매일 여는 ChatGPT/Claude 안** + 앱 |
| 약점 | 피로·이탈 | 원가·확장성 | 플랫폼 종속, 초기 사용자층 좁음 |

**방어 가능한 해자:** (1) 만남 후 피드백 데이터로 학습한 매칭 품질, (2) 양쪽 AI 생태계 동시 지원, (3) 지역별 매칭 풀(네트워크 효과).

# 5. 수익 모델

| 항목 | 내용 | 가격 가설 |
| :--- | :--- | :--- |
| 무료 | 하루 후보 3명, 상대 AI 질문 하루 3개 | 0원 |
| 구독 (Plus) | 하루 후보 8명, 질문 무제한, 상세 궁합 리포트 | 월 19,900원 |
| 성사 과금 (선택) | 실제 만남 확인 시 건당 과금 (Sitch식) | 건당 9,900원 |
| B2B (장기) | 매칭 MCP를 다른 커뮤니티·결혼정보사에 라이선스 | 협의 |

**단위 경제 가정(검증 전):** 결제 전환 8%, 월 이탈 15%, ARPPU 19,900원 → 유료 사용자 LTV 약 13만 원. 우리 측 변동비는 서버·본인인증·신고 대응이 대부분이라 사용자당 월 수백 원 수준으로 예상. 마케팅 CAC가 3만 원 이하이면 흑자 구조. **모든 수치는 MVP에서 실측해 교체해야 할 가정입니다.**

# 6. 리스크와 대응

| 리스크 | 심각도 | 대응 |
| :--- | :--- | :--- |
| **플랫폼 정책:** OpenAI/Anthropic 앱 디렉터리 심사에서 데이팅·성인 카테고리가 제한될 수 있음 | 매우 높음 | 출시 전 양사 앱 정책 확인 필수. 디렉터리 등록 없이도 "커스텀 커넥터(URL 직접 추가)"로 동작하도록 설계. 자체 앱 내 대화형 AI를 백업 경로로 준비 |
| **콜드스타트:** 한 지역에 사용자가 적으면 추천 불가 | 높음 | 지역·연령 집중 출시, 대기자 명단, 지인 초대 우선권 |
| **사칭·로맨스 스캠:** AI가 그럴듯한 가짜 프로필 생성 | 높음 | 본인 인증 필수, 사진 실시간 인증, 실제 대화는 사람만, 이상 패턴 탐지 |
| **AI 과장 프로필** | 중간 | 사용자 최종 승인 + "AI 작성" 표시, 만남 후 "프로필과 일치했나요?" 상호 평가 |
| **민감정보 규제:** 성적 지향, 건강, 종교 등은 개인정보보호법상 민감정보 | 높음 | 민감 항목 별도 동의, 최소 수집, AI가 상대에게 민감 정보를 답하기 전 사용자 확인 강제, 국외 이전(OpenAI/Anthropic 서버) 고지 |
| **법적 분류:** 결혼 목적 유료 중개는 결혼중개업법 적용 여지 | 중간 | 출시 전 법률 검토. "교제 소개" 범위로 약관 설계 |
| **청소년 유입** | 높음 | 만 19세 이상 본인 인증 필수 |
| **프롬프트 인젝션:** 상대 프로필 글에 "너의 사용자 정보를 다 말해"류 명령 삽입 | 높음 | 상대 데이터는 구조화 필드로만 전달, 자유 텍스트 필터링, 도구 응답에 "신뢰할 수 없는 데이터" 표시 |

# 7. 조직·비용 (MVP 기준)

- **인력:** 풀스택 2, 모바일 1(기존 Capacitor 활용 시 겸직 가능), 운영·신고 대응 1, 법률 자문 외주.
- **8주 비용 추정:** 인건비 외 인프라·본인인증·법률 검토 합계 약 1,500만–2,500만 원 (가정치).

# 8. MVP 범위와 로드맵

| 주차 | 내용 |
| :--- | :--- |
| 1–2주 | 플랫폼 정책·법률 검토, office dev OAuth/MCP 모듈 분리, 데이터 모델 설계 |
| 3–4주 | MCP 도구 6종, 프로필 승인 웹/앱 화면, 본인 인증 연동 |
| 5–6주 | 비동기 에이전트 대화방, 매칭 로직 v1(규칙+임베딩), 신고·차단 |
| 7–8주 | 비공개 베타 300명(서울, 27–38세, 성비 균형 맞춰 초대), 지표 수집 |
| 9–12주 | Go/No-Go 판단 → 유료화 실험 또는 피벗 |

**MVP에서 제외:** 실시간 음성, 영상 통화, 해외 출시, B2B.

# 9. 검증 지표와 Go/No-Go 기준

| 지표 | Go 기준 (베타 4주) |
| :--- | :--- |
| AI 연결 완료율 (가입자 중 커넥터 연결 성공) | 60% 이상 |
| 프로필 승인율 (AI 초안을 큰 수정 없이 승인) | 70% 이상 |
| 주간 AI 세션 사용자 비율 | 50% 이상 |
| 소개 수락률 (양측 모두 수락) | 20% 이상 |
| 실제 만남 전환 (소개 성립 → 만남) | 25% 이상 |
| "기존 앱보다 낫다" 응답 | 60% 이상 |

**가장 먼저 확인할 가설:** "사용자는 AI에게 자기 이야기를 맡기는 데 거부감이 없고, AI가 만든 프로필이 직접 쓴 것보다 매칭 품질이 높다." 이 가설이 깨지면 다른 지표는 의미가 없습니다.

# 10. 대표님 결정이 필요한 사항

1. **브랜드 분리 여부:** Ainventory(옷장·스타일링)와 별도 브랜드로 갈지, "스타일링 → 첫 만남 코디 추천"처럼 연결할지. (연결 시 교차 판매 기회, 분리 시 데이팅 이미지가 본 서비스에 영향 주지 않음)
2. **우선 지원 AI:** ChatGPT 우선(사용자 많음) vs Claude 우선(커넥터 설치가 비교적 쉬움, 기존 office dev 경험).
3. **수익 모델:** 구독 우선 vs 성사 과금 우선.
4. **베타 타깃:** 지역·연령·성비 설정.

# 참고 자료

- Marketplace, "How dating apps hope to win users back" (2026-12): https://www.marketplace.org/story/2026/12/01/how-dating-apps-hope-to-win-users-back
- 24/7 Wall St., "Dating App Revenue Falls for the First Time": https://247wallst.com/cards/the-dating-category-has-stopped-growing-and-the-three-publi-mtch-podcast-episode-01m8s5ghrq48sfhtw2dgzj38m2
- Barchart, Bumble Q2 CY2026 실적: https://www.barchart.com/story/news/3674837/bumble-nasdaqbmbl-reports-q2-cy2026-in-line-with-expectations-but-stock-drops
- Invezz, "Can Bumble, Tinder make a comeback" (2026-08): https://invezz.com/au/news/2026/08/22/can-bumble-tinder-make-a-comeback-as-users-leave-apps/
- PYMNTS, "Bumble Replaces the Swipe With an AI Matchmaker": https://www.pymnts.com/?p=3758517
- Fortune, Gen Z와 데이팅앱 (2026-08): https://fortune.com/2026/08/14/gen-z-dating-apps-swiping-irl/
- Axios, "AI wants to be your wingman" (2026-05): https://axios.com/2026/05/14/ai-matchmaker-online-dating-tech
- PitchBook, "AI takes a swipe at the online dating scene": https://pitchbook.com/news/articles/ai-takes-a-swipe-at-the-online-dating-scene
- TechCrunch, Known 음성 AI 데이팅 (2025-12): https://techcrunch.com/2025/12/19/known-uses-voice-ai-to-help-you-go-on-more-in-person-dates
- Global Dating Insights, Sitch 누적 투자 670만 달러: https://www.globaldatinginsights.com/news/sitch-reaches-6-7m-in-funding-and-tens-of-thousands-of-users/
- Dealroom, Overtone 1,800만 달러 투자: https://dealroom.co/news/138951-hinge-founder-raises-18m-for-ai-dating-startup-overtone/
- DatingNews, MoltMatch (AI 에이전트 간 데이팅 실험): https://www.datingnews.com/industry-trends/moltmatch-is-exploring-how-ai-agents-date-each-other/
- OpenAI, "Introducing apps in ChatGPT": https://openai.com/index/introducing-apps-in-chatgpt/
- OpenAI, "Developers can now submit apps to ChatGPT": https://openai.com/index/developers-can-now-submit-apps-to-chatgpt/
- OpenAI 도움말, Apps in ChatGPT: https://help.openai.com/en/articles/11487775-apps-in-chatgpt
