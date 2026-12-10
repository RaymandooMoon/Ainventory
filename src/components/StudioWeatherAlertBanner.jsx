import { useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, ExternalLink, X } from 'lucide-react';
import { tx } from '../utils/i18n.ts';
import { triggerHaptic } from '../utils/nativeBridge.ts';
import './StudioWeatherAlertBanner.css';

function getDirectiveAdjustmentLabel(directive, lang = 'ko') {
  const map = {
    cold_wind: { ko: '방한·방풍 보정 적용', en: 'Cold/Wind styling applied' },
    rain_storm: { ko: '방수·우산 보정 적용', en: 'Rain protection applied' },
    snow_ice: { ko: '방한·방수 부츠 보정 적용', en: 'Snow/Ice protection applied' },
    extreme_heat: { ko: '통기성·경량 보정 적용', en: 'Heat-relief styling applied' },
    disaster_typhoon: { ko: '태풍 재해 경보 · 방수·안전 보정', en: 'Typhoon alert · Storm safety gear' },
    disaster_earthquake: { ko: '지진 재난 경보 · 대피 활동성 보정', en: 'Earthquake alert · Safe mobility gear' },
    advisory: { ko: '기상 주의 반영', en: 'Weather advisory active' },
  };
  const entry = map[directive] || map.advisory;
  return lang === 'en' ? entry.en : entry.ko;
}

/**
 * Collapsible top Studio Weather Alert Banner.
 * - Renders ONLY when weather.alerts has active alerts (zero visual height otherwise).
 * - Displays authoritative publisher attribution + verified external link per Google Maps Weather API ToS.
 */
export default function StudioWeatherAlertBanner({ weather, lang = 'ko' }) {
  const [expanded, setExpanded] = useState(false);
  const [dismissedAlertKey, setDismissedAlertKey] = useState(null);

  const alerts = Array.isArray(weather?.alerts) ? weather.alerts : [];
  if (alerts.length === 0) return null;

  const primary = alerts[0];
  const alertKey = `${primary?.alertId || primary?.title || 'alert'}:${alerts.length}`;
  if (dismissedAlertKey === alertKey) return null;

  const isSevere = /SEVERE|EXTREME/i.test(String(primary?.severity || ''));
  const adjustmentLabel = getDirectiveAdjustmentLabel(primary?.stylingDirective, lang);

  return (
    <div
      className="studio-weather-alert-wrap"
      data-weather-alert-banner="true"
      data-alert-directive={primary?.stylingDirective || 'advisory'}
    >
      <div className={`studio-weather-alert-card${isSevere ? ' is-severe' : ''}`}>
        <div className="studio-weather-alert-header">
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => {
              triggerHaptic('selection');
              setExpanded((prev) => !prev);
            }}
            className="studio-weather-alert-trigger"
          >
            <div className="studio-weather-alert-lead">
              <AlertTriangle size={14} className="studio-weather-alert-icon" aria-hidden="true" />
              <div className="studio-weather-alert-summary">
                <span className="studio-weather-alert-title">
                  {primary.title}
                  {primary.areaName ? ` · ${primary.areaName}` : ''}
                  {alerts.length > 1 ? ` (+${alerts.length - 1})` : ''}
                </span>
                <span className="studio-weather-alert-sub">{adjustmentLabel}</span>
              </div>
            </div>
            <span className="studio-weather-alert-chevron" aria-hidden="true">
              {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </span>
          </button>
          <button
            type="button"
            className="studio-weather-alert-dismiss"
            aria-label={tx(lang, '기상 특보 배너 닫기', 'Dismiss weather alert')}
            onClick={() => {
              triggerHaptic('selection');
              setExpanded(false);
              setDismissedAlertKey(alertKey);
            }}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>

        {expanded && (
          <div className="studio-weather-alert-body">
            {alerts.map((alert) => (
              <div key={alert.alertId || alert.title} className="studio-weather-alert-item">
                <div className="studio-weather-alert-item-title">
                  {alert.title}
                  {alert.areaName ? ` (${alert.areaName})` : ''}
                </div>
                {alert.description && (
                  <p className="studio-weather-alert-desc">{alert.description}</p>
                )}
                {Array.isArray(alert.instructions) && alert.instructions.length > 0 && (
                  <ul className="studio-weather-alert-list">
                    {alert.instructions.slice(0, 2).map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                )}
                {alert.dataSource?.name && (
                  <div className="studio-weather-alert-source">
                    <span>{tx(lang, '발표 기관:', 'Source:')}</span>
                    {alert.dataSource.authorityUri ? (
                      <a
                        href={alert.dataSource.authorityUri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="studio-weather-alert-link"
                      >
                        <span>{alert.dataSource.name}</span>
                        <ExternalLink size={11} aria-hidden="true" />
                      </a>
                    ) : (
                      <span>{alert.dataSource.name}</span>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
