# hq-realtime (workstream B)

Cloudflare Worker + `WorkspaceRoom` Durable Object for Spatial AI HQ live updates.
**Production is prepared but not deployed.** See the [production runbook](../../docs/hq-realtime-production.md).

## Flow
1. The app calls `POST /api/hq/v1/workspaces/:workspaceId/ws-ticket` (signed-in member).
   The answer holds a 60-second, single-use ticket and the socket URL.
2. The browser opens `new WebSocket(url, protocols)`. The ticket travels as the
   `ticket.<t>` subprotocol next to `hq.v1`, never in the URL (masterplan G5).
3. The worker checks the signature, expiry and origin, then hands the socket to the
   workspace's room. The room burns the ticket id so it cannot be reused.
4. The Express server publishes events (`agent.created`, `appearance.proposed`,
   `appearance.accepted`, `approval.created`, `approval.decided`, `usage.updated`)
   to `POST /internal/workspaces/:id/events`, signed with HMAC over
   `timestamp.workspaceId.body` (5-minute skew).
5. The room keeps the latest 200 events in DO SQLite, sends them in `hello`, and
   replays from a sequence number on `{"kind":"resume","after":n}`.
6. When an account is deleted, the server calls `POST /internal/workspaces/:id/revoke`
   (signed with the separate `revoke` scope) and the room closes that user's sockets
   with code 4003.

## Limits
- Server publishes: 120 per minute per workspace (429 after that). Event ids are
  remembered for 10 minutes, so a replayed request is dropped before it uses a slot.
- Internal calls need fresh signed headers and a Content-Length (8 KB max) before the
  body is read.
- Client messages: 120 per minute per socket (close 1008), 1 KB each in bytes (close 1009).
- `resume`: 6 per minute per socket (`RESUME_LIMITED`).
- A socket lives at most 1 hour (close 4001); the app fetches a new ticket and reconnects.
- 50 sockets per room (503 `ROOM_FULL`).
- Event `data` up to 4 KB; types come from an allowlist.

## Settings
| Name | Where | Notes |
| --- | --- | --- |
| `HQ_DO_INTERNAL_SIGNING_KEY` | worker secret + Express env | Same value on both sides, 32+ characters. Missing → 503. |
| `HQ_REALTIME_ORIGIN` | Express env | The worker's https origin. Missing → the ticket route answers 503 and publishing is skipped. |
| `HQ_REALTIME_ALLOWED_ORIGINS` | worker var | Browser origins allowed to connect. Empty refuses all sockets. |

## Tests
`tests/unit/hqRealtimeTicket.test.ts`, `tests/unit/hqWorkspaceRoom.test.ts` (room + router with
fakes for `WebSocketPair` and DO SQL), `tests/api/hqRealtime.test.ts` (ticket route and publisher).
Not done yet: a Cloudflare rate-limiting rule on `/ws` and `/internal/*` (set at deploy time),
and revocation when a member is removed or a role changes (those routes do not exist yet).
The cost spike (10k concurrent sockets with k6 + `wrangler tail`) needs a deployed preview and is not done.

## 운영 서명 키 넣기 (의장님 단계, 12/22 결정)
키 값은 만들거나 넣는 일을 의장님만 합니다. 값은 채팅·메일·커밋에 붙여넣지 않습니다.

언제: 운영 워커 `ainvtry-hq-realtime`이 배포된 뒤입니다. 지금은 미리보기만 있고, 운영 배포는
제품명·도메인이 정해진 뒤(D7, 제품명·랜딩은 CBT 뒤로 미룸)에 합니다.

1. Google Cloud 콘솔 → Secret Manager → `AINVENTORY_HQ_DO_INTERNAL_SIGNING_KEY`를 엽니다.
   - 사용 설정된 버전이 있으면: 최신 버전의 ⋮ → "보안 비밀 값 보기"로 값을 복사합니다.
     Cloud Run에는 다음 배포 때 같은 값이 자동으로 들어갑니다.
   - 없으면: Cloud Shell에서 `openssl rand -hex 32`로 새 값을 만들어 "새 버전"으로 넣고, 그 값을 복사합니다.
2. Cloudflare 대시보드 → Workers & Pages → `ainvtry-hq-realtime` → Settings → Variables and Secrets →
   Add → Type `Secret`, Name `HQ_DO_INTERNAL_SIGNING_KEY` → 1번 값 붙여넣기 → Deploy.
3. 넣었다고만 알려 주시면, 워커 `/health`가 `configured: true`인지, `/dev`가 실시간 방으로 붙는지 확인합니다.
