import { useEffect, useState } from 'react';
import { HQ_CLIENT_BRAND } from '../hqBrand.ts';
import type { HqLang } from '../hqCopy.ts';
import { ACCOUNT_COPY } from './accountCopy.ts';

const providers = { openai: 'OpenAI', anthropic: 'Anthropic' } as const;
type Provider = keyof typeof providers;
type Connector = { id: string; provider: Provider; maskedPrefix: string; ageConfirmed: boolean };
type Office = { id: string; name: string; role: string };
type KeyOffice = Office & { connectors: Connector[] };

const base = HQ_CLIENT_BRAND.apiBase;
const keyPath = (id: string) => `${base}/workspaces/${encodeURIComponent(id)}/connectors`;

async function loadKeys(accountId: string): Promise<KeyOffice[]> {
  const me = await fetch(`${base}/me`, { cache: 'no-store' });
  if (!me.ok) throw new Error('HQ_ACCOUNT_UNAVAILABLE');
  const { user, workspaces } = await me.json() as { user: { id: string }; workspaces: Office[] };
  if (user.id !== accountId) throw new Error('HQ_ACCOUNT_CHANGED');
  const offices = workspaces.filter(w => w.role === 'owner' || w.role === 'admin');
  return Promise.all(offices.map(async office => {
    const res = await fetch(keyPath(office.id), { cache: 'no-store', headers: { 'x-hq-account': accountId } });
    if (!res.ok) throw new Error('HQ_CONNECTORS_UNAVAILABLE');
    const { connectors } = await res.json();
    if (!Array.isArray(connectors)) throw new Error('HQ_CONNECTORS_UNAVAILABLE');
    return { ...office, connectors };
  }));
}

/** Keys that are already registered: the owner confirms the age rule or removes the key. */
export function AdminKeys({ accountId, lang }: { accountId: string; lang: HqLang }) {
  const [offices, setOffices] = useState<KeyOffice[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void loadKeys(accountId).then(result => { if (active) setOffices(result); }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [accountId]);
  if (failed) return <p role="alert">{ACCOUNT_COPY[lang].keysUnavailable}</p>;
  if (!offices) return <p role="status">{ACCOUNT_COPY[lang].loading}</p>;
  return offices.filter(office => office.connectors.length > 0).map(office => (
    <section className="hq-quest hq-account-card" key={office.id}>
      <h2>{office.name}</h2>
      <p>{ACCOUNT_COPY[lang].keyUsage}</p>
      {office.connectors.map(connector => (
        <AdminKeyCard key={connector.id} lang={lang} accountId={accountId} workspaceId={office.id} owner={office.role === 'owner'} connector={connector} />
      ))}
    </section>
  ));
}

type CardProps = { lang: HqLang; accountId: string; workspaceId: string; owner: boolean; connector: Connector };

export function AdminKeyCard({ lang, accountId, workspaceId, owner, connector }: CardProps) {
  const t = ACCOUNT_COPY[lang];
  const [current, setCurrent] = useState<Connector | null>(connector);
  const [phase, setPhase] = useState<'idle' | 'sending' | 'failed' | 'other-account'>('idle');
  const busy = phase === 'sending';

  async function change(action: 'confirm' | 'remove') {
    if (busy || !current) return;
    if (action === 'remove' && !window.confirm(t.removePrompt)) return;
    const item = `${keyPath(workspaceId)}/${encodeURIComponent(current.id)}`;
    setPhase('sending');
    try {
      const res = await fetch(action === 'confirm' ? `${item}/confirm-age` : item, {
        method: action === 'remove' ? 'DELETE' : 'POST',
        headers: { 'content-type': 'application/json', 'x-hq-request': '1', 'x-hq-account': accountId },
        body: action === 'remove' ? undefined : JSON.stringify({ age16Confirmed: true }),
      });
      const data = await res.json();
      if (data.error === 'HQ_ACCOUNT_CHANGED') return setPhase('other-account');
      if (!res.ok || data.ok !== true) throw new Error('HQ_KEY_CHANGE_FAILED');
      setCurrent(action === 'confirm' ? { ...current, ageConfirmed: true } : null);
      setPhase('idle');
    } catch {
      setPhase('failed');
    }
  }

  if (!current) return null;
  return (
    <div className="hq-account-card">
      <strong>{providers[current.provider]} {t.adminKey} {current.maskedPrefix}</strong>
      {!current.ageConfirmed && <p>{t.pendingKey} {owner ? null : t.ownerOnly}</p>}
      <div className="hq-key-actions">
        {!current.ageConfirmed && owner && (
          <label><input type="checkbox" autoComplete="off" checked={false} disabled={busy}
            onChange={event => { if (event.target.checked) void change('confirm'); }} /> {t.age16}</label>
        )}
        <button type="button" className="hq-connect-btn is-ghost" disabled={busy} onClick={() => void change('remove')}>{t.removeKey}</button>
      </div>
      {phase === 'failed' && <p role="alert">{t.keyFailed}</p>}
      {phase === 'other-account' && <p role="alert">{t.keyOtherAccount}</p>}
    </div>
  );
}
