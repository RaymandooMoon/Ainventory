/**
 * Public, no-sign-in walkthrough of one made-up task in four steps (/hq/?view=demo).
 * Uses `readHqAgentEvent` and `HQ_AGENT_SYMBOLS` directly, with no timers and no network calls.
 */
import { useEffect, useRef, useState } from 'react';
import { HQ_AGENT_SYMBOLS, parseHqAgentEventTime } from '../shared/hqAgentEvent.ts';
import type { HqAgentNext } from '../shared/hqAgentEvent.ts';
import { SourceShapeSvg, StateShapeSvg } from './AgentSymbols.tsx';
import type { SymbolSvgProps } from './AgentSymbols.tsx';
import { HQ_CLIENT_BRAND } from './hqBrand.ts';
import { HQ_COPY, resolveHqLang } from './hqCopy.ts';
import type { HqLang } from './hqCopy.ts';
import { DEMO_COPY, DEMO_STEP_COUNT, formatDemoTime, getDemoVisibleUnknowns, resolveDemoStep } from './demoData.ts';
import type { DemoDecision, DemoStepNumber } from './demoData.ts';
import './connect/connect.css';
import './demo.css';

function a11yProps(label?: string) {
  if (!label) return { 'aria-hidden': true as const };
  return { role: 'img' as const, 'aria-label': label };
}

function ThumbPaths() {
  return (
    <>
      <path d="M7 10.5v10" />
      <path d="M7 10.5L10 4.5C10.6 3.2 12 2.5 13 3.2C13.9 3.8 14 5.1 13.7 6.5L13 10.5H19C20.3 10.5 21.2 11.7 20.9 13L19.4 19C19.1 20 18.2 20.5 17.2 20.5H4.5C3.4 20.5 2.5 19.6 2.5 18.5V12.5C2.5 11.4 3.4 10.5 4.5 10.5Z" />
    </>
  );
}

function ActionShapeSvg({ next, size = 20, label }: { next: HqAgentNext | undefined } & SymbolSvgProps) {
  const props = a11yProps(label);
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" {...props}>
      {label ? <title>{label}</title> : null}
      {next === 'retry' ? (
        <>
          <path d="M20 12a8 8 0 1 1-2.3-5.6" />
          <path d="M20 4.5V10h-5.5" />
        </>
      ) : next === 'approve' ? (
        <>
          <g transform="translate(0 6) scale(0.5)" strokeWidth="3.2">
            <ThumbPaths />
          </g>
          <g transform="translate(12 18) scale(0.5 -0.5)" strokeWidth="3.2">
            <ThumbPaths />
          </g>
        </>
      ) : next === 'wait' ? (
        <>
          <path d="M7 4h10M7 20h10M8 4l4 8 4-8M8 20l4-8 4 8" />
        </>
      ) : (
        <circle cx="12" cy="12" r="4" fill="currentColor" stroke="none" />
      )}
    </svg>
  );
}

function UiIcon({
  kind,
  size = 20,
}: {
  kind:
    | 'eye-off'
    | 'eye'
    | 'globe'
    | 'flask'
    | 'clock'
    | 'note'
    | 'arrow-left'
    | 'arrow-right'
    | 'link'
    | 'task'
    | 'thumb-up'
    | 'thumb-down';
  size?: number;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {kind === 'eye' ? (
        <>
          <path d="M2 12s3.8-7 10-7 10 7 10 7-3.8 7-10 7S2 12 2 12z" />
          <circle cx="12" cy="12" r="3" />
        </>
      ) : null}
      {kind === 'eye-off' ? (
        <>
          <path d="M3 3l18 18" />
          <path d="M10.6 5.2A10.7 10.7 0 0 1 12 5c6.2 0 10 7 10 7a16.8 16.8 0 0 1-3.1 4.1" />
          <path d="M6.6 6.7C3.8 8.6 2 12 2 12s3.8 7 10 7c1.6 0 3.1-.4 4.4-1" />
        </>
      ) : null}
      {kind === 'globe' ? (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18" />
        </>
      ) : null}
      {kind === 'flask' ? (
        <>
          <path d="M9 3h6M10 3v6l-5.2 9A2 2 0 0 0 6.5 21h11a2 2 0 0 0 1.7-3L14 9V3" />
          <path d="M7.5 15h9" />
        </>
      ) : null}
      {kind === 'clock' ? (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3.5 2" />
        </>
      ) : null}
      {kind === 'note' ? (
        <>
          <rect x="5" y="3.5" width="14" height="17" rx="2" />
          <path d="M8.5 8.5h7M8.5 12.5h7M8.5 16.5h4" />
        </>
      ) : null}
      {kind === 'task' ? (
        <>
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <path d="M8 9h8M8 14h5" />
        </>
      ) : null}
      {kind === 'arrow-left' ? <path d="M19 12H5M11 6l-6 6 6 6" /> : null}
      {kind === 'arrow-right' ? <path d="M5 12h14M13 6l6 6-6 6" /> : null}
      {kind === 'link' ? (
        <>
          <path d="M9.5 14.5l5-5" />
          <path d="M13 6.5l1.8-1.8a3.5 3.5 0 0 1 5 5L18 11.5" />
          <path d="M11 17.5l-1.8 1.8a3.5 3.5 0 0 1-5-5L6 12.5" />
        </>
      ) : null}
      {kind === 'thumb-up' ? <ThumbPaths /> : null}
      {kind === 'thumb-down' ? (
        <g transform="translate(0 24) scale(1 -1)">
          <ThumbPaths />
        </g>
      ) : null}
    </svg>
  );
}

const STEP_NUMBERS: readonly DemoStepNumber[] = [1, 2, 3, 4, 5];

export function DemoPage({ initialLang }: { initialLang?: HqLang }) {
  const lang = initialLang ?? resolveHqLang(typeof navigator === 'undefined' ? 'en' : navigator.language);
  const other: HqLang = lang === 'ko' ? 'en' : 'ko';
  const t = DEMO_COPY[lang];
  const [step, setStep] = useState<DemoStepNumber>(1);
  const [decision, setDecision] = useState<DemoDecision>('pending');
  const [symbolsOnly, setSymbolsOnly] = useState(false);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const hasMovedRef = useRef(false);

  const record = resolveDemoStep(step, decision, lang);
  const { event } = record;
  const visibleUnknowns = getDemoVisibleUnknowns(event);
  const stateMeta = HQ_AGENT_SYMBOLS.state[event.state];
  const sourceMeta = HQ_AGENT_SYMBOLS.source[event.source.kind];
  const timeText = formatDemoTime(event.at);
  const stepTitle = t.stepTitles[record.key];
  const stateAria = record.key === 'done' ? stepTitle : `${stateMeta.label[lang]} — ${stepTitle}`;
  const sourceAria = `${event.source.name} (${sourceMeta.label[lang]})`;

  useEffect(() => {
    if (!hasMovedRef.current) return;
    headingRef.current?.focus();
  }, [step, decision]);

  const goTo = (nextStep: DemoStepNumber) => {
    hasMovedRef.current = true;
    setStep(nextStep);
  };

  const handleDecision = (choice: 'approved' | 'declined') => {
    hasMovedRef.current = true;
    setDecision(choice);
    setStep(5);
  };

  const nextDisabled = step === 5 || (step === 4 && decision === 'pending');

  return (
    <main
      className={`hq-connect hq-demo${symbolsOnly ? ' is-wordless' : ''}`}
      data-testid="hq-demo-page"
      data-step={step}
      data-wordless={symbolsOnly ? 'true' : 'false'}
      lang={lang}
    >
      <header className="hq-connect-top hq-demo-top">
        <span className="hq-connect-brand hq-demo-brand">
          <span className="hq-connect-mark" aria-hidden="true">☾</span>
          <span className="hq-demo-word">{HQ_CLIENT_BRAND.productName}</span>
        </span>
        <div className="hq-demo-top-actions">
          <button
            type="button"
            className="hq-demo-icon-btn"
            aria-pressed={symbolsOnly}
            aria-label={t.wordlessToggle}
            title={t.wordlessToggle}
            data-testid="hq-demo-wordless-toggle"
            onClick={() => setSymbolsOnly((v) => !v)}
          >
            <UiIcon kind={symbolsOnly ? 'eye' : 'eye-off'} size={18} />
            <span className="hq-demo-word">{t.wordlessToggle}</span>
          </button>
          <a
            className="hq-demo-icon-btn"
            href={`/hq/?view=demo&lang=${other}`}
            hrefLang={other}
            lang={other}
            aria-label={HQ_COPY[other].legalLanguage}
            title={HQ_COPY[other].legalLanguage}
            data-testid="hq-demo-lang-switch"
          >
            <UiIcon kind="globe" size={18} />
            <span className="hq-demo-word">{HQ_COPY[other].legalLanguage}</span>
          </a>
        </div>
      </header>

      <div className="hq-demo-banner-row">
        <p className="hq-demo-banner" data-testid="hq-demo-banner">
          <SourceShapeSvg kind="staged" size={18} />
          <UiIcon kind="flask" size={18} />
          <span>{symbolsOnly ? t.shortBanner : t.banner}</span>
        </p>
        <span className="hq-demo-counter" data-testid="hq-demo-counter">
          {step}/{DEMO_STEP_COUNT}
        </span>
      </div>

      <section className="hq-demo-card" aria-labelledby="hq-demo-step-heading">
        <div className="hq-demo-stage">
          <div className={`hq-demo-big-symbol is-${event.state}`} data-testid="hq-demo-state-symbol">
            <StateShapeSvg state={event.state} size={56} label={stateAria} />
          </div>
          <h2
            id="hq-demo-step-heading"
            ref={headingRef}
            tabIndex={-1}
            className="hq-demo-heading"
            data-testid="hq-demo-step-heading"
          >
            <span className="hq-demo-word">{stepTitle}</span>
          </h2>
          <ol className="hq-demo-track" aria-label={t.progressAria}>
            {STEP_NUMBERS.map((num) => {
              if (num > step) {
                const label = `${num}/${DEMO_STEP_COUNT} ${t.unreachedLabel}`;
                return (
                  <li key={num} className="is-future">
                    <span className="hq-demo-track-empty" role="img" aria-label={label} />
                  </li>
                );
              }
              const preview = resolveDemoStep(num, num === 5 ? decision : 'pending', lang);
              const cls = num === step ? 'is-current' : 'is-past';
              const label = `${num}/${DEMO_STEP_COUNT} ${preview.key === 'done' ? t.stepTitles.done : HQ_AGENT_SYMBOLS.state[preview.event.state].label[lang]}`;
              return (
                <li key={num} className={cls} aria-current={num === step ? 'step' : undefined}>
                  <StateShapeSvg state={preview.event.state} size={18} label={label} />
                </li>
              );
            })}
          </ol>
        </div>

        <dl className="hq-demo-details">
          <div className="hq-demo-row" data-testid="hq-demo-who">
            <span className="hq-demo-row-icon">
              <SourceShapeSvg kind={event.source.kind} size={22} label={sourceAria} />
            </span>
            <div>
              <dt>{t.whoLabel}</dt>
              <dd>
                <span className="hq-demo-word">{event.source.name}</span>
                <span className="hq-demo-kind-chip">{sourceMeta.label[lang]}</span>
              </dd>
            </div>
          </div>

          <div className="hq-demo-row hq-demo-word-row" data-testid="hq-demo-what">
            <span className="hq-demo-row-icon">
              <UiIcon kind="task" size={20} />
            </span>
            <div>
              <dt>{t.whatLabel}</dt>
              <dd>
                <span className="hq-demo-word">{event.task}</span>
              </dd>
            </div>
          </div>

          <div className="hq-demo-row" data-testid="hq-demo-when">
            <span className="hq-demo-row-icon">
              <UiIcon kind="clock" size={20} />
            </span>
            <div>
              <dt>{t.whenLabel}</dt>
              <dd>
                <time
                  dateTime={parseHqAgentEventTime(event.at) !== null ? event.at : undefined}
                  className="hq-demo-num"
                  aria-label={`${t.clockAria} ${timeText}`}
                >
                  {timeText}
                </time>
              </dd>
            </div>
          </div>

          <div className="hq-demo-row" data-testid="hq-demo-evidence">
            <span className="hq-demo-row-icon">
              <UiIcon kind="note" size={20} />
            </span>
            <div>
              <dt>{t.evidenceLabel}</dt>
              <dd>
                {symbolsOnly ? (
                  <span className="hq-demo-num" aria-label={`${t.evidenceAria} ${event.evidence.length}`}>
                    {event.evidence.length}
                  </span>
                ) : event.evidence.length === 0 ? (
                  <span>{t.evidenceEmpty}</span>
                ) : (
                  <ul className="hq-demo-list">
                    {event.evidence.map((item, idx) => (
                      <li key={idx}>{item.label}</li>
                    ))}
                  </ul>
                )}
              </dd>
            </div>
          </div>

          <div className="hq-demo-row" data-testid="hq-demo-unknown">
            <span className="hq-demo-row-icon">
              <StateShapeSvg state="unknown" size={22} label={t.unknownAria} />
            </span>
            <div>
              <dt>{t.unknownLabel}</dt>
              <dd>
                {symbolsOnly ? (
                  <span className="hq-demo-num" aria-label={`${t.unknownAria} ${visibleUnknowns.length}`}>
                    {visibleUnknowns.length}
                  </span>
                ) : visibleUnknowns.length === 0 ? (
                  <span>{t.unknownEmpty}</span>
                ) : (
                  <ul className="hq-demo-list">
                    {visibleUnknowns.map((key) => (
                      <li key={key}>{Object.hasOwn(t.unknownLabels, key) ? t.unknownLabels[key] : key}</li>
                    ))}
                  </ul>
                )}
              </dd>
            </div>
          </div>
        </dl>

        <div className="hq-demo-action-box" data-testid="hq-demo-action">
          <p className="hq-demo-action-head">
            <ActionShapeSvg next={event.next} size={20} label={t.actionAria} />
            <span className="hq-demo-word">{t.actionLabel}</span>
          </p>
          <p className="hq-demo-action-text">{t.actionSentences[record.key]}</p>
        </div>

        {step === 4 ? (
          <div className="hq-demo-decision" data-testid="hq-demo-decision">
            <button
              type="button"
              className="hq-demo-btn is-approve"
              aria-label={t.approve}
              data-testid="hq-demo-approve"
              onClick={() => handleDecision('approved')}
            >
              <UiIcon kind="thumb-up" size={20} />
              <span className="hq-demo-word">{t.approve}</span>
            </button>
            <button
              type="button"
              className="hq-demo-btn is-decline"
              aria-label={t.decline}
              data-testid="hq-demo-decline"
              onClick={() => handleDecision('declined')}
            >
              <UiIcon kind="thumb-down" size={20} />
              <span className="hq-demo-word">{t.decline}</span>
            </button>
          </div>
        ) : null}

        <nav className="hq-demo-nav" aria-label={t.progressAria}>
          <button
            type="button"
            className="hq-demo-btn is-ghost"
            disabled={step === 1}
            aria-label={t.prev}
            data-testid="hq-demo-prev"
            onClick={() => goTo((step - 1) as DemoStepNumber)}
          >
            <UiIcon kind="arrow-left" size={18} />
            <span className="hq-demo-word">{t.prev}</span>
          </button>
          <button
            type="button"
            className="hq-demo-btn"
            disabled={nextDisabled}
            aria-label={t.next}
            data-testid="hq-demo-next"
            onClick={() => goTo((step + 1) as DemoStepNumber)}
          >
            <span className="hq-demo-word">{t.next}</span>
            <UiIcon kind="arrow-right" size={18} />
          </button>
        </nav>

        {step === 5 ? (
          <div className="hq-demo-end">
            <a
              className="hq-demo-btn"
              href={`/hq/?lang=${lang}`}
              aria-label={t.connectCta}
              data-testid="hq-demo-connect-link"
            >
              <UiIcon kind="link" size={18} />
              <span className="hq-demo-word">{t.connectCta}</span>
            </a>
          </div>
        ) : null}
      </section>
    </main>
  );
}
