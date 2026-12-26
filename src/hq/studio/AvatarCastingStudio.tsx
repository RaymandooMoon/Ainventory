/**
 * HIG Variant A — OLED Noir 2-Column Avatar Casting Studio (Phase 0).
 * Seats 1–3 avatars at the executive-suite desks at once, pre-selecting any
 * existing agents or executives so the user sees their current trio right away.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AvatarCastingStage } from './AvatarCastingStage.tsx';
import { CastingCommitError } from './avatarCastingApi.ts';
import {
  CASTING_TOOL_OPTIONS,
  CREW_CATALOG_ITEMS,
  EXEC_DEFAULT_ITEMS,
  MAX_OFFICE_DESK_SLOTS,
  addNextCastingSlot,
  canAddCastingSlot,
  describeCastingCommitError,
  effectiveSpriteKeyForSlot,
  hasUncommittedCastingChanges,
  mergeCommittedCastingSlots,
  mergePartialCastingSlots,
  nextTrappedFocusIndex,
  removeDraftCastingSlot,
  resolveCastingPortraitUrl,
  seatLabelFor,
  updateCastingSlot,
  type CastingPose,
  type CastingSlot,
  type CommittedCastingAgent,
  type CrewStyleCategory,
} from './avatarCastingModel.ts';
import './avatarCastingStudio.css';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.getAttribute('aria-hidden') !== 'true' && !el.closest('[hidden]')
  );
}

export interface AvatarCastingStudioProps {
  readonly mode: 'mooncrew' | 'executive';
  readonly lang?: 'ko' | 'en';
  readonly initialSlots: readonly CastingSlot[];
  readonly initialStep?: 1 | 2;
  readonly showConnectStepAfterCommit?: boolean;
  readonly onCommit: (
    slots: readonly CastingSlot[]
  ) => Promise<readonly CommittedCastingAgent[] | void> | readonly CommittedCastingAgent[] | void;
  readonly onResetExecutives?: () => void;
  readonly onClose: () => void;
}

const CATEGORIES: readonly { id: CrewStyleCategory; ko: string; en: string }[] = [
  { id: 'all', ko: '전체', en: 'All' },
  { id: 'formal', ko: '포멀', en: 'Formal' },
  { id: 'casual', ko: '캐주얼', en: 'Casual' },
  { id: 'creative', ko: '크리에이티브', en: 'Creative' },
];

export const AvatarCastingStudio: React.FC<AvatarCastingStudioProps> = ({
  mode,
  lang = 'ko',
  initialSlots,
  initialStep,
  showConnectStepAfterCommit = false,
  onCommit,
  onResetExecutives,
  onClose,
}) => {
  const isKo = lang === 'ko';
  const [slots, setSlots] = useState<CastingSlot[]>(() => [...initialSlots]);
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [step, setStep] = useState<1 | 2 | 3>(() =>
    mode === 'executive' ? 2 : (initialStep ?? (initialSlots.some((s) => s.agentId) ? 2 : 1))
  );
  const [pose, setPose] = useState<CastingPose>('stand');
  const [category, setCategory] = useState<CrewStyleCategory>('all');
  const [saving, setSaving] = useState(false);
  const [hasCommitted, setHasCommitted] = useState<boolean>(
    () => initialSlots.length > 0 && initialSlots.every((s) => Boolean(s.agentId))
  );
  const [notice, setNotice] = useState<{ text: string; isError?: boolean } | null>(null);

  const safeIndex = Math.min(activeIndex, Math.max(0, slots.length - 1));
  const activeSlot = slots[safeIndex] ?? slots[0];
  const canAddSlots = canAddCastingSlot(mode, step, slots.length, MAX_OFFICE_DESK_SLOTS);
  const hasUnsavedChanges = hasUncommittedCastingChanges(slots);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  const savingRef = useRef(false);
  const slotsRef = useRef<CastingSlot[]>(slots);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    slotsRef.current = slots;
  }, [slots]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusFirst = () => {
      const target = getFocusableElements(dialog)[0] ?? dialog;
      target.focus();
    };
    if (!dialog.contains(document.activeElement)) {
      focusFirst();
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (!savingRef.current) onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusables = getFocusableElements(dialog);
      if (focusables.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const active = document.activeElement;
      const currentIndex = active instanceof HTMLElement ? focusables.indexOf(active) : -1;
      const shouldWrap =
        currentIndex === -1 ||
        (event.shiftKey ? currentIndex === 0 : currentIndex === focusables.length - 1);
      if (shouldWrap) {
        event.preventDefault();
        const nextIdx = nextTrappedFocusIndex(currentIndex, focusables.length, event.shiftKey);
        if (nextIdx >= 0) focusables[nextIdx].focus();
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      if (event.target instanceof Node && !dialog.contains(event.target)) {
        focusFirst();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('focusin', onFocusIn);
      if (opener && opener.isConnected) {
        opener.focus();
      }
    };
  }, []);

  const filteredCrew = useMemo(
    () => (category === 'all' ? CREW_CATALOG_ITEMS : CREW_CATALOG_ITEMS.filter((c) => c.category === category)),
    [category]
  );

  const usedByOtherSlot = useMemo(() => {
    const map = new Map<string, number>();
    slots.forEach((s, idx) => {
      if (idx !== safeIndex) map.set(effectiveSpriteKeyForSlot(s), idx);
    });
    return map;
  }, [slots, safeIndex]);

  const handleClose = () => {
    if (!savingRef.current) onClose();
  };

  const handleResetExecutives = () => {
    if (!savingRef.current && onResetExecutives) onResetExecutives();
  };

  const handleAddSlot = () => {
    if (savingRef.current) return;
    if (!canAddCastingSlot(mode, step, slots.length, MAX_OFFICE_DESK_SLOTS)) return;
    const next = addNextCastingSlot(slots, MAX_OFFICE_DESK_SLOTS);
    setSlots(next);
    setActiveIndex(next.length - 1);
    setNotice(null);
  };

  const handleRemoveDraft = () => {
    if (savingRef.current) return;
    const next = removeDraftCastingSlot(slots, safeIndex);
    setSlots(next);
    setActiveIndex(Math.max(0, safeIndex - 1));
  };

  const handleCommit = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    const snapshot = slots;
    setSaving(true);
    setNotice(null);
    try {
      const committed = await onCommit(snapshot);
      const created = Array.isArray(committed) ? committed : [];
      const mergedCurrent = mergeCommittedCastingSlots(slotsRef.current, created, snapshot);
      const stillDirty = hasUncommittedCastingChanges(mergedCurrent);
      setSlots((prev) => mergeCommittedCastingSlots(prev, created, snapshot));
      setHasCommitted(!stillDirty);
      if (stillDirty) {
        setNotice({
          text: isKo
            ? '저장되지 않은 변경 사항이 남아 있어요. 다시 눌러 저장해 주세요.'
            : 'Some changes were not saved yet. Please try saving again.',
          isError: true,
        });
        return;
      }
      if (showConnectStepAfterCommit && mode === 'mooncrew') {
        setStep(3);
      } else {
        onClose();
      }
    } catch (err) {
      if (err instanceof CastingCommitError) {
        const nextPartial = mergePartialCastingSlots(slotsRef.current, err.created, err.updatedCharacterAgentIds);
        setSlots((prev) => mergePartialCastingSlots(prev, err.created, err.updatedCharacterAgentIds));
        setHasCommitted(!hasUncommittedCastingChanges(nextPartial));
      }
      setNotice({
        text: describeCastingCommitError(err, lang),
        isError: true,
      });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleSelectStepThree = () => {
    if (savingRef.current || saving) return;
    if (!hasCommitted || hasUnsavedChanges) {
      void handleCommit();
      return;
    }
    setStep(3);
  };

  const primaryCtaLabel = () => {
    if (saving) return isKo ? '사무실에 앉히는 중...' : 'Seating...';
    if (step === 1) return isKo ? '다음 · 아바타 선택' : 'Next · Choose avatars';
    if (step === 2) return isKo ? `${slots.length}명 사무실에 앉히기` : `Seat ${slots.length} in office`;
    return isKo ? '완료' : 'Done';
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="acs-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={isKo ? '아바타 캐스팅 스튜디오' : 'Avatar Casting Studio'}
      data-testid="avatar-casting-studio"
      data-casting-mode={mode}
    >
      <header className="acs-topbar">
        <div className="acs-brand">
          <span className="acs-brand-mark" aria-hidden="true">{mode === 'executive' ? 'iN' : 'M'}</span>
          <span>{mode === 'executive' ? 'iNVTRY 임원실' : 'Mooncrew'}</span>
        </div>

        <nav className="acs-stepper" aria-label={isKo ? '진행 단계' : 'Steps'}>
          {mode === 'mooncrew' ? (
            <>
              <button type="button" className={step === 1 ? 'acs-step-btn is-active' : 'acs-step-btn'} data-testid="casting-step-1" disabled={saving} onClick={() => { if (!savingRef.current) setStep(1); }}>
                {isKo ? '1. 동료 구성' : '1. Roster'}
              </button>
              <button type="button" className={step === 2 ? 'acs-step-btn is-active' : 'acs-step-btn'} data-testid="casting-step-2" disabled={saving} onClick={() => { if (!savingRef.current) setStep(2); }}>
                {isKo ? '2. 아바타 선택' : '2. Avatars'}
              </button>
              {showConnectStepAfterCommit ? (
                <button
                  type="button"
                  className={step === 3 ? 'acs-step-btn is-active' : 'acs-step-btn'}
                  data-testid="casting-step-3"
                  disabled={saving}
                  onClick={handleSelectStepThree}
                >
                  {isKo ? '3. 사무실 연결' : '3. Connect'}
                </button>
              ) : null}
            </>
          ) : (
            <span className="acs-step-btn is-active">
              {isKo ? `임원실 ${slots.length}석 아바타 선택` : `Executive suite · ${slots.length} desks`}
            </span>
          )}
        </nav>

        <div className="acs-topbar-right">
          {mode === 'executive' && onResetExecutives ? (
            <button type="button" className="acs-close-btn" data-testid="casting-reset-exec" disabled={saving} onClick={handleResetExecutives}>
              {isKo ? '기본 임원 복원' : 'Reset defaults'}
            </button>
          ) : null}
          <button type="button" className="acs-close-btn" data-testid="casting-close-btn" disabled={saving} onClick={handleClose}>
            {isKo ? '닫기' : 'Close'}
          </button>
        </div>
      </header>

      <div className="acs-shell">
        <AvatarCastingStage
          lang={lang}
          slots={slots}
          activeIndex={safeIndex}
          pose={pose}
          canAddSlots={canAddSlots}
          disabled={saving}
          onSelectSlot={(idx) => setActiveIndex(idx)}
          onAddSlot={handleAddSlot}
          onChangePose={setPose}
        />

        <section className="acs-control-col">
          <div className="acs-scroll">
            {step === 1 ? (
              <>
                <div className="acs-strip">
                  <div className="acs-strip-left">
                    <span className="acs-strip-badge">{safeIndex + 1}</span>
                    <div>
                      <strong>{seatLabelFor(safeIndex, lang)} · {isKo ? '동료 설정' : 'Desk setup'}</strong>
                      <span>
                        {isKo
                          ? `최대 ${MAX_OFFICE_DESK_SLOTS}명까지 한 번에 등록해 임원실 책상에 앉힐 수 있어요.`
                          : `Set up to ${MAX_OFFICE_DESK_SLOTS} AIs and seat them together.`}
                      </span>
                    </div>
                  </div>
                  <div className="acs-strip-actions">
                    {canAddSlots ? (
                      <button
                        type="button"
                        className="acs-pill-btn is-on"
                        data-testid="casting-step1-add-slot"
                        disabled={saving}
                        onClick={handleAddSlot}
                      >
                        {isKo ? '+ 동료 추가' : '+ Add AI'}
                      </button>
                    ) : null}
                    {activeSlot.agentId === null && slots.length > 1 ? (
                      <button type="button" className="acs-pill-btn" disabled={saving} onClick={handleRemoveDraft}>
                        {isKo ? '이 자리 빼기' : 'Remove'}
                      </button>
                    ) : null}
                  </div>
                </div>

                <div>
                  <label className="acs-field-label" htmlFor="acs-ai-name">
                    {isKo ? 'AI 이름' : 'AI name'}
                  </label>
                  <input
                    id="acs-ai-name"
                    data-testid="casting-name-input"
                    className="acs-input"
                    type="text"
                    maxLength={40}
                    disabled={saving || Boolean(activeSlot.agentId)}
                    value={activeSlot.displayName}
                    onChange={(e) => {
                      if (savingRef.current) return;
                      setSlots((prev) => updateCastingSlot(prev, safeIndex, { displayName: e.target.value }));
                    }}
                  />
                </div>

                <div>
                  <span className="acs-field-label">{isKo ? '사용 중인 도구' : 'Tool'}</span>
                  <div className="acs-tool-grid">
                    {CASTING_TOOL_OPTIONS.map((tool) => (
                      <button
                        key={tool.id}
                        type="button"
                        disabled={saving || Boolean(activeSlot.agentId)}
                        className={activeSlot.toolKind === tool.id ? 'acs-tool-card is-selected' : 'acs-tool-card'}
                        onClick={() => {
                          if (savingRef.current) return;
                          setSlots((prev) => updateCastingSlot(prev, safeIndex, { toolKind: tool.id }));
                        }}
                      >
                        <strong>{tool.label}</strong>
                        <span>{isKo ? tool.hintKo : tool.hintEn}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : null}

            {step === 2 ? (
              <>
                <div className="acs-strip">
                  <div className="acs-strip-left">
                    <span className="acs-strip-badge">
                      <img src={resolveCastingPortraitUrl(effectiveSpriteKeyForSlot(activeSlot))} alt="" />
                    </span>
                    <div>
                      <strong>
                        {seatLabelFor(safeIndex, lang)} · {activeSlot.displayName}
                        {activeSlot.roleBadge ? ` (${activeSlot.roleBadge})` : ''}
                      </strong>
                      <span>
                        {isKo
                          ? '위 책상 탭을 눌러 최대 3명의 아바타를 모두 고른 뒤 앉혀 주세요.'
                          : 'Switch desks on the left to pick avatars for up to 3 seats.'}
                      </span>
                    </div>
                  </div>
                  {mode === 'mooncrew' ? (
                    <button
                      type="button"
                      data-testid="casting-auto-btn"
                      className={activeSlot.character === null ? 'acs-pill-btn is-on' : 'acs-pill-btn'}
                      aria-pressed={activeSlot.character === null}
                      disabled={saving}
                      onClick={() => {
                        if (savingRef.current) return;
                        setSlots((prev) => updateCastingSlot(prev, safeIndex, { character: null }));
                      }}
                    >
                      {isKo ? 'AI에게 맡기기' : 'Auto'}
                    </button>
                  ) : null}
                </div>

                <div className="acs-filters">
                  <div className="acs-filter-row" role="group" aria-label={isKo ? '스타일 필터' : 'Style filter'}>
                    {CATEGORIES.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className={category === c.id ? 'acs-chip is-active' : 'acs-chip'}
                        onClick={() => setCategory(c.id)}
                      >
                        {isKo ? c.ko : c.en}
                      </button>
                    ))}
                  </div>
                  <span className="acs-count">
                    {isKo ? `${slots.length}/${MAX_OFFICE_DESK_SLOTS}석 구성됨` : `${slots.length}/${MAX_OFFICE_DESK_SLOTS} desks`}
                  </span>
                </div>

                <div className="acs-grid" role="radiogroup" aria-label={isKo ? '아바타 목록' : 'Avatar list'}>
                  {mode === 'executive' && category === 'all' && EXEC_DEFAULT_ITEMS.map((exec) => {
                    const selected = activeSlot.character === exec.id;
                    const usedSlot = usedByOtherSlot.get(exec.id);
                    return (
                      <button
                        key={exec.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={saving}
                        data-testid={`casting-avatar-${exec.id}`}
                        className={selected ? 'acs-crew-card is-selected' : 'acs-crew-card'}
                        onClick={() => {
                          if (savingRef.current) return;
                          setSlots((prev) => updateCastingSlot(prev, safeIndex, { character: exec.id }));
                        }}
                      >
                        {usedSlot !== undefined ? <span className="acs-used-tag">{usedSlot + 1}번</span> : null}
                        <span className="acs-crew-thumb">
                          <img src={resolveCastingPortraitUrl(exec.id)} alt={exec.name} loading="lazy" />
                        </span>
                        <span className="acs-crew-name">{exec.name}</span>
                        <span className="acs-crew-sub">{isKo ? exec.outfitKo : exec.outfitEn}</span>
                      </button>
                    );
                  })}

                  {filteredCrew.map((crew) => {
                    const selected = activeSlot.character === crew.id;
                    const usedSlot = usedByOtherSlot.get(crew.id);
                    return (
                      <button
                        key={crew.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={saving}
                        data-testid={`casting-avatar-${crew.id}`}
                        className={selected ? 'acs-crew-card is-selected' : 'acs-crew-card'}
                        onClick={() => {
                          if (savingRef.current) return;
                          setSlots((prev) => updateCastingSlot(prev, safeIndex, { character: crew.id }));
                        }}
                      >
                        {usedSlot !== undefined ? <span className="acs-used-tag">{usedSlot + 1}번</span> : null}
                        <span className="acs-crew-thumb">
                          <img src={resolveCastingPortraitUrl(crew.id)} alt={crew.name} loading="lazy" />
                        </span>
                        <span className="acs-crew-name">{crew.name}</span>
                        <span className="acs-crew-sub">{isKo ? crew.outfitKo : crew.outfitEn}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            ) : null}

            {step === 3 ? (
              <>
                <div className="acs-strip">
                  <div className="acs-strip-left">
                    <span className="acs-strip-badge">✓</span>
                    <div>
                      <strong>{isKo ? `${slots.length}명의 아바타를 임원실에 앉혔어요` : `Seated ${slots.length} avatars in the office`}</strong>
                      <span>
                        {isKo
                          ? '바로 내 사무실에 들어가 확인하거나, 연결 화면에서 각 AI의 연결 키를 복사할 수 있어요.'
                          : 'Enter your office now or copy connection keys from the connect page.'}
                      </span>
                    </div>
                  </div>
                </div>
                {slots.map((slot, idx) => (
                  <div key={`done-${idx}`} className="acs-strip">
                    <div className="acs-strip-left">
                      <span className="acs-strip-badge">
                        <img src={resolveCastingPortraitUrl(effectiveSpriteKeyForSlot(slot))} alt="" />
                      </span>
                      <div>
                        <strong>{slot.displayName}</strong>
                        <span>{seatLabelFor(idx, lang)}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </>
            ) : null}

            {notice ? <p className={notice.isError ? 'acs-notice is-error' : 'acs-notice'} role="status">{notice.text}</p> : null}
          </div>

          <footer className="acs-footer">
            {step === 2 && mode === 'mooncrew' ? (
              <button type="button" className="acs-btn-secondary" disabled={saving} onClick={() => { if (!savingRef.current) setStep(1); }}>
                {isKo ? '이전' : 'Back'}
              </button>
            ) : step === 3 ? (
              <button type="button" className="acs-btn-secondary" data-testid="casting-done-connect-btn" disabled={saving} onClick={handleClose}>
                {isKo ? '닫고 연결 키 받기' : 'Done · Get key'}
              </button>
            ) : (
              <button type="button" className="acs-btn-secondary" disabled={saving} onClick={handleClose}>
                {isKo ? '취소' : 'Cancel'}
              </button>
            )}

            {step === 3 ? (
              <a className="acs-btn-primary" href="/dev-slice/?source=mooncrew" data-testid="casting-enter-office">
                {isKo ? '내 사무실로 입장' : 'Enter my office'}
              </a>
            ) : (
              <button
                type="button"
                className="acs-btn-primary"
                data-testid="casting-submit-btn"
                disabled={saving}
                onClick={() => (step === 1 ? setStep(2) : void handleCommit())}
              >
                {primaryCtaLabel()}
              </button>
            )}
          </footer>
        </section>
      </div>
    </div>
  );
};
