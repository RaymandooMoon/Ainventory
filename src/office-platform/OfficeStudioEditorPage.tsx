import React from 'react';
import '../dev-hq/exec-slice/execSuiteSlice.css';
import { useStudioEditorState } from './officeStudioEditorState.ts';
import { createStudioEditorActions } from './officeStudioEditorActions.ts';
import { renderStudioHeader } from './officeStudioHeaderView.tsx';
import { renderStudioToolRail } from './officeStudioToolRailView.tsx';
import { renderStudioCanvas } from './officeStudioCanvasView.tsx';
import { renderInspectorDelivery } from './officeStudioInspectorDeliveryView.tsx';
import { renderInspectorRoster } from './officeStudioInspectorRosterView.tsx';
import { renderInspectorIntegrations } from './officeStudioInspectorIntegrationsView.tsx';
import { renderPublishModal } from './officeStudioPublishModalView.tsx';

export const OfficeStudioEditorPage: React.FC = () => {
  const editorState = useStudioEditorState();
  const editorActions = createStudioEditorActions(editorState);
  const view = { ...editorState, ...editorActions };
  const { mobilePane, setMobilePane } = view;

  return (
    <div className="office-studio-root">
      {/* Top Studio Bar */}
      {renderStudioHeader(view)}

      {/* Main 3-Pane Studio Workspace (switches to mobile tab drawers <= 960px) */}
      <div className="office-studio-workspace">
        {/* Left Tool Rail */}
        {renderStudioToolRail(view)}

        {/* Center Visual Canvas */}
        {renderStudioCanvas(view)}

        {/* Right Client Delivery & External Integration Inspector */}
        <aside
          className={`office-studio-pane-right ${mobilePane === 'inspector' ? 'is-mobile-open' : ''}`}
          style={{
            padding: 14,
            borderLeft: '1px solid rgba(255,255,255,0.08)',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            overflowY: 'auto',
          }}
        >
          {renderInspectorDelivery(view)}

          {renderInspectorRoster(view)}

          {renderInspectorIntegrations(view)}
        </aside>
      </div>

      {/* 1-Click Live DB Publish Result Modal */}
      {renderPublishModal(view)}

      {/* Mobile Bottom Workspace Tab Switcher (hidden on desktop > 960px) */}
      <nav
        className="office-studio-mobile-tabs"
        aria-label="모바일 스튜디오 패널 전환"
        data-testid="studio-mobile-tabs"
      >
        {(
          [
            { key: 'canvas' as const, label: '캔버스' },
            { key: 'layers' as const, label: '방 · 레이어' },
            { key: 'inspector' as const, label: '테넌트 · 발행' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            data-testid={`studio-mobile-tab-${tab.key}`}
            className={`office-studio-mobile-tab ${mobilePane === tab.key ? 'is-active' : ''}`}
            onClick={() => setMobilePane(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </nav>
    </div>
  );
};
