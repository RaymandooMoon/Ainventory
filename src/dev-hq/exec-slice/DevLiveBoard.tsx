import React, { useState } from 'react';
import { SourceShapeSvg, StateShapeSvg } from '../../hq/AgentSymbols.tsx';
import type { BOARD_ACTIVITY_COPY } from '../devHqCopy.ts';
import type { DevHqLiveTaskDto, DevHqLocale } from '../devHqTypes.ts';
import './devLiveBoard.css';
import type { DevLiveBoardState } from './useDevLiveBoard.ts';
import { formatLastCheckedLabel } from './execLiveTelemetryBridge.ts';
import {
  NO_CLAUDE,
  TASKS_OLD_AFTER_MS,
  boardCounts,
  checkStateLabel,
  formatOpenPrCount,
  checkStateToSymbolState,
  claudeReasonText,
  computeBoardKeyCounts,
  deployText,
  mapLiveTaskToDisplay,
  newestValidIso,
  readReasonText,
  resolveBoardSource,
  seoulTime,
  taskStateLabel,
  type BoardKeyCounts,
  type BoardRepo,
  type BoardSourceInfo,
  type DevBoardDto,
  type DevBoardLock,
} from './devLiveBoardModel.ts';

const LOGIN_HREF = '/api/auth/google/start?returnTo=%2Fdev';

function symbolCutout(isNoir: boolean): string {
  return isNoir ? '#0E0F12' : '#FFFFFF';
}

function SourceTag({ info, isNoir }: { info: BoardSourceInfo; isNoir: boolean }) {
  return (
    <span className="dev-board-src" data-kind={info.kind}>
      <SourceShapeSvg kind={info.kind} size={13} cutoutColor={symbolCutout(isNoir)} />
      <span className="dev-board-sr">{info.srText}</span>
    </span>
  );
}

/** Compact 4-symbol key always visible on phone 390px and desktop; staged has no count. */
export const SourceKey: React.FC<{
  readonly counts: BoardKeyCounts;
  readonly copy: typeof BOARD_ACTIVITY_COPY.ko;
  readonly isNoir: boolean;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly testId?: string;
}> = ({ counts, copy, isNoir, open, onToggle, testId = 'dev-source-key' }) => {
  const cutout = symbolCutout(isNoir);
  const { labels, descriptions } = copy.sourceKey;
  const unreadDetail =
    counts.notConnectedReasons.length > 0
      ? `${descriptions.not_connected} — ${counts.notConnectedReasons.join(' · ')}`
      : descriptions.not_connected;

  return (
    <div className="dev-source-key" data-testid={testId} data-open={open}>
      <button
        type="button"
        className="dev-source-key-toggle"
        aria-expanded={open}
        aria-label={open ? copy.sourceKey.closeAria : copy.sourceKey.openAria}
        data-testid={`${testId}-toggle`}
        onClick={onToggle}
      >
        <span className="dev-source-key-row">
          <span className="dev-source-key-item" data-source-key="measured">
            <SourceShapeSvg kind="measured" size={14} cutoutColor={cutout} />
            <span aria-hidden="true">{counts.measured}</span>
            <span className="dev-board-sr">{`${labels.measured} ${counts.measured}`}</span>
          </span>
          <span className="dev-source-key-item" data-source-key="self_reported">
            <SourceShapeSvg kind="self_reported" size={14} cutoutColor={cutout} />
            <span aria-hidden="true">{counts.selfReported}</span>
            <span className="dev-board-sr">{`${labels.self_reported} ${counts.selfReported}`}</span>
          </span>
          <span className="dev-source-key-item" data-source-key="staged">
            <SourceShapeSvg kind="staged" size={14} cutoutColor={cutout} />
            <span>{labels.staged}</span>
          </span>
          <span className="dev-source-key-item" data-source-key="not_connected">
            <SourceShapeSvg kind="not_connected" size={14} cutoutColor={cutout} />
            <span aria-hidden="true">{counts.notConnected}</span>
            <span className="dev-board-sr">{`${labels.not_connected} ${counts.notConnected}`}</span>
          </span>
        </span>
        <span aria-hidden="true">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <ul className="dev-source-key-list" data-testid={`${testId}-list`} aria-label={copy.sourceKey.title}>
          <li>
            <SourceShapeSvg kind="measured" size={14} cutoutColor={cutout} />
            <div>
              <span className="dev-source-key-head">
                <strong>{labels.measured}</strong>
                <span className="dev-source-key-num">{counts.measured}</span>
              </span>
              <span className="dev-source-key-desc">{descriptions.measured}</span>
            </div>
          </li>
          <li>
            <SourceShapeSvg kind="self_reported" size={14} cutoutColor={cutout} />
            <div>
              <span className="dev-source-key-head">
                <strong>{labels.self_reported}</strong>
                <span className="dev-source-key-num">{counts.selfReported}</span>
              </span>
              <span className="dev-source-key-desc">{descriptions.self_reported}</span>
            </div>
          </li>
          <li>
            <SourceShapeSvg kind="staged" size={14} cutoutColor={cutout} />
            <div>
              <span className="dev-source-key-head">
                <strong>{labels.staged}</strong>
              </span>
              <span className="dev-source-key-desc">{descriptions.staged}</span>
            </div>
          </li>
          <li>
            <SourceShapeSvg kind="not_connected" size={14} cutoutColor={cutout} />
            <div>
              <span className="dev-source-key-head">
                <strong>{labels.not_connected}</strong>
                <span className="dev-source-key-num">{counts.notConnected}</span>
              </span>
              <span className="dev-source-key-desc">{unreadDetail}</span>
            </div>
          </li>
        </ul>
      )}
    </div>
  );
};

/** Renders recent ended work with explicit source symbol and outcome shape + word. */
export const RecentEndedList: React.FC<{
  readonly tasks: readonly DevHqLiveTaskDto[];
  readonly locale: DevHqLocale;
  readonly copy: typeof BOARD_ACTIVITY_COPY.ko;
  readonly now: number;
  readonly isNoir: boolean;
  readonly limit?: number;
  readonly showHeading?: boolean;
  readonly stale?: boolean;
  readonly lastCheckedIso?: string | null;
}> = ({ tasks, locale, copy, now, isNoir, limit, showHeading = true, stale = false, lastCheckedIso = null }) => {
  const cutout = symbolCutout(isNoir);
  const shown = typeof limit === 'number' ? tasks.slice(0, limit) : tasks;
  const staleLabel = stale ? formatLastCheckedLabel(lastCheckedIso, locale) : null;
  if (shown.length === 0) {
    return showHeading ? (
      <section className="dev-board-section" data-testid="dev-board-recent-ended">
        <h3>{copy.recentEndedTitle}</h3>
        <p className="dev-board-note">{copy.recentEndedEmpty}</p>
      </section>
    ) : null;
  }
  return (
    <section className="dev-board-section" data-testid="dev-board-recent-ended" aria-label={copy.recentEndedTitle}>
      {showHeading && (
        <h3>
          {copy.recentEndedTitle}
          {staleLabel ? <small> · {staleLabel}</small> : null}
        </h3>
      )}
      {!showHeading && staleLabel && (
        <p className="dev-board-note" data-testid="dev-board-recent-stale">{staleLabel}</p>
      )}
      <ul className="dev-board-recent">
        {shown.map((task) => {
          const item = mapLiveTaskToDisplay(task, locale, now);
          const state = item.outcomeState ?? 'unknown';
          const tone = state === 'failed' ? 'bad' : state === 'unknown' ? 'ask' : undefined;
          return (
            <li key={item.id} data-outcome={state} data-source={item.source.kind} data-stale={stale ? 'true' : undefined}>
              <span className="dev-board-recent-main">
                <SourceTag info={item.source} isNoir={isNoir} />
                <span>{item.title}</span>
              </span>
              <span className="dev-board-recent-meta">
                <span className="dev-board-outcome" data-tone={tone}>
                  <StateShapeSvg state={state} size={13} cutoutColor={cutout} />
                  <span>{item.outcomeLabel}</span>
                </span>
                <span>{staleLabel ?? item.timeText}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

function Locked({ lock, copy, locale, isNoir }: { lock: DevBoardLock | null; copy: typeof BOARD_ACTIVITY_COPY.ko; locale: DevHqLocale; isNoir: boolean }) {
  const en = locale === 'en';
  const reason = copy.lockedReason[lock?.kind ?? 'signed_out'];
  const src = resolveBoardSource({ kind: 'github_repo', readable: false, reasonText: reason, locale });
  if (lock?.kind === 'other_account') {
    return (
      <p className="dev-board-note" data-testid="dev-board-locked" role="status">
        <SourceTag info={src} isNoir={isNoir} />
        {en ? (
          <>
            {lock.account ? `Signed in as ${lock.account}. ` : 'Signed in. '}
            This is not the Chairman account, so the board is hidden. <a href={LOGIN_HREF}>Sign in with another account</a>
          </>
        ) : (
          <>
            {lock.account ? `${lock.account} 계정으로 로그인했어요. ` : '로그인은 됐어요. '}
            의장 계정이 아니라서 현황을 볼 수 없어요. <a href={LOGIN_HREF}>다른 계정으로 로그인</a>
          </>
        )}
      </p>
    );
  }
  if (lock?.kind === 'session_missing') {
    return (
      <p className="dev-board-note" data-testid="dev-board-locked" role="status">
        <SourceTag info={src} isNoir={isNoir} />
        {en ? (
          <>
            Google sign-in finished, but the session could not be verified. Try <a href={LOGIN_HREF}>signing in again</a>,
            or check if cookies are blocked.
          </>
        ) : (
          <>
            Google 로그인은 됐는데 로그인 상태를 확인하지 못했어요. <a href={LOGIN_HREF}>다시 로그인</a>해 보고,
            또 이러면 브라우저의 쿠키 차단을 확인해 주세요.
          </>
        )}
      </p>
    );
  }
  return (
    <p className="dev-board-note" data-testid="dev-board-locked">
      <SourceTag info={src} isNoir={isNoir} />
      {en ? (
        <><a href={LOGIN_HREF}>Sign in as Chairman</a> to view live development status.</>
      ) : (
        <><a href={LOGIN_HREF}>의장 로그인</a>을 하면 실제 개발 현황이 보여요.</>
      )}
    </p>
  );
}

function Count({
  label,
  value,
  source,
  isNoir,
  tone,
}: {
  label: string;
  value: number | string | null;
  source: BoardSourceInfo;
  isNoir: boolean;
  tone?: 'bad' | 'ask';
}) {
  return (
    <div className="dev-board-count" data-tone={value ? tone : undefined} data-source={source.kind}>
      <dt>
        <SourceTag info={source} isNoir={isNoir} />
        <span>{label}</span>
      </dt>
      <dd>{value ?? '—'}</dd>
    </div>
  );
}

function Counts({ board, locale, now, isNoir }: { board: DevBoardDto; locale: DevHqLocale; now: number; isNoir: boolean }) {
  const c = boardCounts(board, locale);
  const claude = board.claude ?? NO_CLAUDE;
  const readableRepos = board.github.repos.filter((r) => r.status === 'ok');
  const checkRepos = readableRepos.filter((r) => !r.stale && !r.failuresReason);
  const firstRepoReason = board.github.repos.find((r) => r.status !== 'ok' || r.stale)?.reason ?? 'UNREACHABLE';
  const firstCheckRepo = board.github.repos.find((r) => r.status !== 'ok' || r.stale || Boolean(r.failuresReason));
  const firstCheckReason = firstCheckRepo?.failuresReason ?? firstCheckRepo?.reason ?? 'UNREACHABLE';

  const workingSrc = resolveBoardSource(
    { kind: 'claude_task', readable: claude.status === 'ok', reason: claude.status, timestampIso: claude.writtenAtIso, locale },
    now,
  );
  // Combines Claude's self-reported tasks with DB approvals; lower-certainty source wins.
  const needsYouSrc = resolveBoardSource(
    { kind: 'claude_task', readable: claude.status === 'ok', reason: claude.status, timestampIso: claude.writtenAtIso, locale },
    now,
  );
  const openPrsSrc = resolveBoardSource(
    {
      kind: 'github_pr',
      readable: c.openPrs !== null,
      reason: firstRepoReason,
      timestampIso: newestValidIso(readableRepos.map((r) => r.measuredAtIso)),
      locale,
    },
    now,
  );
  const failingSrc = resolveBoardSource(
    {
      kind: 'github_check',
      readable: checkRepos.length > 0,
      reason: firstCheckReason,
      useMissingReason: true,
      timestampIso: newestValidIso(checkRepos.map((r) => r.measuredAtIso)),
      locale,
    },
    now,
  );
  const partialSrc = resolveBoardSource(
    { kind: 'github_check', readable: false, reasonText: c.missingReasons.join(' · '), locale },
    now,
  );

  const en = locale === 'en';
  return (
    <div>
      <dl className="dev-board-counts" data-testid="dev-board-counts">
        <Count label={en ? 'Working' : '작업 중'} value={c.working} source={workingSrc} isNoir={isNoir} />
        <Count label={en ? 'Needs your input' : '내 확인'} value={c.needsYou} source={needsYouSrc} isNoir={isNoir} tone="ask" />
        <Count label={locale === 'ko' ? '열린 PR' : 'Open PRs'} value={formatOpenPrCount(c, locale)} source={openPrsSrc} isNoir={isNoir} />
        <Count label={en ? 'Failed checks' : '실패한 검사'} value={c.failing} source={failingSrc} isNoir={isNoir} tone="bad" />
      </dl>
      {c.missingRepos.length > 0 && (
        <p className="dev-board-note" data-testid="dev-board-partial">
          <SourceTag info={partialSrc} isNoir={isNoir} />
          {en
            ? `Checks for ${c.missingRepos.join(', ')} could not be read and are excluded from failed checks. ${c.missingReasons.join(' · ')}`
            : `${c.missingRepos.join(', ')} 저장소의 검사 기록을 읽지 못해 실패한 검사 수에 들어가지 않았어요. ${c.missingReasons.join(' · ')}`}
        </p>
      )}
    </div>
  );
}

/** Newest measured time among the repositories that could be read. */
function measuredAt(board: DevBoardDto): string | null {
  return newestValidIso(board.github.repos.map((r) => r.measuredAtIso));
}

interface StripProps {
  readonly state: DevLiveBoardState;
  readonly isNoir: boolean;
  readonly collapsed: boolean;
  readonly onToggle: () => void;
  readonly onOpen: () => void;
}

function Activity({ state, isNoir, folded = false }: { state: DevLiveBoardState; isNoir: boolean; folded?: boolean }) {
  const { activityEntries: { rows, needsYou }, copy } = state;
  const decisions = folded ? needsYou.slice(0, 1) : needsYou;
  const lines = [
    ...decisions.map((entry) => ({ text: `${copy.decision} · ${entry.text}`, source: entry.source, ask: true })),
    ...rows.map((entry) => ({ text: entry.text, source: entry.source, ask: false })),
  ];
  if (!lines.length) return null;
  return (
    <section className="dev-board-section dev-board-activity" data-testid="dev-board-activity" aria-label={copy.title}>
      {!folded && <h3>{copy.title}</h3>}
      <ul className="dev-board-tasks">
        {(folded ? lines.slice(0, 2) : lines).map((line, i) => (
          <li key={i} data-tone={line.ask ? 'ask' : undefined} data-source={line.source.kind}>
            <span className="dev-board-task-main">
              <SourceTag info={line.source} isNoir={isNoir} />
              <span className={folded ? 'dev-board-ellipsis' : undefined}>{line.text}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Small board in the top-left corner of the office. */
export const DevLiveBoardStrip: React.FC<StripProps> = ({ state, isNoir, collapsed, onToggle, onOpen }) => {
  const [keyOpen, setKeyOpen] = useState(false);
  const { status, board, lock, locale, copy, now, recentEndedTasks } = state;
  const en = locale === 'en';
  const claude = board?.claude ?? NO_CLAUDE;
  const active = claude.tasks.filter((t) => t.state === 'needs_you' || t.state === 'working');
  const shown = [...active].sort((a, b) => Number(b.state === 'needs_you') - Number(a.state === 'needs_you')).slice(0, 4);
  const live = board?.github.repos.find((r) => r.id === 'invtry')?.production?.filter((p) => p.deployedAtIso) ?? [];
  const keyCounts = computeBoardKeyCounts({
    board,
    status,
    lock,
    activityEntries: state.activityEntries,
    recentEndedTasks,
    locale,
    now,
  });
  const claudeMissingSrc = resolveBoardSource(
    { kind: 'claude_task', readable: false, reason: claude.status, timestampIso: claude.writtenAtIso, locale },
    now,
  );
  const errorSrc = resolveBoardSource({ kind: 'github_repo', readable: false, reasonText: copy.errorReason, locale }, now);

  return (
    <section
      className={`dev-board dev-board-strip exec-slice-mission-strip ${isNoir ? 'is-noir' : 'is-day'}`}
      data-collapsed={collapsed}
      data-testid="dev-board-strip"
      aria-label={copy.board}
    >
      <SourceKey counts={keyCounts} copy={copy} isNoir={isNoir} open={keyOpen} onToggle={() => setKeyOpen((prev) => !prev)} />
      <header className="dev-board-head">
        <button type="button" className="dev-board-title" aria-expanded={!collapsed} onClick={onToggle}>
          {copy.board} <span aria-hidden="true">{collapsed ? '▾' : '▴'}</span>
        </button>
        {!collapsed && board && (
          <button type="button" className="dev-board-link" data-testid="dev-board-open" onClick={onOpen}>
            {copy.open}
          </button>
        )}
      </header>
      {collapsed && board && <Activity state={state} isNoir={isNoir} folded />}
      {/* A sign-in that did not open the board says so even on the folded phone strip. */}
      {status === 'locked' && (!collapsed || (lock !== null && lock.kind !== 'signed_out')) && (
        <Locked lock={lock} copy={copy} locale={locale} isNoir={isNoir} />
      )}
      {!collapsed && (
        <>
          {status === 'loading' && <p className="dev-board-note">{copy.loadingLabel}</p>}
          {status === 'error' && (
            <p className="dev-board-note" role="status">
              <SourceTag info={errorSrc} isNoir={isNoir} />
              {copy.errorReason}.{board ? (en ? ' Showing the last read values below.' : ' 아래는 마지막으로 읽은 값이에요.') : ''}
            </p>
          )}
          {board && (
            <>
              <Activity state={state} isNoir={isNoir} />
              <Counts board={board} locale={locale} now={now} isNoir={isNoir} />
              {claude.status !== 'ok' ? (
                <p className="dev-board-note">
                  <SourceTag info={claudeMissingSrc} isNoir={isNoir} />
                  {claudeReasonText(claude.status, locale)}
                </p>
              ) : (
                shown.length > 0 && (
                  <ul className="dev-board-tasks">
                    {shown.map((t) => {
                      const src = resolveBoardSource(
                        { kind: 'claude_task', readable: true, timestampIso: t.updatedAtIso ?? claude.writtenAtIso, outcome: t.state, locale },
                        now,
                      );
                      return (
                        <li key={t.title} data-source={src.kind}>
                          <span className="dev-board-task-main">
                            <SourceTag info={src} isNoir={isNoir} />
                            <span className="dev-board-ellipsis">{t.title}</span>
                          </span>
                          <span className="dev-board-state" data-tone={t.state === 'needs_you' ? 'ask' : undefined}>
                            {taskStateLabel(t.state, locale)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )
              )}
              {recentEndedTasks.length > 0 && (
                <RecentEndedList
                  tasks={recentEndedTasks}
                  locale={locale}
                  copy={copy}
                  now={now}
                  isNoir={isNoir}
                  limit={3}
                  stale={state.recentEndedStale}
                  lastCheckedIso={state.recentEndedLastCheckedIso}
                />
              )}
              <p className="dev-board-foot">
                {live.length > 0 && (
                  <span>
                    <SourceTag
                      info={resolveBoardSource({ kind: 'github_deploy', readable: true, timestampIso: newestValidIso(live.map((p) => p.deployedAtIso)), locale }, now)}
                      isNoir={isNoir}
                    />
                    {en ? 'Deploy ' : '배포 '}{live.map((p) => `${p.labelKo} ${seoulTime(p.deployedAtIso, now, locale)}`).join(' · ')}
                  </span>
                )}
                <span>
                  <SourceTag
                    info={resolveBoardSource({ kind: 'github_repo', readable: board.github.repos.some((r) => r.status === 'ok'), reason: board.github.repos[0]?.reason, timestampIso: measuredAt(board), locale }, now)}
                    isNoir={isNoir}
                  />
                  GitHub {seoulTime(measuredAt(board), now, locale)} {en ? 'measured' : '측정'}
                </span>
                {claude.status === 'ok' && (
                  <span>
                    <SourceTag
                      info={resolveBoardSource({ kind: 'claude_task', readable: true, timestampIso: claude.writtenAtIso, locale }, now)}
                      isNoir={isNoir}
                    />
                    {en ? 'Tasks ' : '작업 '}{seoulTime(claude.writtenAtIso, now, locale)} {en ? 'written' : '기록'}
                  </span>
                )}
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

function RepoTables({ repo, locale, now, isNoir }: { repo: BoardRepo; locale: DevHqLocale; now: number; isNoir: boolean }) {
  const en = locale === 'en';
  const cutout = symbolCutout(isNoir);
  const when = en
    ? `${seoulTime(repo.measuredAtIso, now, locale)} measured${repo.stale ? ' · unread since' : ''}`
    : `${seoulTime(repo.measuredAtIso, now, locale)} 측정${repo.stale ? ' · 이후 읽지 못함' : ''}`;
  if (repo.status !== 'ok') {
    const src = resolveBoardSource({ kind: 'github_repo', readable: false, reason: repo.reason, timestampIso: repo.measuredAtIso, locale }, now);
    return (
      <Section title={en ? `${repo.labelKo} repository` : `${repo.labelKo} 저장소`} when={when}>
        <p className="dev-board-note" data-testid={`dev-board-unreadable-${repo.id}`}>
          <SourceTag info={src} isNoir={isNoir} />
          {readReasonText(repo.reason, locale)}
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
      {repo.stale && (
        <p className="dev-board-note">
          <SourceTag
            info={resolveBoardSource({ kind: 'github_repo', readable: false, reason: repo.reason, timestampIso: repo.measuredAtIso, locale }, now)}
            isNoir={isNoir}
          />
          {repo.labelKo}: {readReasonText(repo.reason, locale)}.{en ? ' Showing the last read values below.' : ' 아래는 마지막으로 읽은 값이에요.'}
        </p>
      )}
      <Section title={en ? `${repo.labelKo} failed checks` : `${repo.labelKo} 실패한 검사`} when={when}>
        {repo.failuresReason ? (
          <p className="dev-board-note">
            <SourceTag
              info={resolveBoardSource({ kind: 'github_check', readable: false, reason: repo.failuresReason, timestampIso: repo.measuredAtIso, locale }, now)}
              isNoir={isNoir}
            />
            {readReasonText(repo.failuresReason, locale)}
          </p>
        ) : failures.length === 0 ? (
          <p className="dev-board-note">
            <SourceTag
              info={resolveBoardSource({ kind: 'github_check', readable: true, timestampIso: repo.measuredAtIso, outcome: 'passed', locale }, now)}
              isNoir={isNoir}
            />
            {en ? 'No checks are failing right now.' : '지금 실패한 채로 남은 검사는 없어요.'}
            {repo.failuresSinceIso
              ? en
                ? ` (main runs since ${seoulTime(repo.failuresSinceIso, now, locale)})`
                : ` (main은 ${seoulTime(repo.failuresSinceIso, now, locale)}부터의 실행 기준)`
              : ''}
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>{en ? 'Check' : '검사'}</th>
                <th>{en ? 'Where' : '위치'}</th>
                <th>{en ? 'Failed at' : '실패 시각'}</th>
              </tr>
            </thead>
            <tbody>
              {failures.map((f) => {
                const src = resolveBoardSource({ kind: 'github_check', readable: true, timestampIso: f.failedAtIso, outcome: 'failed', locale }, now);
                return (
                  <tr key={`${f.where}-${f.name}`} data-source={src.kind}>
                    <td>
                      <SourceTag info={src} isNoir={isNoir} />
                      {f.url ? <a href={f.url} target="_blank" rel="noopener noreferrer">{f.name}</a> : f.name}
                    </td>
                    <td className="is-fit">{f.where}{f.retrying ? (en ? ' · retrying' : ' · 재시도 중') : ''}</td>
                    <td className="is-fit" data-tone="bad">
                      <span className="dev-board-outcome">
                        <StateShapeSvg state="failed" size={12} cutoutColor={cutout} />
                        <span>{seoulTime(f.failedAtIso, now, locale)}</span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Section>
      <Section title={en ? `${repo.labelKo} open PRs` : `${repo.labelKo} 열린 PR`} when={when}>
        {openPrs.length === 0 ? (
          <p className="dev-board-note">
            <SourceTag
              info={resolveBoardSource({ kind: 'github_pr', readable: true, timestampIso: repo.measuredAtIso, locale }, now)}
              isNoir={isNoir}
            />
            {en ? 'No open PRs.' : '열린 PR이 없어요.'}
          </p>
        ) : (
          <table data-testid={`dev-board-open-${repo.id}`}>
            <thead>
              <tr>
                <th>PR</th>
                <th>{en ? 'Checks' : '검사'}</th>
                <th>{en ? 'Updated' : '갱신'}</th>
              </tr>
            </thead>
            <tbody>
              {openPrs.map((pr) => {
                const src = resolveBoardSource({ kind: 'github_pr', readable: pr.checks.state !== 'unreadable', timestampIso: pr.updatedAtIso, outcome: pr.checks.state, locale }, now);
                return (
                  <tr key={pr.number} data-source={src.kind}>
                    <td>
                      <SourceTag info={src} isNoir={isNoir} />
                      <PrLink {...pr} />{pr.draft ? (en ? ' (draft)' : ' (초안)') : ''}
                    </td>
                    <td className="is-fit" data-tone={pr.checks.state === 'failed' ? 'bad' : undefined}>
                      <span className="dev-board-outcome">
                        <StateShapeSvg state={checkStateToSymbolState(pr.checks.state)} size={12} cutoutColor={cutout} />
                        <span>{checkStateLabel(pr.checks.state, locale)}</span>
                      </span>
                    </td>
                    <td className="is-fit">{seoulTime(pr.updatedAtIso, now, locale)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Section>
      <Section title={en ? `${repo.labelKo} recent merges` : `${repo.labelKo} 최근 병합`} when={when}>
        {repo.mergedReason ? (
          <p className="dev-board-note">
            <SourceTag
              info={resolveBoardSource({ kind: 'github_pr', readable: false, reason: repo.mergedReason, timestampIso: repo.measuredAtIso, locale }, now)}
              isNoir={isNoir}
            />
            {readReasonText(repo.mergedReason, locale)}
          </p>
        ) : merged.length === 0 ? (
          <p className="dev-board-note">
            <SourceTag
              info={resolveBoardSource({ kind: 'github_pr', readable: true, timestampIso: repo.measuredAtIso, locale }, now)}
              isNoir={isNoir}
            />
            {en ? 'No recently merged PRs.' : '최근 병합한 PR이 없어요.'}
          </p>
        ) : (
          <table data-testid={`dev-board-merged-${repo.id}`}>
            <thead>
              <tr>
                <th>PR</th>
                <th>{en ? 'Merged' : '병합'}</th>
                <th>{en ? 'Deploy' : '배포'}</th>
              </tr>
            </thead>
            <tbody>
              {merged.map((pr) => {
                const deploy = deployText(pr.deploy, locale);
                const hasUnknownDeploy = pr.deploy.some((d) => d.state === 'unknown');
                const src = resolveBoardSource(
                  { kind: 'github_pr', readable: true, timestampIso: pr.mergedAtIso, outcome: hasUnknownDeploy ? 'unknown' : 'passed', locale },
                  now,
                );
                return (
                  <tr key={pr.number} data-source={src.kind}>
                    <td>
                      <SourceTag info={src} isNoir={isNoir} />
                      <PrLink {...pr} />
                    </td>
                    <td className="is-fit">{seoulTime(pr.mergedAtIso, now, locale)}</td>
                    <td className="is-fit" data-tone={deploy.waiting ? 'ask' : undefined}>{deploy.text}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Section>
      <Section title={en ? `${repo.labelKo} production deploy` : `${repo.labelKo} 운영 배포`} when={when}>
        <table>
          <thead>
            <tr>
              <th>{en ? 'Target' : '대상'}</th>
              <th>{en ? 'Live version' : '지금 라이브인 버전'}</th>
              <th>{en ? 'Deployed at' : '배포 시각'}</th>
            </tr>
          </thead>
          <tbody>
            {production.map((p) => {
              const src = resolveBoardSource(
                { kind: 'github_deploy', readable: p.ok, reason: p.reason, timestampIso: p.deployedAtIso, outcome: p.sha ? 'live' : 'unknown', expectsOutcome: true, locale },
                now,
              );
              return (
                <tr key={p.target} data-source={src.kind}>
                  <td className="is-fit">
                    <SourceTag info={src} isNoir={isNoir} />
                    {p.labelKo}
                  </td>
                  <td>
                    {!p.ok ? readReasonText(p.reason, locale) : p.sha ? (
                      <><span className="dev-board-num">{p.sha.slice(0, 7)}</span> {p.title}</>
                    ) : en ? 'No deploy record on GitHub' : 'GitHub에 배포 기록이 없어요'}
                  </td>
                  <td className="is-fit">{p.deployedAtIso ? seoulTime(p.deployedAtIso, now, locale) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {repo.mainChecks && (
          <p className="dev-board-note" data-tone={repo.mainChecks.state === 'failed' ? 'bad' : undefined}>
            <SourceTag
              info={resolveBoardSource(
                { kind: 'github_check', readable: repo.mainChecks.state !== 'unreadable', timestampIso: repo.mainChecks.atIso ?? repo.measuredAtIso, outcome: repo.mainChecks.state, expectsOutcome: true, locale },
                now,
              )}
              isNoir={isNoir}
            />
            <span className="dev-board-outcome">
              <StateShapeSvg state={checkStateToSymbolState(repo.mainChecks.state)} size={12} cutoutColor={cutout} />
              <span>
                {en
                  ? `Latest main commit check: ${checkStateLabel(repo.mainChecks.state, locale)}`
                  : `main 최신 커밋 검사: ${checkStateLabel(repo.mainChecks.state, locale)}`}
              </span>
            </span>
          </p>
        )}
      </Section>
    </>
  );
}

/** Full board, shown as the first tab of the right-hand monitor. */
export const DevLiveBoardPanel: React.FC<{ state: DevLiveBoardState; isNoir: boolean }> = ({ state, isNoir }) => {
  const [keyOpen, setKeyOpen] = useState(false);
  const { status, board, lock, locale, copy, now, recentEndedTasks } = state;
  const en = locale === 'en';
  const claude = board?.claude ?? NO_CLAUDE;
  const writtenMs = Date.parse(claude.writtenAtIso ?? '');
  const old = Number.isFinite(writtenMs) && now - writtenMs > TASKS_OLD_AFTER_MS;
  const asks = claude.tasks.filter((t) => t.state === 'needs_you');
  const others = claude.tasks.filter((t) => t.state !== 'needs_you');
  const written = en
    ? `${seoulTime(claude.writtenAtIso, now, locale)} written${old ? ' · not updated for over 6h' : ''}`
    : `${seoulTime(claude.writtenAtIso, now, locale)} 기록${old ? ' · 6시간 넘게 갱신 안 됨' : ''}`;
  const keyCounts = computeBoardKeyCounts({
    board,
    status,
    lock,
    activityEntries: state.activityEntries,
    recentEndedTasks,
    locale,
    now,
  });
  const claudeMissingSrc = resolveBoardSource(
    { kind: 'claude_task', readable: false, reason: claude.status, timestampIso: claude.writtenAtIso, locale },
    now,
  );
  const errorSrc = resolveBoardSource({ kind: 'github_repo', readable: false, reasonText: copy.errorReason, locale }, now);

  return (
    <div className={`dev-board dev-board-panel ${isNoir ? 'is-noir' : 'is-day'}`} data-testid="dev-board-panel">
      <SourceKey counts={keyCounts} copy={copy} isNoir={isNoir} open={keyOpen} onToggle={() => setKeyOpen((prev) => !prev)} testId="dev-panel-source-key" />
      {status === 'locked' && <Locked lock={lock} copy={copy} locale={locale} isNoir={isNoir} />}
      {status === 'loading' && !board && <p className="dev-board-note">{copy.loadingLabel}</p>}
      {status === 'error' && (
        <p className="dev-board-note" role="status">
          <SourceTag info={errorSrc} isNoir={isNoir} />
          {copy.errorReason}.{board ? (en ? ' Showing the last read values below.' : ' 아래는 마지막으로 읽은 값이에요.') : ''}
        </p>
      )}
      {board && (
        <>
          <Activity state={state} isNoir={isNoir} />
          <Counts board={board} locale={locale} now={now} isNoir={isNoir} />
          <RecentEndedList
            tasks={recentEndedTasks}
            locale={locale}
            copy={copy}
            now={now}
            isNoir={isNoir}
            stale={state.recentEndedStale}
            lastCheckedIso={state.recentEndedLastCheckedIso}
          />
          <Section title={en ? 'Needs your input' : '내 확인이 필요한 것'} when={claude.status === 'ok' ? written : undefined}>
            {claude.status !== 'ok' && (
              <p className="dev-board-note">
                <SourceTag info={claudeMissingSrc} isNoir={isNoir} />
                {claudeReasonText(claude.status, locale)}
              </p>
            )}
            {claude.status === 'ok' && asks.length + board.approvals.count === 0 && (
              <p className="dev-board-note">{en ? 'Nothing waiting.' : '기다리는 항목이 없어요.'}</p>
            )}
            {asks.length + board.approvals.items.length > 0 && (
              <table>
                <thead>
                  <tr>
                    <th>{en ? 'Item' : '항목'}</th>
                    <th>{en ? 'Action' : '할 일'}</th>
                  </tr>
                </thead>
                <tbody>
                  {asks.map((t) => {
                    const src = resolveBoardSource({ kind: 'claude_task', readable: true, timestampIso: t.updatedAtIso ?? claude.writtenAtIso, outcome: t.state, locale }, now);
                    return (
                      <tr key={t.title} data-source={src.kind}>
                        <td>
                          <SourceTag info={src} isNoir={isNoir} />
                          {t.title}
                        </td>
                        <td data-tone="ask">{t.needs || t.step || (en ? 'Review' : '확인')}</td>
                      </tr>
                    );
                  })}
                  {board.approvals.items.map((a) => {
                    const src = resolveBoardSource({ kind: 'approval', readable: true, timestampIso: a.createdAtIso ?? board.approvals.measuredAtIso, locale }, now);
                    return (
                      <tr key={a.id} data-source={src.kind}>
                        <td>
                          <SourceTag info={src} isNoir={isNoir} />
                          {a.title}
                        </td>
                        <td data-tone="ask">{en ? 'Approve in /dev inbox' : '/dev 인박스에서 결재'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {board.approvals.count > board.approvals.items.length && (
              <p className="dev-board-note">
                {en
                  ? `Showing ${board.approvals.items.length} of ${board.approvals.count} inbox approvals.`
                  : `인박스 결재 ${board.approvals.count}건 중 ${board.approvals.items.length}건만 보여요.`}
              </p>
            )}
          </Section>
          {claude.status === 'ok' && (
            <Section title={en ? 'Claude tasks' : 'Claude 작업'} when={written}>
              {others.length === 0 ? (
                <p className="dev-board-note">{en ? 'No tasks in progress.' : '진행 중인 작업이 없어요.'}</p>
              ) : (
                <table data-testid="dev-board-tasks">
                  <thead>
                    <tr>
                      <th>{en ? 'Task' : '작업'}</th>
                      <th>{en ? 'Current step' : '지금 단계'}</th>
                      <th>{en ? 'Status' : '상태'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {others.map((t) => {
                      const src = resolveBoardSource({ kind: 'claude_task', readable: true, timestampIso: t.updatedAtIso ?? claude.writtenAtIso, outcome: t.state, locale }, now);
                      return (
                        <tr key={t.title} data-source={src.kind}>
                          <td>
                            <SourceTag info={src} isNoir={isNoir} />
                            {t.title}{t.project ? <small>{t.project}</small> : null}
                          </td>
                          <td>{t.step || '—'}{t.updatedAtIso ? <small>{seoulTime(t.updatedAtIso, now, locale)}</small> : null}</td>
                          <td className="is-fit" data-tone={t.state === 'blocked' ? 'bad' : undefined}>{taskStateLabel(t.state, locale)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </Section>
          )}
          {board.github.repos.map((repo) => (
            <RepoTables key={repo.id} repo={repo} locale={locale} now={now} isNoir={isNoir} />
          ))}
          {claude.engines.length > 0 && (
            <Section title={en ? 'AI engine quota left' : 'AI 엔진 남은 한도'}>
              <table data-testid="dev-board-engines">
                <thead>
                  <tr>
                    <th>{en ? 'Engine' : '엔진'}</th>
                    <th>{en ? '5h' : '5시간'}</th>
                    <th>{en ? 'Weekly' : '주간'}</th>
                    <th>{en ? 'Measured' : '잰 시각'}</th>
                  </tr>
                </thead>
                <tbody>
                  {claude.engines.map((e) => {
                    const anyQuota = e.fiveHourLeftPct !== null || e.weeklyLeftPct !== null;
                    const src = resolveBoardSource(
                      { kind: 'claude_engine', readable: anyQuota, reason: anyQuota ? undefined : 'unreadable', timestampIso: e.measuredAtIso ?? claude.writtenAtIso, locale },
                      now,
                    );
                    return (
                      <tr key={e.name} data-source={src.kind}>
                        <td>
                          <SourceTag info={src} isNoir={isNoir} />
                          {e.name}
                        </td>
                        <td className="is-fit">{e.fiveHourLeftPct === null ? (en ? 'Unreadable' : '읽지 못함') : `${e.fiveHourLeftPct}%`}</td>
                        <td className="is-fit">{e.weeklyLeftPct === null ? (en ? 'Unreadable' : '읽지 못함') : `${e.weeklyLeftPct}%`}</td>
                        <td className="is-fit">{seoulTime(e.measuredAtIso, now, locale)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Section>
          )}
          <p className="dev-board-note">
            {en
              ? `Screen refreshes every 30s and GitHub every ${board.github.refreshSeconds < 60 ? `${board.github.refreshSeconds}s` : `${Math.round(board.github.refreshSeconds / 60)}m`}. Times are in Seoul time.`
              : `화면은 30초마다, GitHub 값은 ${board.github.refreshSeconds < 60 ? `${board.github.refreshSeconds}초` : `${Math.round(board.github.refreshSeconds / 60)}분`}마다 새로 읽어요. 시각은 서울 기준이에요.`}
          </p>
        </>
      )}
    </div>
  );
};
