import '../dev-hq/exec-slice/execSuiteSlice.css';
import type { useStudioEditorState } from './officeStudioEditorState.ts';
import type { createStudioEditorActions } from './officeStudioEditorActions.ts';

/** Center canvas with zoom controls and toast. */
export function renderStudioCanvas(
  v: ReturnType<typeof useStudioEditorState> & ReturnType<typeof createStudioEditorActions>,
) {
  const { layer, saveToast, zoomPercent, canvasRef, handleStudioZoomBy, handleStudioZoomReset, onPointerDown, onPointerMove, onPointerUp } = v;
  return (
        <main className="office-studio-canvas-wrap">
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            style={{
              width: '100%',
              height: '100%',
              display: 'block',
              touchAction: 'none',
              cursor: layer === 'astar-test' ? 'crosshair' : 'grab',
            }}
          />

          {/* Floating Pinch / One-Tap Zoom Controls */}
          <div
            data-testid="studio-zoom-dock"
            className="exec-slice-zoom-dock is-noir"
            role="group"
            aria-label="스튜디오 캔버스 줌"
          >
            <button
              type="button"
              data-testid="studio-zoom-out"
              className="exec-slice-zoom-btn"
              aria-label="축소"
              onClick={() => handleStudioZoomBy(0.82)}
            >
              −
            </button>
            <button
              type="button"
              data-testid="studio-zoom-reset"
              className="exec-slice-zoom-btn exec-slice-zoom-readout"
              aria-label="배율 초기화"
              onClick={handleStudioZoomReset}
            >
              {zoomPercent}%
            </button>
            <button
              type="button"
              data-testid="studio-zoom-in"
              className="exec-slice-zoom-btn"
              aria-label="확대"
              onClick={() => handleStudioZoomBy(1.22)}
            >
              +
            </button>
          </div>

          {saveToast && (
            <div
              style={{
                position: 'absolute',
                bottom: 16,
                left: '50%',
                transform: 'translateX(-50%)',
                padding: '7px 14px',
                borderRadius: 999,
                background: '#FFFFFF',
                color: '#0E0F12',
                fontSize: 12,
                fontWeight: 700,
                boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
                whiteSpace: 'nowrap',
              }}
            >
              {saveToast}
            </div>
          )}
        </main>
  );
}
