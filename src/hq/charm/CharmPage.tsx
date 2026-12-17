/**
 * Charm view (masterplan F): one AI fills the screen, swipe to switch.
 * Behind VITE_HQ_CHARM=1 (see src/hq/hqView.ts); off by default.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import { resolveHqLang } from '../hqCopy.ts';
import type { HqLang } from '../hqCopy.ts';
import { charmDecisionError, decideCharmApproval, loadCharmData } from './charmApi.ts';
import type { CharmData, CharmDecisionError, CharmLoadState } from './charmApi.ts';
import { CHARM_COPY, charmBubble, charmStateLabel } from './charmCopy.ts';
import { buildCharmActivity, computeCharmProgress, deriveCharmMood, outfitTone, wrapCharmIndex } from './charmModel.ts';
import type { CharmReaction } from './charmModel.ts';
import { CharmFigure } from './CharmFigure.tsx';
import { CharmActivity, CharmApprovalCard, CharmHeader, CharmLookCard, CharmOffice, CharmRoster } from './charmViews.tsx';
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
  const [decision, setDecision] = useState<{ busy: boolean; error: CharmDecisionError | null }>({ busy: false, error: null });
  const [snoozed, setSnoozed] = useState<ReadonlySet<string>>(() => new Set());
  const { reaction, react } = useReaction();
  const onShake = useCallback(() => react('shake'), [react]);
  const count = data.agents.length;
  const moods = useMemo(() => {
    // "Not now" only hides a request on this screen; it stays pending on the server.
    const approvals = data.approvals.filter((a) => !snoozed.has(a.id));
    return data.agents.map((a) => deriveCharmMood({ agentId: a.id, approvals, usage: data.usage, audit: data.audit, reported: a.reportedStatus, now }));
  }, [data, now, snoozed]);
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
  const progress = useMemo(() => computeCharmProgress({ agentId: agent.id, audit: data.audit, usage: data.usage, now, lifetime: agent.progress }), [agent.id, data, now]);
  const activity = useMemo(() => buildCharmActivity(data.audit, agent.id), [agent.id, data.audit]);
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
  if (office) return <CharmOffice agents={data.agents} moods={moods} index={current} lang={lang} onPick={pick} />;
  return (
    <>
      <CharmHeader agent={agent} progress={progress} lang={lang} onOffice={() => setOffice(true)} />
      <CharmRoster agents={data.agents} moods={moods} index={current} onPick={pick} />
      <div className={`hq-charm-stage is-${mood.state.toLowerCase()}`} data-testid="hq-charm-stage" data-state={mood.state} {...gestures.stageHandlers}>
        <span className="hq-charm-chip">{charmStateLabel(lang, mood.state)}</span>
        <p className="hq-charm-speech" aria-live="polite">{charmBubble(lang, mood, reaction)}</p>
        <CharmFigure pose={mood.pose} tone={outfitTone(agent.appearance)} gaze={gestures.gaze} reaction={reaction} costSpike={mood.costSpike} label={agent.displayName} />
        {gestures.needsMotionPermission ? (
          <button type="button" className="hq-charm-pill-btn hq-charm-tilt" onClick={gestures.requestMotion}>{t.tiltOn}</button>
        ) : null}
      </div>
      <div className="hq-charm-dots" aria-hidden="true">
        {data.agents.map((a, i) => <span key={a.id} className={i === current ? 'is-on' : undefined} />)}
      </div>
      <section className="hq-charm-sheet">
        {mood.pendingApproval ? <CharmApprovalCard approval={mood.pendingApproval} lang={lang} busy={decision.busy} error={decision.error} onDecide={decide} onSnooze={snooze} /> : null}
        <CharmLookCard agent={agent} progress={progress} lang={lang} />
      </section>
      <CharmActivity entries={activity} lang={lang} />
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
      {loaded && state?.kind === 'ready' && state.agents.length > 0 ? <CharmStage data={state} lang={lang} now={loaded.at} onChanged={reload} /> : null}
    </main>
  );
}
