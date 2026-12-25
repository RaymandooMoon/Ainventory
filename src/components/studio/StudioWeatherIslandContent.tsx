import {
  CalendarPlus,
  Check,
  Cloud,
  CloudOff,
  CloudRain,
  CloudSun,
  Flame,
  Lock,
  Minus,
  Snowflake,
  Sun,
  Sunrise,
  Wind,
} from 'lucide-react';
import { readHourlyForecastSlots } from '../../shared/hourlyForecast.js';
import { localizeOutfitTitle, tr, tx } from '../../utils/i18n.ts';
import {
  classifyUvLevelClient,
  formatUvLevelLabel,
  getEffectiveFeelsLikeTemp,
} from '../../utils/uvSmartAccessory.ts';
import {
  describeWeatherSurfaceReason,
  type WeatherSurfaceState,
} from '../../utils/weatherSurfaceTheme.ts';
import {
  HANGUL_CHAR_RE,
  LOOK_STYLE_PRESETS,
  SHORT_SCENARIO_LABELS,
  type LookStyleConfig,
  type StudioScenarioOption,
} from './outfitStudioConstants.ts';
import {
  getDayMeanTemp,
  getKnownStudioTemps,
  sanitizeZeroHangulEn,
  type StudioWeatherData,
} from './outfitStudioFormatters.ts';
import type {
  CuratedStudioRecommendation,
  StudioRecommendationVariant,
} from './outfitStudioRecommendations.ts';

export interface StudioWeatherCondIconProps {
  readonly weather?: StudioWeatherData | null;
  readonly scenarioKey: string;
  readonly size?: number;
}

export function StudioWeatherCondIcon({
  weather,
  scenarioKey,
  size = 18,
}: StudioWeatherCondIconProps) {
  if (!weather || weather.reading === 'pending') return <Minus size={size} />;
  if (weather.reading === 'unavailable') return <CloudOff size={size} />;
  if (weather.isRainy) return <CloudRain size={size} />;
  if (weather.isSnowy || scenarioKey === 'winter_cold') return <Snowflake size={size} />;
  if (scenarioKey === 'summer_heatwave') return <Flame size={size} />;
  if (scenarioKey === 'cloudy_overcast') return <Cloud size={size} />;
  if (weather.isWindy) return <Wind size={size} />;
  return <CloudSun size={size} />;
}

export interface StudioWeatherIslandContentProps {
  readonly lang?: 'ko' | 'en' | string;
  readonly weather: StudioWeatherData | null;
  readonly weatherSurfaceState: WeatherSurfaceState;
  readonly dayTarget: 'today' | 'tomorrow' | string;
  readonly scenarioKey: string;
  readonly isRainyWeatherActive: boolean;
  readonly scenarios: readonly StudioScenarioOption[];
  readonly loggingTomorrow: boolean;
  readonly hasEquippedItems: boolean;
  readonly recommendations: readonly CuratedStudioRecommendation[];
  readonly activeRecId: string | null;
  readonly lookStyleConfig: LookStyleConfig;
  readonly selectedVariantByLook: Readonly<Record<number, number>>;
  readonly effectivePremiumAccess: boolean;
  readonly onSelectDayTarget: (nextTarget: 'today' | 'tomorrow') => void;
  readonly onLogTomorrowCalendar: () => void;
  readonly onSelectScenario: (nextScenario: string) => void;
  readonly onChangeLookStyle: (lookIndex: number, nextStyleKey: string) => void;
  readonly onApplyRecommendation: (
    rec: CuratedStudioRecommendation,
    variantIndexOverride?: number | null
  ) => void;
  readonly onSelectLookVariant: (lookIndex: number, variantIdx: number) => void;
  readonly onOpenMorningLook?: () => void;
  readonly isSampleOutfitWorn?: boolean;
}

function formatWeatherEnvMetaText(
  weather: StudioWeatherData | null,
  scenarioKey: string,
  dayTarget: string,
  lang: string
): string {
  if (weather?.reading === 'pending') {
    return tx(lang, '날씨 불러오는 중', 'Loading weather');
  }
  if (weather?.reading === 'unavailable') {
    return tx(lang, '날씨를 읽지 못했어요', 'Weather unavailable');
  }
  const knownTemps = getKnownStudioTemps(weather);
  const dayMean = getDayMeanTemp(weather);
  const feelsC = getEffectiveFeelsLikeTemp(weather);
  const uvVal = Number(weather?.uvIndex);
  const parts: string[] = [];
  const feelsText =
    feelsC !== null ? (lang === 'en' ? ` · Feels ${feelsC}°C` : ` · 체감 ${feelsC}°C`) : '';

  if (scenarioKey === 'live' && dayTarget !== 'tomorrow' && knownTemps.current !== null) {
    parts.push(
      tx(lang, `현재 ${knownTemps.current}°C${feelsText}`, `Now ${knownTemps.current}°C${feelsText}`)
    );
  } else if (dayMean !== null) {
    parts.push(
      tx(lang, `평균 ${dayMean}°C${feelsText}`, `Avg ${dayMean}°C${feelsText}`)
    );
  } else if (feelsC !== null) {
    parts.push(tx(lang, `체감 ${feelsC}°C`, `Feels ${feelsC}°C`));
  }

  if (typeof weather?.precipProb === 'number' && Number.isFinite(weather.precipProb)) {
    const precip = Math.round(weather.precipProb);
    parts.push(tx(lang, `강수 ${precip}%`, `Precip ${precip}%`));
  }
  if (typeof weather?.windSpeed === 'number' && Number.isFinite(weather.windSpeed)) {
    const wind = Math.round(weather.windSpeed);
    parts.push(tx(lang, `풍속 ${wind}km/h`, `Wind ${wind}km/h`));
  }
  if (Number.isFinite(uvVal) && uvVal > 0) {
    parts.push(`UV ${Math.round(uvVal)} (${formatUvLevelLabel(classifyUvLevelClient(uvVal), lang)})`);
  }
  return parts.join(' · ');
}

function resolveWeatherTipText(
  weather: StudioWeatherData | null,
  isRainyWeatherActive: boolean,
  dayTarget: string,
  lang: string
): string {
  if (weather?.reading === 'pending') {
    return tx(lang, '날씨를 확인하고 있어요.', 'Checking the weather.');
  }
  if (weather?.reading === 'unavailable') {
    return tx(
      lang,
      '날씨 정보를 가져오지 못해 현재 기온과 예보 상태를 표시하지 않고 있어요.',
      'Weather could not be read, so no temperature or forecast is shown.'
    );
  }
  if (weather?.weatherTip && (lang !== 'en' || !HANGUL_CHAR_RE.test(String(weather.weatherTip)))) {
    return String(weather.weatherTip).trim();
  }
  return tx(
    lang,
    isRainyWeatherActive
      ? '비 예보에 맞춰 생활 방수 아우터와 우산 코디를 우선 추천합니다.'
      : dayTarget === 'tomorrow'
        ? '일교차와 체감 온도를 고려해 레이어링 밸런스를 맞춘 내일 코디입니다.'
        : '일교차와 체감 온도를 고려해 레이어링 밸런스를 맞춘 오늘 코디입니다.',
    isRainyWeatherActive
      ? 'Water-resistant outerwear and umbrella styling prioritized for rain.'
      : dayTarget === 'tomorrow'
        ? 'Balanced layering curated for tomorrow’s temperature range.'
        : 'Balanced layering curated for today’s temperature range.'
  );
}

function resolveScenarioShortLabel(sc: StudioScenarioOption, lang: string): string {
  const pair = SHORT_SCENARIO_LABELS[sc.key];
  if (pair) return lang === 'en' ? pair.en : pair.ko;
  return sanitizeZeroHangulEn(localizeOutfitTitle(sc.label, lang), lang, sc.key);
}

function resolveVariantButtonMeta(
  lang: string,
  lookIdx: number,
  vIdx: number,
  variant: StudioRecommendationVariant | null,
  isLocked: boolean,
  isUnavailable: boolean
) {
  const slotNum = vIdx + 1;
  const ariaLabel = isLocked
    ? tx(
        lang,
        `Look ${lookIdx + 1}의 ${slotNum}번 코디, 프리미엄 업그레이드 필요`,
        `Look ${lookIdx + 1}, Option ${slotNum}, Premium upgrade required`
      )
    : tx(
        lang,
        `Look ${lookIdx + 1}의 ${slotNum}번 코디 적용`,
        `Apply Look ${lookIdx + 1}, Option ${slotNum}`
      );
  const titleText = isLocked
    ? tx(
        lang,
        '프리미엄에서 2, 3번 조합을 바로 비교할 수 있어요',
        'Upgrade to Premium to compare Options 2 and 3'
      )
    : isUnavailable
      ? tx(lang, '옷장에 옷을 더 등록하면 다른 조합이 열려요', 'Add more clothes to unlock another option')
      : lang === 'en'
        ? variant?.tagEn || `Option ${slotNum}`
        : variant?.tagKo || `${slotNum}번 코디`;
  return { slotNum, ariaLabel, titleText };
}

function WeatherDayTargetToggle(props: {
  readonly lang: string;
  readonly dayTarget: string;
  readonly onSelectDayTarget: (nextTarget: 'today' | 'tomorrow') => void;
}) {
  const { lang, dayTarget, onSelectDayTarget } = props;
  return (
    <div
      className="weather-popup-day-toggle-row"
      role="group"
      aria-label={tx(lang, '날씨 기준일', 'Forecast Day')}
    >
      <button
        type="button"
        data-weather-day-target="today"
        aria-pressed={dayTarget === 'today'}
        className={`weather-popup-day-btn ${dayTarget === 'today' ? 'is-active' : ''}`}
        onClick={() => onSelectDayTarget('today')}
      >
        {tx(lang, '오늘 날씨', 'Today')}
      </button>
      <button
        type="button"
        data-weather-day-target="tomorrow"
        aria-pressed={dayTarget === 'tomorrow'}
        className={`weather-popup-day-btn ${dayTarget === 'tomorrow' ? 'is-active' : ''}`}
        onClick={() => onSelectDayTarget('tomorrow')}
      >
        {tx(lang, '내일 날씨', 'Tomorrow')}
      </button>
    </div>
  );
}

function WeatherCalendarLogButton(props: {
  readonly lang: string;
  readonly dayTarget: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
}) {
  const { lang, dayTarget, disabled, onClick } = props;
  const calendarLabel = tx(
    lang,
    dayTarget === 'tomorrow' ? '내일 캘린더에 예정으로 추가' : '오늘 캘린더에 예정으로 추가',
    dayTarget === 'tomorrow'
      ? "Add to tomorrow's calendar as planned"
      : "Add to today's calendar as planned"
  );
  return (
    <button
      type="button"
      id="log-tomorrow-outfit-btn"
      className="weather-popup-calendar-btn"
      disabled={disabled}
      onClick={onClick}
      title={calendarLabel}
      aria-label={calendarLabel}
    >
      <CalendarPlus size={14} />
      <span>
        {tx(
          lang,
          dayTarget === 'tomorrow' ? '내일 예정에 추가' : '오늘 예정에 추가',
          dayTarget === 'tomorrow' ? 'Plan for Tomorrow' : 'Plan for Today'
        )}
      </span>
    </button>
  );
}

function WeatherSummaryTopRow(props: StudioWeatherIslandContentProps & { readonly resolvedLang: string }) {
  const { resolvedLang: lang, weather, scenarioKey, dayTarget } = props;
  const isWeatherUnknown = weather?.reading === 'pending' || weather?.reading === 'unavailable';
  const knownTemps = getKnownStudioTemps(weather);
  const tempRangeText =
    knownTemps.min !== null && knownTemps.max !== null ? `${knownTemps.min}°/${knownTemps.max}°` : '–';
  const shortPair = SHORT_SCENARIO_LABELS[scenarioKey];
  const condBadge = shortPair
    ? lang === 'en'
      ? shortPair.en
      : shortPair.ko
    : tx(lang, '예보', 'Forecast');
  return (
    <div className="weather-popup-summary-top">
      <div className="weather-popup-temp-group">
        <span className="weather-popup-cond-icon" aria-hidden="true">
          <StudioWeatherCondIcon weather={weather} scenarioKey={scenarioKey} size={18} />
        </span>
        <div className="weather-popup-temp-texts">
          <div className="weather-popup-temp-row tabular-nums">
            <strong className="weather-popup-temp-main">{tempRangeText}</strong>
            {!isWeatherUnknown && <span className="weather-popup-cond-badge">{condBadge}</span>}
          </div>
          <span className="weather-popup-env-meta tabular-nums">
            {formatWeatherEnvMetaText(weather, scenarioKey, dayTarget, lang)}
          </span>
        </div>
      </div>
      <WeatherCalendarLogButton
        lang={lang}
        dayTarget={dayTarget}
        disabled={props.loggingTomorrow || !props.hasEquippedItems}
        onClick={props.onLogTomorrowCalendar}
      />
    </div>
  );
}

function WeatherHourlyRow(props: {
  readonly lang: string;
  readonly weather: StudioWeatherData | null;
}) {
  const { lang, weather } = props;
  if (weather?.reading !== 'live') return null;
  const slots = readHourlyForecastSlots(weather);
  if (slots.length === 0) return null;

  const hourSuffix = tr(lang, 'hourlyHourSuffix');
  const feelsLabel = tr(lang, 'hourlyFeelsLike');
  const rainLabel = tr(lang, 'hourlyRain');
  const hourlySourceNote =
    weather.source &&
    weather.hourlySource === 'open-meteo' &&
    weather.hourlySource !== weather.source
      ? tr(lang, 'hourlySourceOpenMeteo')
      : null;

  return (
    <div className="weather-popup-hourly-wrap">
      <ul
        className="weather-popup-hourly-row"
        data-weather-hourly-row="true"
        aria-label={tr(lang, 'hourlyForecastAria')}
      >
        {slots.map((slot) => {
          const hourText = `${slot.hour}${hourSuffix}`;
          const tempText = `${slot.tempC}°`;
          const feelsText =
            typeof slot.feelsLikeC === 'number' ? `${feelsLabel} ${slot.feelsLikeC}°` : null;
          const rainText =
            typeof slot.precipProb === 'number' ? `${rainLabel} ${slot.precipProb}%` : null;
          const srPhrase = [hourText, tempText, feelsText, rainText].filter(Boolean).join(' ');
          return (
            <li
              key={slot.hour}
              className="weather-popup-hourly-col tabular-nums"
              data-weather-hourly-slot={String(slot.hour)}
            >
              <span className="sr-only">{srPhrase}</span>
              <span className="weather-popup-hourly-head" aria-hidden="true">
                <span className="weather-popup-hourly-time">{hourText}</span>
                <strong className="weather-popup-hourly-temp">{tempText}</strong>
              </span>
              {(feelsText || rainText) && (
                <span className="weather-popup-hourly-meta" aria-hidden="true">
                  {feelsText && <span>{feelsText}</span>}
                  {rainText && <span>{rainText}</span>}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {hourlySourceNote && (
        <p className="weather-popup-hourly-source" data-weather-hourly-source="true">
          {hourlySourceNote}
        </p>
      )}
    </div>
  );
}

function WeatherSummaryCaptions(props: StudioWeatherIslandContentProps & { readonly resolvedLang: string }) {
  const { resolvedLang: lang, weather, weatherSurfaceState, scenarioKey, dayTarget } = props;
  if (weather?.reading === 'pending') {
    return (
      <p className="weather-popup-tip">
        {resolveWeatherTipText(weather, false, dayTarget, lang)}
      </p>
    );
  }
  if (weather?.reading === 'unavailable') {
    return (
      <>
        <p className="weather-popup-tip">
          {resolveWeatherTipText(weather, false, dayTarget, lang)}
        </p>
        <p className="weather-popup-source-caption" data-weather-source-caption="true">
          {tx(lang, '기상 정보: 현재 불러오지 못했어요', 'Weather source: Currently unavailable')}
        </p>
      </>
    );
  }
  const effectInfo = describeWeatherSurfaceReason(
    weatherSurfaceState,
    lang === 'en' ? 'en' : 'ko',
    scenarioKey
  );
  const sourceCaption =
    weather?.reading === 'scenario'
      ? tx(lang, '연출한 날씨예요. 실제 예보가 아니에요.', 'Simulated weather, not a forecast.')
      : weather?.source === 'google'
        ? weather.hourlySource === 'open-meteo'
          ? tx(
              lang,
              '기상 정보 출처: Google Weather, Open-Meteo(시간별)',
              'Weather source: Google Weather, Open-Meteo (hourly)'
            )
          : tx(lang, '기상 정보 출처: Google Weather', 'Weather source: Google Weather')
        : weather?.source === 'open-meteo'
          ? tx(
              lang,
              '기상 정보 출처: Open-Meteo 예보 API (공식 특보는 들어 있지 않아요)',
              'Weather source: Open-Meteo Forecast API (official alerts not included)'
            )
          : null;
  return (
    <>
      <p className="weather-popup-tip">
        {resolveWeatherTipText(weather, props.isRainyWeatherActive, dayTarget, lang)}
      </p>
      <p className="weather-popup-effect-reason" data-weather-surface-reason="true">
        <strong>{tx(lang, `배경 효과 · ${effectInfo.label}`, `Backdrop · ${effectInfo.label}`)}</strong>
        <span> — {effectInfo.reason}</span>
      </p>
      {sourceCaption && (
        <p className="weather-popup-source-caption" data-weather-source-caption="true">
          {sourceCaption}
        </p>
      )}
    </>
  );
}

function WeatherScenarioControls(props: {
  readonly lang: string;
  readonly scenarioKey: string;
  readonly scenarios: readonly StudioScenarioOption[];
  readonly onSelectScenario: (nextScenario: string) => void;
}) {
  const { lang, scenarioKey, scenarios, onSelectScenario } = props;
  return (
    <div
      className="weather-popup-scenario-row"
      role="group"
      aria-label={tx(lang, '날씨', 'Weather Conditions')}
    >
      <button
        type="button"
        data-weather-scenario="live"
        aria-pressed={scenarioKey === 'live'}
        className={`weather-popup-live-btn ${scenarioKey === 'live' ? 'is-active' : ''}`.trim()}
        onClick={() => onSelectScenario('live')}
      >
        {tx(lang, '예보', 'Live')}
      </button>
      <select
        data-weather-scenario-select="true"
        aria-label={tx(lang, '날씨 시뮬레이션 선택', 'Select Weather Simulation')}
        className="weather-popup-scenario-select"
        value={scenarioKey === 'live' ? '' : scenarioKey}
        onChange={(e) => {
          if (e.target.value) onSelectScenario(e.target.value);
        }}
      >
        <option value="" disabled>
          {tx(
            lang,
            '날씨 시뮬레이션 (맑음·비·눈·한파...)',
            'Simulate Weather (Sunny, Rain, Snow...)'
          )}
        </option>
        {scenarios
          .filter((sc) => sc.key !== 'live')
          .map((sc) => (
            <option key={sc.key} value={sc.key} data-weather-scenario={sc.key}>
              {resolveScenarioShortLabel(sc, lang)}
            </option>
          ))}
      </select>
    </div>
  );
}

function WeatherLookVariantButton(props: {
  readonly lang: string;
  readonly lookIdx: number;
  readonly vIdx: number;
  readonly variant: StudioRecommendationVariant | null;
  readonly hasRec: boolean;
  readonly isLookActive: boolean;
  readonly activeVarIdx: number;
  readonly effectivePremiumAccess: boolean;
  readonly onSelectLookVariant: (lookIndex: number, variantIdx: number) => void;
}) {
  const { lang, lookIdx, vIdx, variant, hasRec, isLookActive, activeVarIdx } = props;
  const isLocked = vIdx > 0 && !props.effectivePremiumAccess;
  const isUnavailable = !isLocked && vIdx > 0 && variant?.available === false;
  const isSelectedVariant = isLookActive && activeVarIdx === vIdx && !isLocked;
  const isEnabledFirst = vIdx === 0 && !isLookActive && activeVarIdx === 0;
  const { slotNum, ariaLabel, titleText } = resolveVariantButtonMeta(
    lang,
    lookIdx,
    vIdx,
    variant,
    isLocked,
    isUnavailable
  );
  return (
    <button
      type="button"
      data-look-variant-btn={`${lookIdx + 1}-${slotNum}`}
      data-look-variant-locked={isLocked ? 'true' : 'false'}
      aria-pressed={isSelectedVariant}
      aria-label={ariaLabel}
      title={titleText}
      disabled={!hasRec || isUnavailable}
      className={`weather-popup-variant-btn tabular-nums ${
        isSelectedVariant ? 'is-selected' : ''
      } ${isEnabledFirst ? 'is-default-ready' : ''} ${isLocked ? 'is-locked' : ''}`.trim()}
      onClick={() => props.onSelectLookVariant(lookIdx, vIdx)}
    >
      <span>{slotNum}</span>
      {isLocked && <Lock size={10} strokeWidth={2.4} aria-hidden="true" />}
    </button>
  );
}

function WeatherLookHeaderRow(props: {
  readonly lang: string;
  readonly lookIdx: number;
  readonly selectedStyleKey: string;
  readonly rec: CuratedStudioRecommendation | null;
  readonly isLookActive: boolean;
  readonly activeVarIdx: number;
  readonly onChangeLookStyle: (lookIndex: number, nextStyleKey: string) => void;
  readonly onApplyRecommendation: (
    rec: CuratedStudioRecommendation,
    variantIndexOverride?: number | null
  ) => void;
}) {
  const { lang, lookIdx, selectedStyleKey, rec, isLookActive, activeVarIdx } = props;
  return (
    <div className="weather-popup-look-main-row">
      <span className="weather-popup-look-badge tabular-nums">{`Look ${lookIdx + 1}`}</span>
      <select
        data-look-style-select={String(lookIdx + 1)}
        aria-label={tx(lang, `Look ${lookIdx + 1} 스타일 선택`, `Look ${lookIdx + 1} style preset`)}
        className="weather-popup-look-select"
        value={selectedStyleKey}
        onChange={(e) => props.onChangeLookStyle(lookIdx, e.target.value)}
      >
        {LOOK_STYLE_PRESETS.map((preset) => (
          <option key={preset.key} value={preset.key}>
            {lang === 'en' ? preset.en : preset.ko}
          </option>
        ))}
      </select>
      <button
        type="button"
        data-popup-apply-look={String(lookIdx)}
        aria-pressed={isLookActive}
        disabled={!rec}
        className={`weather-popup-apply-btn ${isLookActive ? 'is-applied' : ''}`.trim()}
        onClick={() => {
          if (rec) props.onApplyRecommendation(rec, activeVarIdx);
        }}
      >
        {isLookActive && <Check size={12} strokeWidth={2.6} aria-hidden="true" />}
        <span>{tx(lang, '적용', 'Apply')}</span>
      </button>
    </div>
  );
}

interface WeatherLookCardProps {
  readonly lang: string;
  readonly lookIdx: number;
  readonly selectedStyleKey: string;
  readonly rec: CuratedStudioRecommendation | null;
  readonly activeRecId: string | null;
  readonly activeVarIdx: number;
  readonly effectivePremiumAccess: boolean;
  readonly onChangeLookStyle: (lookIndex: number, nextStyleKey: string) => void;
  readonly onApplyRecommendation: (
    rec: CuratedStudioRecommendation,
    variantIndexOverride?: number | null
  ) => void;
  readonly onSelectLookVariant: (lookIndex: number, variantIdx: number) => void;
}

function WeatherLookCard(props: WeatherLookCardProps) {
  const { lang, lookIdx, rec, activeRecId, activeVarIdx, effectivePremiumAccess } = props;
  const isLookActive = Boolean(rec && activeRecId === rec.id);
  const variantsList = Array.isArray(rec?.variants) ? rec.variants : [];
  return (
    <div
      data-weather-look-card={lookIdx + 1}
      className={`weather-popup-look-card weather-popup-look-row ${
        isLookActive ? 'is-active' : ''
      }`.trim()}
    >
      <WeatherLookHeaderRow
        lang={lang}
        lookIdx={lookIdx}
        selectedStyleKey={props.selectedStyleKey}
        rec={rec}
        isLookActive={isLookActive}
        activeVarIdx={activeVarIdx}
        onChangeLookStyle={props.onChangeLookStyle}
        onApplyRecommendation={props.onApplyRecommendation}
      />
      <div
        className="weather-popup-variant-row"
        role="group"
        aria-label={tx(lang, `Look ${lookIdx + 1} 3가지 추천 조합`, `Look ${lookIdx + 1} outfit options`)}
      >
        <span className="weather-popup-variant-label">{tx(lang, '추천 조합', 'Options')}</span>
        <div className="weather-popup-variant-pills">
          {[0, 1, 2].map((vIdx) => (
            <WeatherLookVariantButton
              key={`popup-look-${lookIdx + 1}-v-${vIdx + 1}`}
              lang={lang}
              lookIdx={lookIdx}
              vIdx={vIdx}
              variant={variantsList[vIdx] || null}
              hasRec={Boolean(rec)}
              isLookActive={isLookActive}
              activeVarIdx={activeVarIdx}
              effectivePremiumAccess={effectivePremiumAccess}
              onSelectLookVariant={props.onSelectLookVariant}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function WeatherLooksSection(props: StudioWeatherIslandContentProps & { readonly resolvedLang: string }) {
  const { resolvedLang: lang, weather, lookStyleConfig, recommendations, effectivePremiumAccess } =
    props;
  if (weather?.reading === 'pending') {
    return (
      <div className="weather-popup-section">
        <p className="weather-popup-tip" data-weather-pending-looks="true">
          {tx(
            lang,
            '날씨를 확인하고 코디를 고르고 있어요',
            'Checking the weather to pick outfits'
          )}
        </p>
      </div>
    );
  }
  return (
    <div className="weather-popup-section">
      {weather?.reading === 'unavailable' && (
        <p className="weather-popup-tip" data-weather-unavailable-default-note="true">
          {tx(
            lang,
            '날씨를 읽지 못해 기본 기온(13°C)으로 골랐어요',
            'Weather unavailable, so these use a default of 13°C'
          )}
        </p>
      )}
      <div className="weather-popup-looks-stack">
        {[0, 1].map((lookIdx) => (
          <WeatherLookCard
            key={`popup-look-card-${lookIdx + 1}`}
            lang={lang}
            lookIdx={lookIdx}
            selectedStyleKey={
              lookIdx === 0 ? lookStyleConfig.look1Style : lookStyleConfig.look2Style
            }
            rec={recommendations[lookIdx] || null}
            activeRecId={props.activeRecId}
            activeVarIdx={effectivePremiumAccess ? (props.selectedVariantByLook[lookIdx] ?? 0) : 0}
            effectivePremiumAccess={effectivePremiumAccess}
            onChangeLookStyle={props.onChangeLookStyle}
            onApplyRecommendation={props.onApplyRecommendation}
            onSelectLookVariant={props.onSelectLookVariant}
          />
        ))}
      </div>
      {!effectivePremiumAccess && (
        <p className="weather-popup-variant-hint" data-look-variants-paywall-hint="true">
          {tx(
            lang,
            '1번 코디는 무료로 바로 입어볼 수 있고, 2번과 3번은 프리미엄에서 열려요.',
            'Option 1 is included free every day. Options 2 and 3 unlock with Premium.'
          )}
        </p>
      )}
    </div>
  );
}

export default function StudioWeatherIslandContent(props: StudioWeatherIslandContentProps) {
  const resolvedLang = props.lang ?? 'ko';
  return (
    <div className="weather-popup-content">
      <WeatherDayTargetToggle
        lang={resolvedLang}
        dayTarget={props.dayTarget}
        onSelectDayTarget={props.onSelectDayTarget}
      />
      {props.dayTarget === 'today' && props.onOpenMorningLook && (
        <button
          type="button"
          className="weather-island-morning-btn"
          data-open-morning-look-btn="true"
          onClick={props.onOpenMorningLook}
        >
          <Sunrise size={16} strokeWidth={2} aria-hidden="true" />
          <span>{tx(resolvedLang, '오늘 아침 코디 보기', 'View Morning Picks')}</span>
        </button>
      )}
      <div className="weather-popup-section">
        <div className="weather-popup-summary-card">
          <WeatherSummaryTopRow {...props} resolvedLang={resolvedLang} />
          <WeatherHourlyRow lang={resolvedLang} weather={props.weather} />
          <WeatherSummaryCaptions {...props} resolvedLang={resolvedLang} />
        </div>
        <WeatherScenarioControls
          lang={resolvedLang}
          scenarioKey={props.scenarioKey}
          scenarios={props.scenarios}
          onSelectScenario={props.onSelectScenario}
        />
      </div>
      {props.isSampleOutfitWorn && (
        <p className="weather-popup-tip" data-sample-outfit-note="true">
          {tx(
            resolvedLang,
            '지금 입은 옷은 날씨와 관계없이 보여 주는 샘플 코디예요. 날씨에 맞춘 코디는 2번과 3번이에요.',
            'This is a sample outfit shown in any weather. Options 2 and 3 are picked for the weather.'
          )}
        </p>
      )}
      <WeatherLooksSection {...props} resolvedLang={resolvedLang} />
    </div>
  );
}
