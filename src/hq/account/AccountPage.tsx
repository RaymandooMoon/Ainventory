/** Account screen: download my data, and delete the account on a screen of its own (terms section 8, policy section 5). */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { HqLang } from '../hqCopy.ts';
import { ACCOUNT_COPY, isDeleteWord } from './accountCopy.ts';
import { HQ_ADMIN_KEY_AGE_FROM } from '../../shared/hqPolicyDate.js';
import { usePolicyInForce } from '../usePolicyInForce.ts';
import { AdminKeys } from './AdminKeys.tsx';
import type { AccountCopy } from './accountCopy.ts';
import { deleteHqAccount, confirmExportOwner, fetchHqAccountExport, loadHqAccount, signInAgainUrl, unconfirmedDeletion } from './hqAccountApi.ts';
import type { HqAccountState, HqDeleteOutcome, HqExportOutcome } from './hqAccountApi.ts';
import '../connect/connect.css';
import './account.css';

type ReadyAccount = Extract<HqAccountState, { kind: 'ready' }>;

function Who({ account, t }: { account: ReadyAccount; t: AccountCopy }) {
  const label = account.email ?? account.name ?? '';
  return (
    <div className="hq-account-who" data-testid="hq-account-who">
      <span className="hq-connect-avatar" aria-hidden="true">{label.slice(0, 1).toUpperCase()}</span>
      <div>
        <strong>{label}</strong>
        <small>{t.signedInWith}: {account.provider === 'github' ? 'GitHub' : 'Google'}</small>
      </div>
    </div>
  );
}

function saveFile(file: Blob) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'hq-account-export.json';
  document.body.append(link);
  link.click();
  link.remove();
  // Some browsers read the address only after the click has returned.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The button stays where it was, so pressing it again is the retry. `note` makes it a row of the account list. */
function DownloadButton({ accountId, lang, t, label, note, testId }: { accountId: string; lang: HqLang; t: AccountCopy; label: string; note?: string; testId: string }) {
  const [phase, setPhase] = useState<'idle' | 'pending' | HqExportOutcome['kind']>('idle');
  const [shownAccountId, setShownAccountId] = useState(accountId);
  const controllerRef = useRef<AbortController | null>(null);
  if (shownAccountId !== accountId) {
    setShownAccountId(accountId);
    setPhase('idle');
  }
  const pending = phase === 'pending';
  const problem = phase === 'failed' ? t.downloadFailed : phase === 'signed-out' ? t.downloadSignedOut : phase === 'account-changed' ? t.downloadOtherAccount : null;

  useEffect(() => () => {
    controllerRef.current?.abort();
    controllerRef.current = null;
  }, [accountId]);

  const download = async () => {
    if (controllerRef.current) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setPhase('pending');
    const outcome = await confirmExportOwner(await fetchHqAccountExport(accountId, undefined, undefined, controller.signal), accountId);
    if (controller.signal.aborted || controllerRef.current !== controller) return;
    controllerRef.current = null;
    if (outcome.kind === 'ready') saveFile(outcome.file);
    setPhase(outcome.kind);
  };

  const text = pending ? t.downloading : label;
  return (
    <div className="hq-account-download">
      {/* aria-disabled and not disabled: a disabled button would drop the keyboard focus. */}
      <button type="button" className={note ? 'hq-account-row' : 'hq-connect-btn'} aria-disabled={pending} onClick={() => void download()} data-testid={testId}>
        {note ? <><strong>{text}</strong><small>{note}</small></> : text}
      </button>
      <p role="status" className={phase === 'ready' ? undefined : 'hq-connect-visually-hidden'}>{pending ? t.downloading : phase === 'ready' ? t.downloaded : ''}</p>
      {problem ? <p role="alert">{problem}</p> : null}
      {phase === 'signed-out' ? <a className="hq-connect-btn is-ghost" href={`/hq/?lang=${lang}`}>{t.signIn}</a> : null}
    </div>
  );
}

function AccountList({ account, lang, t }: { account: ReadyAccount; lang: HqLang; t: AccountCopy }) {
  return (
    <nav className="hq-account-rows" aria-label={t.title}>
      <DownloadButton accountId={account.id} lang={lang} t={t} label={t.download} note={t.downloadNote} testId="hq-account-download" />
      <a className="hq-account-row" href={`/hq/?view=account&do=delete&lang=${lang}`} data-testid="hq-account-delete-row">
        <strong>{t.deleteRow}</strong>
        <small>{t.deleteRowNote}</small>
      </a>
    </nav>
  );
}

function DeleteScreen({ account, lang, t, notice, onDeleted, onStale }: {
  account: ReadyAccount;
  lang: HqLang;
  t: AccountCopy;
  notice: string | null;
  onDeleted: () => void;
  onStale: (outcome: Exclude<HqDeleteOutcome, 'deleted'>) => void;
}) {
  const [typed, setTyped] = useState('');
  const [phase, setPhase] = useState<'idle' | 'deleting'>('idle');
  const { counts } = account;
  const ready = isDeleteWord(typed, lang) && phase !== 'deleting';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setPhase('deleting');
    const outcome = await deleteHqAccount(account.id);
    if (outcome === 'deleted') return onDeleted();
    // A timed-out answer may still have deleted the account: read the state again instead of guessing.
    onStale(outcome);
  };

  return (
    <>
      <section className="hq-quest hq-account-card">
        <h2>{t.goes}</h2>
        <dl className="hq-account-counts" data-testid="hq-account-counts">
          {([['workspaces', t.office], ['agents', t.ai], ['workLog', t.work]] as const).map(([key, label]) => (
            <div key={key}><dt>{label}</dt><dd>{counts[key].toLocaleString(lang)}</dd></div>
          ))}
        </dl>
        <p>{t.goesNote}</p>
      </section>
      <section className="hq-quest hq-account-card">
        <h2>{t.stays}</h2>
        <ul>
          {counts.otherWorkspaces > 0 ? <li>{t.staysOther}</li> : null}
          {counts.otherWorkspaces > 0 ? <li>{t.staysOldKey}</li> : null}
          <li>{t.staysRecord}</li>
          <li>{t.staysBackup}</li>
          <li>{t.staysIp}</li>
        </ul>
      </section>
      <DownloadButton accountId={account.id} lang={lang} t={t} label={t.downloadFirst} testId="hq-account-download-first" />
      <div className="hq-account-confirm">
        {notice ? <p role="alert">{notice}</p> : null}
        {account.freshSignIn ? (
          <form onSubmit={(event) => void submit(event)}>
            <label htmlFor="hq-account-word">{t.typeLabel}</label>
            <input id="hq-account-word" type="text" value={typed} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(event) => setTyped(event.target.value)} data-testid="hq-account-word" />
            <button type="submit" className="hq-connect-btn hq-account-danger" disabled={!ready} data-testid="hq-account-delete">
              {phase === 'deleting' ? t.deleting : t.deleteButton}
            </button>
          </form>
        ) : (
          <>
            <p>{t.signInAgain}</p>
            <a className="hq-connect-btn is-ghost" href={signInAgainUrl(account.provider)} data-testid="hq-account-sign-in-again">{t.signInAgainButton}</a>
          </>
        )}
      </div>
    </>
  );
}

export function AccountPage({ lang, search }: { lang: HqLang; search: string }) {
  const t = ACCOUNT_COPY[lang];
  const params = new URLSearchParams(search);
  const deleting = params.get('do') === 'delete';
  const error = params.get('auth_error');
  const [account, setAccount] = useState<HqAccountState | null>(null);
  const [deleted, setDeleted] = useState(false);
  const askKeyAge = usePolicyInForce(HQ_ADMIN_KEY_AGE_FROM);
  const [outcome, setOutcome] = useState<HqDeleteOutcome | null>(null);
  // Kept while the page is open: a later 401 must not turn "not confirmed" into a plain "sign in".
  const [unconfirmedId, setUnconfirmedId] = useState<string | null>(null);

  const load = useCallback(async () => setAccount(await loadHqAccount()), []);
  useEffect(() => {
    let alive = true;
    void loadHqAccount().then((next) => {
      if (alive) setAccount(next);
    });
    return () => {
      alive = false;
    };
  }, []);

  const unconfirmedKey = unconfirmedDeletion(account, unconfirmedId);
  const unconfirmed = unconfirmedKey && t[unconfirmedKey];
  const outcomeNotice = unconfirmed ?? (outcome === 'account-changed' ? t.accountChanged : outcome === 'failed' ? t.failed : null);

  if (deleted) {
    return (
      <main className="hq-connect hq-account" lang={lang} data-testid="hq-account-deleted">
        <h1>{t.doneTitle}</h1>
        <p role="status">{t.done}</p>
        <a className="hq-connect-btn" href={`/hq/?lang=${lang}`}>{t.doneBack}</a>
      </main>
    );
  }

  return (
    <main className="hq-connect hq-account" lang={lang} data-testid="hq-account-page">
      <header className="hq-account-top">
        <h1>{deleting ? t.deleteTitle : t.title}</h1>
        <a href={deleting ? `/hq/?view=account&lang=${lang}` : `/hq/?lang=${lang}`}>{deleting ? t.deleteBack : t.back}</a>
      </header>
      {unconfirmed && account?.kind !== 'ready' ? <p role="alert" data-testid="hq-account-unconfirmed">{unconfirmed}</p> : null}
      {account === null ? <p role="status">{t.loading}</p> : null}
      {account?.kind === 'signed-out' ? (
        <>
          {unconfirmed ? null : <p role="status">{t.signedOut}</p>}
          <a className="hq-connect-btn" href={`/hq/?lang=${lang}`}>{t.signIn}</a>
        </>
      ) : null}
      {account?.kind === 'error' ? (
        <>
          <p role="alert">{t.loadFailed}</p>
          <button type="button" className="hq-connect-btn" onClick={() => void load()}>{t.retry}</button>
        </>
      ) : null}
      {account?.kind === 'ready' ? (
        <>
          <Who account={account} t={t} />
          {deleting ? (
            <DeleteScreen
              key={account.id}
              account={account}
              lang={lang}
              t={t}
              notice={outcomeNotice ?? (error === 'other_account' ? t.otherAccount : error === 'cancelled' ? t.cancelled : null)}
              onDeleted={() => setDeleted(true)}
              onStale={(next) => {
                // The screen goes away until the account is read again, so a word typed for one account never counts for another.
                setOutcome(next);
                if (next === 'failed') setUnconfirmedId(account.id);
                setAccount(null);
                void load();
              }}
            />
          ) : (
            <>
              <AccountList account={account} lang={lang} t={t} />
              {askKeyAge && <AdminKeys key={account.id} accountId={account.id} lang={lang} />}
            </>
          )}
        </>
      ) : null}
    </main>
  );
}
