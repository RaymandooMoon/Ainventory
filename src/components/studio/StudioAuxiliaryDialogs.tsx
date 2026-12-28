import type { ComponentType, ReactNode } from 'react';
import { CalendarPlus } from 'lucide-react';
import type { GarmentRecord } from '../../contracts/carbonDesignContract.ts';
import type {
  PlaceBackdropDataState,
  PlaceBackdropPreference,
} from '../../services/placeBackdropStore.ts';
import { tx } from '../../utils/i18n.ts';
import type { StageEconomyState, StageLightingPresetId } from '../../utils/stageBackgroundCatalog.ts';
import BackgroundPickerModal from '../BackgroundPickerModal.jsx';
import { ResponsiveSheetModal } from '../common/AppUI.jsx';
import ResaleListingKitModal from '../ResaleListingKitModal.tsx';
import OutfitExplanationPopup, { type OutfitExplanationData } from './OutfitExplanationPopup.tsx';
import type { StudioGarmentLike, StudioWeatherData } from './outfitStudioFormatters.ts';
import type { UnderwearInteractionLike } from './StudioWardrobeDrawer.tsx';

interface ResponsiveSheetAdapterProps {
  readonly id?: string;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly lang?: string;
  readonly eyebrow?: string;
  readonly title?: string;
  readonly maxWidth?: number;
  readonly children: ReactNode;
}

const ResponsiveSheetModalAdapter =
  ResponsiveSheetModal as unknown as ComponentType<ResponsiveSheetAdapterProps>;

interface BackgroundPickerAdapterProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly lang?: string;
  readonly economyState: StageEconomyState;
  readonly onSelectBackground: (bgId: string) => void;
  readonly onUpdateLighting: (patch: {
    lightingPreset?: StageLightingPresetId;
    lightingIntensity?: number;
  }) => void;
  readonly onOpenStore: () => void;
  readonly placeBackdropPref: PlaceBackdropPreference;
  readonly placeBackdropData: PlaceBackdropDataState;
  readonly selectedPlaceName: string;
  readonly gpsCoords: GpsCoordsLike | null;
  readonly onSelectVerifiedPlace: (candidate: Record<string, unknown>) => void;
  readonly onUpdatePlaceBackdropPref: (patch: Partial<PlaceBackdropPreference>) => void;
  readonly onOpenMapAdjuster: () => void;
  readonly onRefreshPlaceBackdrop: () => void;
  readonly streetViewUnavailable: boolean;
  readonly streetViewBillingRequired: boolean;
  readonly defaultLightingIntensity: number;
  readonly placeSearchDisabled?: boolean;
}

const BackgroundPickerModalAdapter =
  BackgroundPickerModal as unknown as ComponentType<BackgroundPickerAdapterProps>;

export interface CalendarSavedModalState {
  readonly dateStr: string;
  readonly monthNum: number;
  readonly dayNum: number;
  readonly title: string;
}

export interface GpsCoordsLike {
  readonly lat: number;
  readonly lon: number;
  readonly label?: string;
}

export interface StudioAuxiliaryDialogsProps {
  readonly lang?: 'ko' | 'en' | string;
  readonly showToast?: (message: string) => void;
  readonly streetSaggingPromptOpen: boolean;
  readonly onCloseStreetSaggingPrompt: () => void;
  readonly onAcceptStreetSagging: () => void;
  readonly onDeclineStreetSagging: () => void;
  readonly underwearSimModalOpen: boolean;
  readonly underwearInteraction: UnderwearInteractionLike | null;
  readonly onCloseUnderwearSimModal: () => void;
  readonly onChangeUnderwearFromSim: () => void;
  readonly showTomorrowPrompt: boolean;
  readonly onCloseTomorrowPrompt: () => void;
  readonly onDeclineTomorrowPrompt: () => void;
  readonly onConfirmTomorrowPrompt: () => void;
  readonly bgPickerOpen: boolean;
  readonly onCloseBgPicker: () => void;
  readonly economyState: StageEconomyState;
  readonly onSelectStageBackground: (bgId: string) => void;
  readonly onUpdateStageLighting: (patch: {
    lightingPreset?: StageLightingPresetId;
    lightingIntensity?: number;
  }) => void;
  readonly onOpenStoreFromBgPicker: () => void;
  readonly placeBackdropPref: PlaceBackdropPreference;
  readonly placeBackdropData: PlaceBackdropDataState;
  readonly selectedPlaceName: string;
  readonly gpsCoords: GpsCoordsLike | null;
  readonly onSelectVerifiedPlace: (candidate: Record<string, unknown>) => void;
  readonly onUpdatePlaceBackdropPref: (patch: Partial<PlaceBackdropPreference>) => void;
  readonly onOpenMapAdjuster: () => void;
  readonly onRefreshPlaceBackdrop: () => void;
  readonly streetViewUnavailable: boolean;
  readonly streetViewBillingRequired: boolean;
  readonly defaultLightingIntensity: number;
  readonly placeSearchDisabled?: boolean;
  readonly calendarSavedModal: CalendarSavedModalState | null;
  readonly onDismissCalendarSavedModal: () => void;
  readonly onCloseCalendarSavedModal: () => void;
  readonly onGoCalendarFromSavedModal: () => void;
  readonly ootdShareOpen: boolean;
  readonly onCloseOotdShare: () => void;
  readonly equippedItems: readonly StudioGarmentLike[];
  readonly resolvedOotdTitle: string;
  readonly resolvedOotdWeatherLabel: string;
  readonly explanationPopupOpen: boolean;
  readonly outfitExplanationData: OutfitExplanationData | null;
  readonly garments: readonly StudioGarmentLike[];
  readonly weather: StudioWeatherData | null;
  readonly onCloseExplanationPopup: () => void;
  readonly onRestoreActiveVariant: () => void;
  readonly onSwapSlotGarment: (slotKey: string, replacement: GarmentRecord) => void;
  readonly onGarmentsUpdated?: (garments: GarmentRecord[]) => void;
}

interface StreetSaggingPromptSheetProps {
  readonly lang: string;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onAccept: () => void;
  readonly onDecline: () => void;
}

function StreetSaggingPromptSheet({
  lang,
  open,
  onClose,
  onAccept,
  onDecline,
}: StreetSaggingPromptSheetProps) {
  return (
    <ResponsiveSheetModalAdapter
      id="street-sagging-prompt-modal"
      open={open}
      onClose={onClose}
      lang={lang}
      eyebrow={tx(lang, '스트릿 핏 옵션', 'Street Fit Option')}
      title={tx(lang, '새깅 팬츠 핏을 적용할까요?', 'Apply Sagging Pants Fit?')}
      maxWidth={380}
    >
      <div className="atelier-fit-modal-body" data-street-sagging-prompt="true">
        <p className="atelier-fit-modal-desc">
          {tx(
            lang,
            '스트릿 룩에 바지를 로우 드롭으로 내려 입어 언더웨어 밴드가 드러나는 새깅 핏을 연출할 수 있습니다.',
            'Drop the waistband low on the hips to showcase the innerwear waistband for an authentic street sagging silhouette.'
          )}
        </p>
        <div className="atelier-fit-modal-actions">
          <button
            type="button"
            className="atelier-sagging-btn is-primary"
            data-street-sagging-accept="true"
            onClick={onAccept}
          >
            {tx(lang, '새깅 핏 적용', 'Apply Sagging Fit')}
          </button>
          <button
            type="button"
            className="atelier-sagging-btn"
            data-street-sagging-decline="true"
            onClick={onDecline}
          >
            {tx(lang, '기본 핏 유지', 'Keep Standard Fit')}
          </button>
        </div>
      </div>
    </ResponsiveSheetModalAdapter>
  );
}

interface UnderwearVplMetricsRowProps {
  readonly lang: string;
  readonly interaction: UnderwearInteractionLike;
}

function UnderwearVplMetricsRow({ lang, interaction }: UnderwearVplMetricsRowProps) {
  const showThroughText =
    interaction.showThroughLevel === 'visible'
      ? tx(lang, '보임', 'Visible')
      : interaction.showThroughLevel === 'subtle'
        ? tx(lang, '은은함', 'Subtle')
        : tx(lang, '없음', 'None');
  const vplText =
    interaction.vplLevel === 'visible'
      ? tx(lang, '도드라짐', 'Visible')
      : interaction.vplLevel === 'subtle'
        ? tx(lang, '미세함', 'Subtle')
        : tx(lang, '노라인', 'No-Show');
  return (
    <div className="atelier-fit-modal-metrics">
      <span>
        {tx(lang, '비침', 'Show-Through')}: <strong>{showThroughText}</strong>
      </span>
      <span aria-hidden="true">·</span>
      <span>
        {tx(lang, '속옷선(VPL)', 'VPL Line')}: <strong>{vplText}</strong>
      </span>
    </div>
  );
}

interface UnderwearVplSimSheetProps {
  readonly lang: string;
  readonly open: boolean;
  readonly underwearInteraction: UnderwearInteractionLike | null;
  readonly onClose: () => void;
  readonly onChangeUnderwear: () => void;
}

function UnderwearVplSimSheet({
  lang,
  open,
  underwearInteraction,
  onClose,
  onChangeUnderwear,
}: UnderwearVplSimSheetProps) {
  return (
    <ResponsiveSheetModalAdapter
      id="underwear-vpl-sim-modal"
      open={Boolean(open && underwearInteraction)}
      onClose={onClose}
      lang={lang}
      eyebrow={tx(lang, '이너웨어 시뮬레이션', 'Innerwear Simulation')}
      title={tx(lang, '속옷 비침 · 라인(VPL) 분석', 'Show-Through & VPL Analysis')}
      maxWidth={400}
    >
      {underwearInteraction && (
        <div
          className="atelier-fit-modal-body"
          data-underwear-sim-card="true"
          data-underwear-risk={underwearInteraction.riskLevel}
        >
          <UnderwearVplMetricsRow lang={lang} interaction={underwearInteraction} />
          <p className="atelier-fit-modal-desc">
            {lang === 'en' ? underwearInteraction.summaryEn : underwearInteraction.summaryKo}
          </p>
          {(underwearInteraction.tipKo || underwearInteraction.tipEn) && (
            <p className="atelier-fit-modal-tip">
              {lang === 'en' ? underwearInteraction.tipEn : underwearInteraction.tipKo}
            </p>
          )}
          <div className="atelier-fit-modal-actions">
            <button
              type="button"
              className="atelier-sagging-btn is-primary"
              onClick={onChangeUnderwear}
            >
              {tx(lang, '언더웨어 변경하기', 'Change Underwear')}
            </button>
            <button type="button" className="atelier-sagging-btn" onClick={onClose}>
              {tx(lang, '닫기', 'Close')}
            </button>
          </div>
        </div>
      )}
    </ResponsiveSheetModalAdapter>
  );
}

interface TomorrowOutfitPromptSheetProps {
  readonly lang: string;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onDecline: () => void;
  readonly onConfirm: () => void;
}

function TomorrowOutfitPromptSheet({
  lang,
  open,
  onClose,
  onDecline,
  onConfirm,
}: TomorrowOutfitPromptSheetProps) {
  return (
    <ResponsiveSheetModalAdapter
      id="tomorrow-outfit-prompt-modal"
      open={open}
      onClose={onClose}
      lang={lang}
      eyebrow={tx(lang, '내일 코디 안내', 'Tomorrow Outfit')}
      title={tx(lang, '내일 코디를 설정할까요?', 'Set up tomorrow’s outfit?')}
      maxWidth={400}
    >
      <div className="tomorrow-prompt-modal-body" data-tomorrow-outfit-modal="true">
        <p className="tomorrow-prompt-modal-desc">
          {tx(
            lang,
            '오늘 코디를 생성하셨네요. 내일 날씨 예보에 맞춘 내일 코디로 전환할까요?',
            'Your outfit for today is ready. Switch the weather forecast to plan tomorrow’s look?'
          )}
        </p>
        <div className="tomorrow-prompt-modal-actions">
          <button
            type="button"
            data-tomorrow-prompt-no="true"
            className="tomorrow-prompt-btn is-secondary"
            onClick={onDecline}
          >
            {tx(lang, '아니요', 'No, keep today')}
          </button>
          <button
            type="button"
            data-tomorrow-prompt-yes="true"
            className="tomorrow-prompt-btn is-primary"
            onClick={onConfirm}
          >
            {tx(lang, '예', 'Yes, switch to tomorrow')}
          </button>
        </div>
      </div>
    </ResponsiveSheetModalAdapter>
  );
}

function resolveCalendarSavedCopy(lang: string, modal: CalendarSavedModalState | null) {
  const modalTitle = modal
    ? tx(
        lang,
        `${modal.monthNum}월 ${modal.dayNum}일 캘린더에 저장되었습니다`,
        `Saved to Calendar (${modal.monthNum}/${modal.dayNum})`
      )
    : '';
  const modalDesc = modal?.title
    ? tx(
        lang,
        `‘${modal.title}’ 코디가 옷장 코디북과 ${modal.monthNum}월 ${modal.dayNum}일 캘린더에 함께 기록되었습니다.`,
        `“${modal.title}” has been saved to your lookbook and logged for ${modal.monthNum}/${modal.dayNum}.`
      )
    : '';
  return { modalTitle, modalDesc };
}

function OutfitSavedCalendarSheet(props: {
  readonly lang: string;
  readonly calendarSavedModal: CalendarSavedModalState | null;
  readonly onDismiss: () => void;
  readonly onClose: () => void;
  readonly onGoCalendar: () => void;
}) {
  const { lang, calendarSavedModal, onDismiss, onClose, onGoCalendar } = props;
  const { modalTitle, modalDesc } = resolveCalendarSavedCopy(lang, calendarSavedModal);
  return (
    <ResponsiveSheetModalAdapter
      id="outfit-saved-calendar-modal"
      open={Boolean(calendarSavedModal)}
      onClose={onDismiss}
      lang={lang}
      eyebrow={tx(lang, '저장 완료', 'Saved to Calendar')}
      title={modalTitle}
      maxWidth={400}
    >
      <div className="tomorrow-prompt-modal-body" data-outfit-saved-calendar-modal="true">
        <p className="tomorrow-prompt-modal-desc">{modalDesc}</p>
        <div className="tomorrow-prompt-modal-actions">
          <button
            type="button"
            data-saved-calendar-close="true"
            className="tomorrow-prompt-btn is-secondary"
            onClick={onClose}
          >
            {tx(lang, '닫기', 'Close')}
          </button>
          <button
            type="button"
            data-saved-calendar-go="true"
            className="tomorrow-prompt-btn is-primary"
            onClick={onGoCalendar}
          >
            <CalendarPlus size={15} />
            <span>{tx(lang, '캘린더 보러가기', 'View Calendar')}</span>
          </button>
        </div>
      </div>
    </ResponsiveSheetModalAdapter>
  );
}

function StudioFeatureModals(props: StudioAuxiliaryDialogsProps) {
  const lang = props.lang ?? 'ko';
  return (
    <>
      <BackgroundPickerModalAdapter
        open={props.bgPickerOpen}
        onClose={props.onCloseBgPicker}
        lang={lang}
        economyState={props.economyState}
        onSelectBackground={props.onSelectStageBackground}
        onUpdateLighting={props.onUpdateStageLighting}
        onOpenStore={props.onOpenStoreFromBgPicker}
        placeBackdropPref={props.placeBackdropPref}
        placeBackdropData={props.placeBackdropData}
        selectedPlaceName={props.selectedPlaceName}
        gpsCoords={props.gpsCoords}
        onSelectVerifiedPlace={props.onSelectVerifiedPlace}
        onUpdatePlaceBackdropPref={props.onUpdatePlaceBackdropPref}
        onOpenMapAdjuster={props.onOpenMapAdjuster}
        onRefreshPlaceBackdrop={props.onRefreshPlaceBackdrop}
        streetViewUnavailable={props.streetViewUnavailable}
        streetViewBillingRequired={props.streetViewBillingRequired}
        defaultLightingIntensity={props.defaultLightingIntensity}
        placeSearchDisabled={props.placeSearchDisabled}
      />
      <ResaleListingKitModal
        open={props.ootdShareOpen}
        onClose={props.onCloseOotdShare}
        initialTab="ootd"
        outfitGarments={props.equippedItems as GarmentRecord[]}
        closetGarments={props.garments as GarmentRecord[]}
        onGarmentsUpdated={props.onGarmentsUpdated}
        outfitTitle={props.resolvedOotdTitle}
        weatherLabel={props.resolvedOotdWeatherLabel}
        lang={lang}
        showToast={props.showToast}
      />
      <OutfitExplanationPopup
        open={props.explanationPopupOpen}
        data={props.outfitExplanationData}
        garments={props.garments as GarmentRecord[]}
        weather={props.weather}
        lang={lang === 'en' ? 'en' : 'ko'}
        onClose={props.onCloseExplanationPopup}
        onRestoreOriginal={props.onRestoreActiveVariant}
        onSwapSlotGarment={props.onSwapSlotGarment}
      />
    </>
  );
}

export default function StudioAuxiliaryDialogs(props: StudioAuxiliaryDialogsProps) {
  const lang = props.lang ?? 'ko';
  return (
    <>
      <StreetSaggingPromptSheet
        lang={lang}
        open={props.streetSaggingPromptOpen}
        onClose={props.onCloseStreetSaggingPrompt}
        onAccept={props.onAcceptStreetSagging}
        onDecline={props.onDeclineStreetSagging}
      />
      <UnderwearVplSimSheet
        lang={lang}
        open={props.underwearSimModalOpen}
        underwearInteraction={props.underwearInteraction}
        onClose={props.onCloseUnderwearSimModal}
        onChangeUnderwear={props.onChangeUnderwearFromSim}
      />
      <TomorrowOutfitPromptSheet
        lang={lang}
        open={props.showTomorrowPrompt}
        onClose={props.onCloseTomorrowPrompt}
        onDecline={props.onDeclineTomorrowPrompt}
        onConfirm={props.onConfirmTomorrowPrompt}
      />
      <OutfitSavedCalendarSheet
        lang={lang}
        calendarSavedModal={props.calendarSavedModal}
        onDismiss={props.onDismissCalendarSavedModal}
        onClose={props.onCloseCalendarSavedModal}
        onGoCalendar={props.onGoCalendarFromSavedModal}
      />
      <StudioFeatureModals {...props} />
    </>
  );
}
