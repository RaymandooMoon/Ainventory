import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentDeviceMemberId } from '../../services/deviceOwner.ts';
import { useModalA11y } from '../../hooks/useModalA11y.ts';
import {
  Award,
  Camera,
  Check,
  CloudSun,
  Coins,
  Gem,
  Layers,
  Lock,
  Palette,
  RotateCcw,
  Shield,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import {
  type ProgressionSkillNodeView,
  type ProgressionSnapshot,
  allocateAtelierSkill,
  respecAtelierSkills,
  updateAtelierTitle,
} from '../../services/possessionCaptureService';

interface AtelierMasterySheetProps {
  open: boolean;
  userId?: number | string | null;
  progression: ProgressionSnapshot | null;
  lang?: 'ko' | 'en';
  onProgressionChange: (next: ProgressionSnapshot) => void;
  onClose: () => void;
}

function renderSkillIcon(skillId: string, unlocked: boolean) {
  const size = 18;
  switch (skillId) {
    case 'curator_palette_eye':
      return <Palette size={size} />;
    case 'curator_weather_oracle':
      return <CloudSun size={size} />;
    case 'curator_ai_synergy':
      return <Sparkles size={size} />;
    case 'curator_runway_muse':
      return <Award size={size} />;
    case 'archivist_tactile_proof':
      return <Camera size={size} />;
    case 'archivist_set_resonance':
      return <Layers size={size} />;
    case 'archivist_master_appraiser':
      return <Shield size={size} />;
    case 'archivist_runeword_forging':
      return <Gem size={size} />;
    case 'economist_cpw_insight':
      return <Coins size={size} />;
    case 'economist_impulse_shield':
      return <Shield size={size} />;
    case 'economist_fabric_alchemist':
      return <Tag size={size} />;
    case 'economist_vault_patron':
      return <Award size={size} />;
    default:
      return unlocked ? <Check size={size} /> : <Lock size={size} />;
  }
}

const HANGUL_RE = /[\uAC00-\uD7A3\u3131-\u318E]/;

function resolveSkillErrorMessage(
  rawError: string | undefined,
  isEn: boolean,
  fallbackEn: string,
  fallbackKo: string
): string {
  const trimmed = String(rawError || '').trim();
  if (!trimmed) return isEn ? fallbackEn : fallbackKo;
  if (isEn && HANGUL_RE.test(trimmed)) return fallbackEn;
  return trimmed;
}

function resolveNodeLockReason(
  node: ProgressionSkillNodeView,
  progression: ProgressionSnapshot,
  isEn: boolean
): string {
  if (!isEn) {
    return node.lockReasonKo || '조건 미충족';
  }
  if (progression.availableSkillPoints <= 0) {
    return 'Not enough skill points.';
  }
  if (progression.level < node.minLevel) {
    return `Reach Lv.${node.minLevel} to unlock.`;
  }
  if (node.requires) {
    const reqNode = progression.nodes.find((item) => item.id === node.requires);
    const reqUnlocked = Boolean(reqNode?.unlocked || progression.allocations?.[node.requires]);
    if (!reqUnlocked) {
      return `Unlock ${reqNode?.nameEn || node.requires} first.`;
    }
  }
  return 'Locked';
}

export default function AtelierMasterySheet({
  open,
  userId = null,
  progression,
  lang = 'ko',
  onProgressionChange,
  onClose,
}: AtelierMasterySheetProps) {
  const isEn = lang === 'en';
  const [selectedSkillId, setSelectedSkillId] = useState<string>('archivist_tactile_proof');
  const [busy, setBusy] = useState(false);
  const [confirmRespec, setConfirmRespec] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef(Boolean(open));
  const sessionSeqRef = useRef(0);
  useEffect(() => {
    activeRef.current = Boolean(open);
    sessionSeqRef.current += 1;
    return () => {
      activeRef.current = false;
      sessionSeqRef.current += 1;
    };
  }, [open, userId]);
  useModalA11y({ open: Boolean(open), containerRef: dialogRef, onClose, closeDisabled: busy });

  const nodesByBranch = useMemo(() => {
    const map: Record<string, ProgressionSkillNodeView[]> = {
      curator: [],
      archivist: [],
      economist: [],
    };
    for (const node of progression?.nodes || []) {
      if (!map[node.branch]) map[node.branch] = [];
      map[node.branch].push(node);
    }
    for (const key of Object.keys(map)) {
      map[key].sort((a, b) => a.tier - b.tier);
    }
    return map;
  }, [progression]);

  const selectedNode = useMemo(() => {
    const list = progression?.nodes || [];
    return list.find((n) => n.id === selectedSkillId) || list[0] || null;
  }, [progression, selectedSkillId]);

  if (!open || !progression) return null;

  const xpSpan = Math.max(1, progression.xpIntoLevel + progression.xpNeededForNext);
  const activeTitleLabel = isEn
    ? progression.activeTitle.nameEn
    : progression.activeTitle.nameKo;

  const beginActionGuard = () => {
    const sessionSeq = sessionSeqRef.current;
    const ownerId = getCurrentDeviceMemberId();
    return () =>
      activeRef.current &&
      sessionSeqRef.current === sessionSeq &&
      getCurrentDeviceMemberId() === ownerId;
  };

  const handleAllocate = async (skillId: string) => {
    if (busy) return;
    const isCurrent = beginActionGuard();
    setBusy(true);
    setStatusMessage('');
    try {
      const res = await allocateAtelierSkill(skillId);
      if (!isCurrent()) return;
      if (res.ok && res.progression) {
        onProgressionChange(res.progression);
        setStatusMessage(
          isEn ? 'Skill unlocked.' : '스킬을 해금했습니다.'
        );
      } else {
        setStatusMessage(
          resolveSkillErrorMessage(
            res.error,
            isEn,
            'Could not unlock skill.',
            '스킬을 해금하지 못했습니다.'
          )
        );
      }
    } catch {
      if (!isCurrent()) return;
      setStatusMessage(isEn ? 'Network error. Try again.' : '잠시 후 다시 시도해 주세요.');
    } finally {
      if (isCurrent()) setBusy(false);
    }
  };

  const handleRespec = async () => {
    if (busy) return;
    if (!confirmRespec) {
      setConfirmRespec(true);
      return;
    }
    const isCurrent = beginActionGuard();
    setBusy(true);
    setStatusMessage('');
    try {
      const res = await respecAtelierSkills();
      if (!isCurrent()) return;
      if (res.ok && res.progression) {
        onProgressionChange(res.progression);
        setConfirmRespec(false);
        setStatusMessage(
          isEn ? 'All skill points have been refunded.' : '투자한 스킬 포인트를 모두 되돌렸습니다.'
        );
      } else {
        setStatusMessage(
          resolveSkillErrorMessage(
            res.error,
            isEn,
            'Could not reset skills.',
            '스킬을 초기화하지 못했습니다.'
          )
        );
      }
    } catch {
      if (!isCurrent()) return;
      setStatusMessage(isEn ? 'Network error. Try again.' : '잠시 후 다시 시도해 주세요.');
    } finally {
      if (isCurrent()) setBusy(false);
    }
  };

  const handleTitleSelect = async (titleId: string) => {
    if (busy || titleId === progression.activeTitle.id) return;
    const isCurrent = beginActionGuard();
    setBusy(true);
    setStatusMessage('');
    try {
      const res = await updateAtelierTitle(titleId);
      if (!isCurrent()) return;
      if (res.ok && res.progression) {
        onProgressionChange(res.progression);
      } else {
        setStatusMessage(
          resolveSkillErrorMessage(
            res.error,
            isEn,
            'Could not change title.',
            '칭호를 변경하지 못했습니다.'
          )
        );
      }
    } catch {
      if (!isCurrent()) return;
      setStatusMessage(isEn ? 'Network error. Try again.' : '잠시 후 다시 시도해 주세요.');
    } finally {
      if (isCurrent()) setBusy(false);
    }
  };

  return (
    <div
      ref={dialogRef}
      className="atelier-mastery-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'Atelier Mastery & Skill Tree' : '아틀리에 레벨 & 스킬트리'}
      data-atelier-mastery-sheet="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="atelier-mastery-sheet">
        <div className="atelier-mastery-header">
          <div>
            <div className="atelier-mastery-level-row">
              <span className="atelier-mastery-level">Lv.{progression.level}</span>
              <span className="atelier-mastery-title">{activeTitleLabel}</span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="atelier-mastery-sp-pill" data-available-sp={progression.availableSkillPoints}>
              {isEn ? `SP ${progression.availableSkillPoints}` : `잔여 SP ${progression.availableSkillPoints}`}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label={isEn ? 'Close' : '닫기'}
              style={{
                width: 34,
                height: 34,
                borderRadius: '9999px',
                border: '1px solid rgba(161,161,170,0.28)',
                background: 'transparent',
                color: 'inherit',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* XP progress bar */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="atelier-xp-bar-track">
            <div
              className="atelier-xp-bar-fill"
              style={{ width: `${Math.min(100, Math.max(2, progression.progressPct))}%` }}
            />
          </div>
          <div className="atelier-xp-meta">
            <span>
              {progression.isMaxLevel
                ? isEn
                  ? 'MAX LEVEL'
                  : '최고 레벨 달성'
                : `${progression.xpIntoLevel.toLocaleString()} / ${xpSpan.toLocaleString()} XP`}
            </span>
            <span>
              {isEn
                ? `Total ${progression.totalXp.toLocaleString()} XP`
                : `누적 ${progression.totalXp.toLocaleString()} XP`}
            </span>
          </div>
        </div>

        {/* Unlocked title selector */}
        <div className="atelier-title-strip" role="radiogroup" aria-label={isEn ? 'Titles' : '칭호 선택'}>
          {progression.allTitles.map((t) => {
            const isUnlocked = progression.level >= t.minLevel;
            const isActive = progression.activeTitle.id === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={isActive}
                disabled={!isUnlocked || busy}
                onClick={() => void handleTitleSelect(t.id)}
                className={`atelier-title-chip ${isActive ? 'is-active' : ''}`}
              >
                {isEn ? t.nameEn : t.nameKo}
                {!isUnlocked ? ` · Lv.${t.minLevel}` : ''}
              </button>
            );
          })}
        </div>

        {/* 3-Branch Minimalist Circular Skill Matrix (Variant A) */}
        <div className="atelier-skill-matrix">
          {progression.branches.map((branch) => {
            const branchNodes = nodesByBranch[branch.id] || [];
            return (
              <div key={branch.id} className="atelier-skill-branch">
                <div className="atelier-skill-branch-title">
                  {isEn ? branch.nameEn : branch.nameKo}
                </div>
                <div className="atelier-skill-column">
                  {branchNodes.map((node, idx) => {
                    const isSelected = selectedNode?.id === node.id;
                    return (
                      <React.Fragment key={node.id}>
                        {idx > 0 && (
                          <div
                            className={`atelier-skill-connector ${node.unlocked ? 'is-active' : ''}`}
                            aria-hidden="true"
                          />
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSkillId(node.id);
                            setConfirmRespec(false);
                          }}
                          data-skill-node={node.id}
                          className={[
                            'atelier-skill-node',
                            node.unlocked ? 'is-unlocked' : '',
                            !node.unlocked && node.canUnlock ? 'is-unlockable' : '',
                            isSelected ? 'is-selected' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          aria-label={isEn ? node.nameEn : node.nameKo}
                        >
                          {renderSkillIcon(node.id, node.unlocked)}
                        </button>
                        <span className="atelier-skill-node-caption">
                          {isEn ? node.nameEn : node.nameKo}
                        </span>
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* Selected skill inspector & unlock CTA */}
        {selectedNode && (
          <div className="atelier-skill-detail">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ fontWeight: 680, fontSize: '0.9375rem' }}>
                {isEn ? selectedNode.nameEn : selectedNode.nameKo}
              </div>
              <span style={{ fontSize: '0.75rem', color: '#a1a1aa', fontVariantNumeric: 'tabular-nums' }}>
                T{selectedNode.tier} · Lv.{selectedNode.minLevel}+
              </span>
            </div>
            <p style={{ margin: 0, fontSize: '0.8125rem', lineHeight: 1.5, color: 'inherit', opacity: 0.86 }}>
              {isEn ? selectedNode.descEn : selectedNode.descKo}
            </p>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 4 }}>
              <span style={{ fontSize: '0.75rem', color: '#a1a1aa' }}>
                {selectedNode.unlocked
                  ? isEn
                    ? 'Unlocked'
                    : '해금됨'
                  : selectedNode.canUnlock
                    ? isEn
                      ? 'Ready to unlock (1 SP)'
                      : '1 SP로 해금할 수 있습니다'
                    : resolveNodeLockReason(selectedNode, progression, isEn)}
              </span>
              {!selectedNode.unlocked && (
                <button
                  type="button"
                  disabled={!selectedNode.canUnlock || busy}
                  onClick={() => void handleAllocate(selectedNode.id)}
                  data-skill-allocate-btn="true"
                  style={{
                    height: 36,
                    padding: '0 14px',
                    borderRadius: 9999,
                    border: 'none',
                    background: selectedNode.canUnlock ? 'var(--rarity-unique-text)' : 'rgba(161,161,170,0.22)',
                    color: selectedNode.canUnlock ? '#000000' : '#a1a1aa',
                    fontSize: '0.8125rem',
                    fontWeight: 680,
                    cursor: selectedNode.canUnlock ? 'pointer' : 'not-allowed',
                  }}
                >
                  {isEn ? 'Unlock · 1 SP' : '1 SP 투자'}
                </button>
              )}
            </div>
          </div>
        )}

        {statusMessage && (
          <div style={{ fontSize: '0.75rem', color: 'var(--rarity-unique-text)' }}>{statusMessage}</div>
        )}

        <div className="atelier-mastery-footer">
          <span style={{ fontSize: '0.8125rem', color: '#a1a1aa', fontVariantNumeric: 'tabular-nums' }}>
            {isEn
              ? `Balance ${progression.iBalance.toLocaleString()} i`
              : `보유 ${progression.iBalance.toLocaleString()} i`}
          </span>
          <button
            type="button"
            className="atelier-respec-btn"
            disabled={busy || progression.spentSkillPoints === 0 || progression.iBalance < progression.respecCostI}
            onClick={() => void handleRespec()}
            data-skill-respec-btn="true"
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <RotateCcw size={14} />
              {confirmRespec
                ? isEn
                  ? `Confirm reset (${progression.respecCostI} i)`
                  : `한 번 더 눌러 초기화 (${progression.respecCostI} i)`
                : isEn
                  ? `Reset skills · ${progression.respecCostI} i`
                  : `스킬 초기화 · ${progression.respecCostI} i`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
