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
