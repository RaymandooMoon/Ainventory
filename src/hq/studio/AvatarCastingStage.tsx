/** Left column of HIG Variant A Avatar Casting Studio: 3-desk lineup strip + full-body pose stage. */
import React from 'react';
import {
  CREW_CATALOG_ITEMS,
  EXEC_DEFAULT_ITEMS,
  MAX_OFFICE_DESK_SLOTS,
  effectiveSpriteKeyForSlot,
  resolveCastingPortraitUrl,
  resolveCastingSpriteUrl,
  seatLabelFor,
  type CastingPose,
  type CastingSlot,
} from './avatarCastingModel.ts';

interface Props {
  readonly lang: 'ko' | 'en';
  readonly slots: readonly CastingSlot[];
  readonly activeIndex: number;
  readonly pose: CastingPose;
  readonly canAddSlots: boolean;
  readonly disabled?: boolean;
  readonly onSelectSlot: (index: number) => void;
  readonly onAddSlot: () => void;
  readonly onChangePose: (pose: CastingPose) => void;
}

function describeAvatar(slot: CastingSlot, lang: 'ko' | 'en'): { title: string; desc: string } {
  const key = effectiveSpriteKeyForSlot(slot);
  const crew = CREW_CATALOG_ITEMS.find((c) => c.id === key);
  if (crew) {
    const outfit = lang === 'ko' ? crew.outfitKo : crew.outfitEn;
    const desc = lang === 'ko' ? crew.descKo : crew.descEn;
    return {
      title: slot.character === null
        ? (lang === 'ko' ? `${crew.name} · 자동 배정` : `${crew.name} · Auto`)
        : `${crew.name} · ${outfit}`,
      desc,
    };
  }
  const exec = EXEC_DEFAULT_ITEMS.find((e) => e.id === key);
  if (exec) {
    return {
      title: `${exec.name} · ${lang === 'ko' ? exec.outfitKo : exec.outfitEn}`,
      desc: lang === 'ko' ? exec.descKo : exec.descEn,
    };
  }
  return { title: slot.displayName, desc: '' };
}

export const AvatarCastingStage: React.FC<Props> = ({
  lang,
  slots,
  activeIndex,
  pose,
  canAddSlots,
  disabled = false,
  onSelectSlot,
  onAddSlot,
  onChangePose,
}) => {
  const activeSlot = slots[activeIndex] ?? slots[0];
  const activeKey = effectiveSpriteKeyForSlot(activeSlot);
  const meta = describeAvatar(activeSlot, lang);
  const emptyIndexes = Array.from(
    { length: Math.max(0, MAX_OFFICE_DESK_SLOTS - slots.length) },
    (_, offset) => slots.length + offset
  );

  return (
    <section className="acs-stage-col" aria-label={lang === 'ko' ? '아바타 미리보기' : 'Avatar preview'}>
      <div className="acs-lineup" role="tablist" aria-label={lang === 'ko' ? '임원실 3석 라인업' : 'Three office desks'}>
        {slots.map((slot, idx) => {
          const spriteKey = effectiveSpriteKeyForSlot(slot);
          const isActive = idx === activeIndex;
          return (
            <button
              key={`${slot.agentId ?? 'draft'}-${idx}`}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-testid={`casting-slot-${idx}`}
              className={isActive ? 'acs-slot-card is-active' : 'acs-slot-card'}
              onClick={() => onSelectSlot(idx)}
            >
              <img className="acs-slot-avatar" src={resolveCastingPortraitUrl(spriteKey)} alt="" width={34} height={34} />
              <span className="acs-slot-meta">
                <span className="acs-slot-seat">{seatLabelFor(idx, lang)}</span>
                <span className="acs-slot-name">{slot.displayName || (lang === 'ko' ? '새 AI' : 'New AI')}</span>
              </span>
            </button>
          );
        })}
        {canAddSlots && emptyIndexes.map((emptyIdx) => (
          <button
            key={`empty-${emptyIdx}`}
            type="button"
            disabled={disabled}
            data-testid={`casting-add-slot-${emptyIdx}`}
            className="acs-slot-card is-empty"
            onClick={() => { if (!disabled) onAddSlot(); }}
          >
            {lang === 'ko' ? `+ ${emptyIdx + 1}번 책상 추가` : `+ Add desk ${emptyIdx + 1}`}
          </button>
        ))}
      </div>

      <div className="acs-figure-stage">
        <div className="acs-plinth" aria-hidden="true" />
        <img
          className="acs-figure-img"
          data-testid="casting-stage-figure"
          src={resolveCastingSpriteUrl(activeKey, pose)}
          alt={meta.title}
        />
      </div>

      <div className="acs-stage-footer">
        <div className="acs-pose-seg" role="group" aria-label={lang === 'ko' ? '포즈 전환' : 'Pose switcher'}>
          {([
            ['stand', lang === 'ko' ? '서 있기' : 'Stand'],
            ['walk', lang === 'ko' ? '걷기' : 'Walk'],
            ['seated', lang === 'ko' ? '책상에 앉기' : 'Seated'],
          ] as const).map(([poseId, label]) => (
            <button
              key={poseId}
              type="button"
              data-testid={`casting-pose-${poseId}`}
              className={pose === poseId ? 'acs-pose-btn is-active' : 'acs-pose-btn'}
              aria-pressed={pose === poseId}
              onClick={() => onChangePose(poseId)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="acs-stage-meta">
          <h2 className="acs-stage-title" data-testid="casting-stage-title">{meta.title}</h2>
          <p className="acs-stage-desc">{meta.desc}</p>
        </div>
      </div>
    </section>
  );
};
