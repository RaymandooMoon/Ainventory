import '../dev-hq/exec-slice/execSuiteSlice.css';
import { loadOfficePackFromUrl } from './officePackSchema.ts';
import type { useStudioEditorState } from './officeStudioEditorState.ts';
import type { createStudioEditorActions } from './officeStudioEditorActions.ts';

/** Inspector: client delivery and tenant settings. */
export function renderInspectorDelivery(
  v: ReturnType<typeof useStudioEditorState> & ReturnType<typeof createStudioEditorActions>,
) {
  const { pack, setPack, setSaveToast, issueTenantCredentials, setIssueTenantCredentials } = v;
  return (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 11, fontWeight: 700, opacity: 0.6 }}>고객사 테넌트 설정 (화이트라벨)</span>
              <button
                type="button"
                data-testid="studio-load-acme-pack"
                onClick={() => {
                  void loadOfficePackFromUrl('/office-packs/acme-ai-studio-pack.json')
                    .then((loaded) => {
                      setPack(loaded);
                      setSaveToast('고객사 샘플 팩(ACME AI) 불러오기 완료');
                      window.setTimeout(() => setSaveToast(null), 2200);
                    })
                    .catch(() => {});
                }}
                style={{
                  padding: '2px 7px',
                  borderRadius: 6,
                  border: '1px solid rgba(56, 189, 248, 0.45)',
                  background: 'rgba(56, 189, 248, 0.14)',
                  color: '#7DD3FC',
                  fontSize: 10,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                ACME AI 샘플 로드
              </button>
            </div>
            <label style={{ display: 'block', fontSize: 11, opacity: 0.75, marginBottom: 3 }}>고객사 브랜드명</label>
            <input
              type="text"
              data-testid="studio-brand-input"
              value={pack.tenant.brandName}
              onChange={(e) =>
                setPack((p) => ({
                  ...p,
                  tenant: {
                    ...p.tenant,
                    brandName: e.target.value,
                    customWallLogoText: e.target.value !== 'iNVTRY' ? e.target.value : undefined,
                  },
                }))
              }
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '6px 9px',
                borderRadius: 8,
                border: '1px solid rgba(255,255,255,0.14)',
                background: 'rgba(255,255,255,0.05)',
                color: '#F4F4F5',
                fontSize: 12,
                marginBottom: 8,
              }}
            />
            <label style={{ display: 'block', fontSize: 11, opacity: 0.75, marginBottom: 3 }}>벽면 아이소메트릭 로고 텍스트 (무코드 투영)</label>
            <input
              type="text"
              data-testid="studio-wall-logo-input"
              placeholder="비워두면 기본 iNVTRY 벽면 유지"
              value={pack.tenant.customWallLogoText ?? ''}
              onChange={(e) =>
                setPack((p) => ({
                  ...p,
                  tenant: {
                    ...p.tenant,
                    customWallLogoText: e.target.value.trim() ? e.target.value : undefined,
                  },
                }))
              }
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '6px 9px',
                borderRadius: 8,
                border: '1px solid rgba(255,255,255,0.14)',
                background: 'rgba(255,255,255,0.05)',
                color: '#F4F4F5',
                fontSize: 12,
                marginBottom: 8,
              }}
            />
            <label style={{ display: 'block', fontSize: 11, opacity: 0.75, marginBottom: 3 }}>테넌트 ID (API / MCP 네임스페이스)</label>
            <input
              type="text"
              data-testid="studio-tenant-input"
              value={pack.tenant.tenantId}
              onChange={(e) =>
                setPack((p) => ({
                  ...p,
                  tenant: { ...p.tenant, tenantId: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '') },
                }))
              }
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '6px 9px',
                borderRadius: 8,
                border: '1px solid rgba(255,255,255,0.14)',
                background: 'rgba(255,255,255,0.05)',
                color: '#F4F4F5',
                fontSize: 12,
                marginBottom: 8,
              }}
            />
            <label style={{ display: 'block', fontSize: 11, opacity: 0.75, marginBottom: 3 }}>GitHub 저장소 (owner/repo)</label>
            <input
              type="text"
              data-testid="studio-repo-input"
              placeholder="RaymandooMoon/Ainventory"
              value={pack.tenant.githubRepo ?? ''}
              onChange={(e) =>
                setPack((p) => ({
                  ...p,
                  tenant: {
                    ...p.tenant,
                    githubRepo: e.target.value.trim() ? e.target.value.trim() : undefined,
                  },
                }))
              }
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '6px 9px',
                borderRadius: 8,
                border: '1px solid rgba(255,255,255,0.14)',
                background: 'rgba(255,255,255,0.05)',
                color: '#F4F4F5',
                fontSize: 12,
                marginBottom: 8,
              }}
            />
            <label style={{ display: 'block', fontSize: 11, opacity: 0.75, marginBottom: 3 }}>라이브 헬스체크 URL (HTTPS)</label>
            <input
              type="text"
              data-testid="studio-probe-url-input"
              placeholder="https://ainvtry.com/"
              value={pack.tenant.probeUrl ?? ''}
              onChange={(e) =>
                setPack((p) => ({
                  ...p,
                  tenant: {
                    ...p.tenant,
                    probeUrl: e.target.value.trim() ? e.target.value.trim() : undefined,
                  },
                }))
              }
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '6px 9px',
                borderRadius: 8,
                border: '1px solid rgba(255,255,255,0.14)',
                background: 'rgba(255,255,255,0.05)',
                color: '#F4F4F5',
                fontSize: 12,
                marginBottom: 8,
              }}
            />
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                padding: '6px 8px',
                borderRadius: 8,
                background: 'rgba(214, 184, 137, 0.08)',
                border: '1px solid rgba(214, 184, 137, 0.22)',
                fontSize: 11,
                color: '#F5DFB8',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                data-testid="studio-issue-keys-checkbox"
                checked={issueTenantCredentials}
                onChange={(e) => setIssueTenantCredentials(e.target.checked)}
                style={{ accentColor: '#D6B889', cursor: 'pointer' }}
              />
              <span>발행 시 테넌트 전용 API 키 · 읽기 토큰 신규 발급</span>
            </label>
          </div>
  );
}
