/** Presentational pieces of the Charm view (mockup A with B's roster and activity, decision 12/11). */
import { useState } from 'react';
import type { HqLang } from '../hqCopy.ts';
import { CHARM_COPY, charmActivityLabel, charmStateLabel, fillCharmCopy } from './charmCopy.ts';
import type { CharmAgent, CharmDecisionError } from './charmApi.ts';
import { outfitTone } from './charmModel.ts';
import type { CharmApproval, CharmAuditEntry, CharmMood, CharmProgress } from './charmModel.ts';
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
}: {
  approval: CharmApproval;
  lang: HqLang;
  busy: boolean;
  error: CharmDecisionError | null;
  onDecide: (decision: 'approved' | 'rejected') => void;
  onSnooze: () => void;
}) {
  const t = CHARM_COPY[lang];
  const errorText = error === 'role' ? t.decideRole : error === 'already-decided' ? t.decideDone : error ? t.decideFailed : null;
  return (
    <div className="hq-charm-approval" data-testid="hq-charm-approval">
      <h2>{t.approvalTitle}</h2>
      <p>{approval.detail || approval.title}</p>
      <div className="hq-charm-actions">
        <button type="button" className="hq-charm-btn is-ghost" disabled={busy} data-testid="hq-charm-snooze" onClick={onSnooze}>{t.notNow}</button>
        <button type="button" className="hq-charm-btn" disabled={busy} data-testid="hq-charm-approve" onClick={() => onDecide('approved')}>{t.approve}</button>
      </div>
      <button type="button" className="hq-charm-link" disabled={busy} data-testid="hq-charm-decline" onClick={() => onDecide('rejected')}>{t.decline}</button>
      {errorText ? <p className="hq-charm-error" role="alert">{errorText}</p> : null}
      <Fidget label={t.fidget} />
    </div>
  );
}

export function CharmLookCard({ agent, progress, lang }: { agent: CharmAgent; progress: CharmProgress; lang: HqLang }) {
  const t = CHARM_COPY[lang];
  return (
    <div className="hq-charm-look">
      <div className="hq-charm-look-row">
        <div className="hq-charm-swatch" style={{ background: outfitTone(agent.appearance) }} aria-hidden="true" />
        <div>
          <strong>{t.lookTitle}</strong>
          <small>{agent.appearanceReason ? `“${agent.appearanceReason}”` : t.lookNone}</small>
        </div>
      </div>
      <div className="hq-charm-progress">
        <span>{t.nextLook}</span>
        <span>{fillCharmCopy(t.tasksLeft, { n: progress.tasksToNextLook })}</span>
      </div>
      <div className="hq-charm-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.progressPct}>
        <i style={{ width: `${progress.progressPct}%` }} />
      </div>
    </div>
  );
}

export function CharmActivity({ entries, lang }: { entries: CharmAuditEntry[]; lang: HqLang }) {
  const t = CHARM_COPY[lang];
  const time = (iso: string) => new Date(iso).toLocaleTimeString(lang === 'ko' ? 'ko-KR' : 'en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
  return (
    <section className="hq-charm-card" data-testid="hq-charm-activity">
      <h2>{t.activity}</h2>
      {entries.length === 0 ? <p className="hq-charm-muted">{t.activityEmpty}</p> : null}
      <ol className="hq-charm-activity">
        {entries.map((entry) => (
          <li key={entry.id}>
            <time dateTime={entry.at}>{time(entry.at)}</time>
            {charmActivityLabel(lang, entry.action)}
          </li>
        ))}
      </ol>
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
