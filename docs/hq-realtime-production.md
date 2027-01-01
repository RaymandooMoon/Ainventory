# Mooncrew (Spatial AI HQ) 실시간 워커 운영 배포

## 개요

운영 설정만 준비했으며 아직 배포하지 않았습니다. 의장님이 호스트를 확정한 뒤 수동으로 배포합니다.
Cloudflare에서 `ainvtry-hq-realtime` 워커와 워크스페이스별 `WorkspaceRoom` Durable Object가 실행됩니다.
Cloud Run의 Express가 일회용 티켓을 발급하고 서명한 이벤트를 워커로 보냅니다.
브라우저는 티켓 응답의 `url`과 `protocols`로 WebSocket을 엽니다.

## 설정 이름 표

| 이름 | 위치 | 설정 |
| --- | --- | --- |
| `HQ_DO_INTERNAL_SIGNING_KEY` | Cloudflare Worker Secret | 운영 워커의 서명 키 |
| `AINVENTORY_HQ_DO_INTERNAL_SIGNING_KEY` | GCP Secret Manager | Cloud Run에 `HQ_DO_INTERNAL_SIGNING_KEY`로 마운트 |
| `HQ_DO_INTERNAL_SIGNING_KEY` | GitHub Actions Secret | 수동 워크플로가 워커에 전달 |
| `HQ_REALTIME_ORIGIN` | Cloud Run 환경변수 | `https://hq-realtime.ainvtry.com` (2026-12-22 확정) |
| `HQ_REALTIME_ORIGIN` | Cloudflare `ainventory` 에지 워커 (루트 `wrangler.jsonc`의 `vars`) | Cloud Run과 같은 주소 (CSP `connect-src`) |
| `HQ_REALTIME_ALLOWED_ORIGINS` | Worker 변수 | `https://hq.ainvtry.com,https://ainvtry.com` |

**세 곳의 서명 키는 한 글자도 다르면 안 됩니다.** 키는 32자 이상이어야 하며 채팅, 커밋, 이슈에 절대 붙여 넣지 마세요.

## 배포 순서

1. 호스트와 서명 키를 확인하고 GitHub Actions에 `CLOUDFLARE_API_TOKEN`과 `CLOUDFLARE_ACCOUNT_ID`가 등록되어 있는지 확인합니다.
2. 수동 워크플로가 기존 운영 워커를 배포하고 서명 키를 설정한 뒤 `/health`를 확인합니다. 실패하면 Cloud Run 주소를 설정하지 마세요.
3. `ainvtry.com`의 `/app`, `/dev`, `/dev-slice` 페이지는 `ainventory` 에지 워커가 CSP를 설정합니다. 에지 워커에 `HQ_REALTIME_ORIGIN`을 설정하고 배포 후 아래 방법으로 CSP를 확인합니다.
4. Cloud Run의 키 마운트를 확인한 뒤 운영 주소를 설정합니다. 이후 배포에서도 `--update-env-vars`가 이 설정을 유지합니다.
5. Cloudflare 요청 제한 규칙을 적용하고 브라우저에서 연결을 확인합니다.

## 확인 방법

- `curl -fsS https://hq-realtime.ainvtry.com/health` 응답에서 `ok`와 `configured`가 모두 `true`인지 확인합니다.
- 워크스페이스 멤버로 로그인하고 브라우저 Network 탭에서 `POST /api/hq/v1/workspaces/<workspaceId>/ws-ticket` 응답이 HTTP 201이며 `realtime: true`인지 확인합니다.
- 응답의 `url`이 `wss://hq-realtime.ainvtry.com/ws`이고 WebSocket 연결이 HTTP 101로 전환되는지 확인합니다. 티켓은 공유하지 마세요.
- `ainventory` 에지 워커가 제공하는 `ainvtry.com`의 `/app`, `/dev`, `/dev-slice` 각 페이지 응답의 `Content-Security-Policy` 헤더에서 `connect-src`에 `wss://hq-realtime.ainvtry.com`이 포함되는지 확인합니다.

## 되돌리기

서비스명과 리전을 바꿔 다음 명령을 실행합니다.

```sh
gcloud run services update <service> --region <region> --remove-env-vars HQ_REALTIME_ORIGIN
```

새 리비전에서 페이지를 다시 열면 티켓 응답은 `realtime: false`가 됩니다. 사옥은 SSE로, HQ는 폴링으로 돌아갑니다.

루트 `wrangler.jsonc`의 `vars`에서도 `HQ_REALTIME_ORIGIN`을 삭제하고 `ainventory` 에지 워커를 다시 배포합니다.

## 삭제한 사무실의 방

사무실을 지우면 방을 닫을 때까지 사무실 번호를 `hq_room_closures`에 두고, 15분마다 도는 정리 작업이 다시 요청합니다. 실시간을 켠 뒤에는 `hq_maintenance_state`에 `rooms` 줄이 생겼는지 확인하세요. 그 줄이 생기기 전에 실시간을 끄면, 꺼진 동안 지운 사무실은 적히지 않습니다. 실시간을 끄면 이 작업은 결과를 내지 않고 번호는 기한 없이 기다립니다. 실시간을 완전히 그만둘 때는 워커와 저장소를 지운 뒤 이 표도 비우세요. 닫힌 방에는 닫힌 시각만 남고 이 표시는 지우지 않습니다.

계정을 지운 사람이 다른 사람 사무실에 열어 둔 연결을 바로 끊지 못하면, 사무실 번호와 회원 번호를 `hq_member_closures`에 두고 같은 정리 작업이 다시 끊습니다. 연결은 길어야 10분 남짓이라, 그 시간이 지난 줄은 실시간이 꺼져 있어도 다음 정리 작업이 지웁니다.

## 아직 안 된 것

- Cloudflare의 `/ws` 및 `/internal/*` 요청 제한 규칙은 배포 시 설정해야 합니다.
- 비용 급증 테스트는 배포된 프리뷰에서 k6로 소켓 10,000개를 동시에 열고 `wrangler tail`로 관찰해야 합니다.

## 의장님만 하실 일 (Owner-only steps)

아래 명령의 `<service>`와 `<region>`은 실제 서비스명과 리전으로 바꾸세요. 키 작업은 명령 추적을 끈 로컬 셸에서 진행하세요.

1. 호스트는 `hq-realtime.ainvtry.com`으로 확정했어요(2026-12-22 의장 결정). 나중에 바꾸면 Wrangler 경로와 워크플로의 `HQ_REALTIME_PRODUCTION_HOST`, 아래 주소를 함께 수정하세요.
2. GCP에 키가 이미 있으면 기존 값을 사용하세요. 없을 때만 본인 컴퓨터에서 한 번 생성하세요. 저장소에 파일로 남기지 마세요.

   ```sh
   signing_key="$(gcloud secrets versions access latest --secret=AINVENTORY_HQ_DO_INTERNAL_SIGNING_KEY)"
   ```

   기존 키가 없음을 확인한 경우에만 위 명령 대신 다음 명령을 실행하세요. 접근 오류가 발생하면 먼저 권한을 확인하세요.

   ```sh
   signing_key="$(openssl rand -hex 32)"
   ```

3. GCP에 키가 없을 때만 새 버전을 추가하세요.

   ```sh
   printf '%s' "${signing_key:?}" | gcloud secrets versions add AINVENTORY_HQ_DO_INTERNAL_SIGNING_KEY --data-file=-
   ```

4. 같은 값을 GitHub Actions에 등록하세요.

   ```sh
   printf '%s' "${signing_key:?}" | gh secret set HQ_DO_INTERNAL_SIGNING_KEY
   ```

5. 저장소 루트에서 수동 워크플로를 실행하고 성공을 확인하세요.

   ```sh
   gh workflow run deploy-hq-realtime-production.yml -f confirm=deploy-production
   unset signing_key
   ```

   로컬에서 직접 배포할 경우 5번의 워크플로 명령 대신 아래 명령을 실행하고 위의 방법으로 `/health`를 확인하세요.

   ```sh
   (cd workers/hq-realtime && wrangler deploy --env production &&
     printf '%s' "${signing_key:?}" | wrangler secret put HQ_DO_INTERNAL_SIGNING_KEY --env production)
   unset signing_key
   ```

6. 실시간 워커 배포 후 `/health` 응답에서 `ok`와 `configured`가 모두 `true`인지 확인하세요. 저장소 루트의 `wrangler.jsonc`에서 `vars`에 `"HQ_REALTIME_ORIGIN": "https://hq-realtime.ainvtry.com"`만 추가하는 작은 PR을 올리세요. 대시보드에서만 설정하면 다음 `ainventory` 에지 워커 배포 시 `wrangler deploy`가 해당 설정을 덮어씁니다. PR 병합 후 자동 배포가 끝나면 CSP를 확인하세요.

7. Cloud Run에 운영 주소를 설정하세요.

   ```sh
   gcloud run services update <service> --region <region> --update-env-vars HQ_REALTIME_ORIGIN=https://hq-realtime.ainvtry.com
   ```

8. Cloudflare에서 확정한 호스트의 `/ws` 및 `/internal/*`에 요청 제한 규칙을 추가하고 위의 확인 절차를 진행하세요.
