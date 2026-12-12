import '../dev-hq/exec-slice/execSuiteSlice.css';
import type { useStudioEditorState } from './officeStudioEditorState.ts';
import type { createStudioEditorActions } from './officeStudioEditorActions.ts';

/** Top studio bar. */
export function renderStudioHeader(
  v: ReturnType<typeof useStudioEditorState> & ReturnType<typeof createStudioEditorActions>,
) {
  const { pack, previewTheme, setPreviewTheme, previewCurtain, setPreviewCurtain, previewDoorOpen, setPreviewDoorOpen, previewOled, setPreviewOled, publishing, room, validation, handleExportJson, handlePreviewInRunner, handlePublishLiveTenant } = v;
  return (
      <header className="office-studio-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span
            style={{
              width: 24,
              height: 24,
              borderRadius: 6,
              background: '#FFFFFF',
              color: '#0E0F12',
              fontWeight: 800,
              fontSize: 11,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            HQ
          </span>
          <strong style={{ fontSize: 13.5, letterSpacing: '-0.02em', whiteSpace: 'nowrap' }}>
            Office Pack Studio
            <span className="office-studio-title-sub"> — 납품용 5분 비주얼 핀 · 동선 에디터</span>
          </strong>
          <span
            style={{
              fontSize: 11,
              padding: '2px 8px',
              borderRadius: 999,
              background: validation.valid ? 'rgba(74, 222, 128, 0.14)' : 'rgba(248, 113, 113, 0.18)',
              color: validation.valid ? '#4ADE80' : '#F87171',
              fontWeight: 600,
              whiteSpace: 'nowrap',
            }}
          >
            {validation.valid
              ? `v1.0 · ${pack.rooms.length}R · ${pack.agents.length}A ✓`
              : `오류 ${validation.errors.length}건`}
          </span>
        </div>

        <div className="office-studio-header-actions">
          <button
            type="button"
            onClick={() => setPreviewTheme((t) => (t === 'noir' ? 'day' : 'noir'))}
            style={{
              padding: '5px 10px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.16)',
              background: 'transparent',
              color: '#F4F4F5',
              fontSize: 11.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {previewTheme === 'noir' ? '주간 화이트 보기' : 'OLED 느와르 보기'}
          </button>
          <button
            type="button"
            onClick={() => setPreviewCurtain((v) => !v)}
            style={{
              padding: '5px 10px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.16)',
              background: previewCurtain ? '#D6B889' : 'transparent',
              color: previewCurtain ? '#18181B' : '#F4F4F5',
              fontSize: 11.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            커튼 미리보기
          </button>
          <button
            type="button"
            onClick={() => setPreviewDoorOpen((v) => !v)}
            style={{
              padding: '5px 10px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.16)',
              background: previewDoorOpen ? '#4ADE80' : 'transparent',
              color: previewDoorOpen ? '#0E0F12' : '#F4F4F5',
              fontSize: 11.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            자동문 열림 미리보기
          </button>
          {room.oledPatchUV && (
            <button
              type="button"
              onClick={() => setPreviewOled((v) => !v)}
              style={{
                padding: '5px 10px',
                borderRadius: 999,
                border: '1px solid rgba(96, 165, 250, 0.5)',
                background: previewOled ? '#60A5FA' : 'transparent',
                color: previewOled ? '#0E0F12' : '#F4F4F5',
                fontSize: 11.5,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              OLED 화면 미리보기
            </button>
          )}
          <button
            type="button"
            data-testid="studio-export-json"
            onClick={handleExportJson}
            style={{
              padding: '5px 12px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.2)',
              background: 'rgba(255,255,255,0.08)',
              color: '#F4F4F5',
              fontSize: 11.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            JSON 내보내기
          </button>
          <button
            type="button"
            data-testid="studio-preview-runner"
            onClick={handlePreviewInRunner}
            style={{
              padding: '5px 12px',
              borderRadius: 999,
              border: '1px solid rgba(214, 184, 137, 0.7)',
              background: 'rgba(214, 184, 137, 0.14)',
              color: '#F5DFB8',
              fontSize: 11.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            실구동 프리뷰 ↗
          </button>
          <button
            type="button"
            data-testid="studio-publish-live-btn"
            disabled={publishing}
            onClick={() => void handlePublishLiveTenant()}
            style={{
              padding: '5.5px 13px',
              borderRadius: 999,
              border: 'none',
              background: '#D6B889',
              color: '#0E0F12',
              fontSize: 11.5,
              fontWeight: 800,
              cursor: publishing ? 'wait' : 'pointer',
              opacity: publishing ? 0.65 : 1,
            }}
          >
            {publishing ? '발행 중…' : '라이브 테넌트 발행 ↗'}
          </button>
        </div>
      </header>
  );
}
