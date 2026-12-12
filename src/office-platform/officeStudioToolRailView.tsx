import '../dev-hq/exec-slice/execSuiteSlice.css';
import type { useStudioEditorState } from './officeStudioEditorState.ts';
import type { createStudioEditorActions } from './officeStudioEditorActions.ts';

/** Left tool rail: rooms, layers and cursor readout. */
export function renderStudioToolRail(
  v: ReturnType<typeof useStudioEditorState> & ReturnType<typeof createStudioEditorActions>,
) {
  const { pack, activeRoomIdx, setActiveRoomIdx, layer, setLayer, hoverUV, setAstarPoints, setAstarRoute, mobilePane, LAYERS } = v;
  return (
        <aside
          className={`office-studio-pane-left ${mobilePane === 'layers' ? 'is-mobile-open' : ''}`}
          style={{
            padding: 12,
            borderRight: '1px solid rgba(255,255,255,0.08)',
            display: 'flex',
            flexDirection: 'column',
            gap: 7,
            overflowY: 'auto',
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 700, opacity: 0.6, marginBottom: 2 }}>
            멀티룸 선택 ({pack.rooms.length}개 공간)
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginBottom: 8 }}>
            {pack.rooms.map((rm, idx) => {
              const selected = idx === activeRoomIdx;
              return (
                <button
                  key={rm.id}
                  type="button"
                  data-testid={`studio-room-${rm.id}`}
                  onClick={() => {
                    setActiveRoomIdx(idx);
                    setAstarPoints([]);
                    setAstarRoute([]);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    padding: '7.5px 10px',
                    borderRadius: 10,
                    border: selected ? '1px solid #D6B889' : '1px solid rgba(255,255,255,0.1)',
                    background: selected ? 'rgba(214, 184, 137, 0.18)' : 'transparent',
                    color: selected ? '#F5DFB8' : '#E4E4E7',
                    fontSize: 11.5,
                    fontWeight: 700,
                    textAlign: 'left',
                    cursor: 'pointer',
                  }}
                >
                  <span>{rm.labelKo}</span>
                  <span style={{ fontSize: 10, opacity: 0.72, whiteSpace: 'nowrap', flexShrink: 0 }}>
                    {selected ? '편집 중' : ''}
                  </span>
                </button>
              );
            })}
          </div>

          <div style={{ fontSize: 11, fontWeight: 700, opacity: 0.6, marginBottom: 2 }}>캘리브레이션 레이어</div>
          {LAYERS.map((item) => (
            <button
              key={item.key}
              type="button"
              data-testid={`studio-layer-${item.key}`}
              onClick={() => {
                setLayer(item.key);
                if (item.key !== 'astar-test') {
                  setAstarPoints([]);
                  setAstarRoute([]);
                }
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '8px 10px',
                borderRadius: 10,
                border: layer === item.key ? `1px solid ${item.color}` : '1px solid rgba(255,255,255,0.08)',
                background: layer === item.key ? 'rgba(255,255,255,0.08)' : 'transparent',
                color: '#F4F4F5',
                fontSize: 12,
                fontWeight: 600,
                textAlign: 'left',
                cursor: 'pointer',
              }}
            >
              <span style={{ width: 8, height: 8, borderRadius: 999, background: item.color, flexShrink: 0 }} />
              {item.label}
            </button>
          ))}

          <div
            style={{
              marginTop: 10,
              padding: 10,
              borderRadius: 10,
              background: 'rgba(255,255,255,0.04)',
              fontSize: 11,
              lineHeight: 1.5,
              opacity: 0.8,
            }}
          >
            {layer === 'astar-test'
              ? '바닥의 두 지점을 클릭하면 실시간 보행 마스크 기반 A* 우회 경로가 노란 점선으로 계산됩니다.'
              : '선택한 레이어의 원형 핀을 드래그해 픽셀 정밀도로 좌표를 조정할 수 있습니다.'}
          </div>

          {hoverUV && (
            <div
              style={{
                marginTop: 'auto',
                padding: '8px 10px',
                borderRadius: 8,
                background: 'rgba(255,255,255,0.05)',
                fontSize: 11.5,
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              커서 UV: <strong>{hoverUV.u.toFixed(3)}</strong>, <strong>{hoverUV.v.toFixed(3)}</strong>
            </div>
          )}
        </aside>
  );
}
