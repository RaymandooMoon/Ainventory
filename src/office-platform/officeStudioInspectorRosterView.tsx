import '../dev-hq/exec-slice/execSuiteSlice.css';
import { type OfficePackAgentSlotType } from './officePackSchema.ts';
import type { useStudioEditorState } from './officeStudioEditorState.ts';
import type { createStudioEditorActions } from './officeStudioEditorActions.ts';

/** Inspector: 1-6 AI agent roster editor. */
export function renderInspectorRoster(
  v: ReturnType<typeof useStudioEditorState> & ReturnType<typeof createStudioEditorActions>,
) {
  const { pack, handleAddAgent, handleUpdateAgent, handleDeleteAgent } = v;
  return (
<>
          {/* 1-6 Dynamic AI Agent Roster Editor */}
          <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 7 }}>
              <span style={{ fontSize: 11, fontWeight: 700, opacity: 0.72, fontVariantNumeric: 'tabular-nums' }}>
                AI 사원 로스터 ({pack.agents.length}/6명)
              </span>
              <button
                type="button"
                data-testid="studio-add-agent-btn"
                disabled={pack.agents.length >= 6}
                onClick={handleAddAgent}
                style={{
                  padding: '3px 8px',
                  borderRadius: 999,
                  border: '1px solid rgba(74, 222, 128, 0.5)',
                  background: pack.agents.length >= 6 ? 'transparent' : 'rgba(74, 222, 128, 0.14)',
                  color: pack.agents.length >= 6 ? '#71717A' : '#86EFAC',
                  fontSize: 10.5,
                  fontWeight: 700,
                  cursor: pack.agents.length >= 6 ? 'not-allowed' : 'pointer',
                }}
              >
                + AI 사원 추가
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {pack.agents.map((ag, idx) => {
                const isFixedDesk = ag.deskId === 'ceo' || ag.deskId === 'aro' || ag.deskId === 'cto';
                const currentSlot: OfficePackAgentSlotType = ag.slotType ?? (isFixedDesk ? 'exec-desk' : 'boardroom-seat');
                return (
                  <div
                    key={ag.id}
                    data-testid={`studio-agent-row-${ag.id}`}
                    style={{
                      padding: 8,
                      borderRadius: 9,
                      border: '1px solid rgba(255,255,255,0.09)',
                      background: 'rgba(255,255,255,0.03)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 5,
                    }}
                  >
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 68px auto', gap: 5, alignItems: 'center' }}>
                      <input
                        type="text"
                        aria-label={`${ag.id} 닉네임`}
                        data-testid={`studio-agent-nickname-${idx}`}
                        value={ag.nickname}
                        onChange={(e) => handleUpdateAgent(idx, { nickname: e.target.value })}
                        placeholder="닉네임"
                        style={{
                          padding: '4px 7px',
                          borderRadius: 6,
                          border: '1px solid rgba(255,255,255,0.12)',
                          background: 'rgba(0,0,0,0.28)',
                          color: '#F4F4F5',
                          fontSize: 11.5,
                          fontWeight: 700,
                          minWidth: 0,
                        }}
                      />
                      <input
                        type="text"
                        aria-label={`${ag.id} 역할 배지`}
                        data-testid={`studio-agent-badge-${idx}`}
                        maxLength={8}
                        value={ag.roleBadge ?? ag.deskId.toUpperCase()}
                        onChange={(e) => handleUpdateAgent(idx, { roleBadge: e.target.value.toUpperCase() })}
                        placeholder="배지"
                        style={{
                          padding: '4px 6px',
                          borderRadius: 6,
                          border: '1px solid rgba(214, 184, 137, 0.35)',
                          background: 'rgba(214, 184, 137, 0.1)',
                          color: '#F5DFB8',
                          fontSize: 10.5,
                          fontWeight: 800,
                          textAlign: 'center',
                          minWidth: 0,
                        }}
                      />
                      <button
                        type="button"
                        data-testid={`studio-agent-delete-${idx}`}
                        disabled={pack.agents.length <= 1}
                        onClick={() => handleDeleteAgent(idx)}
                        style={{
                          padding: '3.5px 6px',
                          borderRadius: 6,
                          border: '1px solid rgba(248, 113, 113, 0.35)',
                          background: 'transparent',
                          color: pack.agents.length <= 1 ? '#52525B' : '#FCA5A5',
                          fontSize: 10,
                          fontWeight: 700,
                          cursor: pack.agents.length <= 1 ? 'not-allowed' : 'pointer',
                        }}
                      >
                        삭제
                      </button>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 112px', gap: 5 }}>
                      <input
                        type="text"
                        aria-label={`${ag.id} 이름`}
                        data-testid={`studio-agent-name-${idx}`}
                        value={ag.name}
                        onChange={(e) => handleUpdateAgent(idx, { name: e.target.value })}
                        placeholder="성명"
                        style={{
                          padding: '4px 7px',
                          borderRadius: 6,
                          border: '1px solid rgba(255,255,255,0.1)',
                          background: 'rgba(0,0,0,0.22)',
                          color: '#D4D4D8',
                          fontSize: 11,
                          minWidth: 0,
                        }}
                      />
                      <select
                        aria-label={`${ag.id} 배치 슬롯`}
                        data-testid={`studio-agent-slot-${idx}`}
                        value={currentSlot}
                        onChange={(e) => handleUpdateAgent(idx, { slotType: e.target.value as OfficePackAgentSlotType })}
                        style={{
                          padding: '4px 5px',
                          borderRadius: 6,
                          border: '1px solid rgba(255,255,255,0.12)',
                          background: '#18181B',
                          color: '#E4E4E7',
                          fontSize: 10.5,
                          cursor: 'pointer',
                        }}
                      >
                        {isFixedDesk && <option value="exec-desk">임원 책상</option>}
                        <option value="boardroom-seat">대회의실 좌석</option>
                        <option value="lounge-roam">라운지 순찰</option>
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
</>
  );
}
