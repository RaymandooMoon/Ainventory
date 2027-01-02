import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { HQ_COPY, resolveHqLang } from '../hqCopy.ts';
import type { HqLang } from '../hqCopy.ts';
import { HQ_CLIENT_BRAND } from '../hqBrand.ts';
import { AvatarCastingStudio } from '../studio/AvatarCastingStudio.tsx';
import { CastingCommitError, commitMooncrewLineup } from '../studio/avatarCastingApi.ts';
import { buildInitialMooncrewSlots, type CastingSlot } from '../studio/avatarCastingModel.ts';
import { scheduleReportExpiry, startConnectPolling } from './connectPolling.ts';
import { buildConnectSnippets } from './connectSnippets.ts';
import { asksForAge, signupNoticeFor } from './signupNotice.ts';
import type { ConnectSnippet, ConnectToolId } from './connectSnippets.ts';
import {
  agentHasCheckedIn,
  buildConnectQuest,
  resolveAgentStatus,
  resolveFreshStatusNote,
  shouldShowNewHireLabel,
} from './connectQuest.ts';
import type { ConnectAgentBadge } from './connectQuest.ts';
import { QuestCard, StatusLegend } from './ConnectQuest.tsx';
import { PolicyNotice, RetentionNotice } from './PolicyNotice.tsx';
import { ConnectOpeningStage } from './ConnectOpeningStage.tsx';
import { confirmSignupAge, issueAgentToken, loadConnectState, runSnippetAction } from './hqConnectApi.ts';
import type { HqAgentSummary, HqLoadState } from './hqConnectApi.ts';
import './connect.css';

interface IssuedKey {
  agentId: string;
  token: string;
  mcpPath: string;
  serverName: string;
}

interface SnippetMark {
  tool: ConnectToolId;
  token: string;
}

function AgentCard({ agent, lang }: { agent: HqAgentSummary; lang: HqLang }) {
  const t = HQ_COPY[lang];
  const [, refreshBadge] = useReducer((tick: number) => tick + 1, 0);
  const updatedAt = agent.reportedStatus?.updatedAt;
  useEffect(() => scheduleReportExpiry(updatedAt, refreshBadge), [updatedAt]);
  const badge: ConnectAgentBadge = resolveAgentStatus(agent);
  const badgeLabels: Readonly<Record<ConnectAgentBadge, string>> = {
    working: t.legendWorking,
    break: t.legendBreak,
    blocked: t.legendBlocked,
    offline: t.legendOffline,
    waiting: t.waiting,
  };
  const showNewHire = shouldShowNewHireLabel(agent);
  const statusNote = showNewHire ? null : resolveFreshStatusNote(agent);
  return (
    <div className="hq-connect-agent" data-testid="hq-connect-agent">
      <div className="hq-connect-avatar" aria-hidden="true">{agent.displayName.slice(0, 1)}</div>
      <div>
        <strong>{agent.displayName}</strong>
        {showNewHire ? <small>{t.newHire}</small> : statusNote ? <small>{statusNote}</small> : null}
      </div>
      <span className={`hq-connect-pill is-${badge}`} data-status={badge} data-testid="hq-connect-agent-status">
        {badgeLabels[badge]}
      </span>
    </div>
  );
}

export function ConnectPage({ initialLang }: { initialLang?: HqLang }) {
  const lang = initialLang ?? resolveHqLang(typeof navigator === 'undefined' ? 'en' : navigator.language);
  const t = HQ_COPY[lang];
  const [state, setState] = useState<HqLoadState | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [key, setKey] = useState<IssuedKey | null>(null);
  const [copiedSnippet, setCopiedSnippet] = useState<SnippetMark | null>(null);
  const [openedSnippet, setOpenedSnippet] = useState<SnippetMark | null>(null);
  const [copyFailedSnippet, setCopyFailedSnippet] = useState<SnippetMark | null>(null);
  const [copyingSnippet, setCopyingSnippet] = useState(false);
  const [issuingKey, setIssuingKey] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  const [keyError, setKeyError] = useState(false);
  const [ageAnswer, setAgeAnswer] = useState<'idle' | 'sending' | 'failed'>('idle');
  const [tool, setTool] = useState<ConnectToolId>('claude-code');
  const [initialCastingSlots, setInitialCastingSlots] = useState<CastingSlot[] | null>(null);

  const mountedRef = useRef(true);
  const stateRef = useRef<HqLoadState | null>(null);
  const refreshSeqRef = useRef(0);
  const keyRequestSeqRef = useRef(0);
  const keyInFlightRef = useRef(false);
  const keyInFlightIdRef = useRef(0);
  const copyingCountRef = useRef(0);
  const activeAgentIdRef = useRef<string | null>(null);
  const activeKeyRef = useRef<IssuedKey | null>(null);

  const reloadConnect = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    const next = await loadConnectState();
    if (!mountedRef.current || seq !== refreshSeqRef.current) return;
    if (next.kind === 'error' && stateRef.current?.kind === 'ready') {
      setRefreshError(true);
      return;
    }
    setRefreshError(false);
    if (next.kind === 'closed' || next.kind === 'signed-out') {
      keyRequestSeqRef.current += 1;
      activeAgentIdRef.current = null;
      activeKeyRef.current = null;
      setKey(null);
      setCopiedSnippet(null);
      setOpenedSnippet(null);
      setCopyFailedSnippet(null);
      setKeyError(false);
      setInitialCastingSlots(null);
    }
    stateRef.current = next;
    setState(next);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let alive = true;
    const seq = ++refreshSeqRef.current;
    loadConnectState().then((next) => {
      if (!alive || seq !== refreshSeqRef.current) return;
      stateRef.current = next;
      setState(next);
    });
    return () => {
      alive = false;
      mountedRef.current = false;
    };
  }, []);

  const agents = state?.kind === 'ready' ? state.agents : [];
  const agent = agents.find((a) => a.id === selectedAgentId) ?? agents[0];
  const activeKey = state?.kind === 'ready' && key && agent && key.agentId === agent.id ? key : null;

  useEffect(() => {
    stateRef.current = state;
    activeAgentIdRef.current = agent?.id ?? null;
    activeKeyRef.current = activeKey;
  }, [state, agent, activeKey]);

  const handleCommitLineup = useCallback(
    async (slots: readonly CastingSlot[]) => {
      if (state?.kind !== 'ready') return [];
      try {
        const created = await commitMooncrewLineup(state.workspaceId, slots);
        await reloadConnect();
        return created;
      } catch (err) {
        if (err instanceof CastingCommitError) {
          await reloadConnect();
        }
        throw err;
      }
    },
    [state, reloadConnect]
  );
  const snippets = useMemo(
    () =>
      activeKey
        ? buildConnectSnippets({ origin: window.location.origin, mcpPath: activeKey.mcpPath, serverName: activeKey.serverName, token: activeKey.token })
        : [],
    [activeKey]
  );

  const snippet = snippets.find((s) => s.tool === tool) ?? null;
  const copied = Boolean(activeKey && copiedSnippet && copiedSnippet.tool === tool && copiedSnippet.token === activeKey.token);
  const opened = Boolean(activeKey && openedSnippet && openedSnippet.tool === tool && openedSnippet.token === activeKey.token);
  const copyFailed = Boolean(activeKey && copyFailedSnippet && copyFailedSnippet.tool === tool && copyFailedSnippet.token === activeKey.token);
  const quest = buildConnectQuest({ tool, pasted: copied || opened, agent: agent ?? null });
  const canPoll = Boolean(agent);
  const waitingForHello = !agentHasCheckedIn(agent);
  useEffect(() => {
    if (canPoll) return startConnectPolling(document, waitingForHello, reloadConnect);
  }, [canPoll, waitingForHello, reloadConnect]);

  const requestKey = async () => {
    if (state?.kind !== 'ready' || !agent || keyInFlightRef.current || copyingCountRef.current > 0) return;
    const targetWorkspaceId = state.workspaceId;
    const targetAgentId = agent.id;
    const requestSeq = keyRequestSeqRef.current;
    const inFlightId = ++keyInFlightIdRef.current;
    keyInFlightRef.current = true;
    setIssuingKey(true);
    setKeyError(false);
    try {
      const issued = await issueAgentToken(targetWorkspaceId, targetAgentId);
      if (!mountedRef.current || keyRequestSeqRef.current !== requestSeq || activeAgentIdRef.current !== targetAgentId) {
        return;
      }
      // Discard reads started before issuance so they cannot restore the old check-in.
      refreshSeqRef.current += 1;
      setState((prev) => prev?.kind === 'ready' ? {
        ...prev,
        agents: prev.agents.map((a) => a.id === targetAgentId ? { ...a, checkedInWithCurrentKey: false, reportedStatus: null } : a),
      } : prev);
      const nextKey: IssuedKey = { ...issued, agentId: targetAgentId };
      activeKeyRef.current = nextKey;
      setKey(nextKey);
      setCopiedSnippet(null);
      setOpenedSnippet(null);
      setCopyFailedSnippet(null);
      setKeyError(false);
    } catch {
      if (mountedRef.current && keyRequestSeqRef.current === requestSeq && activeAgentIdRef.current === targetAgentId) {
        setKeyError(true);
      }
    } finally {
      if (keyInFlightIdRef.current === inFlightId) {
        keyInFlightRef.current = false;
        if (mountedRef.current) setIssuingKey(false);
      }
    }
  };
  const useSnippet = async (used: ConnectSnippet) => {
    const currentKey = activeKeyRef.current;
    const targetAgentId = activeAgentIdRef.current;
    const requestSeq = keyRequestSeqRef.current;
    if (!currentKey || !targetAgentId || used.action === 'unavailable') return;
    if (used.action === 'open') {
      setOpenedSnippet({ tool: used.tool, token: currentKey.token });
      return;
    }
    const writeClipboard =
      typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function'
        ? (text: string) => navigator.clipboard.writeText(text)
        : null;
    copyingCountRef.current += 1;
    setCopyingSnippet(true);
    let outcome: Awaited<ReturnType<typeof runSnippetAction>>;
    try {
      outcome = await runSnippetAction(used, writeClipboard);
    } finally {
      copyingCountRef.current -= 1;
      if (copyingCountRef.current === 0 && mountedRef.current) setCopyingSnippet(false);
    }
    if (
      !mountedRef.current ||
      keyRequestSeqRef.current !== requestSeq ||
      activeAgentIdRef.current !== targetAgentId ||
      activeKeyRef.current?.token !== currentKey.token
    ) {
      return;
    }
    if (outcome === 'copied') {
      setCopiedSnippet({ tool: used.tool, token: currentKey.token });
      setCopyFailedSnippet((prev) => (prev?.tool === used.tool && prev.token === currentKey.token ? null : prev));
    } else if (outcome === 'copy-failed') {
      setCopiedSnippet((prev) => (prev?.tool === used.tool && prev.token === currentKey.token ? null : prev));
      setCopyFailedSnippet({ tool: used.tool, token: currentKey.token });
    }
  };

  const search = typeof window === 'undefined' ? '' : window.location.search;
  const signupNotice = ageAnswer === 'failed' ? t.authFailed : signupNoticeFor(search, lang);
  const askAge = asksForAge(search) && ageAnswer !== 'failed';
  // The server asks only under the new texts, so link those even when this device's clock runs behind.
  const askedVersion = askAge ? '&version=2027-01-04' : '';
  const confirmAge = async () => {
    setAgeAnswer('sending');
    const next = await confirmSignupAge();
    if (next) window.location.assign(next);
    else if (mountedRef.current) setAgeAnswer('failed');
  };
  const message = !state ? null : state.kind === 'closed' ? t.closed : state.kind === 'signed-out' ? signupNotice ?? t.signIn : state.kind === 'error' ? t.loadFailed : !agent ? t.noAgents : null;

  return (
    <main className="hq-connect" data-testid="hq-connect-page" lang={lang}>
      <header className="hq-connect-top">
        <span className="hq-connect-brand"><span className="hq-connect-mark" aria-hidden="true">☾</span>{HQ_CLIENT_BRAND.productName}</span>
        <span className="hq-connect-beta">{t.beta}</span>
      </header>
      {askAge ? null : <><PolicyNotice lang={lang} /><RetentionNotice lang={lang} /></>}
      <ConnectOpeningStage lang={lang} agents={agents} />
      <h1 className="hq-connect-visually-hidden">{t.title}</h1>
      <p className="hq-connect-demo-row">
        <a className="hq-connect-demo-link" href={`/hq/?view=demo&lang=${lang}`} data-testid="hq-connect-demo">
          {t.demoLink}
        </a>
      </p>
      {message ? (
        <div className="hq-connect-message" role="status">
          <p>{message}</p>
          {state?.kind === 'error' ? (
            <button type="button" className="hq-connect-retry-btn" data-testid="hq-connect-retry" onClick={() => void reloadConnect()}>
              {t.retry}
            </button>
          ) : null}
        </div>
      ) : null}
      {state?.kind === 'ready' && refreshError ? (
        <div className="hq-connect-inline-error" role="status" data-testid="hq-connect-refresh-error">
          <span>{t.refreshFailed}</span>
          <button type="button" className="hq-connect-retry-btn" data-testid="hq-connect-refresh-retry" onClick={() => void reloadConnect()}>
            {t.retry}
          </button>
        </div>
      ) : null}
      {state?.kind === 'signed-out' ? (
        <div className="hq-connect-auth-actions">
          {askAge ? (
            <button type="button" className="hq-connect-btn" data-testid="hq-connect-confirm-age" disabled={ageAnswer === 'sending'} onClick={() => void confirmAge()}>
              {t.signupAgeConfirm}
            </button>
          ) : (
            <a className="hq-connect-btn" href={`${HQ_CLIENT_BRAND.apiBase}/auth/google/start`} data-testid="hq-connect-signin-google">
              {t.signInGoogle}
            </a>
          )}
        </div>
      ) : null}
      {agents.length > 1 ? (
        <div className="hq-connect-agent-tabs" role="tablist" aria-label={t.title} data-testid="hq-connect-agent-tabs">
          {agents.map((item) => {
            const active = item.id === agent?.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={copyingSnippet}
                className={active ? 'hq-connect-agent-tab is-active' : 'hq-connect-agent-tab'}
                data-testid={`hq-connect-agent-tab-${item.id}`}
                onClick={() => {
                  if (copyingCountRef.current > 0) return;
                  keyRequestSeqRef.current += 1;
                  activeAgentIdRef.current = item.id;
                  activeKeyRef.current = null;
                  setSelectedAgentId(item.id);
                  setKey(null);
                  setCopiedSnippet(null);
                  setOpenedSnippet(null);
                  setCopyFailedSnippet(null);
                  setKeyError(false);
                }}
              >
                {item.displayName}
              </button>
            );
          })}
        </div>
      ) : null}
      {agent ? <AgentCard agent={agent} lang={lang} /> : null}
      {agent ? (
        <QuestCard
          lang={lang}
          agentName={agent.displayName}
          quest={quest}
          tool={tool}
          snippet={snippet}
          copied={copied}
          opened={opened}
          copyFailed={copyFailed}
          issuingKey={issuingKey}
          onPickTool={setTool}
          onGetKey={requestKey}
          onUse={useSnippet}
        />
      ) : null}
      {state?.kind === 'ready' && agent && keyError ? (
        <div className="hq-connect-inline-error" role="status" data-testid="hq-connect-key-error">
          <span>{t.keyFailed}</span>
          <button
            type="button"
            className="hq-connect-retry-btn"
            data-testid="hq-connect-key-retry"
            disabled={issuingKey || copyingSnippet}
            onClick={() => void requestKey()}
          >
            {t.retry}
          </button>
        </div>
      ) : null}
      {activeKey ? (
        <>
          <p className="hq-connect-note">{t.keyNote}</p>
          <p className="hq-connect-note" id="hq-key-replaces">{t.keyReplaces}</p>
          <button
            type="button"
            className="hq-connect-btn is-ghost"
            data-testid="hq-connect-make-key"
            aria-describedby="hq-key-replaces"
            disabled={issuingKey || copyingSnippet}
            onClick={requestKey}
          >
            {t.makeKey}
          </button>
        </>
      ) : null}
      {agent ? <StatusLegend lang={lang} /> : null}
      {state?.kind === 'ready' ? (
        <div className="hq-connect-auth-actions">
          <button
            type="button"
            className={agent ? 'hq-connect-btn is-ghost' : 'hq-connect-btn'}
            data-testid="hq-open-casting-studio"
            onClick={() => setInitialCastingSlots(buildInitialMooncrewSlots(agents))}
          >
            {agent ? t.openCastingStudio : t.firstHireCta}
          </button>
          <a className="hq-connect-btn is-ghost" href="/dev-slice/?source=mooncrew" data-testid="hq-connect-office">{t.openOffice}</a>
        </div>
      ) : null}
      {initialCastingSlots && state?.kind === 'ready' ? (
        <AvatarCastingStudio
          mode="mooncrew"
          lang={lang}
          initialSlots={initialCastingSlots}
          showConnectStepAfterCommit
          onCommit={handleCommitLineup}
          onClose={() => setInitialCastingSlots(null)}
        />
      ) : null}
      <nav className="hq-connect-legal" aria-label={state?.kind === 'ready' ? `${t.account} · ${t.privacy} · ${t.terms}` : `${t.privacy} · ${t.terms}`}>
        {state?.kind === 'ready' ? <a href={`/hq/?view=account&lang=${lang}`} data-testid="hq-connect-account">{t.account}</a> : null}
        <a href={`/hq/?view=privacy&lang=${lang}${askedVersion}`} data-testid="hq-connect-privacy">{t.privacy}</a>
        <a href={`/hq/?view=terms&lang=${lang}${askedVersion}`}>{t.terms}</a>
      </nav>
    </main>
  );
}
