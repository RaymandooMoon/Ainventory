import { useCallback, useEffect, useState } from 'react';
import { BarChart3, RefreshCw, TrendingUp, Users } from 'lucide-react';
import type { A2uiAgentToRendererMessage } from '../../a2ui/index.ts';
import A2uiSurfaceRenderer, {
  type AuthorizedGarmentLookup,
} from '../../a2ui/A2uiSurfaceRenderer.tsx';
import type { A2uiActionEvent } from '../../a2ui/AtelierCatalog.tsx';
import { apiFetch } from '../../utils/api.ts';
import { localizeApiMessage, tx } from '../../utils/i18n.ts';
import { dispatchCbtA2uiAction } from './AdminCbtA2uiBridge.ts';

interface FunnelStep {
  key: string;
  labelKo: string;
  labelEn: string;
  count: number;
  pct: number;
}

interface CohortRow {
  cohortWeek: string;
  cohortSize: number;
  d1Pct: number | null;
  d7Pct: number | null;
  d28Pct: number | null;
}

interface CbtAnalyticsReport {
  generatedAt: string;
  pendingApprovalCount?: number;
  a2uiDiagnosticBrief?: {
    ko?: A2uiAgentToRendererMessage[];
    en?: A2uiAgentToRendererMessage[];
  };
  kpis: {
    totalRegisteredUsers: number;
    activeUsers7d: number;
    d7RetentionPct: number | null;
    avgWardrobeItems: number;
  };
  funnel: FunnelStep[];
  cohorts: CohortRow[];
  topEvents: Array<{ eventName: string; count: number }>;
}

interface AdminCbtAnalyticsPanelProps {
  lang?: string;
  refreshKey?: number;
  onOpenFeedbackTab?: () => void;
}

const EMPTY_GARMENT_MAP: ReadonlyMap<number, AuthorizedGarmentLookup> = new Map();

function heatCellStyle(pct: number | null) {
  if (pct === null) {
    return {
      background: 'var(--bg-surface, #f5f5f7)',
      color: 'var(--ink-muted, #86868b)',
    };
  }
  const intensity = Math.max(8, Math.min(92, pct));
  const darkText = intensity < 52;
  return {
    background: `color-mix(in srgb, var(--ink-primary, #1d1d1f) ${intensity}%, var(--card-bg, #ffffff))`,
    color: darkText ? 'var(--ink-primary, #1d1d1f)' : 'var(--card-bg, #ffffff)',
  };
}

export default function AdminCbtAnalyticsPanel({
  lang = 'ko',
  refreshKey = 0,
  onOpenFeedbackTab,
}: AdminCbtAnalyticsPanelProps) {
  const isEn = lang === 'en';
  const normalizedLang: 'ko' | 'en' = isEn ? 'en' : 'ko';
  const [report, setReport] = useState<CbtAnalyticsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const data = await apiFetch<CbtAnalyticsReport>('/admin/cbt-analytics');
      setReport(data);
    } catch (err) {
      setErrorMsg(
        localizeApiMessage((err as Error)?.message, lang) ||
          tx(lang, 'CBT 지표를 불러오지 못했어요.', 'Failed to load CBT analytics.')
      );
    } finally {
      setLoading(false);
    }
  }, [lang]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics, refreshKey]);

  const handleBriefAction = useCallback(
    async (event: A2uiActionEvent) => {
      await dispatchCbtA2uiAction(event, {
        onNavigateFeedbackTab: onOpenFeedbackTab,
      });
    },
    [onOpenFeedbackTab]
  );

  const briefMessages = isEn
    ? report?.a2uiDiagnosticBrief?.en
    : report?.a2uiDiagnosticBrief?.ko;

  const kpis = report?.kpis || {
    totalRegisteredUsers: 0,
    activeUsers7d: 0,
    d7RetentionPct: null,
    avgWardrobeItems: 0,
  };

  return (
    <section
      className="admin-console-panel"
      data-admin-cbt-analytics="true"
      style={{ display: 'flex', flexDirection: 'column', gap: 18 }}
    >
      <div
        className="admin-console-panel-head"
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}
      >
        <div>
          <h2 className="admin-console-panel-title" style={{ margin: 0 }}>
            {tx(lang, 'CBT 지표 · 잔존율 대시보드', 'CBT Activation & Retention Dashboard')}
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '0.78rem', opacity: 0.72 }}>
            {tx(
              lang,
              '7단계 핵심 전환 퍼널과 가입 주별 1일/7일/28일 이후 재방문율을 한 화면에서 확인합니다.',
              'Monitor the 7-step activation funnel and weekly signup cohorts returning after day 1, 7, or 28 side by side.'
            )}
          </p>
        </div>
        <button
          type="button"
          className="hig-secondary-btn"
          disabled={loading}
          onClick={() => void loadAnalytics()}
          style={{ minHeight: 38, padding: '0 14px', display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          <span>{tx(lang, '새로고침', 'Refresh')}</span>
        </button>
      </div>

      {errorMsg ? <div className="admin-console-error">{errorMsg}</div> : null}

      {/* Wave 2 Variant A: AI Diagnostic Brief A2UI 1.0 Surface */}
      {Array.isArray(briefMessages) && briefMessages.length > 0 && (
        <div data-analytics-a2ui-brief="true">
          <A2uiSurfaceRenderer
            messages={briefMessages}
            garmentMap={EMPTY_GARMENT_MAP}
            lang={normalizedLang}
            busy={loading}
            onAction={handleBriefAction}
          />
        </div>
      )}

      {/* Top 4 KPI Cards (Stitch UI-6 Variant B) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
          gap: 12,
        }}
      >
        {[
          {
            key: 'total',
            label: tx(lang, '전체 CBT 가입자', 'Registered CBT Users'),
            val: `${kpis.totalRegisteredUsers.toLocaleString()}`,
            sub: tx(lang, '데모 계정 제외', 'Excluding demo accounts'),
          },
          {
            key: 'active7d',
            label: tx(lang, '7일 활성 사용자 (WAU)', '7-Day Active Users'),
            val: `${kpis.activeUsers7d.toLocaleString()}`,
            sub: tx(lang, '최근 7일 활동 기준', 'Active within 7 days'),
          },
          {
            key: 'd7',
            label: tx(lang, '7일 이후 재방문율', 'Returned on day 7 or later'),
            val: kpis.d7RetentionPct === null ? '-' : `${kpis.d7RetentionPct}%`,
            sub: tx(lang, '가입 7일 이후 재방문', 'Active from day 7 onward'),
          },
          {
            key: 'avgItems',
            label: tx(lang, '1인당 평균 등록 옷', 'Avg Items / User'),
            val: `${kpis.avgWardrobeItems}`,
            sub: tx(lang, '실제 옷장 기준', 'Owned closet average'),
          },
        ].map((card) => (
          <div
            key={card.key}
            className="admin-console-kpi-card"
            data-analytics-kpi={card.key}
            style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 4 }}
          >
            <span className="admin-console-kpi-label">{card.label}</span>
            <strong
              className="admin-console-kpi-value tabular-nums"
              style={{ fontSize: '1.45rem', letterSpacing: '-0.025em' }}
            >
              {card.val}
            </strong>
            <span style={{ fontSize: '0.72rem', opacity: 0.68 }}>{card.sub}</span>
          </div>
        ))}
      </div>

      {/* Stitch UI-6 Variant B: 2-Column Compact Split (Left: 7-Step Funnel · Right: Cohort Heatmap) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
          gap: 16,
          alignItems: 'start',
        }}
      >
        {/* Left Column: 7-Step Activation Funnel */}
        <div
          data-analytics-funnel="true"
          style={{
            padding: 16,
            borderRadius: 18,
            border: '1px solid var(--card-border, rgba(29,29,31,0.1))',
            background: 'var(--bg-surface, #f5f5f7)',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <strong style={{ fontSize: '0.9rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <BarChart3 size={15} aria-hidden="true" />
              <span>{tx(lang, '7단계 활성화 퍼널', '7-Step Activation Funnel')}</span>
            </strong>
            <span style={{ fontSize: '0.72rem', opacity: 0.68 }}>
              {tx(lang, '가입 대비 전환율', 'Conversion vs signup')}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            {(report?.funnel || []).map((step, idx) => (
              <div key={step.key} data-funnel-step={step.key} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', fontWeight: 620 }}>
                  <span>
                    <span className="tabular-nums" style={{ opacity: 0.55, marginRight: 6 }}>
                      0{idx + 1}
                    </span>
                    {isEn ? step.labelEn : step.labelKo}
                  </span>
                  <span className="tabular-nums">
                    {step.count} ({step.pct}%)
                  </span>
                </div>
                <div
                  style={{
                    height: 8,
                    borderRadius: 999,
                    background: 'color-mix(in srgb, var(--ink-primary, #1d1d1f) 10%, transparent)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      width: `${Math.max(step.count > 0 ? 4 : 0, Math.min(100, step.pct))}%`,
                      height: '100%',
                      borderRadius: 999,
                      background: 'var(--ink-primary, #1d1d1f)',
                      transition: 'width 0.35s ease',
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Right Column: Weekly D1 / D7 / D28 Cohort Retention Matrix */}
        <div
          data-analytics-cohorts="true"
          style={{
            padding: 16,
            borderRadius: 18,
            border: '1px solid var(--card-border, rgba(29,29,31,0.1))',
            background: 'var(--bg-surface, #f5f5f7)',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <strong style={{ fontSize: '0.9rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <TrendingUp size={15} aria-hidden="true" />
              <span>
                {tx(
                  lang,
                  '주간 가입자 재방문율 (1일 / 7일 / 28일 이후)',
                  'Weekly cohorts: returned after day 1 / 7 / 28'
                )}
              </span>
            </strong>
            <span style={{ fontSize: '0.72rem', opacity: 0.68 }}>
              <Users size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} aria-hidden="true" />
              {tx(lang, '최근 8주', 'Last 8 weeks')}
            </span>
          </div>

          {!report || report.cohorts.length === 0 ? (
            <div style={{ padding: 20, textAlign: 'center', fontSize: '0.8rem', opacity: 0.7 }}>
              {loading
                ? tx(lang, '코호트 데이터를 계산하는 중...', 'Calculating cohorts...')
                : tx(lang, '아직 집계된 주간 코호트가 없습니다.', 'No cohort data yet.')}
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: '6px 6px', fontSize: '0.77rem' }}>
                <thead>
                  <tr style={{ textAlign: 'left', opacity: 0.68 }}>
                    <th>{tx(lang, '가입 주차', 'Week')}</th>
                    <th style={{ textAlign: 'right' }}>{tx(lang, '인원', 'Users')}</th>
                    <th style={{ textAlign: 'center' }}>{tx(lang, '1일 이후', 'Day 1+')}</th>
                    <th style={{ textAlign: 'center' }}>{tx(lang, '7일 이후', 'Day 7+')}</th>
                    <th style={{ textAlign: 'center' }}>{tx(lang, '28일 이후', 'Day 28+')}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.cohorts.map((row) => (
                    <tr key={row.cohortWeek}>
                      <td className="tabular-nums" style={{ fontWeight: 650 }}>
                        {row.cohortWeek}
                      </td>
                      <td className="tabular-nums" style={{ textAlign: 'right' }}>
                        {row.cohortSize}
                      </td>
                      {[row.d1Pct, row.d7Pct, row.d28Pct].map((pctVal, cIdx) => (
                        <td
                          key={cIdx}
                          className="tabular-nums"
                          style={{
                            ...heatCellStyle(pctVal),
                            textAlign: 'center',
                            borderRadius: 8,
                            padding: '5px 8px',
                            fontWeight: 700,
                          }}
                        >
                          {pctVal === null ? '-' : `${pctVal}%`}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p style={{ margin: 0, fontSize: '0.72rem', opacity: 0.68 }}>
            {tx(
              lang,
              '옷 등록이나 코디 저장 같은 활동만 셉니다. 앱을 열기만 한 날은 기록이 없어 빠집니다. 셀 회원이 5명보다 적으면 -로 둡니다. 그런 주는 전체 재방문율에서도 빠질 수 있습니다.',
              'Counts actions such as adding clothes or saving a look, not days the app was only opened. Shows - when fewer than 5 members can be counted. Such weeks may be missing from the overall rate too.'
            )}
          </p>

          {report && report.topEvents.length > 0 ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, paddingTop: 4 }}>
              {report.topEvents.slice(0, 6).map((ev) => (
                <span
                  key={ev.eventName}
                  className="tabular-nums"
                  style={{
                    fontSize: '0.7rem',
                    fontWeight: 650,
                    padding: '4px 9px',
                    borderRadius: 999,
                    background: 'var(--card-bg, #ffffff)',
                    border: '1px solid var(--card-border, rgba(29,29,31,0.1))',
                  }}
                >
                  {ev.eventName}: {ev.count}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
