/**
 * Charm view (masterplan F): one AI fills the screen, swipe to switch.
 * Behind VITE_HQ_CHARM=1 (see src/hq/hqView.ts); off by default.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import { resolveHqLang } from '../hqCopy.ts';
import type { HqLang } from '../hqCopy.ts';
import { HQ_CLIENT_BRAND } from '../hqBrand.ts';
import { charmDecisionError, decideCharmApproval, loadCharmData } from './charmApi.ts';
import type { CharmData, CharmDecisionError, CharmLoadState } from './charmApi.ts';
import { CHARM_COPY, charmBubble, charmStateLabel, charmWatchStateLabel, fillCharmCopy } from './charmCopy.ts';
import { buildCharmActivity, buildCharmWorkLog, computeCharmProgress, countPendingApprovals, deriveCharmMood, wrapCharmIndex } from './charmModel.ts';
import type { CharmReaction, CharmSurfaceMode } from './charmModel.ts';
import { buildCharmPackSummary } from './charmPack.ts';
import { CharmFigure } from './CharmFigure.tsx';
import {
  CharmActivity,
  CharmAdaptivePreviews,
  CharmApprovalCard,
  CharmFocusRing,
  CharmHeader,
  CharmLookCard,
  CharmOffice,
  CharmRoster,
  CharmSurfaceToggle,
} from './charmViews.tsx';
import { useCharmGestures } from './useCharmGestures.ts';
import './charm.css';

const REACTION_MS = 1600;

function useReaction() {
  const [reaction, setReaction] = useState<CharmReaction>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const react = useCallback((next: Exclude<CharmReaction, null>) => {
    if (timer.current) clearTimeout(timer.current);
    setReaction(next);
    void triggerHaptic(next === 'pet' ? 'light' : 'medium');
    timer.current = setTimeout(() => setReaction(null), REACTION_MS);
  }, []);
  return { reaction, react };
}

function useCharmData(fixedNow: Date | undefined) {
  const [loaded, setLoaded] = useState<{ state: CharmLoadState; at: Date } | null>(null);
  const reload = useCallback(async () => {
    const state = await loadCharmData();
    setLoaded({ state, at: fixedNow ?? new Date() });
  }, [fixedNow]);
  useEffect(() => {
    let alive = true;
    loadCharmData().then((state) => alive && setLoaded({ state, at: fixedNow ?? new Date() }));
    return () => {
      alive = false;
    };
  }, [fixedNow]);
  return { loaded, reload };
}

function CharmStage({ data, lang, now, onChanged }: { data: CharmData; lang: HqLang; now: Date; onChanged: () => Promise<void> }) {
  const t = CHARM_COPY[lang];
  const [index, setIndex] = useState(0);
  const [office, setOffice] = useState(false);
  const [surfaceMode, setSurfaceMode] = useState<CharmSurfaceMode>('phone');
  const [decision, setDecision] = useState<{ busy: boolean; error: CharmDecisionError | null }>({ busy: false, error: null });
  const [snoozed, setSnoozed] = useState<ReadonlySet<string>>(() => new Set());
  const { reaction, react } = useReaction();
  const onShake = useCallback(() => react('shake'), [react]);
  const count = data.agents.length;
  const visibleApprovals = useMemo(() => data.approvals.filter((a) => !snoozed.has(a.id)), [data.approvals, snoozed]);
  const moods = useMemo(
    // "Not now" only hides a request on this screen; it stays pending on the server.
    () => data.agents.map((a) => deriveCharmMood({ agentId: a.id, approvals: visibleApprovals, usage: data.usage, audit: data.audit, reported: a.reportedStatus, now })),
    [data, now, visibleApprovals]
  );
  const gestures = useCharmGestures({
    onNext: () => setIndex((i) => wrapCharmIndex(i, 1, count)),
    onPrevious: () => setIndex((i) => wrapCharmIndex(i, -1, count)),
    onPet: () => react('pet'),
    onShake,
    onZoomOut: () => setOffice(true),
  });
  const current = Math.min(index, count - 1);
  const agent = data.agents[current];
  const mood = moods[current];
  const approvalId = mood.pendingApproval?.id;
  useEffect(() => {
    if (approvalId) void triggerHaptic('warning');
  }, [approvalId]);
  const progress = useMemo(() => computeCharmProgress({ agentId: agent.id, audit: data.audit, usage: data.usage, now, lifetime: agent.progress }), [agent.id, agent.progress, data, now]);
  const activity = useMemo(() => buildCharmActivity(data.audit, agent.id), [agent.id, data.audit]);
  const workLog = useMemo(() => buildCharmWorkLog(data.workLog ?? [], agent.id, 10), [agent.id, data.workLog]);
  const packSummary = useMemo(
    () => buildCharmPackSummary({ appearance: agent.appearance, pose: mood.pose, ownerId: `${data.workspaceId}:${agent.id}` }),
    [agent.appearance, agent.id, data.workspaceId, mood.pose]
  );
  const pendingCount = useMemo(() => countPendingApprovals(visibleApprovals, agent.id), [agent.id, visibleApprovals]);
  const pick = (i: number) => {
    setIndex(i);
    setOffice(false);
  };
  const decide = async (choice: 'approved' | 'rejected') => {
    if (!approvalId) return;
    setDecision({ busy: true, error: null });
    try {
      await decideCharmApproval(data.workspaceId, approvalId, choice);
      setDecision({ busy: false, error: null });
      await onChanged();
    } catch (error) {
      setDecision({ busy: false, error: charmDecisionError(error) });
    }
  };
  const snooze = () => {
    if (approvalId) setSnoozed((prev) => new Set(prev).add(approvalId));
    setDecision({ busy: false, error: null });
  };
  const packBadgeText = packSummary.ok
    ? fillCharmCopy(surfaceMode === 'watch' ? t.packSize : t.packDimensions, { v: packSummary.version, dim: packSummary.dimensionsLabel, kb: packSummary.kbLabel })
    : t.packUnavailable;
  if (office) return <CharmOffice agents={data.agents} moods={moods} index={current} lang={lang} onPick={pick} />;
  return (
    <>
      <CharmHeader agent={agent} progress={progress} lang={lang} onOffice={() => setOffice(true)} />
      <CharmRoster agents={data.agents} moods={moods} index={current} onPick={pick} />
      <CharmSurfaceToggle mode={surfaceMode} lang={lang} onChange={setSurfaceMode} />
      <div
        className={`hq-charm-stage is-${mood.state.toLowerCase()}${surfaceMode === 'watch' ? ' is-watch' : ''}`}
        data-testid="hq-charm-stage"
        data-state={mood.state}
        data-surface={surfaceMode}
        {...gestures.stageHandlers}
      >
        <div className="hq-charm-stage-top">
          <span className="hq-charm-chip">{charmStateLabel(lang, mood.state)}</span>
          <p className="hq-charm-speech" aria-live="polite">{charmBubble(lang, mood, reaction)}</p>
        </div>
        <div className="hq-charm-stage-center">
          <CharmFocusRing state={mood.state} progressPct={progress.progressPct} size={surfaceMode === 'watch' ? 228 : 252}>
            <CharmFigure
              pose={mood.pose}
              appearance={agent.appearance}
              gaze={gestures.gaze}
              reaction={reaction}
              costSpike={mood.costSpike}
              label={agent.displayName}
              scale={surfaceMode === 'watch' ? 3 : 4}
            />
          </CharmFocusRing>
          {surfaceMode === 'watch' ? (
            <div className="hq-charm-watch-focus-meta">
              <strong className="hq-charm-watch-label">{charmWatchStateLabel(lang, mood.state)}</strong>
              <small>{t.watchStageHint}</small>
            </div>
          ) : null}
        </div>
        <div className="hq-charm-stage-bottom">
          <span className="hq-charm-pack-badge" data-testid="hq-charm-pack-badge">{packBadgeText}</span>
          {gestures.needsMotionPermission ? (
            <button type="button" className="hq-charm-pill-btn hq-charm-tilt" onClick={gestures.requestMotion}>{t.tiltOn}</button>
          ) : null}
        </div>
      </div>
      <div className="hq-charm-dots" aria-hidden="true">
        {data.agents.map((a, i) => <span key={a.id} className={i === current ? 'is-on' : undefined} />)}
      </div>
      {surfaceMode === 'phone' ? (
        <CharmAdaptivePreviews
          agent={agent}
          mood={mood}
          progress={progress}
          pack={packSummary}
          pendingCount={pendingCount}
          lang={lang}
          onSelectWatch={() => setSurfaceMode('watch')}
        />
      ) : null}
      <section className="hq-charm-sheet">
        {mood.pendingApproval ? <CharmApprovalCard approval={mood.pendingApproval} lang={lang} busy={decision.busy} error={decision.error} onDecide={decide} onSnooze={snooze} /> : null}
        <CharmLookCard agent={agent} progress={progress} lang={lang} todayCostUsd={mood.todayCostUsd} costSpike={mood.costSpike} />
      </section>
      <CharmActivity entries={activity} workLog={workLog} lang={lang} />
      <p className="hq-charm-hint">{t.hint}</p>
    </>
  );
}

export function CharmPage({ initialLang, now }: { initialLang?: HqLang; now?: Date }) {
  const lang = initialLang ?? resolveHqLang(typeof navigator === 'undefined' ? 'en' : navigator.language);
  const t = CHARM_COPY[lang];
  const { loaded, reload } = useCharmData(now);
  const state = loaded?.state ?? null;
  const message = !state
    ? null
    : state.kind === 'closed' ? t.closed : state.kind === 'signed-out' ? t.signIn : state.kind === 'error' ? t.loadFailed : state.agents.length === 0 ? t.noAgents : null;
  return (
    <main className="hq-charm" data-testid="hq-charm-page" lang={lang}>
      {message ? <p className="hq-charm-message" role="status">{message}</p> : null}
      {state?.kind === 'signed-out' ? (
        <div className="hq-charm-auth-actions">
          <a
            className="hq-charm-btn hq-charm-btn-link"
            href={`${HQ_CLIENT_BRAND.apiBase}/auth/google/start`}
            data-testid="hq-charm-signin-google"
          >
            {t.signInGoogle}
          </a>
          <a
            className="hq-charm-link"
            href={`/hq/?lang=${lang}`}
            data-testid="hq-charm-back-connect"
          >
            {t.backToConnect}
          </a>
        </div>
      ) : null}
      {loaded && state?.kind === 'ready' && state.agents.length > 0 ? <CharmStage data={state} lang={lang} now={loaded.at} onChanged={reload} /> : null}
    </main>
  );
}
