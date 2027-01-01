/**
 * Lets a Mooncrew owner pick which 3D crew figure sits in for each of their AIs.
 * "자동" clears the pick; the office redraws after the next refresh.
 */
import React, { useState } from 'react';
import { CREW_CHARACTERS, CREW_PORTRAIT_ROOT, CREW_SPRITE_VERSION } from './execCrewSprites.ts';
import { assignCrewSpriteKeys, type MooncrewOfficeAgent } from './mooncrewOfficeBridge.ts';
import { mooncrewCharacterError, saveMooncrewCharacter } from './mooncrewCharacterApi.ts';

const ERROR_KO = {
  role: '캐릭터는 워크스페이스 소유자나 관리자만 바꿀 수 있어요.',
  invalid: '고를 수 없는 캐릭터예요. 다른 캐릭터를 골라 주세요.',
  other: '저장하지 못했어요. 잠시 뒤 다시 눌러 주세요.',
} as const;

const ERROR_EN = {
  role: 'Only a workspace owner or admin can change characters.',
  invalid: 'This character cannot be selected. Choose another.',
  other: 'Could not save. Please try again in a moment.',
} as const;

type Props = {
  readonly workspaceId: string;
  readonly agents: readonly MooncrewOfficeAgent[];
  readonly locale?: 'ko' | 'en';
  readonly onSaved: () => void;
};

const portrait = (key: string) => `${CREW_PORTRAIT_ROOT}/${key}.webp?v=${CREW_SPRITE_VERSION}`;

export function MooncrewCharacterPicker({ workspaceId, agents, locale = 'ko', onSaved }: Props) {
  const en = locale === 'en';
  const [agentId, setAgentId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const shown = assignCrewSpriteKeys(agents);
  const index = agents.findIndex((a) => a.id === agentId);
  const agent = index >= 0 ? agents[index] : null;

  const save = async (character: string | null) => {
    if (!agent) return;
    setBusy(true);
    setNotice(null);
    try {
      await saveMooncrewCharacter(workspaceId, agent.id, character);
      setNotice(
        character
          ? (en ? `Changed ${agent.displayName}’s character.` : `${agent.displayName}의 캐릭터를 바꿨어요.`)
          : (en ? `Reset ${agent.displayName}’s character to auto.` : `${agent.displayName}의 캐릭터를 자동으로 되돌렸어요.`)
      );
      onSaved();
    } catch (error) {
      setNotice((en ? ERROR_EN : ERROR_KO)[mooncrewCharacterError(error)]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mc-picker" data-testid="mooncrew-character-picker" aria-label={en ? 'Choose AI character' : 'AI 캐릭터 고르기'}>
      <strong className="mc-picker-title">{en ? 'Choose character' : '캐릭터 고르기'}</strong>
      <div className="mc-picker-agents" role="group" aria-label={en ? 'Select AI' : 'AI 선택'}>
        {agents.map((a, i) => (
          <button key={a.id} type="button" className={a.id === agentId ? 'mc-picker-agent is-on' : 'mc-picker-agent'}
            aria-pressed={a.id === agentId} data-testid="mooncrew-character-agent" onClick={() => setAgentId(a.id === agentId ? null : a.id)}>
            <img src={portrait(shown[i])} alt="" width={28} height={28} />
            <span>{a.displayName}</span>
          </button>
        ))}
      </div>
      {agent ? (
        <div className="mc-picker-grid" role="group" aria-label={en ? `${agent.displayName} character` : `${agent.displayName} 캐릭터`}>
          <button type="button" className={agent.character ? 'mc-picker-cell is-auto' : 'mc-picker-cell is-auto is-on'}
            aria-pressed={!agent.character} disabled={busy} onClick={() => void save(null)}>{en ? 'Auto' : '자동'}</button>
          {CREW_CHARACTERS.map((c) => (
            <button key={c.id} type="button" className={agent.character === c.id ? 'mc-picker-cell is-on' : 'mc-picker-cell'}
              aria-pressed={agent.character === c.id} title={en ? c.label.en : c.label.ko} aria-label={en ? c.label.en : c.label.ko} disabled={busy}
              data-testid={`mooncrew-character-${c.id}`} onClick={() => void save(c.id)}>
              <img src={portrait(c.id)} alt="" width={44} height={44} loading="lazy" />
            </button>
          ))}
        </div>
      ) : null}
      {notice ? <p className="mc-office-notice" role="status">{notice}</p> : null}
    </section>
  );
}
