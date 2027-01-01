/**
 * Accessible HTML room-switch tabs shown in the public top bar, including Mooncrew mode
 * where keyboard and screen-reader users must be able to reach agents 4–6 in the boardroom.
 */
import type { RoomId } from './boardroomSceneData.ts';
import { SourceMark } from './SourcedCount.tsx';

type Props = {
  readonly activeRoomId: RoomId;
  readonly execCount: number | null;
  readonly boardroomCount: number | null;
  readonly isNoir: boolean;
  readonly mooncrewMode: boolean;
  readonly stagedLabel: string;
  readonly locale?: 'ko' | 'en';
  readonly onSwitchRoom: (roomId: RoomId) => void;
};

export function PublicRoomTabs({
  activeRoomId,
  execCount,
  boardroomCount,
  isNoir,
  mooncrewMode,
  stagedLabel,
  locale = 'ko',
  onSwitchRoom,
}: Props) {
  const en = locale === 'en';
  const rooms = [
    { id: 'exec-suite' as RoomId, label: en ? 'Suite' : '임원실', count: execCount },
    { id: 'boardroom-suite' as RoomId, label: en ? 'Boardroom' : '대회의실', count: boardroomCount },
  ] as const;

  return (
    <div
      role="tablist"
      aria-label={en ? 'Switch office room' : '사옥 공간 전환'}
      className={mooncrewMode ? 'exec-slice-room-tabs mc-room-tabs' : 'exec-slice-room-tabs'}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const next: RoomId = activeRoomId === 'exec-suite' ? 'boardroom-suite' : 'exec-suite';
        onSwitchRoom(next);
        e.currentTarget.querySelector<HTMLElement>(`[data-room="${next}"]`)?.focus();
      }}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: 2,
        borderRadius: 999,
        background: isNoir ? 'rgba(255,255,255,0.08)' : 'rgba(24,24,27,0.08)',
        gap: 2,
        flexShrink: 0,
      }}
    >
      {rooms.map((rm) => {
        const active = activeRoomId === rm.id;
        const countLabel =
          rm.count === null
            ? rm.label
            : mooncrewMode
              ? (en ? `${rm.label}, ${rm.count} AI` : `${rm.label}, AI ${rm.count}명`)
              : (en
                  ? `${rm.label}, ${rm.count} staged character${rm.count === 1 ? '' : 's'}`
                  : `${rm.label}, 연출 캐릭터 ${rm.count}명`);
        return (
          <button
            key={rm.id}
            type="button"
            role="tab"
            aria-selected={active}
            data-room={rm.id}
            aria-label={countLabel}
            data-testid={mooncrewMode ? `mooncrew-room-${rm.id}` : `public-room-${rm.id}`}
            className={mooncrewMode ? 'mc-room-tab' : undefined}
            onClick={() => onSwitchRoom(rm.id)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              minHeight: mooncrewMode ? 44 : undefined,
              padding: mooncrewMode ? '0 14px' : '3.5px 9px',
              borderRadius: 999,
              border: 'none',
              background: active ? (isNoir ? '#FFFFFF' : '#18181B') : 'transparent',
              color: active ? (isNoir ? '#0E0F12' : '#FFFFFF') : 'inherit',
              fontSize: mooncrewMode ? 12 : 11,
              fontWeight: 700,
              cursor: 'pointer',
              fontVariantNumeric: 'tabular-nums',
              whiteSpace: 'nowrap',
            }}
          >
            <span>{rm.label}</span>
            {rm.count !== null ? (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  padding: '0 5px',
                  borderRadius: 999,
                  background: active
                    ? isNoir
                      ? 'rgba(24,24,27,0.1)'
                      : 'rgba(255,255,255,0.16)'
                    : isNoir
                      ? 'rgba(255,255,255,0.12)'
                      : 'rgba(24,24,27,0.1)',
                }}
              >
                {!mooncrewMode ? (
                  <SourceMark
                    kind="staged"
                    isNoir={isNoir}
                    onLight={active ? isNoir : !isNoir}
                    label={stagedLabel}
                  />
                ) : null}
                <span>{rm.count}</span>
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
