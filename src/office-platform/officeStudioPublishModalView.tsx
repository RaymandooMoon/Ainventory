import '../dev-hq/exec-slice/execSuiteSlice.css';
import type { useStudioEditorState } from './officeStudioEditorState.ts';
import type { createStudioEditorActions } from './officeStudioEditorActions.ts';

/** 1-click live publish result modal. */
export function renderPublishModal(
  v: ReturnType<typeof useStudioEditorState> & ReturnType<typeof createStudioEditorActions>,
) {
  const { copiedSnippet, publishResult, setPublishResult, originBase, mcpJson, copyText } = v;
  return (
publishResult && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="studio-publish-modal"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(9, 10, 14, 0.74)',
            backdropFilter: 'blur(8px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 18,
            zIndex: 50,
          }}
        >
          <div
            style={{
              width: 520,
              maxWidth: '100%',
              maxHeight: '90dvh',
              overflowY: 'auto',
              borderRadius: 16,
              background: '#14161C',
              border: '1px solid rgba(214, 184, 137, 0.4)',
              padding: 18,
              boxShadow: '0 24px 64px rgba(0,0,0,0.6)',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 14.5, fontWeight: 800, color: '#F4F4F5' }}>
                  라이브 테넌트 발행 완료 — {publishResult.brandName}
                </div>
                <div style={{ fontSize: 11, color: '#A1A1AA', marginTop: 2 }}>
                  DB 영구 저장됨 · 테넌트 <code>{publishResult.tenantId}</code> · AI 사원 {publishResult.agentCount}명
                </div>
              </div>
              <button
                type="button"
                data-testid="studio-publish-modal-close"
                onClick={() => setPublishResult(null)}
                style={{
                  border: 'none',
                  background: 'rgba(255,255,255,0.08)',
                  color: '#F4F4F5',
                  width: 28,
                  height: 28,
                  borderRadius: 999,
                  cursor: 'pointer',
                  fontWeight: 700,
                }}
              >
                ✕
              </button>
            </div>

            <div
              style={{
                padding: 11,
                borderRadius: 10,
                background: 'rgba(74, 222, 128, 0.08)',
                border: '1px solid rgba(74, 222, 128, 0.3)',
              }}
            >
              <div style={{ fontSize: 10.5, fontWeight: 700, color: '#86EFAC', marginBottom: 4 }}>
                고객사 전용 공유 URL (클릭 즉시 사옥 부팅)
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <code
                  data-testid="studio-published-share-url"
                  style={{
                    flex: 1,
                    fontSize: 11.5,
                    color: '#F4F4F5',
                    background: 'rgba(0,0,0,0.35)',
                    padding: '5px 8px',
                    borderRadius: 6,
                    wordBreak: 'break-all',
                  }}
                >
                  {`${originBase}${publishResult.sharePath}`}
                </code>
                <button
                  type="button"
                  onClick={() => void copyText('share', `${originBase}${publishResult.sharePath}`)}
                  style={{
                    padding: '5px 10px',
                    borderRadius: 7,
                    border: '1px solid rgba(255,255,255,0.2)',
                    background: 'transparent',
                    color: '#F4F4F5',
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {copiedSnippet === 'share' ? '복사됨 ✓' : 'URL 복사'}
                </button>
                <a
                  href={publishResult.sharePath}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="studio-open-published-link"
                  style={{
                    padding: '5.5px 11px',
                    borderRadius: 7,
                    background: '#4ADE80',
                    color: '#0E0F12',
                    fontSize: 11,
                    fontWeight: 800,
                    textDecoration: 'none',
                  }}
                >
                  새 탭에서 바로 열기 ↗
                </a>
              </div>
            </div>

            {publishResult.issuedCredentials && (
              <div
                style={{
                  padding: 11,
                  borderRadius: 10,
                  background: 'rgba(251, 191, 36, 0.09)',
                  border: '1px solid rgba(251, 191, 36, 0.35)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ fontSize: 11, fontWeight: 800, color: '#FDE68A' }}>
                  ⚠ 1회성 테넌트 보안 키 발급 완료 (SHA-256 해시만 저장 · 지금 복사 필수)
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 10.5, width: 104, color: '#D4D4D8' }}>x-office-api-key</span>
                  <code
                    data-testid="studio-issued-api-key"
                    style={{
                      flex: 1,
                      fontSize: 10.5,
                      padding: '4px 7px',
                      borderRadius: 6,
                      background: 'rgba(0,0,0,0.45)',
                      color: '#FDE68A',
                      overflowX: 'auto',
                    }}
                  >
                    {publishResult.issuedCredentials.apiKey}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyText('apiKey', publishResult.issuedCredentials!.apiKey)}
                    style={{
                      padding: '4px 8px',
                      borderRadius: 6,
                      border: '1px solid rgba(251,191,36,0.4)',
                      background: 'transparent',
                      color: '#FDE68A',
                      fontSize: 10.5,
                      cursor: 'pointer',
                    }}
                  >
                    {copiedSnippet === 'apiKey' ? '복사됨 ✓' : '복사'}
                  </button>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 10.5, width: 104, color: '#D4D4D8' }}>x-office-read-token</span>
                  <code
                    data-testid="studio-issued-read-token"
                    style={{
                      flex: 1,
                      fontSize: 10.5,
                      padding: '4px 7px',
                      borderRadius: 6,
                      background: 'rgba(0,0,0,0.45)',
                      color: '#93C5FD',
                      overflowX: 'auto',
                    }}
                  >
                    {publishResult.issuedCredentials.readToken}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyText('readToken', publishResult.issuedCredentials!.readToken)}
                    style={{
                      padding: '4px 8px',
                      borderRadius: 6,
                      border: '1px solid rgba(147,197,253,0.4)',
                      background: 'transparent',
                      color: '#93C5FD',
                      fontSize: 10.5,
                      cursor: 'pointer',
                    }}
                  >
                    {copiedSnippet === 'readToken' ? '복사됨 ✓' : '복사'}
                  </button>
                </div>
              </div>
            )}

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <span style={{ fontSize: 11, fontWeight: 700, opacity: 0.78 }}>MCP 연결 JSON (즉시 붙여넣기)</span>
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
                  background: 'rgba(0,0,0,0.5)',
                  fontSize: 10,
                  lineHeight: 1.45,
                  overflowX: 'auto',
                  color: '#D4D4D8',
                }}
              >
                {mcpJson}
              </pre>
            </div>
          </div>
        </div>
      )
  );
}
