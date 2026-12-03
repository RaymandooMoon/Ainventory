import React, { useEffect } from 'react';
import { Award } from 'lucide-react';
import type { XpAwardSummary } from '../../services/possessionCaptureService';

interface LevelUpToastProps {
  award: XpAwardSummary | null;
  lang?: 'ko' | 'en';
  onOpenSkillTree?: () => void;
  onDismiss: () => void;
}

export default function LevelUpToast({
  award,
  lang = 'ko',
  onOpenSkillTree,
  onDismiss,
}: LevelUpToastProps) {
  const isEn = lang === 'en';

  useEffect(() => {
    if (!award) return undefined;
    const timer = window.setTimeout(onDismiss, award.leveledUp ? 5200 : 3200);
    return () => window.clearTimeout(timer);
  }, [award, onDismiss]);

  if (!award || !award.awarded || award.xpDelta <= 0) return null;

  return (
    <div className="atelier-levelup-toast" role="status" aria-live="polite">
      <Award size={16} style={{ color: 'var(--rarity-unique-text)' }} />
      <span>
        {award.leveledUp
          ? isEn
            ? `Level Up · Lv.${award.level} (+${award.skillPointsGained} SP, +${award.bonusIAwarded} i)`
            : `레벨 업 · Lv.${award.level} (+${award.skillPointsGained} SP, +${award.bonusIAwarded} i)`
          : isEn
            ? `+${award.xpDelta} XP · Lv.${award.level}`
            : `+${award.xpDelta} XP · Lv.${award.level}`}
      </span>
      {award.leveledUp && onOpenSkillTree && (
        <button
          type="button"
          onClick={() => {
            onDismiss();
            onOpenSkillTree();
          }}
          style={{
            border: 'none',
            background: 'var(--rarity-unique-text)',
            color: '#000000',
            borderRadius: 9999,
            padding: '4px 10px',
            fontSize: '0.75rem',
            fontWeight: 680,
            cursor: 'pointer',
          }}
        >
          {isEn ? 'Skill Tree' : '스킬트리'}
        </button>
      )}
    </div>
  );
}
