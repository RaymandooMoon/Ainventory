import { useCallback, useEffect, useMemo, useState } from 'react';
import { HQ_COPY, HQ_TOOL_COPY, resolveHqLang } from '../hqCopy.ts';
import type { HqLang } from '../hqCopy.ts';
import { HQ_CLIENT_BRAND } from '../hqBrand.ts';
import { AvatarCastingStudio } from '../studio/AvatarCastingStudio.tsx';
import { commitMooncrewLineup } from '../studio/avatarCastingApi.ts';
import { buildInitialMooncrewSlots, type CastingSlot } from '../studio/avatarCastingModel.ts';
import { buildConnectSnippets } from './connectSnippets.ts';
import { signupNoticeFor } from './signupNotice.ts';
import type { ConnectSnippet } from './connectSnippets.ts';
import { issueAgentToken, loadConnectState } from './hqConnectApi.ts';
import type { HqAgentSummary, HqLoadState } from './hqConnectApi.ts';
import './connect.css';

interface IssuedKey {
  token: string;
  mcpPath: string;
  serverName: string;
}

function ToolRow({ snippet, lang, copied, onCopy }: { snippet: ConnectSnippet; lang: HqLang; copied: boolean; onCopy: (s: ConnectSnippet) => void }) {
  const copy = HQ_TOOL_COPY[lang][snippet.tool];
  const label = copied ? HQ_COPY[lang].copied : copy.button;
  return (
    <li className="hq-connect-row" data-hq-connect-tool={snippet.tool}>
      <div className="hq-connect-logo" aria-hidden="true">{copy.name.split(' ').map((w) => w[0]).join('').slice(0, 2)}</div>
      <div className="hq-connect-text">
        <div className="hq-connect-name">{copy.name}</div>
        <div className="hq-connect-how">{copy.how}</div>
        {snippet.action === 'copy' && snippet.preview.includes(' ') ? <code className="hq-connect-code">{snippet.preview}</code> : null}
      </div>
      {snippet.action === 'open' ? (
        <a className="hq-connect-btn" href={snippet.value}>{label}</a>
      ) : (
        <button type="button" className="hq-connect-btn" disabled={snippet.action === 'unavailable'} onClick={() => onCopy(snippet)}>
          {label}
        </button>
      )}
    </li>
  );
}

function AgentCard({ agent, lang }: { agent: HqAgentSummary; lang: HqLang }) {
  return (
    <div className="hq-connect-agent" data-testid="hq-connect-agent">
      <div className="hq-connect-avatar" aria-hidden="true">{agent.displayName.slice(0, 1)}</div>
      <div>
        <strong>{agent.displayName}</strong>
        <small>{HQ_COPY[lang].newHire}</small>
      </div>
      <span className="hq-connect-pill">{HQ_COPY[lang].waiting}</span>
    </div>
  );
}

export function ConnectPage({ initialLang }: { initialLang?: HqLang }) {
  const lang = initialLang ?? resolveHqLang(typeof navigator === 'undefined' ? 'en' : navigator.language);
  const t = HQ_COPY[lang];
  const [state, setState] = useState<HqLoadState | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [key, setKey] = useState<IssuedKey | null>(null);
  const [copiedTool, setCopiedTool] = useState<string | null>(null);
  const [studioOpen, setStudioOpen] = useState(false);

  const reloadConnect = useCallback(async () => {
    setState(await loadConnectState());
  }, []);

  useEffect(() => {
    let alive = true;
    loadConnectState().then((next) => alive && setState(next));
    return () => {
      alive = false;
    };
  }, []);

  const agents = state?.kind === 'ready' ? state.agents : [];
  const agent = agents.find((a) => a.id === selectedAgentId) ?? agents[0];
  const initialCastingSlots = useMemo(
    () => (state?.kind === 'ready' ? buildInitialMooncrewSlots(state.agents) : []),
    [state]
  );

  const handleCommitLineup = useCallback(
    async (slots: readonly CastingSlot[]) => {
      if (state?.kind !== 'ready') return [];
      const created = await commitMooncrewLineup(state.workspaceId, slots);
      await reloadConnect();
      return created;
    },
    [state, reloadConnect]
  );
  const snippets = useMemo(
    () => (key ? buildConnectSnippets({ origin: window.location.origin, mcpPath: key.mcpPath, serverName: key.serverName, token: key.token }) : []),
    [key]
  );

  const requestKey = async () => {
    if (state?.kind !== 'ready' || !agent) return;
    try {
      setKey(await issueAgentToken(state.workspaceId, agent.id));
    } catch {
      setState({ kind: 'error' });
    }
  };
  const copySnippet = async (snippet: ConnectSnippet) => {
    await navigator.clipboard?.writeText(snippet.value);
    setCopiedTool(snippet.tool);
  };

  const signupNotice = signupNoticeFor(typeof window === 'undefined' ? '' : window.location.search, lang);
  const message = !state ? null : state.kind === 'closed' ? t.closed : state.kind === 'signed-out' ? signupNotice ?? t.signIn : state.kind === 'error' ? t.loadFailed : !agent ? t.noAgents : null;

  return (
    <main className="hq-connect" data-testid="hq-connect-page" lang={lang}>
      <p className="hq-connect-eyebrow">{t.eyebrow}</p>
      <h1>{t.title}</h1>
      <p className="hq-connect-lede">{t.lede}</p>
      {message ? <p className="hq-connect-message" role="status">{message}</p> : null}
      {state?.kind === 'signed-out' ? (
        <div className="hq-connect-auth-actions">
          <a
            className="hq-connect-btn"
            href={`${HQ_CLIENT_BRAND.apiBase}/auth/google/start`}
            data-testid="hq-connect-signin-google"
          >
            {t.signInGoogle}
          </a>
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
                className={active ? 'hq-connect-agent-tab is-active' : 'hq-connect-agent-tab'}
                data-testid={`hq-connect-agent-tab-${item.id}`}
                onClick={() => {
                  setSelectedAgentId(item.id);
                  setKey(null);
                  setCopiedTool(null);
                }}
              >
                {item.displayName}
              </button>
            );
          })}
        </div>
      ) : null}
      {agent ? <AgentCard agent={agent} lang={lang} /> : null}
      {agent && !key ? (
        <button type="button" className="hq-connect-btn" data-testid="hq-connect-get-key" onClick={requestKey}>{t.getKey}</button>
      ) : null}
      {key ? (
        <>
          <ul className="hq-connect-list">
            {snippets.map((s) => (
              <ToolRow key={s.tool} snippet={s} lang={lang} copied={copiedTool === s.tool} onCopy={copySnippet} />
            ))}
          </ul>
          <p className="hq-connect-note">{t.keyNote}</p>
          <button type="button" className="hq-connect-btn is-ghost" onClick={requestKey}>{t.makeKey}</button>
        </>
      ) : null}
      {state?.kind === 'ready' ? (
        <div className="hq-connect-auth-actions">
          <button
            type="button"
            className={agent ? 'hq-connect-btn is-ghost' : 'hq-connect-btn'}
            data-testid="hq-open-casting-studio"
            onClick={() => setStudioOpen(true)}
          >
            {agent ? t.openCastingStudio : t.firstHireCta}
          </button>
          <a className="hq-connect-btn is-ghost" href="/dev-slice/?source=mooncrew" data-testid="hq-connect-office">{t.openOffice}</a>
        </div>
      ) : null}
      {studioOpen && state?.kind === 'ready' ? (
        <AvatarCastingStudio
          mode="mooncrew"
          lang={lang}
          initialSlots={initialCastingSlots}
          showConnectStepAfterCommit
          onCommit={handleCommitLineup}
          onClose={() => setStudioOpen(false)}
        />
      ) : null}
      <nav className="hq-connect-legal" aria-label={`${t.privacy} · ${t.terms}`}>
        <a href={`/hq/?view=privacy&lang=${lang}`} data-testid="hq-connect-privacy">{t.privacy}</a>
        <a href={`/hq/?view=terms&lang=${lang}`}>{t.terms}</a>
      </nav>
    </main>
  );
}
