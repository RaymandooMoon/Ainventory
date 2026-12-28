/** Presentational pieces of the Charm view (A+B combined: focus ring, pack badge, adaptive Watch/Widget previews). */
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { HqLang } from '../hqCopy.ts';
import { CHARM_COPY, charmActivityLabel, charmStateLabel, charmWatchStateLabel, fillCharmCopy } from './charmCopy.ts';
import type { CharmAgent, CharmDecisionError } from './charmApi.ts';
import { charmActivityTime, charmWorkLines, charmWorkTime, mayBeCutApproval, outfitTone } from './charmModel.ts';
import type { CharmApproval, CharmAuditEntry, CharmMood, CharmProgress, CharmState, CharmSurfaceMode, CharmWorkLogEntry } from './charmModel.ts';
import type { CharmPackSummary } from './charmPack.ts';
import { PixelAvatar } from '../avatar/PixelAvatar.tsx';
import { CharmFigure } from './CharmFigure.tsx';

const initials = (name: string) => name.split(/\s+/).map((w) => w[0] ?? '').join('').slice(0, 2) || '?';

export function CharmHeader({ agent, progress, lang, onOffice }: { agent: CharmAgent; progress: CharmProgress; lang: HqLang; onOffice: () => void }) {
  const t = CHARM_COPY[lang];
  return (
    <header className="hq-charm-header">
      <a className="hq-charm-icon-btn" href="/hq" aria-label={t.back}>‹</a>
      <div className="hq-charm-who">
        <strong>{agent.displayName}</strong>
        <small>{fillCharmCopy(t.subtitle, { tasks: progress.tasks, streak: progress.streakDays })}</small>
      </div>
      <button type="button" className="hq-charm-pill-btn" data-testid="hq-charm-office" onClick={onOffice}>{t.wholeOffice}</button>
    </header>
  );
}

export function CharmSurfaceToggle({
  mode,
  lang,
  onChange,
}: {
  mode: CharmSurfaceMode;
  lang: HqLang;
  onChange: (next: CharmSurfaceMode) => void;
}) {
  const t = CHARM_COPY[lang];
  return (
    <div className="hq-charm-mode-bar">
      <span className="hq-charm-mode-label">{t.surfaceLabel}</span>
      <div className="hq-charm-surface-toggle" role="group" aria-label={t.viewToggleLabel} data-testid="hq-charm-surface-toggle">
        <button
          type="button"
          className={mode === 'phone' ? 'is-on' : undefined}
          aria-pressed={mode === 'phone'}
          data-testid="hq-charm-mode-phone"
          onClick={() => onChange('phone')}
        >
          {t.phoneMode}
        </button>
        <button
          type="button"
          className={mode === 'watch' ? 'is-on' : undefined}
          aria-pressed={mode === 'watch'}
          data-testid="hq-charm-mode-watch"
          onClick={() => onChange('watch')}
        >
          {t.watchMode}
        </button>
      </div>
    </div>
  );
}

export function CharmFocusRing({
  state,
  progressPct,
  size = 252,
  strokeWidth = 3.5,
  className,
  children,
}: {
  state: CharmState;
  progressPct: number;
  size?: number;
  strokeWidth?: number;
  className?: string;
  children: ReactNode;
}) {
  const clamped = Math.max(0, Math.min(100, progressPct));
  const r = (size - strokeWidth * 2 - 4) / 2;
  const circumference = 2 * Math.PI * r;
  const dashOffset = circumference * (1 - clamped / 100);
  const center = size / 2;
  return (
    <div
      className={`hq-charm-ring is-${state.toLowerCase()}${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size }}
      data-testid="hq-charm-focus-ring"
    >
      <svg className="hq-charm-ring-svg" viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle className="hq-charm-ring-track" cx={center} cy={center} r={r} strokeWidth={strokeWidth} />
        <circle
          className="hq-charm-ring-arc"
          cx={center}
          cy={center}
          r={r}
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          transform={`rotate(-90 ${center} ${center})`}
        />
      </svg>
      <div className="hq-charm-ring-halo" aria-hidden="true" />
      <div className="hq-charm-ring-content">{children}</div>
    </div>
  );
}

export function CharmAdaptivePreviews({
  agent,
  mood,
  progress,
  pack,
  pendingCount,
  lang,
  onSelectWatch,
}: {
  agent: CharmAgent;
  mood: CharmMood;
  progress: CharmProgress;
  pack: CharmPackSummary;
  pendingCount: number;
  lang: HqLang;
  onSelectWatch: () => void;
}) {
  const t = CHARM_COPY[lang];
  const watchShort = charmWatchStateLabel(lang, mood.state);
  const stateText = charmStateLabel(lang, mood.state);
  const widgetCaption = pendingCount > 0
    ? fillCharmCopy(t.widgetWaiting, { name: agent.displayName, n: pendingCount })
    : fillCharmCopy(t.widgetState, { name: agent.displayName, state: stateText });
  const packCaption = pack.ok
    ? fillCharmCopy(t.packSize, { v: pack.version, kb: pack.kbLabel })
    : t.packUnavailable;
  return (
    <section className="hq-charm-previews-wrap" data-testid="hq-charm-previews">
      <h2 className="hq-charm-previews-title">{t.smallerScreens}</h2>
      <div className="hq-charm-previews">
        <button
          type="button"
          className={`hq-charm-preview-card hq-charm-watch-card is-${mood.state.toLowerCase()}`}
          aria-label={fillCharmCopy(t.watchPreviewLabel, { name: agent.displayName, state: stateText })}
          data-testid="hq-charm-watch-tile"
          onClick={onSelectWatch}
        >
          <CharmFocusRing state={mood.state} progressPct={progress.progressPct} size={116} strokeWidth={3} className="is-mini">
            <PixelAvatar appearance={agent.appearance} pose={mood.pose} scale={1.5} />
          </CharmFocusRing>
          <strong className="hq-charm-watch-label">{watchShort}</strong>
        </button>
        <button
          type="button"
          className={`hq-charm-preview-card hq-charm-widget-card is-${mood.state.toLowerCase()}`}
          aria-label={fillCharmCopy(t.widgetPreviewLabel, { name: agent.displayName })}
          data-testid="hq-charm-widget-card"
          onClick={onSelectWatch}
        >
          <div className="hq-charm-widget-frame">
            <PixelAvatar appearance={agent.appearance} pose={mood.pose} scale={1.5} />
            <span className="hq-charm-widget-pill">{widgetCaption}</span>
          </div>
          <small className="hq-charm-widget-meta">{packCaption}</small>
        </button>
      </div>
    </section>
  );
}

export function CharmRoster({
  agents,
  moods,
  index,
  onPick,
}: {
  agents: CharmAgent[];
  moods: CharmMood[];
  index: number;
  onPick: (i: number) => void;
}) {
  return (
    <nav className="hq-charm-roster" aria-label="AI">
      {agents.map((agent, i) => (
        <button
          key={agent.id}
          type="button"
          className={`hq-charm-roster-item${i === index ? ' is-on' : ''}${moods[i]?.state === 'APPROVAL_REQUEST' ? ' is-waiting' : ''}`}
          aria-current={i === index ? 'true' : undefined}
          onClick={() => onPick(i)}
        >
          <i aria-hidden="true">{initials(agent.displayName)}</i>
          <span>{agent.displayName}</span>
        </button>
      ))}
    </nav>
  );
}

function Fidget({ label }: { label: string }) {
  const [left, setLeft] = useState(3);
  return (
    <div className="hq-charm-fidget">
      <button type="button" className="hq-charm-bubble" data-testid="hq-charm-fidget" onClick={() => setLeft((n) => (n <= 1 ? 3 : n - 1))}>
        {left}
      </button>
      <span>{label}</span>
    </div>
  );
}

export function CharmApprovalCard({
  approval,
  lang,
  busy,
  error,
  onDecide,
  onSnooze,
  onRefresh,
}: {
  approval: CharmApproval;
  lang: HqLang;
  busy: boolean;
  error: CharmDecisionError | null;
  onDecide: (decision: 'approved' | 'rejected') => void;
  onSnooze: () => void;
  onRefresh?: () => void;
}) {
  const t = CHARM_COPY[lang];
  const errorText = error === 'role' ? t.decideRole : error === 'already-decided' ? t.decideDone : error ? t.decideFailed : null;
  return (
    <div className="hq-charm-approval" data-testid="hq-charm-approval">
      <h2>{t.approvalTitle}</h2>
      <p><strong>{approval.title}</strong></p>
      {approval.detail ? <p className="hq-charm-approval-detail">{approval.detail}</p> : null}
      {mayBeCutApproval(approval) ? <p role="note">{t.approvalMayBeCut}</p> : null}
      <div className="hq-charm-actions">
        <button type="button" className="hq-charm-btn is-ghost" disabled={busy} data-testid="hq-charm-snooze" onClick={onSnooze}>{t.notNow}</button>
        <button type="button" className="hq-charm-btn" disabled={busy} data-testid="hq-charm-approve" onClick={() => onDecide('approved')}>{t.approve}</button>
      </div>
      <button type="button" className="hq-charm-link" disabled={busy} data-testid="hq-charm-decline" onClick={() => onDecide('rejected')}>{t.decline}</button>
      {errorText ? <p className="hq-charm-error" role="alert">{errorText}</p> : null}
      {onRefresh && (error === 'already-decided' || error === 'other') ? (
        <button type="button" className="hq-charm-link" disabled={busy} data-testid="hq-charm-approval-refresh" onClick={onRefresh}>
          {t.refresh}
        </button>
      ) : null}
      <Fidget label={t.fidget} />
    </div>
  );
}

export function CharmLookCard({
  agent,
  progress,
  lang,
  todayCostUsd,
  costSpike,
}: {
  agent: CharmAgent;
  progress: CharmProgress;
  lang: HqLang;
  todayCostUsd?: number | null;
  costSpike?: boolean;
}) {
  const t = CHARM_COPY[lang];
  const showSpend = todayCostUsd !== undefined;
  return (
    <div className="hq-charm-look">
      {showSpend ? (
        <div className="hq-charm-stats-row">
          <div className="hq-charm-stat-box" data-testid="hq-charm-spend">
            <span className="hq-charm-stat-label">{t.todayLabel}</span>
            {typeof todayCostUsd === 'number' ? (
              <>
                <strong className="hq-charm-stat-value">${todayCostUsd.toFixed(2)}</strong>
                <small className={costSpike ? 'is-alert' : undefined}>{costSpike ? t.spendHigh : t.spendNormal}</small>
              </>
            ) : (
              <>
                <strong className="hq-charm-stat-value">–</strong>
                <small>{t.spendNone}</small>
              </>
            )}
          </div>
          <div className="hq-charm-stat-box">
            <span className="hq-charm-stat-label">{t.lookShort}</span>
            <strong className="hq-charm-stat-value">{fillCharmCopy(t.percentLabel, { n: progress.progressPct })}</strong>
            <small>{fillCharmCopy(t.streakShort, { n: progress.streakDays })}</small>
          </div>
        </div>
      ) : null}
      <div className="hq-charm-look-row">
        <div className="hq-charm-swatch" style={{ background: outfitTone(agent.appearance) }} aria-hidden="true" />
        <div>
          <strong>{t.lookTitle}</strong>
          <small>{agent.appearanceReason ? `“${agent.appearanceReason}”` : t.lookNone}</small>
        </div>
      </div>
      <div className="hq-charm-progress">
        <span>{t.nextLook}</span>
        <span>
          {showSpend
            ? fillCharmCopy(t.tasksLeft, { n: progress.tasksToNextLook })
            : `${fillCharmCopy(t.tasksLeft, { n: progress.tasksToNextLook })} · ${fillCharmCopy(t.percentLabel, { n: progress.progressPct })}`}
        </span>
      </div>
      <div
        className="hq-charm-bar"
        role="progressbar"
        aria-label={fillCharmCopy(t.progressBarLabel, { level: progress.level })}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress.progressPct}
      >
        <i style={{ width: `${progress.progressPct}%` }} />
      </div>
    </div>
  );
}

export function CharmActivity({
  entries,
  auditForbidden = false,
  workLog = [],
  workLogError = false,
  onOlderWork,
  olderWork = null,
  onRetry,
  lang,
}: {
  entries: CharmAuditEntry[];
  auditForbidden?: boolean;
  workLog?: CharmWorkLogEntry[];
  workLogError?: boolean;
  /** Set while there may be older work to read. */
  onOlderWork?: () => void;
  olderWork?: 'loading' | 'failed' | null;
  onRetry?: () => void;
  lang: HqLang;
}) {
  const t = CHARM_COPY[lang];
  return (
    <section className="hq-charm-card" data-testid="hq-charm-activity">
      <h2>{t.activity}</h2>
      {auditForbidden ? (
        <p className="hq-charm-muted" data-testid="hq-charm-activity-forbidden">{t.activityForbidden}</p>
      ) : (
        <>
          {entries.length === 0 ? <p className="hq-charm-muted">{t.activityEmpty}</p> : null}
          <ol className="hq-charm-activity">
            {entries.map((entry) => (
              <li key={entry.id}>
                <time dateTime={entry.at}>{charmActivityTime(entry.at, lang)}</time>
                {charmActivityLabel(lang, entry.action)}
              </li>
            ))}
          </ol>
        </>
      )}
      <h2 style={{ marginTop: 16 }}>{t.pastWork}</h2>
      <p className="hq-charm-muted">{t.pastWorkNotice}</p>
      {workLogError ? (
        <div>
          <p className="hq-charm-muted" style={{ marginTop: 4 }} data-testid="hq-charm-work-log-error">{t.pastWorkLoadFailed}</p>
          {onRetry ? (
            <button type="button" className="hq-charm-pill-btn" style={{ marginTop: 8, marginLeft: 0 }} onClick={onRetry}>
              {t.retry}
            </button>
          ) : null}
        </div>
      ) : workLog.length === 0 ? (
        <p className="hq-charm-muted" style={{ marginTop: 4 }}>{t.pastWorkEmpty}</p>
      ) : (
        <>
        <ol className="hq-charm-activity" data-testid="hq-charm-work-log">
          {workLog.map((entry) => {
            const lines = charmWorkLines(entry, lang);
            return (
              <li key={entry.id} style={{ gridTemplateColumns: '1fr', gap: 4 }}>
                <time dateTime={entry.startedAt}>{charmWorkTime(entry, lang)}</time>
                <div>
                  <div>{lines.note}</div>
                  {lines.status ? <div className="hq-charm-muted">{lines.status}</div> : null}
                  {lines.result ? <div className="hq-charm-muted">{lines.result}</div> : null}
                </div>
              </li>
            );
          })}
        </ol>
        {olderWork === 'failed' ? <p className="hq-charm-muted" role="status">{t.pastWorkMoreFailed}</p> : null}
        {onOlderWork ? (
          <button
            type="button"
            className="hq-charm-pill-btn"
            style={{ marginTop: 8, marginLeft: 0 }}
            data-testid="hq-charm-work-log-more"
            aria-disabled={olderWork === 'loading'}
            onClick={onOlderWork}
          >
            {olderWork === 'failed' ? t.retry : t.pastWorkMore}
          </button>
        ) : null}
        </>
      )}
    </section>
  );
}

export function CharmOffice({
  agents,
  moods,
  index,
  lang,
  onPick,
}: {
  agents: CharmAgent[];
  moods: CharmMood[];
  index: number;
  lang: HqLang;
  onPick: (i: number) => void;
}) {
  const t = CHARM_COPY[lang];
  return (
    <>
      <header className="hq-charm-header">
        <div className="hq-charm-who">
          <strong>{t.wholeOffice}</strong>
          <small>{t.officeHint}</small>
        </div>
        <button type="button" className="hq-charm-pill-btn" onClick={() => onPick(index)}>{t.officeBack}</button>
      </header>
      <ul className="hq-charm-office" data-testid="hq-charm-office-grid">
      {agents.map((agent, i) => (
        <li key={agent.id}>
          <button type="button" className={`hq-charm-office-desk is-${moods[i].state.toLowerCase()}`} onClick={() => onPick(i)}>
            <CharmFigure pose={moods[i].pose} appearance={agent.appearance} gaze={{ x: 0, y: 0 }} reaction={null} costSpike={moods[i].costSpike} label={agent.displayName} scale={3} />
            <strong>{agent.displayName}</strong>
            <small>{charmStateLabel(lang, moods[i].state)}</small>
          </button>
        </li>
      ))}
      </ul>
    </>
  );
}
