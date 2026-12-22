import React from 'react';
import './devLiveBoard.css';
import type { DevLiveBoardState } from './useDevLiveBoard.ts';
import {
  CHECK_STATE_KO,
  NO_CLAUDE,
  TASKS_OLD_AFTER_MS,
  TASK_STATE_KO,
  boardCounts,
  claudeReasonKo,
  deployTextKo,
  readReasonKo,
  seoulTime,
  type DevBoardLock,
  type BoardRepo,
  type DevBoardDto,
} from './devLiveBoardModel.ts';

const LOGIN_HREF = '/api/auth/google/start?returnTo=%2Fdev';

function Locked({ lock }: { lock: DevBoardLock | null }) {
  if (lock?.kind === 'other_account') {
    return (
      <p className="dev-board-note" data-testid="dev-board-locked" role="status">
        {lock.account ? `${lock.account} 계정으로 로그인했어요. ` : '로그인은 됐어요. '}
        의장 계정이 아니라서 현황을 볼 수 없어요. <a href={LOGIN_HREF}>다른 계정으로 로그인</a>
      </p>
    );
  }
  if (lock?.kind === 'session_missing') {
    return (
      <p className="dev-board-note" data-testid="dev-board-locked" role="status">
        Google 로그인은 됐는데 로그인 상태를 확인하지 못했어요. <a href={LOGIN_HREF}>다시 로그인</a>해 보고,
        또 이러면 브라우저의 쿠키 차단을 확인해 주세요.
      </p>
    );
  }
  return (
    <p className="dev-board-note" data-testid="dev-board-locked">
      <a href={LOGIN_HREF}>의장 로그인</a>을 하면 실제 개발 현황이 보여요.
    </p>
  );
}

function Count({ label, value, tone }: { label: string; value: number | null; tone?: 'bad' | 'ask' }) {
  return (
    <div className="dev-board-count" data-tone={value ? tone : undefined}>
      <dt>{label}</dt>
      <dd>{value ?? '—'}</dd>
    </div>
  );
}

function Counts({ board }: { board: DevBoardDto }) {
  const c = boardCounts(board);
  return (
    <div>
      <dl className="dev-board-counts" data-testid="dev-board-counts">
        <Count label="작업 중" value={c.working} />
        <Count label="내 확인" value={c.needsYou} tone="ask" />
        <Count label="열린 PR" value={c.openPrs} />
        <Count label="실패한 검사" value={c.failing} tone="bad" />
      </dl>
      {c.missingRepos.length > 0 && (
        <p className="dev-board-note" data-testid="dev-board-partial">
          {c.missingRepos.join(', ')} 저장소의 검사 기록을 읽지 못해 실패한 검사 수에 들어가지 않았어요. {c.missingReasons.join(' · ')}
        </p>
      )}
    </div>
  );
}

/** Newest measured time among the repositories that could be read. */
function measuredAt(board: DevBoardDto): string | null {
  return board.github.repos.map((r) => r.measuredAtIso).sort().pop() ?? null;
}

interface StripProps {
  readonly state: DevLiveBoardState;
  readonly isNoir: boolean;
  readonly collapsed: boolean;
  readonly onToggle: () => void;
  readonly onOpen: () => void;
}

function Activity({ state, folded = false }: { state: DevLiveBoardState; folded?: boolean }) {
  const { activity: { rows, needsYou }, copy } = state;
  const decisions = folded ? needsYou.slice(0, 1) : needsYou;
  const lines = [...decisions.map(title => `${copy.decision} · ${title}`), ...rows];
  if (!lines.length) return null;
  return (
    <section className="dev-board-section dev-board-activity" data-testid="dev-board-activity" aria-label={copy.title}>
      {!folded && <h3>{copy.title}</h3>}
      <ul className="dev-board-tasks">
        {(folded ? lines.slice(0, 2) : lines).map((line, i) => (
          <li key={i} data-tone={i < decisions.length ? 'ask' : undefined}>
            <span className={folded ? 'dev-board-ellipsis' : undefined}>{line}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Small board in the top-left corner of the office. */
export const DevLiveBoardStrip: React.FC<StripProps> = ({ state, isNoir, collapsed, onToggle, onOpen }) => {
  const { status, board, lock } = state;
  const claude = board?.claude ?? NO_CLAUDE;
  const active = claude.tasks.filter((t) => t.state === 'needs_you' || t.state === 'working');
  const shown = [...active].sort((a, b) => Number(b.state === 'needs_you') - Number(a.state === 'needs_you')).slice(0, 4);
  const live = board?.github.repos.find((r) => r.id === 'invtry')?.production?.filter((p) => p.deployedAtIso) ?? [];
  return (
    <section
      className={`dev-board dev-board-strip exec-slice-mission-strip ${isNoir ? 'is-noir' : 'is-day'}`}
      data-collapsed={collapsed}
      data-testid="dev-board-strip"
      aria-label={state.copy.board}
    >
      <header className="dev-board-head">
        <button type="button" className="dev-board-title" aria-expanded={!collapsed} onClick={onToggle}>
          {state.copy.board} <span aria-hidden="true">{collapsed ? '▾' : '▴'}</span>
        </button>
        {!collapsed && board && (
          <button type="button" className="dev-board-link" data-testid="dev-board-open" onClick={onOpen}>
            {state.copy.open}
          </button>
        )}
      </header>
      {collapsed && board && <Activity state={state} folded />}
      {/* A sign-in that did not open the board says so even on the folded phone strip. */}
      {status === 'locked' && (!collapsed || (lock !== null && lock.kind !== 'signed_out')) && <Locked lock={lock} />}
      {!collapsed && (
        <>
          {status === 'loading' && <p className="dev-board-note">현황을 읽는 중이에요.</p>}
          {status === 'error' && (
            <p className="dev-board-note" role="status">
              지금은 현황을 읽지 못했어요.{board ? ' 아래는 마지막으로 읽은 값이에요.' : ''}
            </p>
          )}
          {board && (
            <>
              <Activity state={state} />
              <Counts board={board} />
              {claude.status !== 'ok' ? (
                <p className="dev-board-note">{claudeReasonKo(claude.status)}</p>
              ) : (
                shown.length > 0 && (
                  <ul className="dev-board-tasks">
                    {shown.map((t) => (
                      <li key={t.title}>
                        <span className="dev-board-ellipsis">{t.title}</span>
                        <span className="dev-board-state" data-tone={t.state === 'needs_you' ? 'ask' : undefined}>
                          {TASK_STATE_KO[t.state]}
                        </span>
                      </li>
                    ))}
                  </ul>
                )
              )}
              <p className="dev-board-foot">
                {live.length > 0 && <span>배포 {live.map((p) => `${p.labelKo} ${seoulTime(p.deployedAtIso)}`).join(' · ')}</span>}
                <span>GitHub {seoulTime(measuredAt(board))} 측정</span>
                {claude.status === 'ok' && <span>작업 {seoulTime(claude.writtenAtIso)} 기록</span>}
              </p>
            </>
          )}
        </>
      )}
    </section>
  );
};

function Section({ title, when, children }: { title: string; when?: string; children: React.ReactNode }) {
  return (
    <section className="dev-board-section">
      <h3>
        {title}
        {when && <small>{when}</small>}
      </h3>
      {children}
    </section>
  );
}

function PrLink({ number, title, url }: { number: number; title: string; url: string | null }) {
  return (
    <>
      <span className="dev-board-num">#{number}</span>{' '}
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer">
          {title}
        </a>
      ) : (
        title
      )}
    </>
  );
}

function RepoTables({ repo }: { repo: BoardRepo }) {
  const when = `${seoulTime(repo.measuredAtIso)} 측정${repo.stale ? ' · 이후 읽지 못함' : ''}`;
  if (repo.status !== 'ok') {
    return (
      <Section title={`${repo.labelKo} 저장소`} when={when}>
        <p className="dev-board-note" data-testid={`dev-board-unreadable-${repo.id}`}>
          {readReasonKo(repo.reason)}
        </p>
      </Section>
    );
  }
  const failures = repo.failures ?? [];
  const openPrs = repo.openPrs ?? [];
  const merged = repo.merged ?? [];
  const production = repo.production ?? [];
  return (
    <>
      {repo.stale && <p className="dev-board-note">{repo.labelKo}: {readReasonKo(repo.reason)}. 아래는 마지막으로 읽은 값이에요.</p>}
      <Section title={`${repo.labelKo} 실패한 검사`} when={when}>
        {repo.failuresReason ? (
          <p className="dev-board-note">{readReasonKo(repo.failuresReason)}</p>
        ) : failures.length === 0 ? (
          <p className="dev-board-note">
            지금 실패한 채로 남은 검사는 없어요.
            {repo.failuresSinceIso ? ` (main은 ${seoulTime(repo.failuresSinceIso)}부터의 실행 기준)` : ''}
          </p>
        ) : (
          <table>
            <thead>
              <tr><th>검사</th><th>위치</th><th>실패 시각</th></tr>
            </thead>
            <tbody>
              {failures.map((f) => (
                <tr key={`${f.where}-${f.name}`}>
                  <td>{f.url ? <a href={f.url} target="_blank" rel="noopener noreferrer">{f.name}</a> : f.name}</td>
                  <td className="is-fit">{f.where}{f.retrying ? ' · 재시도 중' : ''}</td>
                  <td className="is-fit" data-tone="bad">{seoulTime(f.failedAtIso)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
      <Section title={`${repo.labelKo} 열린 PR`} when={when}>
        {openPrs.length === 0 ? (
          <p className="dev-board-note">열린 PR이 없어요.</p>
        ) : (
          <table data-testid={`dev-board-open-${repo.id}`}>
            <thead>
              <tr><th>PR</th><th>검사</th><th>갱신</th></tr>
            </thead>
            <tbody>
              {openPrs.map((pr) => (
                <tr key={pr.number}>
                  <td><PrLink {...pr} />{pr.draft ? ' (초안)' : ''}</td>
                  <td className="is-fit" data-tone={pr.checks.state === 'failed' ? 'bad' : undefined}>{CHECK_STATE_KO[pr.checks.state]}</td>
                  <td className="is-fit">{seoulTime(pr.updatedAtIso)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
      <Section title={`${repo.labelKo} 최근 병합`} when={when}>
        {repo.mergedReason ? (
          <p className="dev-board-note">{readReasonKo(repo.mergedReason)}</p>
        ) : merged.length === 0 ? (
          <p className="dev-board-note">최근 병합한 PR이 없어요.</p>
        ) : (
          <table data-testid={`dev-board-merged-${repo.id}`}>
            <thead>
              <tr><th>PR</th><th>병합</th><th>배포</th></tr>
            </thead>
            <tbody>
              {merged.map((pr) => {
                const deploy = deployTextKo(pr.deploy);
                return (
                  <tr key={pr.number}>
                    <td><PrLink {...pr} /></td>
                    <td className="is-fit">{seoulTime(pr.mergedAtIso)}</td>
                    <td className="is-fit" data-tone={deploy.waiting ? 'ask' : undefined}>{deploy.text}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Section>
      <Section title={`${repo.labelKo} 운영 배포`} when={when}>
        <table>
          <thead>
            <tr><th>대상</th><th>지금 라이브인 버전</th><th>배포 시각</th></tr>
          </thead>
          <tbody>
            {production.map((p) => (
              <tr key={p.target}>
                <td className="is-fit">{p.labelKo}</td>
                <td>
                  {!p.ok ? readReasonKo(p.reason) : p.sha ? (
                    <><span className="dev-board-num">{p.sha.slice(0, 7)}</span> {p.title}</>
                  ) : 'GitHub에 배포 기록이 없어요'}
                </td>
                <td className="is-fit">{p.deployedAtIso ? seoulTime(p.deployedAtIso) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {repo.mainChecks && (
          <p className="dev-board-note" data-tone={repo.mainChecks.state === 'failed' ? 'bad' : undefined}>
            main 최신 커밋 검사: {CHECK_STATE_KO[repo.mainChecks.state]}
          </p>
        )}
      </Section>
    </>
  );
}

/** Full board, shown as the first tab of the right-hand monitor. */
export const DevLiveBoardPanel: React.FC<{ state: DevLiveBoardState; isNoir: boolean }> = ({ state, isNoir }) => {
  const { status, board, lock } = state;
  const claude = board?.claude ?? NO_CLAUDE;
  const writtenMs = Date.parse(claude.writtenAtIso ?? '');
  const old = Number.isFinite(writtenMs) && state.now - writtenMs > TASKS_OLD_AFTER_MS;
  const asks = claude.tasks.filter((t) => t.state === 'needs_you');
  const others = claude.tasks.filter((t) => t.state !== 'needs_you');
  const written = `${seoulTime(claude.writtenAtIso)} 기록${old ? ' · 6시간 넘게 갱신 안 됨' : ''}`;
  return (
    <div className={`dev-board dev-board-panel ${isNoir ? 'is-noir' : 'is-day'}`} data-testid="dev-board-panel">
      {status === 'locked' && <Locked lock={lock} />}
      {status === 'loading' && !board && <p className="dev-board-note">현황을 읽는 중이에요.</p>}
      {status === 'error' && (
        <p className="dev-board-note" role="status">
          지금은 현황을 읽지 못했어요.{board ? ' 아래는 마지막으로 읽은 값이에요.' : ''}
        </p>
      )}
      {board && (
        <>
          <Activity state={state} />
          <Counts board={board} />
          <Section title="내 확인이 필요한 것" when={claude.status === 'ok' ? written : undefined}>
            {claude.status !== 'ok' && <p className="dev-board-note">{claudeReasonKo(claude.status)}</p>}
            {claude.status === 'ok' && asks.length + board.approvals.count === 0 && (
              <p className="dev-board-note">기다리는 항목이 없어요.</p>
            )}
            {asks.length + board.approvals.items.length > 0 && (
              <table>
                <thead>
                  <tr><th>항목</th><th>할 일</th></tr>
                </thead>
                <tbody>
                  {asks.map((t) => (
                    <tr key={t.title}>
                      <td>{t.title}</td>
                      <td data-tone="ask">{t.needs || t.step || '확인'}</td>
                    </tr>
                  ))}
                  {board.approvals.items.map((a) => (
                    <tr key={a.id}>
                      <td>{a.title}</td>
                      <td data-tone="ask">/dev 인박스에서 결재</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {board.approvals.count > board.approvals.items.length && (
              <p className="dev-board-note">인박스 결재 {board.approvals.count}건 중 {board.approvals.items.length}건만 보여요.</p>
            )}
          </Section>
          {claude.status === 'ok' && (
            <Section title="Claude 작업" when={written}>
              {others.length === 0 ? (
                <p className="dev-board-note">진행 중인 작업이 없어요.</p>
              ) : (
                <table data-testid="dev-board-tasks">
                  <thead>
                    <tr><th>작업</th><th>지금 단계</th><th>상태</th></tr>
                  </thead>
                  <tbody>
                    {others.map((t) => (
                      <tr key={t.title}>
                        <td>{t.title}{t.project ? <small>{t.project}</small> : null}</td>
                        <td>{t.step || '—'}{t.updatedAtIso ? <small>{seoulTime(t.updatedAtIso)}</small> : null}</td>
                        <td className="is-fit" data-tone={t.state === 'blocked' ? 'bad' : undefined}>{TASK_STATE_KO[t.state]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Section>
          )}
          {board.github.repos.map((repo) => (
            <RepoTables key={repo.id} repo={repo} />
          ))}
          {claude.engines.length > 0 && (
            <Section title="AI 엔진 남은 한도">
              <table data-testid="dev-board-engines">
                <thead>
                  <tr><th>엔진</th><th>5시간</th><th>주간</th><th>잰 시각</th></tr>
                </thead>
                <tbody>
                  {claude.engines.map((e) => (
                    <tr key={e.name}>
                      <td>{e.name}</td>
                      <td className="is-fit">{e.fiveHourLeftPct === null ? '읽지 못함' : `${e.fiveHourLeftPct}%`}</td>
                      <td className="is-fit">{e.weeklyLeftPct === null ? '읽지 못함' : `${e.weeklyLeftPct}%`}</td>
                      <td className="is-fit">{seoulTime(e.measuredAtIso)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}
          <p className="dev-board-note">
            화면은 30초마다, GitHub 값은 {board.github.refreshSeconds < 60 ? `${board.github.refreshSeconds}초` : `${Math.round(board.github.refreshSeconds / 60)}분`}마다 새로 읽어요. 시각은 서울 기준이에요.
          </p>
        </>
      )}
    </div>
  );
};
