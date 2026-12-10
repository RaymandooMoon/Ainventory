import '../dev-hq/exec-slice/execSuiteSlice.css';
import type { useStudioEditorState } from './officeStudioEditorState.ts';
import type { createStudioEditorActions } from './officeStudioEditorActions.ts';

/** Inspector: integration snippets and validation. */
export function renderInspectorIntegrations(
  v: ReturnType<typeof useStudioEditorState> & ReturnType<typeof createStudioEditorActions>,
) {
  const { copiedSnippet, webhookCurl, mcpJson, copyText } = v;
  return (
<>
          <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 11, fontWeight: 700, opacity: 0.7 }}>외부 프로젝트 Webhook 연동</span>
              <button
                type="button"
                onClick={() => void copyText('webhook', webhookCurl)}
                style={{
                  padding: '2px 7px',
                  borderRadius: 6,
                  border: '1px solid rgba(255,255,255,0.18)',
                  background: 'transparent',
                  color: '#D6B889',
                  fontSize: 10.5,
                  cursor: 'pointer',
                }}
              >
                {copiedSnippet === 'webhook' ? '복사됨 ✓' : '복사'}
              </button>
            </div>
            <pre
              style={{
                margin: 0,
                padding: 8,
                borderRadius: 8,
                background: 'rgba(0,0,0,0.45)',
                fontSize: 10,
                lineHeight: 1.45,
                overflowX: 'auto',
                color: '#A1A1AA',
              }}
            >
              {webhookCurl}
            </pre>
          </div>

          <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 11, fontWeight: 700, opacity: 0.7 }}>네이티브 MCP 서버 연결 (Claude/Cursor)</span>
              <button
                type="button"
                onClick={() => void copyText('mcp', mcpJson)}
                style={{
                  padding: '2px 7px',
                  borderRadius: 6,
                  border: '1px solid rgba(255,255,255,0.18)',
                  background: 'transparent',
                  color: '#4ADE80',
                  fontSize: 10.5,
                  cursor: 'pointer',
                }}
              >
                {copiedSnippet === 'mcp' ? '복사됨 ✓' : '복사'}
              </button>
            </div>
            <pre
              style={{
                margin: 0,
                padding: 8,
                borderRadius: 8,
                background: 'rgba(0,0,0,0.45)',
                fontSize: 10,
                lineHeight: 1.45,
                overflowX: 'auto',
                color: '#A1A1AA',
              }}
            >
              {mcpJson}
            </pre>
          </div>
</>
  );
}
