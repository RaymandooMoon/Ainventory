/**
 * Quest card for /connect (D3, Stitch pixel mockup 2): pick a tool, paste once, say hi.
 * The key and the snippet stay in memory only; nothing here logs them.
 */
import { HQ_COPY, HQ_TOOL_COPY } from '../hqCopy.ts';
import type { HqLang } from '../hqCopy.ts';
import { CONNECT_TOOL_ORDER } from './connectSnippets.ts';
import type { ConnectSnippet, ConnectToolId } from './connectSnippets.ts';
import { fillQuestCopy } from './connectQuest.ts';
import type { QuestStepState, QuestView } from './connectQuest.ts';

interface QuestCardProps {
  lang: HqLang;
  agentName: string;
  quest: QuestView;
  tool: ConnectToolId;
  snippet: ConnectSnippet | null;
  copied: boolean;
  opened: boolean;
  copyFailed: boolean;
  issuingKey: boolean;
  onPickTool: (tool: ConnectToolId) => void;
  onGetKey: () => void;
  onUse: (snippet: ConnectSnippet) => void;
}

function StepMark({ state, index }: { state: QuestStepState; index: number }) {
  return (
    <span className={`hq-quest-mark is-${state}`} aria-hidden="true">
      {state === 'done' ? '✓' : state === 'current' ? '' : index + 1}
    </span>
  );
}

function ToolPicker({ lang, tool, onPickTool }: Pick<QuestCardProps, 'lang' | 'tool' | 'onPickTool'>) {
  const t = HQ_COPY[lang];
  return (
    <select
      className="hq-quest-select"
      value={tool}
      aria-label={t.stepPick}
      data-testid="hq-connect-tool"
      onChange={(e) => onPickTool(e.target.value as ConnectToolId)}
    >
      {CONNECT_TOOL_ORDER.map((id) => (
        <option key={id} value={id} disabled={id === 'chatgpt'}>
          {HQ_TOOL_COPY[lang][id].name}
          {id === 'chatgpt' ? ` (${t.toolSoon})` : ''}
        </option>
      ))}
    </select>
  );
}

function PasteBody({
  lang,
  tool,
  snippet,
  copied,
  opened,
  copyFailed,
  issuingKey,
  onGetKey,
  onUse,
}: Omit<QuestCardProps, 'agentName' | 'quest' | 'onPickTool'>) {
  const t = HQ_COPY[lang];
  const copy = HQ_TOOL_COPY[lang][tool];
  if (!snippet) {
    return (
      <>
        <button type="button" className="hq-quest-btn" data-testid="hq-connect-get-key" aria-describedby="hq-get-key-replaces" disabled={issuingKey} onClick={onGetKey}>
          {t.getKey}
        </button>
        <p className="hq-quest-hint" id="hq-get-key-replaces">{t.keyReplaces}</p>
      </>
    );
  }
  const shown = snippet.action === 'copy' && snippet.preview.includes(' ') ? snippet.preview : copy.how;
  const label = snippet.action === 'open' ? (opened ? t.opened : copy.button) : copied ? t.copied : copy.button;
  return (
    <div className="hq-quest-code" data-hq-connect-tool={snippet.tool}>
      <code>{shown}</code>
      {copyFailed && snippet.action === 'copy' ? (
        <>
          <p className="hq-quest-error" role="alert" data-testid="hq-connect-copy-error">{t.copyFailed}</p>
          <textarea
            className="hq-quest-manual"
            readOnly
            aria-label={copy.how}
            data-testid="hq-connect-manual-snippet"
            value={snippet.value}
            rows={snippet.value.includes('\n') ? 6 : 3}
            onFocus={(e) => e.currentTarget.select()}
          />
        </>
      ) : null}
      {snippet.action === 'open' ? (
        <a className="hq-quest-btn" href={snippet.value} data-testid="hq-connect-use" onClick={() => onUse(snippet)}>{label}</a>
      ) : (
        <button type="button" className="hq-quest-btn" data-testid="hq-connect-use" disabled={snippet.action === 'unavailable'} onClick={() => onUse(snippet)}>
          {label}
        </button>
      )}
    </div>
  );
}

export function QuestCard(props: QuestCardProps) {
  const { lang, agentName, quest, tool } = props;
  const t = HQ_COPY[lang];
  const toolName = HQ_TOOL_COPY[lang][tool].name;
  const [pick, paste, hello] = quest.steps;
  return (
    <section className="hq-quest" data-testid="hq-connect-quest" aria-label={fillQuestCopy(t.questTitle, { name: agentName })}>
      <header className="hq-quest-head">
        <h2>{fillQuestCopy(t.questTitle, { name: agentName })}</h2>
        <span className="hq-quest-count" data-testid="hq-connect-quest-count">{quest.doneCount}/3</span>
      </header>
      <ol className="hq-quest-steps">
        <li className={`hq-quest-step is-${pick}`}>
          <StepMark state={pick} index={0} />
          <span className="hq-quest-label">{t.stepPick}</span>
          <ToolPicker lang={lang} tool={tool} onPickTool={props.onPickTool} />
        </li>
        <li className={`hq-quest-step is-${paste}`}>
          <StepMark state={paste} index={1} />
          <span className="hq-quest-label">{t.stepPaste}</span>
          <div className="hq-quest-body"><PasteBody {...props} /></div>
        </li>
        <li className={`hq-quest-step is-${hello}`} data-testid="hq-connect-hello" data-state={hello}>
          <StepMark state={hello} index={2} />
          <span className="hq-quest-label">{t.stepHello}</span>
          <p className="hq-quest-hint">
            {hello === 'done' ? fillQuestCopy(t.helloDone, { name: agentName }) : fillQuestCopy(t.helloHint, { tool: toolName })}
          </p>
        </li>
      </ol>
    </section>
  );
}

export function StatusLegend({ lang }: { lang: HqLang }) {
  const t = HQ_COPY[lang];
  const items = [
    ['working', t.legendWorking],
    ['break', t.legendBreak],
    ['blocked', t.legendBlocked],
    ['offline', t.legendOffline],
  ] as const;
  return (
    <ul className="hq-quest-legend" aria-hidden="true">
      {items.map(([key, label]) => (
        <li key={key}><span className={`hq-quest-swatch is-${key}`} />{label}</li>
      ))}
    </ul>
  );
}
