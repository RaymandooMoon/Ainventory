import type { SiteIconKey } from '../site/SiteIcon.tsx';

export type { SiteIconKey };

export type SiteLang = 'en' | 'ko';
export type SiteTheme = 'dark' | 'light';
export type SiteMood = 'luxury' | 'aurora';
export type SiteVisualStyle = 'real' | 'clay';
export type LegalDocKind = 'privacy' | 'terms';
export type SiteViewId = 'home' | 'studio' | 'technology' | 'benchmarks' | 'about';
export type SiteStageId = 'hero' | 'studio' | 'architecture' | 'specs' | 'about';
export type SiteActiveStageId = Exclude<SiteStageId, 'hero'>;
export type AppPreviewScreenId = 'outfits' | 'closet' | 'stats' | 'profile';
export type BlueprintScaleMode = 'dev' | 'prod';
export type StudioPoseId = 'stand' | 'walk' | 'rain';
export type WeatherMoodId = 'sunny' | 'rain' | 'wind';
export type JourneyCutStatus = 'live' | 'hybrid' | 'todo';

/**
 * Resolves the default homepage language from device/browser locale settings:
 * returns 'ko' when the user's primary preferred language is Korean, otherwise 'en'.
 */
export function resolveDeviceSiteLang(
  languages?: readonly string[] | null,
  fallbackLanguage?: string | null
): SiteLang {
  const primary =
    (Array.isArray(languages) &&
      languages.find((entry) => typeof entry === 'string' && entry.trim().length > 0)) ||
    (typeof fallbackLanguage === 'string' ? fallbackLanguage : '');
  return /^ko(?:[-_]|$)/i.test(primary.trim()) ? 'ko' : 'en';
}

const PREVIEW_FILE_PREFIX: Readonly<Record<AppPreviewScreenId, string>> = {
  outfits: 'app-fitting-live',
  closet: 'app-closet',
  stats: 'app-stats',
  profile: 'app-profile',
};

/** /assets/* is cached for a year. Raise this (and the same number in the IR deck) whenever the pictures are taken again. */
export const PREVIEW_VERSION = '20261227';

export function resolveAppPreviewSrc(
  screenId: AppPreviewScreenId,
  lang: SiteLang,
  theme: SiteTheme
): string {
  return `/assets/previews/${PREVIEW_FILE_PREFIX[screenId]}-${lang}-${theme}.webp?v=${PREVIEW_VERSION}`;
}

export function resolveVisualAssetSrc(src: string, visualStyle: SiteVisualStyle): string {
  if (visualStyle === 'clay') {
    return src
      .replace('/assets/journey/real-cut-', '/assets/journey/clay-cut-')
      .replace('/assets/painpoints/pain-real-', '/assets/painpoints/pain-cut-');
  }
  return src
    .replace('/assets/journey/clay-cut-', '/assets/journey/real-cut-')
    .replace('/assets/painpoints/pain-cut-', '/assets/painpoints/pain-real-');
}

export function viewIdToStageId(viewId: SiteViewId): SiteStageId {
  switch (viewId) {
    case 'home':
      return 'hero';
    case 'studio':
      return 'studio';
    case 'technology':
      return 'architecture';
    case 'benchmarks':
      return 'specs';
    case 'about':
      return 'about';
  }
}

export function stageIdToViewId(stageId: SiteStageId): SiteViewId {
  switch (stageId) {
    case 'hero':
      return 'home';
    case 'studio':
      return 'studio';
    case 'architecture':
      return 'technology';
    case 'specs':
      return 'benchmarks';
    case 'about':
      return 'about';
  }
}

export interface SiteMeta {
  readonly brandName: string;
  readonly logoMark: string;
  readonly productName: string;
  readonly domain: string;
  readonly contactEmail: string;
  readonly founderName: string;
  readonly location: string;
  readonly copyrightYear: string;
}

export const SITE_META: SiteMeta = {
  brandName: 'Ainvtry',
  logoMark: 'iNVTRY',
  productName: 'A inventory',
  domain: 'ainvtry.com',
  contactEmail: 'raymond@ainvtry.com',
  founderName: 'Raymond Moon',
  location: 'Seoul, South Korea',
  copyrightYear: '2026',
};

/** "2026" in the first year, then "2026–2027" and on, by the calendar in Seoul. */
export function copyrightYears(now: Date = new Date()): string {
  const year = new Date(now.getTime() + 9 * 3_600_000).getUTCFullYear();
  return year > Number(SITE_META.copyrightYear) ? `${SITE_META.copyrightYear}–${year}` : SITE_META.copyrightYear;
}

export const SITE_IR_DECK_HREF = '/ir/';

export const BRAND_LOGO_ASSETS = {
  light: '/assets/logo3d/v2/logo-light-1120.webp',
  dark: '/assets/logo3d/v2/logo-dark-1120.webp',
  smallLight: '/assets/logo3d/v2/small-light-96.webp',
  smallDark: '/assets/logo3d/v2/small-dark-96.webp',
  nvidiaInceptionBadge: '/assets/brand/nvidia-inception-program-badge.svg',
} as const;

export const STUDIO_GARMENT_ASSETS = {
  trenchWebp: '/assets/garments/beige-trench.webp',
  trenchOriginalJpg: '/assets/garments/beige-trench.jpg',
  knitWebp: '/assets/garments/cream-knit.webp',
  slacksWebp: '/assets/garments/charcoal-slacks.webp',
  loafersWebp: '/assets/garments/black-loafers.webp',
} as const;

export const SPECS_3D_PILLAR_LABELS = [
  'WEBP -96%',
  'HTTP/3 EDGE',
  'GZIP API',
  '21-BONE 3D',
  'LOCAL-FIRST',
  'AUTO TESTS',
] as const;

export interface SiteStagePillDescriptor {
  readonly stageId: SiteActiveStageId;
  readonly viewId: Exclude<SiteViewId, 'home'>;
  readonly icon: SiteIconKey;
  readonly navKey: 'studio' | 'technology' | 'metrics' | 'about';
}

export const BOTTOM_STAGE_PILLS: readonly SiteStagePillDescriptor[] = [
  { stageId: 'studio', viewId: 'studio', icon: 'shirt', navKey: 'studio' },
  { stageId: 'architecture', viewId: 'technology', icon: 'layers', navKey: 'technology' },
  { stageId: 'specs', viewId: 'benchmarks', icon: 'gauge', navKey: 'metrics' },
  { stageId: 'about', viewId: 'about', icon: 'compass', navKey: 'about' },
];

export interface SiteHudMetric {
  readonly label: string;
  readonly value: string;
  readonly emphasis?: boolean;
}

export interface SitePoseTelemetry {
  readonly id: StudioPoseId;
  readonly label: string;
  readonly bone: string;
  readonly drape: string;
  readonly summary: string;
}

export const STUDIO_POSE_TELEMETRY: Readonly<
  Record<StudioPoseId, { readonly bone: string; readonly drape: string }>
> = {
  stand: { bone: 'BONE_SPINE_02', drape: '0.942 N/m²' },
  walk: { bone: 'BONE_L_CLAVICLE_12', drape: '1.184 N/m²' },
  rain: { bone: 'BONE_R_WRIST_UMBRELLA', drape: '1.310 N/m²' },
};

export interface SiteIconFeature {
  readonly id: string;
  readonly icon: SiteIconKey;
  readonly label: string;
  readonly tag: string;
  readonly detail: string;
}

export interface SitePillarCopy {
  readonly code: string;
  readonly eyebrow: string;
  readonly title: string;
  readonly features: readonly SiteIconFeature[];
}

export interface SiteAppPreviewScreen {
  readonly id: AppPreviewScreenId;
  readonly icon: SiteIconKey;
  readonly tabLabel: string;
  readonly title: string;
  readonly caption: string;
  readonly metricTag: string;
  readonly imageAlt: string;
  readonly locationTag?: string;
  readonly brands?: readonly string[];
  readonly modeOptions?: readonly string[];
  readonly densityOptions?: readonly string[];
  readonly hudMetrics: readonly SiteHudMetric[];
}

export interface SiteBlueprintNode {
  readonly id: string;
  readonly icon: SiteIconKey;
  readonly label: string;
  readonly shortSub: string;
  readonly highlight?: boolean;
  readonly devSpec: string;
  readonly prodSpec: string;
}

export interface SiteBlueprintTier {
  readonly id: 'client' | 'edge' | 'gateway' | 'core' | 'shared' | 'data';
  readonly num: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly highlight?: boolean;
  readonly nodes: readonly SiteBlueprintNode[];
}

export interface SitePrivacyShield {
  readonly id: 'biometric' | 'oidc' | 'vault' | 'exif';
  readonly icon: SiteIconKey;
  readonly code: string;
  readonly shortLabel: string;
  readonly title: string;
  readonly statusTag: string;
  readonly devStatus: string;
  readonly prodTarget: string;
  readonly retention: string;
}

export interface SitePipelineNode {
  readonly id: 'weather' | 'streetview' | 'places' | 'vertex' | 'mediapipe' | 'calendar';
  readonly icon: SiteIconKey;
  readonly code: string;
  readonly apiName: string;
  readonly status: 'live' | 'todo';
  readonly statusLabel: string;
  readonly role: string;
  readonly theaterHeadline: string;
  readonly theaterTelemetry: string;
  readonly detail: string;
  readonly compliance: string;
  readonly sceneChips: readonly string[];
  readonly coordinates?: string;
  readonly nearbyCareSpots?: readonly { readonly label: string; readonly distance: string }[];
}

export interface SiteJourneyCut {
  readonly id: 'buy' | 'scan' | 'weather' | 'share' | 'care' | 'resale';
  readonly num: string;
  readonly icon: SiteIconKey;
  readonly shortTitle: string;
  readonly title: string;
  readonly status: JourneyCutStatus;
  readonly statusLabel: string;
  readonly shortStatusLabel: string;
  readonly imageSrc: string;
  readonly imageAlt: string;
  readonly speechBubble: string;
  readonly apiChips: readonly string[];
  readonly detail: string;
}

export interface SiteIrKpi {
  readonly id: string;
  readonly icon: SiteIconKey;
  readonly value: string;
  readonly label: string;
  readonly detail: string;
}

export interface SiteBenchmarkRow {
  readonly id: string;
  readonly icon: SiteIconKey;
  readonly shortLabel: string;
  readonly label: string;
  readonly valueText: string;
  readonly detail: string;
}

export interface SiteSpecsPillar3d {
  readonly index: number;
  readonly label: string;
  readonly value: string;
  readonly title: string;
  readonly detail: string;
  readonly normalizedHeight: number;
}

export interface SiteSpecCard {
  readonly id: string;
  readonly icon: SiteIconKey;
  readonly eyebrow: string;
  readonly metric: string;
  readonly title: string;
  readonly detail: string;
  readonly boundary: string;
}

export interface SiteMissionCommitment {
  readonly id: 'wear' | 'cpw' | 'resale';
  readonly icon: SiteIconKey;
  readonly num: string;
  readonly title: string;
  readonly tag: string;
  readonly detail: string;
}

export interface SiteLifecycleNode {
  readonly id: 'closet' | 'weather' | 'avatar' | 'calendar' | 'cpw';
  readonly icon: SiteIconKey;
  readonly num: string;
  readonly title: string;
  readonly subtitle: string;
  readonly detail: string;
}

export interface SiteLifecycleExit {
  readonly id: 'resale' | 'purchase';
  readonly icon: SiteIconKey;
  readonly title: string;
  readonly subtitle: string;
  readonly detail: string;
}

export interface SiteMilestone {
  readonly id: string;
  readonly icon: SiteIconKey;
  readonly phase: string;
  readonly status: 'done' | 'active';
  readonly title: string;
  readonly tag: string;
  readonly detail: string;
}

export interface SiteRevenuePillar {
  readonly id: string;
  readonly icon: SiteIconKey;
  readonly num: string;
  readonly title: string;
  readonly mechanism: string;
  readonly detail: string;
}

export interface SiteMoatItem {
  readonly id: string;
  readonly icon: SiteIconKey;
  readonly title: string;
  readonly tag: string;
  readonly detail: string;
}

export interface SitePainPoint {
  readonly id: string;
  readonly icon: SiteIconKey;
  readonly code: string;
  readonly metric: string;
  readonly title: string;
  readonly detail: string;
}

export interface SiteBusinessModelSummary {
  readonly eyebrow: string;
  readonly headline: string;
  readonly funnelTitle: string;
  readonly funnelSteps: readonly {
    readonly step: string;
    readonly label: string;
    readonly value: string;
  }[];
  readonly costTitle: string;
  readonly marginValue: string;
  readonly marginLabel: string;
  readonly costDefenses: readonly {
    readonly title: string;
    readonly metric: string;
    readonly detail: string;
  }[];
  readonly footnote: string;
}

export interface SiteCoreFeatureStep {
  readonly id: 'buy' | 'scan' | 'weather' | 'share' | 'care' | 'resale';
  readonly step: string;
  readonly icon: SiteIconKey;
  readonly shortTitle: string;
  readonly title: string;
  readonly status: JourneyCutStatus;
  readonly statusLabel: string;
  readonly painTag: string;
  readonly techTag: string;
  readonly detail: string;
  readonly pose: StudioPoseId;
  readonly turntableDeg: number;
}

export type PeerMonogramTone = 'pink' | 'violet' | 'gold' | 'blue' | 'red' | 'neutral';

export interface SitePeerAppItem {
  readonly id: string;
  readonly monogram: string;
  readonly tone: PeerMonogramTone;
  readonly name: string;
  readonly region: string;
  readonly shortLimit: string;
  readonly fullLimit: string;
  readonly detail: string;
  readonly alert?: boolean;
}

export interface SitePeerInsightItem {
  readonly id: string;
  readonly icon: SiteIconKey;
  readonly title: string;
  readonly citation: string;
  readonly summary: string;
}

export interface SiteCoreFeaturesCopy {
  readonly fitCareEyebrow: string;
  readonly fitCareTitle: string;
  readonly fitCareSummary: string;
  readonly steps: readonly SiteCoreFeatureStep[];
  readonly compareEyebrow: string;
  readonly compareTitle: string;
  readonly compareSummary: string;
  readonly kpis: readonly {
    readonly id: string;
    readonly icon: SiteIconKey;
    readonly value: string;
    readonly shortLabel: string;
    readonly label: string;
    readonly sub: string;
    readonly tone: 'danger' | 'gold';
  }[];
  readonly invtryRowTitle: string;
  readonly invtryBadges: readonly {
    readonly icon: SiteIconKey;
    readonly label: string;
  }[];
  readonly dopplBanner: string;
  readonly peers: readonly SitePeerAppItem[];
  readonly insights: readonly SitePeerInsightItem[];
  readonly sourceFootnote: string;
}

export interface SiteCopy {
  readonly nav: {
    readonly homeAria: string;
    readonly studio: string;
    readonly technology: string;
    readonly metrics: string;
    readonly about: string;
    readonly silkLuxury: string;
    readonly silkAurora: string;
    readonly switchToLight: string;
    readonly switchToDark: string;
    readonly switchLang: string;
    readonly opacityLabel: string;
  };
  readonly subtabs: {
    readonly studioPreview: string;
    readonly studioAtelier: string;
    readonly studioIntel: string;
    readonly archBlueprint: string;
    readonly archPrivacy: string;
    readonly archLiveDemo: string;
    readonly archMaps: string;
    readonly archMetrics: string;
    readonly archMetricsFull: string;
    readonly benchKpi: string;
    readonly benchMatrix: string;
    readonly benchFitting: string;
    readonly benchCare: string;
    readonly aboutJourney: string;
    readonly aboutMission: string;
    readonly aboutFounder: string;
    readonly aboutConnect: string;
  };
  readonly tapHint: string;
  readonly appPreview: {
    readonly code: string;
    readonly title: string;
    readonly badge: string;
    readonly screens: readonly SiteAppPreviewScreen[];
  };
  readonly hero: {
    readonly headline: string;
    readonly tryCta: string;
    readonly irCta: string;
    readonly irPublic: string;
    readonly irPrivate: string;
    readonly heroTech: string;
    readonly previewAlt: string;
    readonly kicker: string;
    readonly titleLead: string;
    readonly titleAccent: string;
    readonly logoHint: string;
    readonly titleTail: string;
    readonly subtitle: string;
    readonly marbleHint: string;
    readonly primaryCta: string;
    readonly secondaryCta: string;
    readonly proofTabVton: string;
    readonly proofTabExif: string;
    readonly proofBadgeVton: string;
    readonly proofBadgeExif: string;
    readonly proofInputLabel: string;
    readonly proofOutputLabel: string;
    readonly proofFooterCta: string;
    readonly proofMetrics: readonly {
      readonly value: string;
      readonly label: string;
    }[];
  };
  readonly capabilities: {
    readonly badge: string;
    readonly pillars: {
      readonly atelier: SitePillarCopy;
      readonly intelligence: SitePillarCopy;
    };
  };
  readonly coreFeatures: SiteCoreFeaturesCopy;
  readonly architecture: {
    readonly badge: string;
    readonly blueprintTitle: string;
    readonly modeDevLabel: string;
    readonly modeProdLabel: string;
    readonly devTag: string;
    readonly prodTag: string;
    readonly govLabel: string;
    readonly privacyStripLabel: string;
    readonly openPrivacyCta: string;
    readonly tiers: readonly SiteBlueprintTier[];
    readonly governance: readonly SiteBlueprintNode[];
    readonly privacyEyebrow: string;
    readonly privacyHeading: string;
    readonly privacyBadge: string;
    readonly privacyCurrentLabel: string;
    readonly privacyProdLabel: string;
    readonly privacyRetentionLabel: string;
    readonly privacyShields: readonly SitePrivacyShield[];
    readonly mapsEyebrow: string;
    readonly mapsHeading: string;
    readonly mapsBadge: string;
    readonly mapsComplianceFooter: string;
    readonly weatherMoods: {
      readonly sunny: string;
      readonly rain: string;
      readonly wind: string;
    };
    readonly mapsNodes: readonly SitePipelineNode[];
  };
  readonly interactive: {
    readonly stanceIdle: string;
    readonly stanceWalk: string;
    readonly stanceRain: string;
    readonly poseTelemetry: Readonly<Record<StudioPoseId, SitePoseTelemetry>>;
    readonly pccsNote: string;
    readonly beforeLabel: string;
    readonly afterLabel: string;
    readonly sliderHint: string;
    readonly ingestionBadge: string;
    readonly ingestionMeta: string;
    readonly cpwLabel: string;
    readonly cpwValue: string;
    readonly sampleBadge: string;
    readonly balanceLabel: string;
    readonly balanceValue: string;
    readonly dupTitle: string;
    readonly dupStatus: string;
    readonly ootdDate: string;
    readonly ootdTitle: string;
    readonly careDashboardMetrics: readonly SiteHudMetric[];
  };
  readonly stack: {
    readonly eyebrow: string;
    readonly heading: string;
    readonly note: string;
    readonly heroKpis: readonly SiteIrKpi[];
    readonly benchmarkTitle: string;
    readonly specs: readonly SiteBenchmarkRow[];
    readonly pillarLabels: readonly string[];
    readonly pillars3d: readonly SiteSpecsPillar3d[];
    readonly cards: readonly SiteSpecCard[];
  };
  readonly journey: {
    readonly badge: string;
    readonly autoPlayLabel: string;
    readonly pausePlayLabel: string;
    readonly prevLabel: string;
    readonly nextCutLabel: string;
    readonly nextStepLabel: string;
    readonly cuts: readonly SiteJourneyCut[];
  };
  readonly painPoints: {
    readonly eyebrow: string;
    readonly heading: string;
    readonly bottleneckTitle: string;
    readonly bottleneckDetail: string;
    readonly items: readonly SitePainPoint[];
  };
  readonly mission: {
    readonly eyebrow: string;
    readonly badge: string;
    readonly slogan: string;
    readonly headingLead: string;
    readonly headingAccent: string;
    readonly commitments: readonly SiteMissionCommitment[];
    readonly centerKicker: string;
    readonly centerTitle: string;
    readonly centerSub: string;
    readonly autoPlayLabel: string;
    readonly pausePlayLabel: string;
    readonly loopNodes: readonly SiteLifecycleNode[];
    readonly exits: readonly SiteLifecycleExit[];
    readonly nextLabel: string;
  };
  readonly vision: {
    readonly eyebrow: string;
    readonly heading: string;
    readonly irBadge: string;
    readonly quote: string;
    readonly roadmapTitle: string;
    readonly milestones: readonly SiteMilestone[];
    readonly moatsTitle: string;
    readonly moats: readonly SiteMoatItem[];
    readonly nextToBmLabel: string;
    readonly revenueTitle: string;
    readonly revenueNote: string;
    readonly revenuePillars: readonly SiteRevenuePillar[];
    readonly businessModel: SiteBusinessModelSummary;
    readonly faqTitle: string;
    readonly faqs: readonly {
      readonly id: string;
      readonly question: string;
      readonly answer: string;
    }[];
    readonly backToMissionLabel: string;
    readonly founderRole: string;
    readonly teamTitle: string;
    readonly founderBio: string;
    readonly founderStatus: string;
    readonly hiringTitle: string;
    readonly hiringRoles: readonly {
      readonly title: string;
      readonly focus: string;
    }[];
    readonly hqLabel: string;
    readonly hqValue: string;
    readonly domainLabel: string;
    readonly stackSummaryLabel: string;
    readonly stackSummaryValue: string;
    readonly directCta: string;
    readonly overviewCta: string;
    readonly irDeckCta: string;
  };
  readonly footer: {
    readonly rights: string;
    readonly newsletter: string;
    readonly newsletterShort: string;
    readonly privacy: string;
    readonly terms: string;
  };
  readonly newsletter: {
    readonly kicker: string;
    readonly title: string;
    readonly subtitle: string;
    readonly inlineTitle: string;
    readonly inlineSubtitle: string;
    readonly emailLabel: string;
    readonly emailPlaceholder: string;
    readonly consentLabel: string;
    readonly submitLabel: string;
    readonly submittingLabel: string;
    readonly closeLabel: string;
    readonly privacyNote: string;
    readonly invalidEmailError: string;
    readonly consentRequiredError: string;
    readonly rateLimitedError: string;
    readonly genericError: string;
    readonly successTitle: string;
    readonly successBody: string;
    readonly alreadyTitle: string;
    readonly alreadyBody: string;
    readonly offlineTitle: string;
    readonly offlineBody: string;
    readonly mailtoFallbackCta: string;
    readonly doneCta: string;
    readonly unsubscribeCta: string;
    readonly unsubscribedNotice: string;
    readonly unsubscribedDeviceOnlyNotice: string;
    readonly unsubscribeConfirmationSentNotice: string;
    readonly unsubscribeLinkRequiredNotice: string;
    readonly unsubscribeInvalidLinkNotice: string;
    readonly unsubscribeOldLinkNotice: string;
    readonly sendUnsubscribeLinkCta: string;
    readonly changeEmailCta: string;
    readonly verifyTitle: string;
    readonly verifySubtitle: string;
    readonly verifyCodeLabel: string;
    readonly verifyCodePlaceholder: string;
    readonly verifySubmitLabel: string;
    readonly verifyingLabel: string;
    readonly resendCta: string;
    readonly resendCooldownTemplate: string;
    readonly resentNotice: string;
    readonly invalidCodeError: string;
    readonly expiredCodeError: string;
    readonly attemptsExceededError: string;
    readonly deliveryNotConfiguredError: string;
    readonly verifyLinkHint: string;
  };
  readonly legal: {
    readonly closeLabel: string;
    readonly updatedAt: string;
    readonly privacyTitle: string;
    readonly privacySections: readonly { readonly heading: string; readonly body: string }[];
    readonly termsTitle: string;
    readonly termsSections: readonly { readonly heading: string; readonly body: string }[];
  };
  readonly inception: {
    readonly badgeAlt: string;
    readonly heroLabel: string;
    readonly cardEyebrow: string;
    readonly cardTitle: string;
    readonly cardBody: string;
    readonly legalAttribution: string;
  };
}

/** Owner-approved face-photo notice (2026-12-22). Must match /privacy/ and the AI consent gate. */
export const FACE_PHOTO_NOTICE: Readonly<Record<SiteLang, string>> = {
  en: 'Skin tone is analyzed only on your device. Photos, garment links and tags, outfit advice, closet chat, and item checks go to Google Gemini only if you agree.',
  ko: '피부톤은 기기 안에서만 분석해요. 사진, 상품 링크 · 태그, 코디 제안, 옷장 질문, 실물 확인은 동의하신 경우에만 Google Gemini로 보내요.',
};

export const SITE_COPY: Readonly<Record<SiteLang, SiteCopy>> = {
  en: {
    nav: {
      homeAria: 'Return to first page',
      studio: 'Studio',
      technology: 'Architecture',
      metrics: 'Features',
      about: 'About',
      silkLuxury: 'Luxury',
      silkAurora: 'Aurora',
      switchToLight: 'Light',
      switchToDark: 'Dark',
      switchLang: 'KO',
      opacityLabel: 'Glass',
    },
    subtabs: {
      studioPreview: 'App',
      studioAtelier: 'Fitting',
      studioIntel: 'Care',
      archBlueprint: 'Blueprint',
      archPrivacy: 'Privacy',
      archLiveDemo: 'Live Demo',
      archMaps: 'Google API × Three.js 3D',
      archMetrics: 'Metrics',
      archMetricsFull: '7-Layer Metrics & Tech Stack',
      benchKpi: 'Metrics',
      benchMatrix: 'Stack',
      benchFitting: 'Fit · Care',
      benchCare: 'vs. Peers',
      aboutJourney: 'Journey',
      aboutMission: 'Pain Points',
      aboutFounder: 'Business Model',
      aboutConnect: 'Team',
    },
    tapHint: 'Tap an item to inspect',
    appPreview: {
      code: 'iNVTRY',
      title: 'App Demo',
      badge: '4 Views',
      screens: [
        {
          id: 'outfits',
          icon: 'shirt',
          tabLabel: 'Fitting',
          title: 'Multi-Angle Fit',
          caption: 'Layer shirt, knit, blazer, and long coat for today’s weather.',
          metricTag: 'Multi-Angle',
          imageAlt: 'iNVTRY multi-angle fitting view',
          locationTag: 'Seoul · Myeongdong',
          hudMetrics: [
            { label: 'Angles', value: 'Front · Side · Back', emphasis: true },
            { label: 'City', value: 'Seoul · Myeongdong' },
          ],
        },
        {
          id: 'closet',
          icon: 'layoutGrid',
          tabLabel: 'Closet',
          title: 'Smart Closet',
          caption: 'Auto-sort every garment by category and track wear history and laundry care.',
          metricTag: '11 Slots',
          imageAlt: 'iNVTRY digital closet view',
          brands: ['HALVENNE', 'AUMERRE', 'TOVENHALL', 'CORVASSE'],
          hudMetrics: [
            { label: 'Pieces', value: '233 ITEMS', emphasis: true },
            { label: 'Labels', value: 'HALVENNE · AUMERRE' },
            { label: 'Categories', value: '11 Slots' },
          ],
        },
        {
          id: 'stats',
          icon: 'barChart',
          tabLabel: 'Stats',
          title: 'Wear Report',
          caption: 'Track cost per wear and spot clothes you haven’t worn in months.',
          metricTag: 'CPW',
          imageAlt: 'iNVTRY wear analytics view',
          hudMetrics: [
            { label: 'Avg / Wear (sample)', value: '₩83,000', emphasis: true },
            { label: 'Usage (sample)', value: '100% UTILIZATION', emphasis: true },
            { label: 'Total Wears', value: '3167' },
          ],
        },
        {
          id: 'profile',
          icon: 'scanFace',
          tabLabel: 'Profile',
          title: 'Body & Skin Tone',
          caption: FACE_PHOTO_NOTICE.en,
          metricTag: 'On-Device',
          imageAlt: 'iNVTRY skin-tone calibration view',
          modeOptions: ['Character Simulation', 'Real'],
          densityOptions: ['Minimal', 'Balanced', 'Layered'],
          hudMetrics: [
            { label: 'Skin Tone', value: 'On Your Device', emphasis: true },
            { label: 'Density', value: 'Minimal / Balanced / Layered' },
          ],
        },
      ],
    },
    hero: {
      headline: 'Put your wardrobe in your phone and try it on before you wear it',
      tryCta: 'Try without signing in',
      irCta: 'IR',
      irPublic: 'Public',
      irPrivate: 'Private',
      previewAlt: 'Outfit preview in the iNVTRY app',
      kicker: 'The CyberTrunk',
      titleLead: 'Welcome to your',
      titleAccent: 'iNVTRY',
      logoHint: 'Give the clothes a push',
      titleTail: '',
      subtitle: 'Buy, wear, care, pass on. Manage the full lifecycle of your clothes.',
      heroTech: 'Built with Gemini on Google Cloud',
      marbleHint: 'Roll the marble or select a stage below.',
      primaryCta: 'Launch Live Studio',
      secondaryCta: 'Contact Founder',
      proofTabVton: '2D VTON',
      proofTabExif: 'EXIF -96%',
      proofBadgeVton: 'MULTI-ANGLE 2D VTON · LIVE PREVIEW',
      proofBadgeExif: 'CLIENT WEBP · EXIF STRIPPED',
      proofInputLabel: 'Clean Cutout · 24 KB',
      proofOutputLabel: 'Live Multi-Angle Fitting',
      proofFooterCta: 'Open Demo',
      proofMetrics: [
        { value: '582→24 KB', label: '1 Sample WebP' },
        { value: 'On-Device', label: 'Skin Tone' },
        { value: 'Every PR', label: 'Auto Tests' },
      ],
    },
    capabilities: {
      badge: 'Working',
      pillars: {
        atelier: {
          code: 'Fitting',
          eyebrow: 'Try-On',
          title: 'Multi-Layer Fitting',
          features: [
            {
              id: 'slots',
              icon: 'layers',
              label: 'Multi-Layering',
              tag: '4+ Layers',
              detail: 'Stack shirt, knit, blazer, and long coat together in one try-on.',
            },
            {
              id: 'angles',
              icon: 'rotate3d',
              label: 'Multi-Angle View',
              tag: '360°',
              detail: 'Check front, side, and back silhouettes from every angle.',
            },
            {
              id: 'rig',
              icon: 'move3d',
              label: '3 Postures',
              tag: 'Motion',
              detail: 'Preview coat drape while standing, walking, or holding an umbrella.',
            },
            {
              id: 'pacer',
              icon: 'gauge',
              label: 'Smooth & Light',
              tag: 'Battery',
              detail: 'Runs smoothly on mobile and saves battery when paused.',
            },
          ],
        },
        intelligence: {
          code: 'Care',
          eyebrow: 'Care',
          title: 'Care & Value',
          features: [
            {
              id: 'cpw',
              icon: 'trendingDown',
              label: 'Cost / Wear',
              tag: 'CPW',
              detail: 'Real cost per wear & idle alerts.',
            },
            {
              id: 'resale',
              icon: 'badgeCheck',
              label: 'Resale Kit',
              tag: 'Working',
              detail: 'Purchase-proof and care-history fields leave out card and order numbers, contacts, addresses, barcodes, store names, and exact dates. Check any text and photos you write or edit before posting.',
            },
            {
              id: 'care',
              icon: 'droplets',
              label: 'Wash Guard',
              tag: 'Safe',
              detail: 'Fabric care & color-bleed alerts.',
            },
            {
              id: 'map',
              icon: 'mapPin',
              label: 'Care Map',
              tag: 'Nearby',
              detail: 'Nearby cleaners, tailors, leather care.',
            },
          ],
        },
      },
    },
    coreFeatures: {
      fitCareEyebrow: '6-Step Garment Care',
      fitCareTitle: 'Buy, Fit, Care & Resell in 6 Steps',
      fitCareSummary: 'One continuous loop linking live in-store & online duplicate checks, multi-angle layered fitting, laundry care, and resale.',
      steps: [
        {
          id: 'buy',
          step: '01',
          icon: 'shoppingBag',
          shortTitle: 'Live Dup Check',
          title: 'Live In-Store & Online Dup Check',
          status: 'live',
          statusLabel: 'Working',
          painTag: 'PP 01',
          techTag: 'CIELAB ΔE',
          detail: 'Compare in-store and online finds against your closet in real time to avoid buying near-duplicates.',
          pose: 'stand',
          turntableDeg: 0,
        },
        {
          id: 'scan',
          step: '02',
          icon: 'imageMinus',
          shortTitle: 'Cutout · Tag',
          title: 'On-Device Cutout · Care Tag OCR',
          status: 'hybrid',
          statusLabel: 'Beta',
          painTag: 'PP 05',
          techTag: '24 KB WebP',
          detail: 'Strip room backgrounds and GPS EXIF on-device so only clean garment cutouts are stored.',
          pose: 'stand',
          turntableDeg: 315,
        },
        {
          id: 'weather',
          step: '03',
          icon: 'cloudSun',
          shortTitle: 'Weather 4-Layer',
          title: 'Weather-Matched 4-Layer Fitting',
          status: 'live',
          statusLabel: 'Working',
          painTag: 'PP 02 · 04',
          techTag: '3D · 120 FPS goal',
          detail: 'Preview up to 4 real layers against live weather and venue context to cut morning stress and returns.',
          pose: 'walk',
          turntableDeg: 25,
        },
        {
          id: 'share',
          step: '04',
          icon: 'rotate3d',
          shortTitle: 'OOTD · Share',
          title: 'OOTD Calendar · Outfit Share',
          status: 'live',
          statusLabel: 'Working',
          painTag: 'PP 03',
          techTag: 'Multi-Angle VTON',
          detail: 'Log front, side and back views. Add a look to Google Calendar in one tap or export an .ics file.',
          pose: 'walk',
          turntableDeg: 135,
        },
        {
          id: 'care',
          step: '05',
          icon: 'droplets',
          shortTitle: 'Care · Cleaners',
          title: 'Fabric Care · Nearby Cleaners',
          status: 'live',
          statusLabel: 'Working',
          painTag: 'PP 06',
          techTag: 'Places API',
          detail: 'Nearby laundry map and links to outside laundry services, plus fabric care guides. In-app doorstep pickup requests (demo only) — Built · not open yet',
          pose: 'rain',
          turntableDeg: 20,
        },
        {
          id: 'resale',
          step: '06',
          icon: 'refreshCw',
          shortTitle: 'Resale Kit',
          title: 'Resale Kit & Donation Log',
          status: 'live',
          statusLabel: 'Working',
          painTag: 'PP 06',
          techTag: 'CPW · History',
          detail: 'Get idle alerts and prepare a listing. Find two donation sites and mark items as donated. In-app payments are planned.',
          pose: 'stand',
          turntableDeg: 340,
        },
      ],
      compareEyebrow: 'Try-on apps',
      compareTitle: 'Try-on apps compared by their public features',
      compareSummary: 'Based on 2026 public info: ABLY AI, Drap VTON, Acloset, Stylebot, Google Try-On, Google Doppl (closed), Alta · Whering, Indyx.',
      kpis: [
        {
          id: 'angles',
          icon: 'rotate3d',
          value: 'Front',
          shortLabel: 'Listed View',
          label: 'Public Feature View',
          sub: '2026 public info',
          tone: 'danger',
        },
        {
          id: 'wait',
          icon: 'layers',
          value: '~30s',
          shortLabel: '1-Item Wait',
          label: 'Per-Item Wait',
          sub: 'Drap VTON listed',
          tone: 'gold',
        },
        {
          id: 'doppl',
          icon: 'trendingDown',
          value: 'Closed',
          shortLabel: 'Doppl Closed',
          label: 'Google Doppl',
          sub: 'Ended Apr 30, ’26',
          tone: 'danger',
        },
      ],
      invtryRowTitle: 'iNVTRY Standard',
      invtryBadges: [
        { icon: 'rotate3d', label: 'Multi-Angle' },
        { icon: 'layers', label: '4-Layer' },
        { icon: 'shirt', label: 'Own Closet' },
        { icon: 'shieldCheck', label: 'Local Tone' },
      ],
      dopplBanner: 'Google Labs Doppl closed after 10 months (Apr 30, ’26); we build around an everyday closet rather than standalone try-on.',
      peers: [
        {
          id: 'ably',
          monogram: 'AB',
          tone: 'pink',
          name: 'ABLY AI',
          region: 'KR Commerce',
          shortLimit: '0° only · No closet',
          fullLimit: '0° Front Only · No Closet',
          detail: 'Locked to single-item store previews with no personal wardrobe sync or side/back silhouette checks.',
        },
        {
          id: 'drap',
          monogram: 'DV',
          tone: 'violet',
          name: 'Drap VTON',
          region: 'KR App',
          shortLimit: '~30s · Max 2',
          fullLimit: '~30s Wait · Max 2 Items',
          detail: 'Requires ~30 seconds per render and caps combinations at 2 garments without multi-angle inspection.',
        },
        {
          id: 'acloset',
          monogram: 'AC',
          tone: 'gold',
          name: 'Acloset',
          region: 'KR Closet',
          shortLimit: '2D flat · 100 cap',
          fullLimit: '2D Collage · 100-Item Cap',
          detail: 'Relies on flat 2D cutouts rather than 3D/multi-angle fit and gates closets above 100 items.',
        },
        {
          id: 'stylebot',
          monogram: 'SB',
          tone: 'blue',
          name: 'Stylebot',
          region: 'KR Lookbook',
          shortLimit: 'No self try-on',
          fullLimit: 'No Personal Try-On',
          detail: 'Offers curated lookbook recommendations without rendering garments on the user’s body.',
        },
        {
          id: 'google-vton',
          monogram: 'G',
          tone: 'blue',
          name: 'Google Try-On',
          region: 'Global',
          shortLimit: '0° 1-item · No layer',
          fullLimit: '0° Single Item · No Layering',
          detail: 'Evaluates one catalog SKU at a time from a front view without combining owned pieces.',
        },
        {
          id: 'doppl',
          monogram: 'Dp',
          tone: 'red',
          name: 'Google Doppl',
          region: 'Global Labs',
          shortLimit: 'Closed ’26.04',
          fullLimit: 'Shut Down Apr ’26 (10 mo)',
          detail: 'Launched Jun ’25 and shut down Apr 30 ’26; its closure did not state a cause, and iNVTRY bets on daily closet utility.',
          alert: true,
        },
        {
          id: 'alta',
          monogram: 'AW',
          tone: 'neutral',
          name: 'Alta · Whering',
          region: 'US / UK',
          shortLimit: '2D flat collage',
          fullLimit: '2D Flat Collage Only',
          detail: 'Organizes digital closets via flat sticker boards with no multi-angle drape or body-fit verification.',
        },
        {
          id: 'indyx',
          monogram: 'IN',
          tone: 'neutral',
          name: 'Indyx',
          region: 'US Closet',
          shortLimit: 'Stylist $60+',
          fullLimit: 'Paid Human Stylist $60+',
          detail: 'Depends on paid human styling sessions ($60+) instead of instant automated 3D/AI layering.',
        },
      ],
      insights: [
        {
          id: 'chen24',
          icon: 'compass',
          title: 'Front-Only Limit',
          citation: 'Chen ’24 (69 studies)',
          summary: 'Multi-angle visual checks drive purchase intent far more than single front snapshots.',
        },
        {
          id: 'cvpr25',
          icon: 'layers',
          title: '2D Layer Distortion',
          citation: 'He et al., CVPR ’25',
          summary: 'Flat 2D VTON breaks hemline, drape, and multi-layer alignment when rotated.',
        },
        {
          id: 'frontiers26',
          icon: 'trendingDown',
          title: 'Standalone Churn',
          citation: 'Frontiers in AI ’26 · Doppl',
          summary: 'Without an everyday closet loop, generative try-on remains a short-lived novelty.',
        },
      ],
      sourceFootnote: 'Based on 2026 public info: ABLY AI, Drap VTON, Acloset, Stylebot, Google Try-On, Google Doppl (closed), Alta · Whering, Indyx · Sources: Chen (2024) · He et al. (CVPR 2025) · Frontiers in AI (2026) · Doppl Sunset (’26.04)',
    },
    architecture: {
      badge: '7-Tier',
      blueprintTitle: '7-Tier System',
      modeDevLabel: 'MVP',
      modeProdLabel: 'Prod GPU',
      devTag: 'MVP',
      prodTag: 'PROD',
      govLabel: 'Governance',
      privacyStripLabel: 'Privacy',
      openPrivacyCta: 'Details',
      tiers: [
        {
          id: 'client',
          num: '01',
          label: 'Client',
          shortLabel: '01 Client',
          nodes: [
            {
              id: 'invtry-web',
              icon: 'globe',
              label: 'Web PWA',
              shortSub: 'React 19',
              highlight: true,
              devSpec: 'React 19 · TS 7 · Vite 8 · Local WASM.',
              prodSpec: 'Offline PWA · IndexedDB · Local skin tone.',
            },
            {
              id: 'invtry-native',
              icon: 'smartphone',
              label: 'Mobile',
              shortSub: 'iOS · AOS',
              highlight: true,
              devSpec: 'Capacitor 8 · Android in testing · iOS being prepared.',
              prodSpec: 'Keychain / Keystore native release planned.',
            },
            {
              id: 'ops-console',
              icon: 'layoutGrid',
              label: 'Ops',
              shortSub: 'QC',
              devSpec: 'Seed asset QC · read-only demo sandbox.',
              prodSpec: 'VTON quality telemetry · catalog curation.',
            },
          ],
        },
        {
          id: 'edge',
          num: '02',
          label: 'Edge',
          shortLabel: '02 Edge',
          nodes: [
            {
              id: 'cdn',
              icon: 'cloud',
              label: 'CDN',
              shortSub: 'Cloudflare',
              devSpec: 'Cloudflare Workers static edge.',
              prodSpec: 'Multi-region CDN for Three.js 3D & shell.',
            },
            {
              id: 'lb-waf',
              icon: 'network',
              label: 'LB · WAF',
              shortSub: 'TLS 1.3',
              devSpec: 'HTTPS · HSTS · CSP · Rate limit.',
              prodSpec: 'Cloud LB + Cloud Armor WAF.',
            },
          ],
        },
        {
          id: 'gateway',
          num: '03',
          label: 'Gateway',
          shortLabel: '03 Gateway',
          highlight: true,
          nodes: [
            {
              id: 'invtry-gw',
              icon: 'keyRound',
              label: 'API Gateway',
              shortSub: 'OIDC',
              highlight: true,
              devSpec: 'Express 5 · Gzip JSON · Stateless OIDC · CORS guard.',
              prodSpec: 'Cloud Run · Short JWT + strict schema guard.',
            },
          ],
        },
        {
          id: 'core',
          num: '04',
          label: 'Core',
          shortLabel: '04 Core',
          highlight: true,
          nodes: [
            {
              id: 'core-vton',
              icon: 'cpu',
              label: 'Three.js · VTON',
              shortSub: '3D Fit',
              highlight: true,
              devSpec: 'Three.js 21-bone + multi-angle VTON (Google API terms apply).',
              prodSpec: 'Multi-angle VTON orchestrator (Google API terms) + PBR 3D viewport.',
            },
            {
              id: 'core-closet',
              icon: 'shirt',
              label: 'Closet',
              shortSub: '11-Slot',
              highlight: true,
              devSpec: '11-slot closet · CIELAB duplicate check · CPW.',
              prodSpec: 'Wardrobe analytics + seasonal capsule engine.',
            },
            {
              id: 'core-weather',
              icon: 'cloudSun',
              label: 'Geo Proxy',
              shortSub: 'Maps',
              highlight: true,
              devSpec: 'Weather API v1 · Places API (New) · Street View proxy.',
              prodSpec: 'Regional geo-proxy + OOTD calendar export.',
            },
            {
              id: 'core-resale',
              icon: 'badgeCheck',
              label: 'Resale',
              shortSub: 'Verified',
              highlight: true,
              devSpec: 'Idle detector + 1-tap photo/spec export.',
              prodSpec: 'Authentic receipt-backed resale partner API.',
            },
          ],
        },
        {
          id: 'shared',
          num: '05',
          label: 'Shared',
          shortLabel: '05 Shared',
          nodes: [
            {
              id: 'shared-log',
              icon: 'fileSearch',
              label: 'Logging',
              shortSub: 'Runtime',
              devSpec: 'Structured request logs & safe JSON error envelope.',
              prodSpec: 'Cloud Logging + OpenTelemetry tracing.',
            },
            {
              id: 'shared-oss',
              icon: 'hardDrive',
              label: 'Storage',
              shortSub: '3-Zone',
              devSpec: 'Isolated media paths · magic-byte · 4MB cap.',
              prodSpec: 'GCS 3-Zone · 15m Signed URL · VTON cleanup.',
            },
            {
              id: 'shared-mq',
              icon: 'workflow',
              label: 'Queue',
              shortSub: 'Async',
              devSpec: 'Streaming multi-angle VTON & idempotent retries.',
              prodSpec: 'Cloud Pub/Sub GPU jobs & dead-letter queue.',
            },
          ],
        },
        {
          id: 'data',
          num: '06',
          label: 'Data · HW',
          shortLabel: '06 Data',
          nodes: [
            {
              id: 'data-sql',
              icon: 'database',
              label: 'DB',
              shortSub: 'SQL',
              devSpec: 'Cloud SQL PostgreSQL + parameterized queries.',
              prodSpec: 'Cloud SQL PostgreSQL HA + connection pooling.',
            },
            {
              id: 'data-redis',
              icon: 'zap',
              label: 'Cache',
              shortSub: 'Redis',
              devSpec: '20–30m TTL spatial weather & styling cache.',
              prodSpec: 'Memorystore Redis HA sub-ms cache.',
            },
            {
              id: 'data-gpu',
              icon: 'server',
              label: 'GPU',
              shortSub: 'L4/A100',
              devSpec: 'Google AI API paid inference + SwiftShader fallback.',
              prodSpec: 'Cloud Run GPU HA + NVIDIA L4 / A100 workers.',
            },
            {
              id: 'data-vault',
              icon: 'lock',
              label: 'Vault',
              shortSub: 'AES-256',
              devSpec: 'Server-only env secrets with zero client key leak.',
              prodSpec: 'Cloud KMS CMEK + VPC Service Controls.',
            },
          ],
        },
      ],
      governance: [
        {
          id: 'gov-audit',
          icon: 'activity',
          label: 'Audit',
          shortSub: 'Trace',
          devSpec: 'PII-masked audit logs + verify:secrets · console gate.',
          prodSpec: 'Tamper-evident WORM audit + SIEM anomaly alerts.',
        },
        {
          id: 'gov-rbac',
          icon: 'userCheck',
          label: 'RBAC',
          shortSub: 'Tenant',
          devSpec: 'Menu/button RBAC matrix + resolveAuthorizedClosets IDOR guard.',
          prodSpec: 'Least-privilege IAM policy engine + continuous pentest.',
        },
        {
          id: 'gov-cicd',
          icon: 'gitBranch',
          label: 'CI / CD',
          shortSub: 'Gate',
          devSpec: 'oxlint · TS strict · Vite verify + automated tests.',
          prodSpec: 'EXIF / SBOM CI gate + progressive canary rollout.',
        },
      ],
      privacyEyebrow: 'Privacy',
      privacyHeading: '4-Line Defense',
      privacyBadge: 'Local Tone',
      privacyCurrentLabel: 'MVP',
      privacyProdLabel: 'Prod',
      privacyRetentionLabel: 'Retention',
      privacyShields: [
        {
          id: 'biometric',
          icon: 'scanFace',
          code: '01',
          shortLabel: 'Local Skin Tone',
          title: 'Local Skin-Tone Analysis',
          statusTag: 'Working',
          devStatus: 'Local MediaPipe WASM. AI-feature photos and data go out only with consent.',
          prodTarget: 'Skin tone stays local on every platform.',
          retention: 'Analysis frames not kept · Local wipe on delete.',
        },
        {
          id: 'oidc',
          icon: 'keyRound',
          code: '02',
          shortLabel: 'Zero OAuth',
          title: 'Stateless OIDC',
          statusTag: 'Working',
          devStatus: 'Google sign-in works. Apple sign-in is in preparation. 0 IdP tokens stored.',
          prodTarget: 'Short JWT + rotating Keychain refresh.',
          retention: '0 IdP tokens · Sessions purged 12h.',
        },
        {
          id: 'vault',
          icon: 'shieldCheck',
          code: '03',
          shortLabel: '3-Zone',
          title: 'Tenant Isolation',
          statusTag: 'Working',
          devStatus: 'resolveAuthorizedClosets guard, magic-byte check, CSP.',
          prodTarget: 'GCS 3-Zone · 15m Signed URL · CMEK.',
          retention: 'Try-on results made from December 25, 2026 are cleaned up regularly once they are 24 hours old.',
        },
        {
          id: 'exif',
          icon: 'trash',
          code: '04',
          shortLabel: 'EXIF Wipe',
          title: 'EXIF & Account Erase',
          statusTag: 'Working',
          devStatus: 'Strips GPS/EXIF · DELETE /api/auth/account (exceptions in /privacy/).',
          prodTarget: 'VPC Service Controls + CI PII gate.',
          retention: 'Try-on results made from December 25, 2026 are cleaned up regularly once they are 24 hours old · Onboarding not stored · Exceptions in /privacy/.',
        },
      ],
      mapsEyebrow: 'APIs',
      mapsHeading: 'Google API × Three.js 3D',
      mapsBadge: '5 Working + Calendar Link',
      mapsComplianceFooter: 'Server keys · 0 media cached',
      weatherMoods: {
        sunny: 'Clear',
        rain: 'Rain',
        wind: 'Wind',
      },
      mapsNodes: [
        {
          id: 'weather',
          icon: 'umbrella',
          code: '01',
          apiName: 'Weather API v1',
          status: 'live',
          statusLabel: 'Working',
          role: 'Three.js 3D',
          theaterHeadline: 'Live Weather × Three.js 3D',
          theaterTelemetry: 'Rain · Umbrella',
          detail: 'Drives raindrop physics & daily layers.',
          compliance: 'TTL Cache',
          sceneChips: ['Clear', 'Rain', 'Wind'],
        },
        {
          id: 'streetview',
          icon: 'compass',
          code: '02',
          apiName: 'Street View',
          status: 'live',
          statusLabel: 'Working',
          role: 'Backdrop',
          theaterHeadline: 'Real Street Backdrop',
          theaterTelemetry: 'Free Check · 0 Cached',
          detail: 'Free metadata check · real street fit.',
          compliance: '0 Cached',
          coordinates: '37.54°N · 127.00°E',
          sceneChips: ['City Preview'],
        },
        {
          id: 'places',
          icon: 'mapPin',
          code: '03',
          apiName: 'Places API (New)',
          status: 'live',
          statusLabel: 'Working',
          role: 'Care Map',
          theaterHeadline: 'Nearby Care Map',
          theaterTelemetry: 'Minimal FieldMask',
          detail: 'Nearby cleaners, tailors, leather care.',
          compliance: 'FieldMask',
          sceneChips: ['Cleaners'],
          nearbyCareSpots: [
            { label: 'Dry Clean', distance: '180m' },
            { label: 'Tailor', distance: '320m' },
            { label: 'Leather', distance: '490m' },
          ],
        },
        {
          id: 'vertex',
          icon: 'sparkles',
          code: '04',
          apiName: 'Google AI API',
          status: 'live',
          statusLabel: 'Working',
          role: 'VTON',
          theaterHeadline: 'Consented VTON',
          theaterTelemetry: 'Google API Terms',
          detail: 'EXIF-free tagging & multi-angle 2K VTON.',
          compliance: 'API Terms',
          sceneChips: ['Multi-Angle VTON'],
        },
        {
          id: 'mediapipe',
          icon: 'scanFace',
          code: '05',
          apiName: 'MediaPipe',
          status: 'live',
          statusLabel: 'Working',
          role: 'Skin Tone',
          theaterHeadline: 'Local Skin Tone',
          theaterTelemetry: 'WASM · On-Device',
          detail: 'Analyzes skin tone on the device.',
          compliance: 'On-Device',
          sceneChips: ['WASM'],
        },
        {
          id: 'calendar',
          icon: 'calendar',
          code: '06',
          apiName: 'Google Calendar',
          status: 'live',
          statusLabel: 'Working',
          role: 'OOTD',
          theaterHeadline: 'Outfit Calendar',
          theaterTelemetry: 'One-tap add',
          detail: 'Add looks to Google Calendar in one tap or export an .ics file. SNS item tags are planned.',
          compliance: 'Link · .ics',
          sceneChips: ['Calendar'],
        },
      ],
    },
    interactive: {
      stanceIdle: 'Stand',
      stanceWalk: 'Walk',
      stanceRain: 'Rain',
      poseTelemetry: {
        stand: {
          id: 'stand',
          label: 'Stand',
          bone: STUDIO_POSE_TELEMETRY.stand.bone,
          drape: STUDIO_POSE_TELEMETRY.stand.drape,
          summary: 'Clean silhouette & coat length.',
        },
        walk: {
          id: 'walk',
          label: 'Walk',
          bone: STUDIO_POSE_TELEMETRY.walk.bone,
          drape: STUDIO_POSE_TELEMETRY.walk.drape,
          summary: 'Natural stride & hem flow.',
        },
        rain: {
          id: 'rain',
          label: 'Rain',
          bone: STUDIO_POSE_TELEMETRY.rain.bone,
          drape: STUDIO_POSE_TELEMETRY.rain.drape,
          summary: 'Umbrella grip & shoulder drape.',
        },
      },
      pccsNote: 'PCCS 12-Tone · MST-04',
      beforeLabel: 'Original',
      afterLabel: 'WebP',
      sliderHint: 'Compare original and WebP cutout',
      ingestionBadge: 'EXIF Stripped',
      ingestionMeta: '582 KB → 24 KB WebP (-96% · 1 sample photo)',
      cpwLabel: 'Cost / Wear',
      cpwValue: '₩14,200',
      sampleBadge: 'Sample screen',
      balanceLabel: 'Utilization',
      balanceValue: '98.4%',
      dupTitle: 'Care Map',
      dupStatus: 'Nearby',
      ootdDate: '1-Tap',
      ootdTitle: 'Resale',
      careDashboardMetrics: [
        { label: 'Cost / Wear', value: '₩14,200', emphasis: true },
        { label: 'Utilization', value: '98.4%', emphasis: true },
      ],
    },
    stack: {
      eyebrow: 'Specs',
      heading: 'Engineering Specs',
      note: 'Architecture-mapped',
      heroKpis: [
        {
          id: 'webp',
          icon: 'imageMinus',
          value: '582→24 KB',
          label: '1 Sample WebP',
          detail: 'One sample garment photo compressed locally from 582 KB to 24 KB WebP (-96%).',
        },
        {
          id: 'rig3d',
          icon: 'box',
          value: '21-Bone',
          label: 'Three.js 3D Rig',
          detail: '21 bones, 28 body morphs, SpringBone cloth & multi-angle rig.',
        },
        {
          id: 'tests',
          icon: 'checkCircle',
          value: 'Every PR',
          label: 'Auto Tests',
          detail: 'Unit, API, RBAC & mobile WebGL E2E tests run on every change.',
        },
        {
          id: 'apis',
          icon: 'cloud',
          value: '4 APIs',
          label: 'Google Cloud',
          detail: 'Google AI API, Weather API v1, Places API (New), Street View.',
        },
      ],
      benchmarkTitle: 'Runtime Specs',
      specs: [
        {
          id: 'webp',
          icon: 'imageMinus',
          shortLabel: 'WEBP -96%',
          label: 'Image Pipeline',
          valueText: '582→24 KB',
          detail: 'One sample photo resized to alpha WebP with EXIF stripped (582 KB → 24 KB, -96%).',
        },
        {
          id: 'edge',
          icon: 'zap',
          shortLabel: 'HTTP/3 EDGE',
          label: 'Edge Delivery',
          valueText: 'Brotli · WebP',
          detail: 'Vite 8 chunk splitting with immutable edge cache headers.',
        },
        {
          id: 'rig3d',
          icon: 'box',
          shortLabel: '21-BONE 3D',
          label: 'Three.js 3D Rig',
          valueText: '21-Bone · Multi-Angle',
          detail: '21 bones, 28 morphs, SpringBone cloth, 11 slots & multi-angle rotation.',
        },
        {
          id: 'qa',
          icon: 'checkCircle',
          shortLabel: 'AUTO TESTS',
          label: 'QA Gate',
          valueText: 'Every PR',
          detail: 'oxlint, strict TS 7, RBAC API & mobile WebGL Playwright E2E.',
        },
      ],
      pillarLabels: [...SPECS_3D_PILLAR_LABELS],
      pillars3d: [
        {
          index: 0,
          label: 'WEBP -96%',
          value: '582→24 KB',
          title: '01 Client · Image Compression',
          detail: 'One sample photo compressed locally from 582 KB JPEG to 24 KB alpha WebP (-96%).',
          normalizedHeight: 0.96,
        },
        {
          index: 1,
          label: 'HTTP/3 EDGE',
          value: 'HTTP/3 · Brotli',
          title: '02 Edge · Static Delivery',
          detail: 'Vite 8 ESM code splitting, immutable asset hashing & Cloudflare Workers POPs.',
          normalizedHeight: 0.78,
        },
        {
          index: 2,
          label: 'GZIP API',
          value: 'Express 5 · Gzip',
          title: '03 Gateway · API Runtime',
          detail: 'JSON Gzip compression middleware, strict payload schema guards & rate limits.',
          normalizedHeight: 0.72,
        },
        {
          index: 3,
          label: '21-BONE 3D',
          value: '21-Bone · 28 Morph',
          title: '04 Core · Three.js 3D Rig',
          detail: 'Three.js 0.187 WebGL2 skeletal motion, SpringBone physics & multi-angle VTON.',
          normalizedHeight: 0.88,
        },
        {
          index: 4,
          label: 'LOCAL-FIRST',
          value: 'IndexedDB + SQL',
          title: '05/06 Data · Offline-First Sync',
          detail: 'IndexedDB optimistic local queue, Cloud SQL PostgreSQL & 20m TTL weather cache.',
          normalizedHeight: 0.82,
        },
        {
          index: 5,
          label: 'AUTO TESTS',
          value: 'Every PR',
          title: '07 Governance · Automated QA',
          detail: 'oxlint, TS 7 strict & unit, API, RBAC & E2E tests on every change.',
          normalizedHeight: 0.92,
        },
      ],
      cards: [
        {
          id: 'runtime',
          icon: 'globe',
          eyebrow: '01 Client',
          metric: 'React 19 · TS 7',
          title: 'Web SPA & Bundler',
          detail: 'React 19, TypeScript 7 strict, Vite 8 ESM code splitting & post-paint priority.',
          boundary: 'Client',
        },
        {
          id: 'mobile',
          icon: 'smartphone',
          eyebrow: '01/02 Hybrid',
          metric: 'Capacitor 8',
          title: 'iOS · Android · Edge',
          detail: 'Single web codebase wrapped for iOS & Android with haptics, camera & HTTP/3.',
          boundary: 'Hybrid',
        },
        {
          id: 'backend',
          icon: 'server',
          eyebrow: '03/06 Server',
          metric: 'Express 5 · SQL',
          title: 'Gzip API & Storage',
          detail: 'Express 5 Gzip JSON API, Cloud SQL PostgreSQL & IndexedDB sync.',
          boundary: 'API/DB',
        },
        {
          id: 'three',
          icon: 'box',
          eyebrow: '04 Core 3D',
          metric: 'Three.js 0.187',
          title: 'WebGL2 Motion Engine',
          detail: '21-bone rig, SpringBone cloth, 28 body morphs & SwiftShader recovery fallback.',
          boundary: 'WebGL2',
        },
        {
          id: 'ai',
          icon: 'sparkles',
          eyebrow: '04/06 Compute',
          metric: 'Enterprise AI',
          title: 'Multi-Angle VTON Pipeline',
          detail: 'Paid-tier 2K layered synthesis, angle QC & 11-slot garment metadata tagging.',
          boundary: 'API Terms',
        },
        {
          id: 'maps',
          icon: 'mapPin',
          eyebrow: '04 Geo APIs',
          metric: 'Google Maps',
          title: 'Weather · Places · Street',
          detail: 'Weather API v1, Places API (New) FieldMask & proxied zero-cache Street View.',
          boundary: 'Proxy',
        },
      ],
    },
    journey: {
      badge: '6-Cut AI Cycle',
      autoPlayLabel: 'Auto',
      pausePlayLabel: 'Pause',
      prevLabel: 'Previous',
      nextCutLabel: 'Next',
      nextStepLabel: 'Pain Points',
      cuts: [
        {
          id: 'buy',
          num: '01',
          icon: 'shoppingBag',
          shortTitle: 'Buy Check',
          title: 'Duplicate Check',
          status: 'live',
          statusLabel: 'Working',
          shortStatusLabel: 'Working',
          imageSrc: '/assets/journey/clay-cut-01-v1.webp',
          imageAlt: 'Comparing a store coat with owned closet duplicates',
          speechBubble: '“2 similar coats already owned.”',
          apiChips: ['Closet'],
          detail: 'Spot owned duplicates before you buy.',
        },
        {
          id: 'scan',
          num: '02',
          icon: 'camera',
          shortTitle: 'Auto Sort',
          title: 'Snap & Tag Scan',
          status: 'hybrid',
          statusLabel: 'Beta',
          shortStatusLabel: 'Beta',
          imageSrc: '/assets/journey/clay-cut-02-v1.webp',
          imageAlt: 'Scanning a garment tag for studio photo and care icons',
          speechBubble: '“Snap to sort, scan model code.”',
          apiChips: ['Auto Sort'],
          detail: 'Photos are sorted by type. Reading the care tag and model code is in beta.',
        },
        {
          id: 'weather',
          num: '03',
          icon: 'umbrella',
          shortTitle: 'Weather Fit',
          title: 'Local Weather & Street',
          status: 'live',
          statusLabel: 'Working',
          shortStatusLabel: 'Working',
          imageSrc: '/assets/journey/clay-cut-03-v1.webp',
          imageAlt: 'Rainy-day trench coat preview on a real street',
          speechBubble: '“Rain ahead — preview my coat.”',
          apiChips: ['Weather'],
          detail: 'Multi-angle layered fit on your real street.',
        },
        {
          id: 'share',
          num: '04',
          icon: 'share2',
          shortTitle: 'Calendar',
          title: 'In-App Outfit Calendar',
          status: 'live',
          statusLabel: 'Working',
          shortStatusLabel: 'Working',
          imageSrc: '/assets/journey/clay-cut-04-v1.webp',
          imageAlt: 'Saving an outfit to a calendar lookbook',
          speechBubble: '“Log today’s look in one tap.”',
          apiChips: ['Calendar'],
          detail: 'Log looks in the app, add to Google Calendar in one tap or export .ics. SNS item tags are planned.',
        },
        {
          id: 'care',
          num: '05',
          icon: 'truck',
          shortTitle: 'Care',
          title: 'Fabric Care & Nearby Cleaners',
          status: 'live',
          statusLabel: 'Working',
          shortStatusLabel: 'Working',
          imageSrc: '/assets/journey/clay-cut-05-v1.webp',
          imageAlt: 'Checking care symbols before laundry',
          speechBubble: '“Check care, find a cleaner nearby.”',
          apiChips: ['Care'],
          detail: 'Nearby laundry map and links to outside laundry services, plus fabric care guides. In-app doorstep pickup requests (demo only) — Built · not open yet',
        },
        {
          id: 'resale',
          num: '06',
          icon: 'badgeCheck',
          shortTitle: 'Resale Kit',
          title: 'Resale Kit & Donation Log',
          status: 'live',
          statusLabel: 'Working',
          shortStatusLabel: 'Working',
          imageSrc: '/assets/journey/clay-cut-06-v1.webp',
          imageAlt: 'Verified authentic secondhand jacket exchange',
          speechBubble: '“My listing is ready.”',
          apiChips: ['Resale'],
          detail: 'Purchase-proof and care-history fields leave out card and order numbers, contacts, addresses, barcodes, store names, and exact dates. Check any text and photos you write or edit before posting. In-app selling is planned.',
        },
      ],
    },
    painPoints: {
      eyebrow: '6 Disconnected Apps',
      heading: '6 Everyday Friction Points in Getting Dressed',
      bottleneckTitle: 'Why none stick: 6 separate apps',
      bottleneckDetail:
        'Closet, try-on, weather, laundry, and resale live in different apps, so nothing carries over. One privacy-first app connects the full routine.',
      items: [
        {
          id: 'pain-dup',
          icon: 'shoppingBag',
          code: 'PAIN 01',
          metric: '22–25% 12-mo idle (JCE ’25, Flanders n=156 · NL)',
          title: 'Memory-Driven Duplicate Buying',
          detail: 'Audits found 22–25% of clothes untouched for a year (Vermeyen et al., 2025); without seeing owned items, shoppers risk buying duplicates.',
        },
        {
          id: 'pain-return',
          icon: 'box',
          code: 'PAIN 02',
          metric: '$849.9B US Retail (NRF 2025)',
          title: 'Online Returns From Unverified Fit',
          detail: 'Total US retail returns reached $849.9B (NRF 2025); you can’t check how a new piece pairs with clothes you already own.',
        },
        {
          id: 'pain-layer',
          icon: 'layers',
          code: 'PAIN 03',
          metric: '1-Piece Front',
          title: 'No Layered or Multi-Angle Fitting',
          detail: 'Most AI try-on tools stop at a single front-facing garment and can’t show layered outfits.',
        },
        {
          id: 'pain-tpo',
          icon: 'cloudRain',
          code: 'PAIN 04',
          metric: '4 Separate Apps',
          title: 'Styling Split From Weather & TPO',
          detail: 'Checking weather, maps, and closet apps separately adds friction every morning.',
        },
        {
          id: 'pain-privacy',
          icon: 'lock',
          code: 'PAIN 05',
          metric: 'Raw Upload Risk',
          title: 'Face, GPS & Home Privacy Anxiety',
          detail: 'Uploading selfies and GPS-tagged home photos raises real privacy and AI-training concerns.',
        },
        {
          id: 'pain-resale',
          icon: 'refreshCw',
          code: 'PAIN 06',
          metric: 'Frozen Assets',
          title: 'Laundry Neglect & Resale Friction',
          detail: 'Re-shooting, measuring, and answering buyer questions keeps unworn clothes stuck in the closet.',
        },
      ],
    },
    mission: {
      eyebrow: 'Mission',
      badge: 'Inventory',
      slogan: 'Wear more, cash in or donate the rest.',
      headingLead: 'Wear more, ',
      headingAccent: 'cash in or donate the rest.',
      commitments: [
        { id: 'wear', icon: 'shirt', num: '01', title: 'Wear First', tag: 'STYLE', detail: 'Style owned clothes first.' },
        { id: 'cpw', icon: 'barChart', num: '02', title: 'Know Value', tag: 'CPW', detail: 'Track cost per wear.' },
        { id: 'resale', icon: 'badgeCheck', num: '03', title: 'Resale Kit', tag: 'Working', detail: 'Proof fields omit payment and contact info · Check text you write.' },
      ],
      centerKicker: 'iNVTRY LOOP',
      centerTitle: 'Wardrobe Flow',
      centerSub: 'Inventory Care',
      autoPlayLabel: 'Auto',
      pausePlayLabel: 'Pause',
      loopNodes: [
        { id: 'closet', icon: 'shirt', num: '01', title: 'Closet', subtitle: 'Sort', detail: 'Auto-sorted studio photos.' },
        { id: 'weather', icon: 'cloudSun', num: '02', title: 'Weather', subtitle: 'City', detail: 'Live local street & weather.' },
        { id: 'avatar', icon: 'personStanding', num: '03', title: 'Layered Fit', subtitle: '4+ Layers', detail: '4+ layers from front, side, and back.' },
        { id: 'calendar', icon: 'calendar', num: '04', title: 'Calendar', subtitle: 'Log', detail: 'Daily outfit wear logs.' },
        { id: 'cpw', icon: 'coins', num: '05', title: 'Value', subtitle: 'CPW', detail: 'Cost per wear & idle alerts.' },
      ],
      exits: [
        { id: 'resale', icon: 'badgeCheck', title: 'Resale Kit', subtitle: 'Working', detail: 'Two donation sites and a donation log.' },
        { id: 'purchase', icon: 'shoppingBag', title: 'Gap Shopping', subtitle: 'No dupes', detail: 'Buy only missing layers.' },
      ],
      nextLabel: 'Business Model',
    },
    vision: {
      eyebrow: 'Business Model',
      heading: '4 Revenue Streams',
      irBadge: 'Seoul',
      quote: '',
      roadmapTitle: 'Roadmap',
      milestones: [
        { id: 'stage-1', icon: 'checkCircle', phase: 'Phase 01', status: 'done', title: 'Layered Fit & Local Tone', tag: 'Working', detail: 'Multi-angle layers, auto-sort, on-device skin tone.' },
        { id: 'stage-2', icon: 'shieldCheck', phase: 'Phase 02', status: 'done', title: 'Calendar · Care · Backup · Wipe', tag: 'Working', detail: 'Outfit calendar, travel pack, fabric care, nearby laundry map and links to outside laundry services, data backup, account deletion (exceptions in /privacy/).' },
        { id: 'stage-3', icon: 'rocket', phase: 'Phase 03', status: 'active', title: 'Doorstep Pickup · Brand VTON API', tag: 'Built · not open yet', detail: 'Pickup requests are demo-only. The partner API is sandbox-only and off by default.' },
      ],
      moatsTitle: 'Strengths',
      moats: [
        { id: 'mvp', icon: 'smartphone', title: 'Cross-Platform', tag: 'Working', detail: 'The web app works now for testers, Android is in testing, and iOS is being prepared.' },
        { id: 'layer360', icon: 'layers', title: 'Multi-Layer', tag: '4+', detail: 'Deep coat layering.' },
        { id: 'provenance', icon: 'badgeCheck', title: 'Resale Kit', tag: 'Working', detail: 'Proof fields omit payment and contact info · Check text you write.' },
        { id: 'privacy', icon: 'lock', title: 'Privacy First', tag: 'Local', detail: 'Skin tone on-device. AI-feature data only with consent.' },
      ],
      nextToBmLabel: 'Business Model',
      revenueTitle: '4 Revenue Streams',
      revenueNote: 'High-level overview · Full pricing & unit economics are available in the Investor Data Room',
      revenuePillars: [
        {
          id: 'pro',
          icon: 'crown',
          num: '01',
          title: 'iNVTRY Pro Subscription',
          mechanism: 'Pro Tier · Private Beta',
          detail:
            'Multi-angle layered try-on, live street backdrops, cost-per-wear tracking, and garment care guides.',
        },
        {
          id: 'affiliate',
          icon: 'shoppingBag',
          num: '02',
          title: 'Gap Commerce',
          mechanism: 'Partner Commerce',
          detail:
            'Finds missing wardrobe pieces, previews them with clothes you already own, and links to partner stores to cut returns.',
        },
        {
          id: 'resale-bm',
          icon: 'badgeCheck',
          num: '03',
          title: 'In-App Doorstep Pickup',
          mechanism: 'Built · not open yet',
          detail:
            'Nearby laundry maps and external links work today. Members can preview pickup in the demo but cannot request it.',
        },
        {
          id: 'b2b-sdk',
          icon: 'server',
          num: '04',
          title: 'Brand VTON Partner API',
          mechanism: 'Built · not open yet',
          detail:
            'Brands can test virtual try-on in the sandbox only. The API is off by default.',
        },
      ],
      businessModel: {
        eyebrow: 'ALL-IN-ONE WARDROBE FLOW',
        headline: 'Subscription · Gap Commerce · Authentic Resale · Brand SDK',
        funnelTitle: '4 Steps from Daily Wear to Resale',
        funnelSteps: [
          { step: '01', label: 'On-Device Setup', value: 'Local Prep' },
          { step: '02', label: 'Daily Closet Habit', value: 'Everyday Use' },
          { step: '03', label: 'Pro & Gap Styling', value: 'Subscription' },
          { step: '04', label: 'Resale & Renewal', value: 'Resell · Donate' },
        ],
        costTitle: '3 Ways We Keep AI Costs Low',
        marginValue: 'IR Brief',
        marginLabel: 'Unit Economics',
        costDefenses: [
          {
            title: 'On-Device WASM Processing',
            metric: 'Client-First',
            detail: 'Garment cutout, EXIF strip, and skin-tone analysis run locally on the phone instead of cloud GPUs.',
          },
          {
            title: 'WebP Payload Compression',
            metric: '582→24 KB',
            detail: 'One sample photo shrunk 582 KB to 24 KB WebP with local IndexedDB caching.',
          },
          {
            title: 'Outfit Cache & Monthly Quotas',
            metric: 'Smart Cache',
            detail: 'Reuses saved multi-angle renders for repeat outfits and enforces clear monthly quotas per tier.',
          },
        ],
        footnote: '* Detailed pricing, take rates, and unit economics are unlocked after investor passcode verification below.',
      },
      faqTitle: 'FAQ',
      faqs: [
        {
          id: 'faq-privacy',
          question: 'Are face photos ever uploaded?',
          answer: `Only if you agree. ${FACE_PHOTO_NOTICE.en} Garment photos are converted to WebP on the device, which removes EXIF and GPS data.`,
        },
        {
          id: 'faq-vton',
          question: 'How does 2D VTON differ from Three.js 3D?',
          answer: 'Photorealistic 4+ layer fitting runs via multi-angle 2D VTON, while Three.js 3D powers interactive garment motion and live weather previews.',
        },
        {
          id: 'faq-platform',
          question: 'Which platforms are supported?',
          answer: 'The web app works now for testers, Android is in testing, and iOS is being prepared. Built from one React 19 + Capacitor 8 codebase with IndexedDB offline storage.',
        },
        {
          id: 'faq-partner',
          question: 'Can fashion brands or investors pilot iNVTRY?',
          answer: 'Brand VTON API — Built · not open yet (sandbox only). Contact raymond@ainvtry.com for pilot or IR inquiries.',
        },
      ],
      backToMissionLabel: 'Journey',
      founderRole: 'Founder & CEO',
      teamTitle: 'Founding Team',
      founderBio:
        'Raymond started Ainvtry in Seoul and designed the whole product and built it with a team of AIs, from the multi-angle try-on client and on-device privacy pipeline to the Google Cloud backend.',
      founderStatus: 'Solo developer + α (AI team), preparing to incorporate',
      hiringTitle: "We're hiring next",
      hiringRoles: [
        { title: 'AI Vision Lead', focus: 'Multi-angle virtual try-on quality' },
        { title: 'Cloud & Security Engineer', focus: 'Cloud encryption and security infrastructure' },
        { title: 'Fashion Partnerships & Growth', focus: 'Brand and laundry partnerships' },
      ],
      hqLabel: 'Location',
      hqValue: 'Seoul',
      domainLabel: 'Web',
      stackSummaryLabel: 'Focus',
      stackSummaryValue: 'Digital Closet · Resale',
      directCta: 'Email Raymond',
      overviewCta: 'One-page overview',
      irDeckCta: 'Business Plan',
    },
    footer: {
      rights: `© ${copyrightYears()} Ainvtry. All rights reserved.`,
      newsletter: 'Newsletter',
      newsletterShort: 'Updates',
      privacy: 'Privacy Policy',
      terms: 'Terms of Service',
    },
    newsletter: {
      kicker: 'PRIVATE UPDATES',
      title: 'Get the iNVTRY Newsletter',
      subtitle: 'Get private beta invites, product updates, and release notes.',
      inlineTitle: 'Newsletter',
      inlineSubtitle: 'Private beta access & product release notes.',
      emailLabel: 'Email address',
      emailPlaceholder: 'you@domain.com',
      consentLabel: 'I agree to receive occasional Ainvtry email updates and know I can unsubscribe anytime.',
      submitLabel: 'Send Verification Code',
      submittingLabel: 'Sending code…',
      closeLabel: 'Close newsletter dialog',
      privacyNote: 'Zero spam · Email verification required · Unsubscribe anytime from the link in your emails.',
      invalidEmailError: 'Please enter a valid email address.',
      consentRequiredError: 'Please confirm email update consent before subscribing.',
      rateLimitedError: 'Too many requests. Please try again in a few minutes.',
      genericError: 'Could not complete your request. Please try again.',
      successTitle: 'Email verified & subscribed',
      successBody: 'Your email ownership is confirmed. We will send private beta invites and release notes here.',
      alreadyTitle: 'Already subscribed',
      alreadyBody: 'This email is already verified and registered for Ainvtry updates.',
      offlineTitle: 'Saved on this device',
      offlineBody: 'The subscription server is currently unreachable. Retry when online or confirm directly via email below.',
      mailtoFallbackCta: 'Send Confirmation Email',
      doneCta: 'Done',
      unsubscribeCta: 'Unsubscribe',
      unsubscribedNotice: 'Your email has been unsubscribed from Ainvtry updates.',
      unsubscribedDeviceOnlyNotice:
        'The address kept on this device has been removed. The server could not be reached from here, so we could not confirm that you are unsubscribed.',
      unsubscribeConfirmationSentNotice: 'We received your request. If this address gets our newsletter, a confirmation email is on its way. If it does not arrive within a few minutes, please try again.',
      unsubscribeLinkRequiredNotice: 'For your security, we cannot unsubscribe by email address alone. Please open the unsubscribe link in the newsletter emails you received.',
      unsubscribeInvalidLinkNotice: 'This unsubscribe link is no longer valid. Tap the button below to receive a fresh unsubscribe link.',
      unsubscribeOldLinkNotice: 'Enter your email and press Unsubscribe at the bottom: we will email you a link to confirm. If you are signed in with this address, it is done right away.',
      sendUnsubscribeLinkCta: 'Send unsubscribe link',
      changeEmailCta: 'Use another email',
      verifyTitle: 'Verify your email address',
      verifySubtitle: 'We sent a 6-digit verification code and one-click link to this inbox. Valid for 10 minutes.',
      verifyCodeLabel: '6-digit verification code',
      verifyCodePlaceholder: '000000',
      verifySubmitLabel: 'Verify & Subscribe',
      verifyingLabel: 'Verifying…',
      resendCta: 'Resend code',
      resendCooldownTemplate: 'Resend in {sec}s',
      resentNotice: 'We received your request. If this address is waiting to be verified, a new code is on its way. If it does not arrive within a few minutes, please try again.',
      invalidCodeError: 'The 6-digit code does not match. Please check and try again.',
      expiredCodeError: 'Your verification code expired. Tap resend for a fresh code.',
      attemptsExceededError: 'Too many incorrect attempts. Please request a new verification code.',
      deliveryNotConfiguredError: 'Email verification delivery (RESEND_API_KEY) is not configured on the server yet.',
      verifyLinkHint: 'Or tap the verification link inside the email to confirm automatically.',
    },
    legal: {
      closeLabel: 'Close legal notice',
      updatedAt: 'Effective January 25, 2027 (posted December 26, 2026) · ainvtry.com',
      privacyTitle: 'Privacy Policy',
      privacySections: [
        {
          heading: '1. Face Photos & Skin-Tone Analysis',
          body: 'Skin-tone analysis runs only on your device, and your face photo is stored on your device. Only after you agree in the app, onboarding estimation sends your uploaded photo and gender/age-group hints through our server to Google Gemini to prefill gender, age group, height, weight, body fat, and build when the photo allows it, while realistic try-on sends your face photo, body and profile details, and garment photos. Onboarding estimation photos are not stored on our servers. Try-on results made from December 25, 2026 are cleaned up regularly once they are 24 hours old.',
        },
        {
          heading: '2. OAuth Token Governance & Tenant Storage Isolation',
          body: 'Google sign-in is available on the web. Apple sign-in is in preparation. Google ID tokens are cryptographically verified on the server without storing external IdP access/refresh tokens or auto-linking unverified emails. Sessions use HttpOnly cookies with rate limiting, and all wardrobe APIs and storage paths enforce strict per-user tenant isolation to prevent cross-account access.',
        },
        {
          heading: '3. AI Processing with Google Gemini',
          body: 'Only after you agree in the app, Google Gemini receives: onboarding estimation (uploaded photo including your face and gender/age-group hints); realistic try-on (face photo, body and profile details, and garment photos); garment recognition (clothing photos, product links, neck and care tags, and screenshots); daily outfit advice (closet list, place name, weather, and personal color); closet chat (your question, conversation history, closet list, and weather); item verification (live capture photos and receipt photos); and your bug and feedback reports (the text you write and app diagnostics, used to sort and fix them). In a shared closet, clothes of members who have not agreed are left out. Without consent, nothing is sent to our Google Gemini (an AI account you connected yourself keeps working under that account): you can still type in clothes by hand, remove backgrounds on your device, get rule-based looks from weather and your closet, and use the flat-lay lookbook, while photo recognition, closet chat, realistic try-on, and live item verification do not work. You can withdraw consent anytime in Account Settings. The full Privacy Policy is at ainvtry.com/privacy/.',
        },
        {
          heading: '4. Permanent Account Deletion & Inquiries',
          body: 'From Account Settings, you can delete your account: account records and sign-in data are deleted right away, and we try to delete photo files right away and retry if that fails. Our cloud provider\'s own backups may hold a copy until those backups expire. Try-on results made from December 25, 2026 are cleaned up regularly once they are 24 hours old. Payment records (5 years; subscriptions remove only the payment company\'s customer ID while keeping the internal account number, plan, order ID, amount, status and payment-company subscription ID — details at /account-deletion/), shared-closet items, anonymized bug reports, hosting access logs, and newsletter subscriptions are handled separately. Details: ainvtry.com/privacy/ and ainvtry.com/account-deletion/. Inquiries: raymond@ainvtry.com.',
        },
      ],
      termsTitle: 'Terms of Service',
      termsSections: [
        {
          heading: '1. Service Scope',
          body: 'Ainvtry (ainvtry.com, product: A inventory) provides digital wardrobe management, garment classification, multi-angle virtual try-on previews, Three.js 3D motion staging, garment care guidance, weather/TPO outfit planning, and resale listing preparation tools using purchase history (in-app selling is planned).',
        },
        {
          heading: '2. User Content Ownership',
          body: 'You retain full ownership of all wardrobe photographs, outfit logs, and purchase records you store in Ainvtry. You grant Ainvtry only the limited technical license needed to render and process your requested features.',
        },
        {
          heading: '3. Preview & Care Guidance',
          body: 'Virtual try-on renders, outfit notes, and care recommendations are reference aids and do not replace manufacturer care tags or physical garment sizing across third-party brands. Fitting pictures are made by AI and may differ from the real size or look of the garment.',
        },
        {
          heading: '4. Operator',
          body: 'Operator: Ainvtry (Founder: Raymond Moon, Seoul, South Korea). Inquiries: raymond@ainvtry.com.',
        },
        {
          heading: '5. Third-Party Trademarks',
          body: '© 2026 NVIDIA, the NVIDIA logo, and NVIDIA Inception are trademarks and/or registered trademarks of NVIDIA Corporation in the U.S. and other countries. Membership in the NVIDIA Inception program does not imply investment, endorsement, or a commercial partnership by NVIDIA.',
        },
      ],
    },
    inception: {
      badgeAlt: 'NVIDIA Inception Program Member Badge',
      heroLabel: 'Official Member',
      cardEyebrow: 'PROGRAM MEMBERSHIP',
      cardTitle: 'NVIDIA Inception Program',
      cardBody:
        'Ainvtry is a member of the NVIDIA Inception program for startups building AI products.',
      legalAttribution:
        '© 2026 NVIDIA, the NVIDIA logo, and NVIDIA Inception are trademarks and/or registered trademarks of NVIDIA Corporation in the U.S. and other countries.',
    },
  },
  ko: {
    nav: {
      homeAria: '첫 페이지로 돌아가기',
      studio: '스튜디오',
      technology: '아키텍처',
      metrics: '핵심 기능',
      about: '소개',
      silkLuxury: '럭셔리',
      silkAurora: '오로라',
      switchToLight: '라이트',
      switchToDark: '다크',
      switchLang: 'EN',
      opacityLabel: '투명도',
    },
    subtabs: {
      studioPreview: '앱',
      studioAtelier: '피팅',
      studioIntel: '케어',
      archBlueprint: '구성도',
      archPrivacy: '보안',
      archLiveDemo: '라이브 데모',
      archMaps: 'Google API × Three.js 3D',
      archMetrics: '지표 · 스택',
      archMetricsFull: '7계층 6대 실측 지표 · 기술 스택',
      benchKpi: '지표',
      benchMatrix: '스택',
      benchFitting: '피팅 · 케어',
      benchCare: '기존 앱 비교',
      aboutJourney: '여정',
      aboutMission: '페인포인트',
      aboutFounder: '비즈니스 모델',
      aboutConnect: '팀 · 연락',
    },
    tapHint: '카드를 눌러 자세히 보기',
    appPreview: {
      code: 'iNVTRY',
      title: '앱 화면',
      badge: '4개',
      screens: [
        {
          id: 'outfits',
          icon: 'shirt',
          tabLabel: '피팅',
          title: '가상 피팅',
          caption: '오늘 날씨에 맞춰 셔츠부터 롱코트까지 겹쳐 입어봅니다.',
          metricTag: '다각도',
          imageAlt: 'iNVTRY 가상 피팅 화면',
          locationTag: '서울 · 명동',
          hudMetrics: [
            { label: '보기', value: '앞 · 옆 · 뒤 다각도', emphasis: true },
            { label: '지역', value: '서울 · 명동' },
          ],
        },
        {
          id: 'closet',
          icon: 'layoutGrid',
          tabLabel: '옷장',
          title: '스마트 옷장',
          caption: '옷장 속 모든 의류를 종류별로 자동 분류하고 세탁 · 착용 이력까지 관리합니다.',
          metricTag: '11분류',
          imageAlt: 'iNVTRY 디지털 옷장 화면',
          brands: ['HALVENNE', 'AUMERRE', 'TOVENHALL', 'CORVASSE'],
          hudMetrics: [
            { label: '보유', value: '233 ITEMS', emphasis: true },
            { label: '브랜드', value: 'HALVENNE · AUMERRE' },
            { label: '분류', value: '11개 슬롯' },
          ],
        },
        {
          id: 'stats',
          icon: 'barChart',
          tabLabel: '통계',
          title: '옷장 리포트',
          caption: '1회 착용 비용과 오래 안 입은 옷을 한눈에 파악합니다.',
          metricTag: '가치',
          imageAlt: 'iNVTRY 옷장 통계 화면',
          hudMetrics: [
            { label: '1회 비용 (예시)', value: '₩83,000', emphasis: true },
            { label: '활용률 (예시)', value: '100% UTILIZATION', emphasis: true },
            { label: '누적 착용', value: '3167' },
          ],
        },
        {
          id: 'profile',
          icon: 'scanFace',
          tabLabel: '프로필',
          title: '내 체형 · 피부톤',
          caption: FACE_PHOTO_NOTICE.ko,
          metricTag: '기기 내 분석',
          imageAlt: 'iNVTRY 피부톤 · 체형 설정 화면',
          modeOptions: ['캐릭터 시뮬레이션', '실사'],
          densityOptions: ['미니멀', '밸런스', '레이어드'],
          hudMetrics: [
            { label: '피부톤 분석', value: '기기 안에서만', emphasis: true },
            { label: '밀도', value: '미니멀 / 밸런스 / 레이어드' },
          ],
        },
      ],
    },
    hero: {
      headline: '내 옷장을 폰에 담고, 입기 전에 입어보세요',
      tryCta: '로그인 없이 체험하기',
      irCta: 'IR',
      irPublic: '공개',
      irPrivate: '비공개',
      previewAlt: 'iNVTRY 앱의 코디 미리보기',
      kicker: 'The CyberTrunk',
      titleLead: '어서 오세요, 당신의 인벤토리에',
      titleAccent: 'iNVTRY',
      logoHint: '옷을 만져 보세요',
      titleTail: '',
      subtitle: '사고, 입고, 관리하고, 떠나보내기까지. 내 옷의 라이프사이클을 관리해요.',
      heroTech: 'Gemini · Google Cloud 기반',
      marbleHint: '구슬을 굴리거나 하단 스테이지를 선택하세요.',
      primaryCta: '라이브 스튜디오 체험',
      secondaryCta: '창업자 문의',
      proofTabVton: '2D VTON',
      proofTabExif: 'EXIF -96%',
      proofBadgeVton: '다각도 2D VTON · 라이브 프리뷰',
      proofBadgeExif: '로컬 WebP · 위치정보(EXIF) 삭제',
      proofInputLabel: '배경 제거 · 24 KB',
      proofOutputLabel: '실시간 다각도 피팅',
      proofFooterCta: '데모 열기',
      proofMetrics: [
        { value: '582→24 KB', label: '예시 1장 WebP' },
        { value: '기기 안에서', label: '피부톤 분석' },
        { value: '매 변경', label: '자동 시험' },
      ],
    },
    capabilities: {
      badge: '작동 중',
      pillars: {
        atelier: {
          code: '피팅',
          eyebrow: '피팅',
          title: '멀티 레이어드 피팅',
          features: [
            {
              id: 'slots',
              icon: 'layers',
              label: '다중 레이어드',
              tag: '4겹+',
              detail: '셔츠, 니트, 블레이저, 롱코트까지 여러 겹을 한 번에 입어봅니다.',
            },
            {
              id: 'angles',
              icon: 'rotate3d',
              label: '앞 · 옆 · 뒤 다각도',
              tag: '360°',
              detail: '다각도 실사 뷰로 앞모습부터 뒤태까지 또렷하게 확인합니다.',
            },
            {
              id: 'rig',
              icon: 'move3d',
              label: '3가지 자세',
              tag: '움직임',
              detail: '서기, 걷기, 우산 자세로 움직일 때의 코트 실루엣을 미리 봅니다.',
            },
            {
              id: 'pacer',
              icon: 'gauge',
              label: '가벼운 실행',
              tag: '배터리',
              detail: '모바일에서도 부드럽게 움직이고, 멈추면 배터리를 아낍니다.',
            },
          ],
        },
        intelligence: {
          code: '케어',
          eyebrow: '케어',
          title: '세탁 · 옷장 가치',
          features: [
            {
              id: 'cpw',
              icon: 'trendingDown',
              label: '1회 착용 비용',
              tag: '가성비',
              detail: '구매가와 착용 횟수로 진짜 가치와 안 입는 옷을 찾습니다.',
            },
            {
              id: 'resale',
              icon: 'badgeCheck',
              label: '판매 키트',
              tag: '작동 중',
              detail: '구매 증빙과 관리 이력에서는 카드 · 주문번호, 연락처, 주소, 바코드, 매장명, 정확한 날짜를 뺍니다. 직접 쓴 글과 사진은 올리기 전에 확인하세요.',
            },
            {
              id: 'care',
              icon: 'droplets',
              label: '세탁 가이드',
              tag: '이염 방지',
              detail: '옷감에 맞는 세탁법과 물 빠짐, 이염 위험을 미리 알려줍니다.',
            },
            {
              id: 'map',
              icon: 'mapPin',
              label: '주변 세탁 · 수선',
              tag: '내 주변',
              detail: '가까운 세탁소, 수선실, 가죽 케어 매장을 바로 찾아줍니다.',
            },
          ],
        },
      },
    },
    coreFeatures: {
      fitCareEyebrow: '6단계 의류 관리',
      fitCareTitle: '옷을 사고, 입고, 되파는 6단계',
      fitCareSummary: '온 · 오프라인 실시간 중복 확인부터 다각도 4겹 피팅, 세탁 케어, 원클릭 판매까지 하나의 흐름으로 잇습니다.',
      steps: [
        {
          id: 'buy',
          step: '01',
          icon: 'shoppingBag',
          shortTitle: '실시간 중복 확인',
          title: '온 · 오프라인 실시간 중복 확인',
          status: 'live',
          statusLabel: '작동 중',
          painTag: 'PP 01',
          techTag: 'CIELAB ΔE',
          detail: '매장과 온라인 쇼핑 중 내 옷을 실시간으로 비교해 비슷한 옷 중복 구매를 예방합니다.',
          pose: 'stand',
          turntableDeg: 0,
        },
        {
          id: 'scan',
          step: '02',
          icon: 'imageMinus',
          shortTitle: '배경 · 라벨',
          title: '자동 배경 제거 · 세탁 라벨 인식',
          status: 'hybrid',
          statusLabel: '베타',
          painTag: 'PP 05',
          techTag: '24 KB WebP',
          detail: '방 배경과 위치정보를 폰에서 지워 개인 사진 노출 없이 옷만 정리합니다.',
          pose: 'stand',
          turntableDeg: 315,
        },
        {
          id: 'weather',
          step: '03',
          icon: 'cloudSun',
          shortTitle: '날씨 · 4겹 피팅',
          title: '오늘 날씨에 맞춰 레이어드 피팅',
          status: 'live',
          statusLabel: '작동 중',
          painTag: 'PP 02 · 04',
          techTag: '3D · 120FPS 목표',
          detail: '날씨 · 장소에 맞춰 내 옷으로 미리 입어봐 아침 고민과 반품을 줄입니다.',
          pose: 'walk',
          turntableDeg: 25,
        },
        {
          id: 'share',
          step: '04',
          icon: 'rotate3d',
          shortTitle: 'OOTD · 공유',
          title: 'OOTD 캘린더 기록 · 코디 공유',
          status: 'live',
          statusLabel: '작동 중',
          painTag: 'PP 03',
          techTag: '다각도 VTON',
          detail: '앞 · 옆 · 뒤 코디를 기록하고 공유합니다. 한 번 눌러 Google Calendar에 추가하거나 .ics 파일로 내보내세요.',
          pose: 'walk',
          turntableDeg: 135,
        },
        {
          id: 'care',
          step: '05',
          icon: 'droplets',
          shortTitle: '세탁 · 세탁소',
          title: '세탁법 안내 · 주변 세탁소 찾기',
          status: 'live',
          statusLabel: '작동 중',
          painTag: 'PP 06',
          techTag: 'Places API',
          detail: '소재별 세탁법과 함께 주변 세탁소 지도와 외부 세탁 서비스 링크 안내를 제공합니다. 앱 내 방문수거 신청(데모 전용) — 준비 완료 · 공개 전',
          pose: 'rain',
          turntableDeg: 20,
        },
        {
          id: 'resale',
          step: '06',
          icon: 'refreshCw',
          shortTitle: '판매 키트',
          title: '판매 키트 · 기부 기록',
          status: 'live',
          statusLabel: '작동 중',
          painTag: 'PP 06',
          techTag: 'CPW · 이력',
          detail: '안 입는 옷 알림을 받고 판매 글을 만드세요. 기부처 두 곳을 확인하고 기부 완료로 표시할 수 있습니다. 앱 내 결제는 예정입니다.',
          pose: 'stand',
          turntableDeg: 340,
        },
      ],
      compareEyebrow: '피팅 앱 비교',
      compareTitle: '공개된 기능으로 비교한 피팅 앱',
      compareSummary: '2026년 공개 정보 기준: 에이블리 AI, 드랩 뷔통, 에이클로젯, 스타일봇, Google Try-On, Google Doppl(종료), Alta · Whering, Indyx.',
      kpis: [
        {
          id: 'angles',
          icon: 'rotate3d',
          value: '정면',
          shortLabel: '공개된 화면',
          label: '공개 기능 기준',
          sub: '2026년 공개 정보 기준',
          tone: 'danger',
        },
        {
          id: 'wait',
          icon: 'layers',
          value: '~30초',
          shortLabel: '1벌 대기',
          label: '1벌 생성 대기',
          sub: '드랩 뷔통 공개 기준',
          tone: 'gold',
        },
        {
          id: 'doppl',
          icon: 'trendingDown',
          value: '종료',
          shortLabel: 'Doppl 종료',
          label: 'Google Doppl',
          sub: '’26.04.30 공식 종료',
          tone: 'danger',
        },
      ],
      invtryRowTitle: 'iNVTRY 기준',
      invtryBadges: [
        { icon: 'rotate3d', label: '다각도' },
        { icon: 'layers', label: '4겹 레이어드' },
        { icon: 'shirt', label: '내 옷장' },
        { icon: 'shieldCheck', label: '기기 내 피부톤' },
      ],
      dopplBanner: 'Google Labs Doppl은 출시 10개월 만에 종료(’26.04.30)됐습니다. iNVTRY는 단독 피팅 대신 일상 옷장에 맞춥니다.',
      peers: [
        {
          id: 'ably',
          monogram: 'AB',
          tone: 'pink',
          name: '에이블리 AI',
          region: 'KR 커머스',
          shortLimit: '0° 정면 · 옷장 ✕',
          fullLimit: '0° 정면만 · 옷장 ✕',
          detail: '판매 상품 1벌의 정면 합성만 제공해 내 옷과 겹쳐 보거나 옆 · 뒷모습을 확인할 수 없습니다.',
        },
        {
          id: 'drap',
          monogram: 'DV',
          tone: 'violet',
          name: '드랩 뷔통',
          region: 'KR 앱',
          shortLimit: '~30초 · 2벌',
          fullLimit: '~30초 대기 · 최대 2벌',
          detail: '1회 생성에 약 30초가 걸리고 최대 2벌로 제한되어 다각도 레이어드 확인이 어렵습니다.',
        },
        {
          id: 'acloset',
          monogram: 'AC',
          tone: 'gold',
          name: '에이클로젯',
          region: 'KR 옷장',
          shortLimit: '2D 평면 · 100벌',
          fullLimit: '2D 평면 · 100벌 제한',
          detail: '평면 콜라주 위주로 실제 핏과 기장을 보기 어렵고, 100벌 이상 등록 시 유료 제한이 걸립니다.',
        },
        {
          id: 'stylebot',
          monogram: 'SB',
          tone: 'blue',
          name: '스타일봇',
          region: 'KR 룩북',
          shortLimit: '직접 피팅 ✕',
          fullLimit: '직접 피팅 없음',
          detail: '스타일 추천 룩북 위주이며 내 체형에 직접 입혀보는 가상 피팅을 지원하지 않습니다.',
        },
        {
          id: 'google-vton',
          monogram: 'G',
          tone: 'blue',
          name: 'Google Try-On',
          region: 'Global',
          shortLimit: '0° 1벌 · 겹침 ✕',
          fullLimit: '0° 1벌 제한 · 겹침 ✕',
          detail: '쇼핑몰 단품 1벌의 정면만 보여주어 보유 의류와의 레이어드 매칭이 불가능합니다.',
        },
        {
          id: 'doppl',
          monogram: 'Dp',
          tone: 'red',
          name: 'Google Doppl',
          region: 'Global 실험',
          shortLimit: '’26.04 종료',
          fullLimit: '’26.04 서비스 종료 (10개월)',
          detail: '2025년 6월 출시 후 2026년 4월 30일 종료됐습니다. 종료 사유는 공개되지 않았으며, iNVTRY는 매일 쓰는 옷장 가치에 집중합니다.',
          alert: true,
        },
        {
          id: 'alta',
          monogram: 'AW',
          tone: 'neutral',
          name: 'Alta · Whering',
          region: 'US / UK',
          shortLimit: '2D 평면 콜라주',
          fullLimit: '2D 평면 콜라주',
          detail: '스티커형 평면 보드 조합에 머물러 입체적인 핏과 옆 · 뒷모습 실루엣을 검증하기 어렵습니다.',
        },
        {
          id: 'indyx',
          monogram: 'IN',
          tone: 'neutral',
          name: 'Indyx',
          region: 'US 옷장',
          shortLimit: '유료 코디 $60+',
          fullLimit: '유료 스타일리스트 $60+',
          detail: '자동 AI 피팅 대신 1회 $60 이상 유료 스타일리스트 매칭에 의존합니다.',
        },
      ],
      insights: [
        {
          id: 'chen24',
          icon: 'compass',
          title: '정면 1장 한계',
          citation: 'Chen ’24 (69편 분석)',
          summary: '정면 한 장보다 옆 · 뒷모습까지 확인할 때 구매 결정이 훨씬 쉬워집니다.',
        },
        {
          id: 'cvpr25',
          icon: 'layers',
          title: '각도 · 겹침 왜곡',
          citation: 'He et al., CVPR ’25',
          summary: '기존 2D 피팅은 시점을 돌리면 핏과 기장, 레이어 경계가 무너집니다.',
        },
        {
          id: 'frontiers26',
          icon: 'trendingDown',
          title: '단독 앱 이탈',
          citation: 'Frontiers in AI ’26 · Doppl',
          summary: '일상 옷장 관리와 연결되지 않으면 호기심 체험 후 빠르게 이탈합니다.',
        },
      ],
      sourceFootnote: '2026년 공개 정보 기준: 에이블리 AI, 드랩 뷔통, 에이클로젯, 스타일봇, Google Try-On, Google Doppl(종료), Alta · Whering, Indyx · 출처: Chen (2024, 69편 분석) · He et al. (CVPR 2025) · Frontiers in AI (2026) · Doppl 종료(’26.04)',
    },
    architecture: {
      badge: '7계층',
      blueprintTitle: '7계층 시스템',
      modeDevLabel: 'MVP',
      modeProdLabel: '상용 GPU',
      devTag: 'MVP',
      prodTag: '상용',
      govLabel: '거버넌스',
      privacyStripLabel: '보안',
      openPrivacyCta: '상세',
      tiers: [
        {
          id: 'client',
          num: '01',
          label: '클라이언트',
          shortLabel: '01 웹/앱',
          nodes: [
            {
              id: 'invtry-web',
              icon: 'globe',
              label: '웹 PWA',
              shortSub: 'React 19',
              highlight: true,
              devSpec: 'React 19 · TS 7 · Vite 8 · 로컬 WASM.',
              prodSpec: '오프라인 PWA · IndexedDB · 기기 내 피부톤.',
            },
            {
              id: 'invtry-native',
              icon: 'smartphone',
              label: '모바일',
              shortSub: 'iOS · AOS',
              highlight: true,
              devSpec: 'Capacitor 8 · Android 테스트 중 · iOS 준비 중.',
              prodSpec: 'Keychain / Keystore 네이티브 출시 예정.',
            },
            {
              id: 'ops-console',
              icon: 'layoutGrid',
              label: '운영',
              shortSub: 'QC',
              devSpec: '시드 에셋 QC · 읽기 전용 시연 샌드박스.',
              prodSpec: 'VTON 품질 텔레메트리 · 카탈로그 운영.',
            },
          ],
        },
        {
          id: 'edge',
          num: '02',
          label: '엣지',
          shortLabel: '02 엣지',
          nodes: [
            {
              id: 'cdn',
              icon: 'cloud',
              label: 'CDN',
              shortSub: 'Cloudflare',
              devSpec: 'Cloudflare Workers 정적 배포.',
              prodSpec: '멀티 리전 Three.js 3D · 앱 셸 CDN.',
            },
            {
              id: 'lb-waf',
              icon: 'network',
              label: 'LB · WAF',
              shortSub: 'TLS 1.3',
              devSpec: 'HTTPS · HSTS · CSP · Rate Limit.',
              prodSpec: 'Cloud LB + Cloud Armor WAF.',
            },
          ],
        },
        {
          id: 'gateway',
          num: '03',
          label: '게이트웨이',
          shortLabel: '03 GW',
          highlight: true,
          nodes: [
            {
              id: 'invtry-gw',
              icon: 'keyRound',
              label: 'API 게이트웨이',
              shortSub: 'OIDC',
              highlight: true,
              devSpec: 'Express 5 · Gzip JSON · OIDC 검증 · CORS 경계 방어.',
              prodSpec: 'Cloud Run · 단기 JWT + 엄격한 스키마 검증.',
            },
          ],
        },
        {
          id: 'core',
          num: '04',
          label: '코어',
          shortLabel: '04 코어',
          highlight: true,
          nodes: [
            {
              id: 'core-vton',
              icon: 'cpu',
              label: 'Three.js · VTON',
              shortSub: '3D 피팅',
              highlight: true,
              devSpec: 'Three.js 21관절 + 다각도 VTON(Google API 약관 적용).',
              prodSpec: '다각도 VTON 오케스트레이터(Google API 약관 적용) + PBR 3D 뷰포트.',
            },
            {
              id: 'core-closet',
              icon: 'shirt',
              label: '옷장',
              shortSub: '11슬롯',
              highlight: true,
              devSpec: '11슬롯 · CIELAB 중복 감지 · CPW.',
              prodSpec: '워드로브 분석 + 시즌 캡슐 코디 엔진.',
            },
            {
              id: 'core-weather',
              icon: 'cloudSun',
              label: '기상 · 장소',
              shortSub: '프록시',
              highlight: true,
              devSpec: 'Weather API v1 · Places API (New) · Street View 프록시.',
              prodSpec: '리전 프록시 + 코디 일정 내보내기.',
            },
            {
              id: 'core-resale',
              icon: 'badgeCheck',
              label: '리셀',
              shortSub: '인증',
              highlight: true,
              devSpec: '미착용 감지 · 원탭 판매글.',
              prodSpec: '영수증 기반 정품 인증 파트너 API.',
            },
          ],
        },
        {
          id: 'shared',
          num: '05',
          label: '기초',
          shortLabel: '05 기초',
          nodes: [
            {
              id: 'shared-log',
              icon: 'fileSearch',
              label: '로그',
              shortSub: '런타임',
              devSpec: '구조화 요청 로그 · 안전 JSON 에러 응답.',
              prodSpec: 'Cloud Logging + OpenTelemetry 트레이싱.',
            },
            {
              id: 'shared-oss',
              icon: 'hardDrive',
              label: '스토리지',
              shortSub: '3-Zone',
              devSpec: '소유자 격리 경로 · 매직바이트 · 4MB 제한.',
              prodSpec: 'GCS 3-Zone · 15분 서명 URL · VTON 정리.',
            },
            {
              id: 'shared-mq',
              icon: 'workflow',
              label: '큐',
              shortSub: '비동기',
              devSpec: '다각도 VTON 스트리밍 · 멱등 재시도.',
              prodSpec: 'Cloud Pub/Sub GPU 큐 · Dead-Letter 큐.',
            },
          ],
        },
        {
          id: 'data',
          num: '06',
          label: '데이터',
          shortLabel: '06 DB/HW',
          nodes: [
            {
              id: 'data-sql',
              icon: 'database',
              label: 'DB',
              shortSub: 'SQL',
              devSpec: 'Cloud SQL PostgreSQL + 파라미터 바인딩 쿼리.',
              prodSpec: 'Cloud SQL PostgreSQL HA + 커넥션 풀링.',
            },
            {
              id: 'data-redis',
              icon: 'zap',
              label: '캐시',
              shortSub: 'Redis',
              devSpec: '20~30분 TTL 기상 · 코디 응답 캐시.',
              prodSpec: 'Memorystore Redis HA 서브밀리초 캐시.',
            },
            {
              id: 'data-gpu',
              icon: 'server',
              label: 'GPU',
              shortSub: 'L4/A100',
              devSpec: 'Google AI API 유료 추론 + SwiftShader 폴백.',
              prodSpec: 'Cloud Run GPU HA + NVIDIA L4 / A100 워커.',
            },
            {
              id: 'data-vault',
              icon: 'lock',
              label: '볼트',
              shortSub: 'AES-256',
              devSpec: '서버 전용 env 시크릿 격리 (클라이언트 키 0 노출).',
              prodSpec: 'Cloud KMS CMEK · VPC-SC 보안 경계.',
            },
          ],
        },
      ],
      governance: [
        {
          id: 'gov-audit',
          icon: 'activity',
          label: '감사',
          shortSub: '추적',
          devSpec: '비식별 감사 로그 + verify:secrets · console 훅 게이트.',
          prodSpec: '위변조 방지 WORM 감사 + SIEM 이상 경보.',
        },
        {
          id: 'gov-rbac',
          icon: 'userCheck',
          label: '권한',
          shortSub: 'IDOR',
          devSpec: '메뉴 · 버튼 RBAC 매트릭스 + resolveAuthorizedClosets 가드.',
          prodSpec: '최소 권한 IAM 정책 엔진 · 정기 모의해킹.',
        },
        {
          id: 'gov-cicd',
          icon: 'gitBranch',
          label: 'CI/CD',
          shortSub: '검증',
          devSpec: 'oxlint · TS strict · Vite verify + 자동 시험.',
          prodSpec: 'EXIF · SBOM CI 게이트 + 카나리 점진 배포.',
        },
      ],
      privacyEyebrow: '보안',
      privacyHeading: '4중 보안 방어',
      privacyBadge: '기기 내 피부톤',
      privacyCurrentLabel: 'MVP',
      privacyProdLabel: '상용',
      privacyRetentionLabel: '파기',
      privacyShields: [
        {
          id: 'biometric',
          icon: 'scanFace',
          code: '01',
          shortLabel: '기기 내 피부톤',
          title: '기기 내 피부톤 분석',
          statusTag: '작동 중',
          devStatus: '피부톤은 기기 내 MediaPipe WASM으로 분석 · AI 기능에 쓰는 사진과 정보는 동의 시에만 전송.',
          prodTarget: '모든 플랫폼에서 피부톤은 기기 내 분석 유지.',
          retention: '분석 화면 미저장 · 탈퇴 시 로컬 삭제.',
        },
        {
          id: 'oidc',
          icon: 'keyRound',
          code: '02',
          shortLabel: '로그인 토큰 미저장',
          title: 'Stateless OIDC',
          statusTag: '작동 중',
          devStatus: 'Google 로그인 가능 · Apple 로그인 준비 중 · 외부 토큰 미저장.',
          prodTarget: '단기 JWT + Keychain 순환.',
          retention: '외부 토큰 미저장 · 세션 12시간 만료.',
        },
        {
          id: 'vault',
          icon: 'shieldCheck',
          code: '03',
          shortLabel: '사용자별 격리 저장',
          title: '테넌트 격리',
          statusTag: '작동 중',
          devStatus: 'resolveAuthorizedClosets 가드 · 매직바이트 검증 · CSP.',
          prodTarget: 'GCS 3-Zone · 15분 서명 URL · CMEK.',
          retention: '2026년 12월 25일부터 만든 피팅 결과는 24시간이 지나면 정기적으로 정리합니다.',
        },
        {
          id: 'exif',
          icon: 'trash',
          code: '04',
          shortLabel: '사진 정보 제거 · 삭제',
          title: 'EXIF 제거 · 계정 삭제',
          statusTag: '작동 중',
          devStatus: '위치 · EXIF 제거 · DELETE /api/auth/account (예외는 /privacy/).',
          prodTarget: 'VPC-SC · CI PII/EXIF 회귀 검증.',
          retention: '2026년 12월 25일부터 만든 피팅 결과는 24시간이 지나면 정기적으로 정리합니다 · 온보딩 미저장 · 예외는 /privacy/.',
        },
      ],
      mapsEyebrow: 'API',
      mapsHeading: 'Google API × Three.js 3D',
      mapsBadge: '5개 작동 중 + 캘린더 링크',
      mapsComplianceFooter: '키 격리 · 미디어 미저장',
      weatherMoods: {
        sunny: '맑음',
        rain: '비',
        wind: '바람',
      },
      mapsNodes: [
        {
          id: 'weather',
          icon: 'umbrella',
          code: '01',
          apiName: 'Weather API v1',
          status: 'live',
          statusLabel: '작동 중',
          role: '기상',
          theaterHeadline: '날씨 × Three.js 3D 우산',
          theaterTelemetry: '빗방울 · 우산',
          detail: '실시간 기상 → Three.js 3D 우산 · 레이어.',
          compliance: 'TTL',
          sceneChips: ['맑음', '비', '바람'],
        },
        {
          id: 'streetview',
          icon: 'compass',
          code: '02',
          apiName: 'Street View',
          status: 'live',
          statusLabel: '작동 중',
          role: '거리',
          theaterHeadline: '내 거리 배경',
          theaterTelemetry: '무료 조회 · 미저장',
          detail: '무료 메타 확인 · 내 거리 피팅.',
          compliance: '미저장',
          coordinates: '37.54°N · 127.00°E',
          sceneChips: ['도시 프리뷰'],
        },
        {
          id: 'places',
          icon: 'mapPin',
          code: '03',
          apiName: 'Places API (New)',
          status: 'live',
          statusLabel: '작동 중',
          role: '케어',
          theaterHeadline: '주변 케어 지도',
          theaterTelemetry: '최소 FieldMask',
          detail: '주변 세탁 · 수선 · 가죽 케어.',
          compliance: 'FieldMask',
          sceneChips: ['세탁'],
          nearbyCareSpots: [
            { label: '드라이', distance: '180m' },
            { label: '수선실', distance: '320m' },
            { label: '가죽', distance: '490m' },
          ],
        },
        {
          id: 'vertex',
          icon: 'sparkles',
          code: '04',
          apiName: 'Google AI API',
          status: 'live',
          statusLabel: '작동 중',
          role: 'VTON',
          theaterHeadline: '동의 기반 VTON',
          theaterTelemetry: 'Google API 약관 적용',
          detail: 'EXIF 제거 분류 · 다각도 2K 피팅.',
          compliance: 'API 약관',
          sceneChips: ['다각도'],
        },
        {
          id: 'mediapipe',
          icon: 'scanFace',
          code: '05',
          apiName: 'MediaPipe',
          status: 'live',
          statusLabel: '작동 중',
          role: '피부톤',
          theaterHeadline: '로컬 피부톤',
          theaterTelemetry: 'WASM · 기기 내',
          detail: '피부톤을 기기 안에서 분석합니다.',
          compliance: '기기 내',
          sceneChips: ['WASM'],
        },
        {
          id: 'calendar',
          icon: 'calendar',
          code: '06',
          apiName: 'Google Calendar',
          status: 'live',
          statusLabel: '작동 중',
          role: 'OOTD',
          theaterHeadline: '코디 캘린더',
          theaterTelemetry: '원터치 추가',
          detail: '한 번 눌러 Google Calendar에 코디를 추가하거나 .ics로 내보내세요. SNS 아이템 태그는 예정입니다.',
          compliance: '링크 · .ics',
          sceneChips: ['일정'],
        },
      ],
    },
    interactive: {
      stanceIdle: '서기',
      stanceWalk: '걷기',
      stanceRain: '우산',
      poseTelemetry: {
        stand: {
          id: 'stand',
          label: '서기',
          bone: STUDIO_POSE_TELEMETRY.stand.bone,
          drape: STUDIO_POSE_TELEMETRY.stand.drape,
          summary: '전체 실루엣 · 기장.',
        },
        walk: {
          id: 'walk',
          label: '걷기',
          bone: STUDIO_POSE_TELEMETRY.walk.bone,
          drape: STUDIO_POSE_TELEMETRY.walk.drape,
          summary: '자연스러운 보폭과 옷자락 흐름.',
        },
        rain: {
          id: 'rain',
          label: '우산',
          bone: STUDIO_POSE_TELEMETRY.rain.bone,
          drape: STUDIO_POSE_TELEMETRY.rain.drape,
          summary: '우산을 들었을 때의 어깨선과 핏.',
        },
      },
      pccsNote: 'PCCS 12톤 · MST-04',
      beforeLabel: '원본',
      afterLabel: 'WebP',
      sliderHint: '원본과 배경 제거 WebP 비교',
      ingestionBadge: 'EXIF 제거',
      ingestionMeta: '582 KB → 24 KB WebP (-96% · 예시 사진 1장)',
      cpwLabel: '1회 착용 비용',
      cpwValue: '₩14,200',
      sampleBadge: '예시 화면',
      balanceLabel: '옷장 활용률',
      balanceValue: '98.4%',
      dupTitle: '주변 세탁 · 수선',
      dupStatus: '내 주변',
      ootdDate: '간편',
      ootdTitle: '중고 판매',
      careDashboardMetrics: [
        { label: '1회 착용 비용', value: '₩14,200', emphasis: true },
        { label: '옷장 활용률', value: '98.4%', emphasis: true },
      ],
    },
    stack: {
      eyebrow: '스펙',
      heading: '엔지니어링 스펙',
      note: '아키텍처 계층별 실측',
      heroKpis: [
        {
          id: 'webp',
          icon: 'imageMinus',
          value: '582→24 KB',
          label: '예시 1장 WebP',
          detail: '예시 옷 사진 1장을 기기에서 582 KB → 24 KB WebP(-96%)로 줄였습니다.',
        },
        {
          id: 'rig3d',
          icon: 'box',
          value: '21관절',
          label: 'Three.js 3D 리그',
          detail: '21관절 · 28종 체형 모프 · SpringBone 물리 · 다각도 회전.',
        },
        {
          id: 'tests',
          icon: 'checkCircle',
          value: '매 변경',
          label: '자동 시험',
          detail: '변경할 때마다 단위 · API · RBAC · 모바일 WebGL E2E 시험을 돌립니다.',
        },
        {
          id: 'apis',
          icon: 'cloud',
          value: '4 APIs',
          label: 'Google Cloud',
          detail: 'Google AI API · Weather API v1 · Places API (New) · Street View.',
        },
      ],
      benchmarkTitle: '런타임 규격',
      specs: [
        {
          id: 'webp',
          icon: 'imageMinus',
          shortLabel: 'WEBP -96%',
          label: '이미지 경량 파이프라인',
          valueText: '582→24 KB',
          detail: '예시 사진 1장을 기기에서 알파 WebP 변환 · EXIF 제거(582 KB → 24 KB, -96%).',
        },
        {
          id: 'edge',
          icon: 'zap',
          shortLabel: 'HTTP/3 EDGE',
          label: '엣지 전송 규격',
          valueText: 'Brotli · WebP',
          detail: 'Vite 8 코드 스플리팅과 불변 해시 엣지 캐시 헤더.',
        },
        {
          id: 'rig3d',
          icon: 'box',
          shortLabel: '21-BONE 3D',
          label: 'Three.js 3D 리그',
          valueText: '21관절 · 다각도',
          detail: '21관절 · 28모프 · SpringBone 물리 · 11슬롯 · 다각도 회전.',
        },
        {
          id: 'qa',
          icon: 'checkCircle',
          shortLabel: 'AUTO TESTS',
          label: '자동 시험',
          valueText: '매 변경',
          detail: 'oxlint · TS 7 strict · RBAC API · 모바일 WebGL Playwright E2E.',
        },
      ],
      pillarLabels: [...SPECS_3D_PILLAR_LABELS],
      pillars3d: [
        {
          index: 0,
          label: 'WEBP -96%',
          value: '582→24 KB',
          title: '01 클라이언트 · 이미지 경량화',
          detail: '예시 옷 사진 1장을 기기에서 582 KB → 24 KB 알파 WebP(-96%)로 압축했습니다.',
          normalizedHeight: 0.96,
        },
        {
          index: 1,
          label: 'HTTP/3 EDGE',
          value: 'HTTP/3 · Brotli',
          title: '02 엣지 · 정적 전송 규격',
          detail: 'Vite 8 ESM 코드 스플리팅, 불변 해시 캐시 및 Cloudflare Workers 글로벌 전송.',
          normalizedHeight: 0.78,
        },
        {
          index: 2,
          label: 'GZIP API',
          value: 'Express 5 · Gzip',
          title: '03 게이트웨이 · API 런타임',
          detail: 'JSON Gzip 응답 압축 미들웨어, 엄격한 스키마 경계 검증 및 라우트 레이트 리밋.',
          normalizedHeight: 0.72,
        },
        {
          index: 3,
          label: '21-BONE 3D',
          value: '21관절 · 28모프',
          title: '04 코어 · Three.js 3D 리그',
          detail: 'Three.js 0.187 WebGL2 스켈레탈 모션, SpringBone 의류 물리 및 다각도 피팅.',
          normalizedHeight: 0.88,
        },
        {
          index: 4,
          label: 'LOCAL-FIRST',
          value: 'IndexedDB + SQL',
          title: '05/06 데이터 · 오프라인 동기화',
          detail: 'IndexedDB 낙관적 로컬 큐, Cloud SQL PostgreSQL 및 20분 TTL 기상 캐시.',
          normalizedHeight: 0.82,
        },
        {
          index: 5,
          label: 'AUTO TESTS',
          value: '매 변경',
          title: '07 거버넌스 · 자동 시험',
          detail: 'oxlint · TS 7 strict · 단위 · API · RBAC · E2E 자동 시험.',
          normalizedHeight: 0.92,
        },
      ],
      cards: [
        {
          id: 'runtime',
          icon: 'globe',
          eyebrow: '01 클라이언트',
          metric: 'React 19 · TS 7',
          title: '웹 SPA · 번들러',
          detail: 'React 19 · TypeScript 7 strict · Vite 8 ESM 스플리팅 및 페인트 후 우선순위 로딩.',
          boundary: '클라이언트',
        },
        {
          id: 'mobile',
          icon: 'smartphone',
          eyebrow: '01/02 하이브리드',
          metric: 'Capacitor 8',
          title: 'iOS · Android · Edge',
          detail: '단일 웹 코드베이스로 iOS · Android 햅틱 · 카메라 브리지 및 HTTP/3 배포.',
          boundary: '하이브리드',
        },
        {
          id: 'backend',
          icon: 'server',
          eyebrow: '03/06 서버',
          metric: 'Express 5 · SQL',
          title: 'Gzip API · 저장소',
          detail: 'Express 5 Gzip JSON API, Cloud SQL PostgreSQL 및 IndexedDB 동기화.',
          boundary: 'API/DB',
        },
        {
          id: 'three',
          icon: 'box',
          eyebrow: '04 코어 3D',
          metric: 'Three.js 0.187',
          title: 'WebGL2 모션 엔진',
          detail: '21관절 리그 · SpringBone 물리 · 28종 체형 모프 및 SwiftShader 자동 복구.',
          boundary: 'WebGL2',
        },
        {
          id: 'ai',
          icon: 'sparkles',
          eyebrow: '04/06 추론',
          metric: '엔터프라이즈 AI',
          title: '다각도 VTON 파이프라인',
          detail: '유료 2K 레이어드 합성, 다각도 자동 검수 및 11슬롯 메타데이터 태깅(Google API 약관 적용).',
          boundary: 'API 약관',
        },
        {
          id: 'maps',
          icon: 'mapPin',
          eyebrow: '04 Geo API',
          metric: 'Google Maps',
          title: '기상 · 장소 · 거리뷰',
          detail: 'Weather API v1 · Places API (New) 최소 FieldMask 및 미저장 거리뷰 프록시.',
          boundary: '프록시',
        },
      ],
    },
    journey: {
      badge: '6컷 AI 여정',
      autoPlayLabel: '자동',
      pausePlayLabel: '정지',
      prevLabel: '이전',
      nextCutLabel: '다음',
      nextStepLabel: '페인포인트',
      cuts: [
        {
          id: 'buy',
          num: '01',
          icon: 'shoppingBag',
          shortTitle: '중복 확인',
          title: '사기 전 중복 확인',
          status: 'live',
          statusLabel: '작동 중',
          shortStatusLabel: '작동 중',
          imageSrc: '/assets/journey/clay-cut-01-v1.webp',
          imageAlt: '보유 코트와 착용 기록을 비교하는 클레이 캐릭터',
          speechBubble: '“비슷한 코트가 이미 2벌 있어요.”',
          apiChips: ['중복 확인'],
          detail: '새 옷을 사기 전에 내 옷장과 먼저 비교해 충동구매를 줄입니다.',
        },
        {
          id: 'scan',
          num: '02',
          icon: 'camera',
          shortTitle: '사진 등록',
          title: '사진 등록 · 택 스캔',
          status: 'hybrid',
          statusLabel: '베타',
          shortStatusLabel: '베타',
          imageSrc: '/assets/journey/clay-cut-02-v1.webp',
          imageAlt: '울 코트 택을 스캔해 세탁법을 불러오는 클레이 캐릭터',
          speechBubble: '“찍기만 하면 정리부터 세탁법까지.”',
          apiChips: ['자동 정리'],
          detail: '사진을 찍으면 종류별로 정리합니다. 택과 모델명을 읽어 세탁법을 불러오는 기능은 베타입니다.',
        },
        {
          id: 'weather',
          num: '03',
          icon: 'umbrella',
          shortTitle: '날씨 코디',
          title: '내 동네 날씨 코디',
          status: 'live',
          statusLabel: '작동 중',
          shortStatusLabel: '작동 중',
          imageSrc: '/assets/journey/clay-cut-03-v1.webp',
          imageAlt: '비 오는 거리 위에서 우산을 든 클레이 캐릭터',
          speechBubble: '“비 오는 오늘, 우리 동네에서 미리 입어봐요.”',
          apiChips: ['날씨'],
          detail: '지금 있는 곳의 날씨와 거리 배경에 맞춰 여러 겹 코디를 미리 확인합니다.',
        },
        {
          id: 'share',
          num: '04',
          icon: 'share2',
          shortTitle: '캘린더',
          title: '앱 안 코디 캘린더',
          status: 'live',
          statusLabel: '작동 중',
          shortStatusLabel: '작동 중',
          imageSrc: '/assets/journey/clay-cut-04-v1.webp',
          imageAlt: '캘린더 룩북을 정리하는 클레이 캐릭터',
          speechBubble: '“오늘 입은 옷을 캘린더에 바로 기록.”',
          apiChips: ['캘린더'],
          detail: '앱에 기록한 코디를 한 번에 Google Calendar에 추가하거나 .ics로 내보냅니다. SNS 아이템 태그는 예정입니다.',
        },
        {
          id: 'care',
          num: '05',
          icon: 'truck',
          shortTitle: '세탁 · 세탁소',
          title: '세탁법 · 주변 세탁소',
          status: 'live',
          statusLabel: '작동 중',
          shortStatusLabel: '작동 중',
          imageSrc: '/assets/journey/clay-cut-05-v1.webp',
          imageAlt: '세탁 기호를 확인하고 세탁물을 챙기는 클레이 캐릭터',
          speechBubble: '“세탁법 확인하고 가까운 세탁소까지.”',
          apiChips: ['세탁'],
          detail: '소재별 세탁법과 함께 주변 세탁소 지도와 외부 세탁 서비스 링크 안내를 제공합니다. 앱 내 방문수거 신청(데모 전용) — 준비 완료 · 공개 전',
        },
        {
          id: 'resale',
          num: '06',
          icon: 'badgeCheck',
          shortTitle: '판매 키트',
          title: '판매 키트 · 기부 기록',
          status: 'live',
          statusLabel: '작동 중',
          shortStatusLabel: '작동 중',
          imageSrc: '/assets/journey/clay-cut-06-v1.webp',
          imageAlt: '영수증 태그가 붙은 재킷을 거래하는 클레이 캐릭터',
          speechBubble: '“사진과 이력으로 판매 글 완성.”',
          apiChips: ['리셀'],
          detail: '구매 증빙과 관리 이력에서는 카드 · 주문번호, 연락처, 주소, 바코드, 매장명, 정확한 날짜를 뺍니다. 직접 쓴 글과 사진은 올리기 전에 확인하세요. 앱 내 판매는 예정입니다.',
        },
      ],
    },
    painPoints: {
      eyebrow: '흩어진 옷장 경험',
      heading: '옷을 사고 입고 정리할 때 겪는 6가지 불편',
      bottleneckTitle: '왜 매일 쓰지 못할까: 6개로 쪼개진 앱',
      bottleneckDetail:
        '옷장, 피팅, 날씨, 세탁, 중고 앱이 따로 움직여 기록이 이어지지 않습니다. 사진 보안을 기본으로 한 하나의 앱에 이 과정을 묶었습니다.',
      items: [
        {
          id: 'pain-dup',
          icon: 'shoppingBag',
          code: 'PAIN 01',
          metric: '1년 미착용 22~25% (JCE ’25, 플랑드르 n=156 · NL)',
          title: '기억 의존 중복 구매',
          detail: '실측 조사에서 1년 넘게 안 입은 옷이 22~25%였습니다(Vermeyen et al., 2025). 가진 옷을 못 보면 비슷한 옷을 또 사기 쉽습니다.',
        },
        {
          id: 'pain-return',
          icon: 'box',
          code: 'PAIN 02',
          metric: '미국 소매 전체 반품 $849.9B (NRF 2025)',
          title: '내 옷과 안 맞는 온라인 반품',
          detail: '미국 소매 전체 반품이 $849.9B(NRF 2025)였으며, 집에 있는 옷과 기장 · 색감을 미리 맞춰보기 어렵습니다.',
        },
        {
          id: 'pain-layer',
          icon: 'layers',
          code: 'PAIN 03',
          metric: '단품 1벌 정면',
          title: '레이어드 · 측후면 검증 불가',
          detail: '기존 AI 피팅은 정면 1벌만 입혀볼 수 있어 4겹 이상 실제 외출 코디를 확인하기 어렵습니다.',
        },
        {
          id: 'pain-tpo',
          icon: 'cloudRain',
          code: 'PAIN 04',
          metric: '앱 4개 분산',
          title: '날씨 · 장소와 따로 노는 코디',
          detail: '날씨, 지도, 옷장 앱을 따로 열어야 해 아침마다 옷 고르는 부담이 큽니다.',
        },
        {
          id: 'pain-privacy',
          icon: 'lock',
          code: 'PAIN 05',
          metric: '원본 무방비 전송',
          title: '얼굴 · GPS · 실내 프라이버시 불안',
          detail: '얼굴 사진과 집 위치(EXIF)가 외부 서버에 올라가거나 AI 학습에 쓰일까 불안합니다.',
        },
        {
          id: 'pain-resale',
          icon: 'refreshCw',
          code: 'PAIN 06',
          metric: '자산 동결',
          title: '세탁 방치 · 중고 리셀 번거로움',
          detail: '다시 사진 찍고 치수 재는 일이 귀찮아 안 입는 옷을 그대로 두게 됩니다.',
        },
      ],
    },
    mission: {
      eyebrow: '미션',
      badge: '인벤토리',
      slogan: '가진 옷은 더 잘 입고, 잠든 옷은 현금과 기부로',
      headingLead: '가진 옷은 더 잘 입고, ',
      headingAccent: '잠든 옷은 현금과 기부로',
      commitments: [
        { id: 'wear', icon: 'shirt', num: '01', title: '내 옷 먼저', tag: '코디', detail: '가진 옷으로 먼저 코디합니다.' },
        { id: 'cpw', icon: 'barChart', num: '02', title: '옷장 가치', tag: '비용', detail: '1회 착용 비용과 안 입는 옷을 파악합니다.' },
        { id: 'resale', icon: 'badgeCheck', num: '03', title: '판매 키트', tag: '작동 중', detail: '증빙에서 결제 · 연락 정보를 뺌 · 직접 쓴 글은 확인 필요' },
      ],
      centerKicker: 'iNVTRY LOOP',
      centerTitle: '의류 관리 흐름',
      centerSub: '인벤토리 관리',
      autoPlayLabel: '자동',
      pausePlayLabel: '정지',
      loopNodes: [
        { id: 'closet', icon: 'shirt', num: '01', title: '옷장 정리', subtitle: '정리', detail: '배경을 지우고 종류별로 깔끔하게 정리합니다.' },
        { id: 'weather', icon: 'cloudSun', num: '02', title: '실시간 날씨', subtitle: '도시', detail: '지금 있는 도시의 기온과 거리를 반영합니다.' },
        { id: 'avatar', icon: 'personStanding', num: '03', title: '레이어드 피팅', subtitle: '4겹+', detail: '셔츠부터 롱코트까지 여러 겹을 미리 입어봅니다.' },
        { id: 'calendar', icon: 'calendar', num: '04', title: '착용 기록', subtitle: '캘린더', detail: '날짜별로 오늘 입은 코디를 기록합니다.' },
        { id: 'cpw', icon: 'coins', num: '05', title: '가치 · 리셀', subtitle: '판매 · 기부', detail: '1회 착용 비용을 보고 안 입는 옷을 정리합니다.' },
      ],
      exits: [
        { id: 'resale', icon: 'badgeCheck', title: '판매 키트', subtitle: '작동 중', detail: '기부처 두 곳을 안내하고 기부 완료를 기록합니다.' },
        { id: 'purchase', icon: 'shoppingBag', title: '꼭 필요한 구매', subtitle: '중복 방지', detail: '옷장에 정말 없는 옷만 골라 추천합니다.' },
      ],
      nextLabel: '비즈니스 모델',
    },
    vision: {
      eyebrow: '비즈니스 모델',
      heading: '4가지 수익 모델',
      irBadge: '서울',
      quote: '',
      roadmapTitle: '로드맵',
      milestones: [
        { id: 'stage-1', icon: 'checkCircle', phase: '1단계', status: 'done', title: '레이어드 피팅 · 온디바이스 피부톤', tag: '작동 중', detail: '여러 겹 가상 피팅, 자동 분류, 기기 내 피부톤 분석.' },
        { id: 'stage-2', icon: 'shieldCheck', phase: '2단계', status: 'done', title: '캘린더 · 의류 케어 · 데이터 백업', tag: '작동 중', detail: '코디 캘린더, 여행 패킹, 소재 케어, 주변 세탁소 지도와 외부 세탁 서비스 링크 안내, 데이터 백업, 계정 삭제(예외는 /privacy/).' },
        { id: 'stage-3', icon: 'rocket', phase: '3단계', status: 'active', title: '방문수거 · 브랜드 VTON API', tag: '준비 완료 · 공개 전', detail: '방문수거 신청은 데모에서만 볼 수 있습니다. 파트너 API는 샌드박스 전용이며 기본값은 꺼짐입니다.' },
      ],
      moatsTitle: '강점',
      moats: [
        { id: 'mvp', icon: 'smartphone', title: '웹 · 모바일', tag: '작동 중', detail: '웹은 테스터가 지금 쓸 수 있고, Android는 테스트 중이며, iOS는 준비 중입니다.' },
        { id: 'layer360', icon: 'layers', title: '다중 레이어드', tag: '4겹+', detail: '셔츠부터 롱코트까지 겹쳐 입기.' },
        { id: 'provenance', icon: 'badgeCheck', title: '판매 키트', tag: '작동 중', detail: '증빙에서 결제 · 연락 정보를 뺌 · 직접 쓴 글은 확인 필요' },
        { id: 'privacy', icon: 'lock', title: '온디바이스 보안', tag: '기기 내', detail: '피부톤은 기기 내 분석 · AI 기능 정보 전송은 동의 후에만.' },
      ],
      nextToBmLabel: '비즈니스 모델',
      revenueTitle: '4가지 수익 모델',
      revenueNote: '공개 요약본 · 상세 요금 · 수수료율 · 단위 경제성은 투자자 인증 후 공개됩니다',
      revenuePillars: [
        {
          id: 'pro',
          icon: 'crown',
          num: '01',
          title: 'iNVTRY Pro 구독',
          mechanism: 'Pro 구독 · 비공개',
          detail:
            '다각도 여러 겹 가상 피팅, 실시간 거리 배경, 1회 착용 비용 분석과 세탁 · 관리 안내를 제공합니다.',
        },
        {
          id: 'affiliate',
          icon: 'shoppingBag',
          num: '02',
          title: '갭(Gap) 커머스',
          mechanism: '파트너 커머스',
          detail:
            '옷장에 정말 없는 한 벌만 골라 내 옷과 미리 맞춰본 뒤, 제휴 브랜드 · 스토어로 연결해 중복 구매와 반품을 줄입니다.',
        },
        {
          id: 'resale-bm',
          icon: 'badgeCheck',
          num: '03',
          title: '앱 내 방문수거 신청',
          mechanism: '준비 완료 · 공개 전',
          detail:
            '주변 세탁소 지도와 외부 링크는 작동합니다. 방문수거는 데모로만 볼 수 있으며 회원 신청은 받지 않습니다.',
        },
        {
          id: 'b2b-sdk',
          icon: 'server',
          num: '04',
          title: '브랜드 VTON 파트너 API',
          mechanism: '준비 완료 · 공개 전',
          detail:
            '브랜드 가상 피팅은 샌드박스에서만 테스트할 수 있습니다. API는 기본적으로 꺼져 있습니다.',
        },
      ],
      businessModel: {
        eyebrow: 'ALL-IN-ONE WARDROBE FLOW',
        headline: '구독 · 맞춤 쇼핑 · 인증 리셀 · 브랜드 제휴로 이어지는 수익 구조',
        funnelTitle: '매일 쓰고 되파는 4단계',
        funnelSteps: [
          { step: '01', label: '기기 내 촬영 · 정리', value: '로컬 처리' },
          { step: '02', label: '매일 쓰는 옷장', value: '데일리 습관' },
          { step: '03', label: '구독 · 맞춤 코디', value: '구독 전환' },
          { step: '04', label: '안 입는 옷 리셀', value: '판매 · 기부' },
        ],
        costTitle: '서버 비용을 줄이는 3가지 구조',
        marginValue: 'IR 공개',
        marginLabel: '단위 경제성',
        costDefenses: [
          {
            title: '온디바이스 WASM 처리',
            metric: '클라이언트 우선',
            detail: '의류 배경 제거 · EXIF 제거 · 피부톤 분석을 기기 안에서 처리해 서버 연산 부담을 줄입니다.',
          },
          {
            title: 'WebP 초경량 전송 압축',
            metric: '582→24 KB',
            detail: '예시 사진 1장을 582 KB → 24 KB WebP로 줄이고 IndexedDB 로컬 캐시로 열람합니다.',
          },
          {
            title: '같은 코디 캐시 재사용 · 사용량 관리',
            metric: '스마트 캐시',
            detail: '이미 입어본 코디는 저장된 결과를 다시 불러와 AI 비용을 줄이고, 요금제별 월 사용 한도를 둡니다.',
          },
        ],
        footnote: '* 상세 요금 · 수수료율 · 단위 경제성은 아래 투자자 접근 코드 인증 후 공개됩니다.',
      },
      faqTitle: '자주 묻는 질문',
      faqs: [
        {
          id: 'faq-privacy',
          question: '얼굴 사진이 서버로 전송되나요?',
          answer: `동의하신 경우에만 보내요. ${FACE_PHOTO_NOTICE.ko} 의류 사진은 기기에서 WebP로 바꾸며 EXIF · GPS 정보를 지워요.`,
        },
        {
          id: 'faq-vton',
          question: '2D VTON과 Three.js 3D의 역할 차이는 무엇인가요?',
          answer: '여러 겹을 실사로 입어보는 다각도 피팅은 2D VTON이 맡고, 옷감의 움직임과 실시간 날씨 우산 연출은 Three.js 3D가 처리합니다.',
        },
        {
          id: 'faq-platform',
          question: '어떤 기기에서 사용할 수 있나요?',
          answer: '웹은 테스터가 지금 쓸 수 있고, Android는 테스트 중이며, iOS는 준비 중입니다. React 19 · Capacitor 8 단일 코드베이스로 오프라인 IndexedDB 옷장을 지원합니다.',
        },
        {
          id: 'faq-partner',
          question: '패션 브랜드 제휴나 투자 문의는 어떻게 하나요?',
          answer: '브랜드 VTON API는 준비 완료 · 공개 전 상태로 샌드박스 전용입니다. 파일럿과 IR 문의는 raymond@ainvtry.com으로 보내주세요.',
        },
      ],
      backToMissionLabel: '여정',
      founderRole: '창업자 · 대표',
      teamTitle: '창업팀',
      founderBio:
        '서울에서 Ainvtry를 시작해 다각도 가상 피팅 앱부터 기기 내 개인정보 보호 처리, Google Cloud 백엔드까지 제품 전체를 직접 설계하고 AI 팀과 함께 개발했습니다.',
      founderStatus: '1인 개발 + α(AI 팀), 법인 설립 준비 중',
      hiringTitle: '채용 예정',
      hiringRoles: [
        { title: 'AI 비전 리드', focus: '다각도 가상 피팅 품질 개선' },
        { title: '클라우드 · 보안 엔지니어', focus: '클라우드 암호화 · 보안 인프라' },
        { title: '패션 제휴 · 성장 리드', focus: '브랜드 · 세탁 제휴' },
      ],
      hqLabel: '거점',
      hqValue: '서울',
      domainLabel: '웹',
      stackSummaryLabel: '핵심',
      stackSummaryValue: '디지털 옷장 · 리셀',
      directCta: '창업자 메일',
      overviewCta: '한 장 소개',
      irDeckCta: '사업기획서',
    },
    footer: {
      rights: `© ${copyrightYears()} Ainvtry. All rights reserved.`,
      newsletter: '뉴스레터 받기',
      newsletterShort: '뉴스레터',
      privacy: '개인정보처리방침',
      terms: '이용약관',
    },
    newsletter: {
      kicker: '뉴스레터',
      title: 'iNVTRY 뉴스레터 받기',
      subtitle: '프라이빗 베타 초대와 새 기능 소식을 이메일로 보내 드립니다.',
      inlineTitle: '뉴스레터 받기',
      inlineSubtitle: '프라이빗 베타 초대 · 주요 업데이트 소식.',
      emailLabel: '이메일 주소',
      emailPlaceholder: 'name@example.com',
      consentLabel: '뉴스레터 발송을 위한 이메일 수집 · 이용에 동의하며 언제든 수신 거부할 수 있습니다.',
      submitLabel: '인증코드 받기',
      submittingLabel: '인증코드 발송 중…',
      closeLabel: '뉴스레터 창 닫기',
      privacyNote: '광고성 스팸 없음 · 본인 이메일 인증 필수 · 메일 안의 링크로 언제든 수신 거부할 수 있어요.',
      invalidEmailError: '올바른 이메일 주소를 입력해 주세요.',
      consentRequiredError: '이메일 수신 및 개인정보 수집 동의에 체크해 주세요.',
      rateLimitedError: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
      genericError: '요청 처리 중 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.',
      successTitle: '이메일 인증 및 구독이 완료되었습니다',
      successBody: '이메일 소유 확인이 완료되었습니다. 프라이빗 베타 초대와 주요 릴리스 소식을 보내 드리겠습니다.',
      alreadyTitle: '이미 구독 중인 이메일입니다',
      alreadyBody: '입력하신 주소는 이미 인증이 완료되어 iNVTRY 뉴스레터에 등록되어 있습니다.',
      offlineTitle: '이 기기에 구독 요청을 임시 저장했습니다',
      offlineBody: '현재 서버와 연결할 수 없어 아래 버튼으로 다시 시도하거나 확인 메일을 보내 주시면 바로 등록해 드립니다.',
      mailtoFallbackCta: '이메일로 구독 신청 보내기',
      doneCta: '확인',
      unsubscribeCta: '수신 거부',
      unsubscribedNotice: '뉴스레터 수신 거부가 처리되었습니다.',
      unsubscribedDeviceOnlyNotice:
        '이 기기에 남은 주소를 지웠습니다. 여기서는 서버에 연결할 수 없어 수신 거부가 됐는지는 확인하지 못했습니다.',
      unsubscribeConfirmationSentNotice: '요청을 받았어요. 이 주소로 소식을 받고 있다면 확인 메일이 갑니다. 몇 분 안에 오지 않으면 다시 눌러 주세요.',
      unsubscribeLinkRequiredNotice: '보안을 위해 메일 주소만으로는 바로 수신 거부할 수 없어요. 받은 뉴스레터 메일 아래에 있는 수신 거부 링크를 이용해 주세요.',
      unsubscribeInvalidLinkNotice: '이 수신 거부 링크는 더 이상 사용할 수 없어요. 아래 버튼을 눌러 새 확인 메일을 받아 주세요.',
      unsubscribeOldLinkNotice: '이메일을 적고 맨 아래 수신 거부를 누르면 확인 메일을 보내 드려요. 같은 주소로 로그인되어 있다면 바로 처리돼요.',
      sendUnsubscribeLinkCta: '수신 거부 확인 메일 보내기',
      changeEmailCta: '다른 이메일로 변경',
      verifyTitle: '이메일 인증을 완료해 주세요',
      verifySubtitle: '입력하신 주소로 6자리 인증코드와 원클릭 인증 링크를 보냈습니다. (10분 유효)',
      verifyCodeLabel: '6자리 인증코드',
      verifyCodePlaceholder: '000000',
      verifySubmitLabel: '인증 완료하고 구독하기',
      verifyingLabel: '인증 확인 중…',
      resendCta: '인증코드 재발송',
      resendCooldownTemplate: '{sec}초 후 재발송 가능',
      resentNotice: '요청을 받았어요. 인증을 기다리는 주소라면 새 인증코드가 갑니다. 몇 분 안에 오지 않으면 다시 눌러 주세요.',
      invalidCodeError: '인증코드 6자리가 일치하지 않습니다. 다시 확인해 주세요.',
      expiredCodeError: '인증코드 유효시간(10분)이 만료되었습니다. 재발송 버튼을 눌러 주세요.',
      attemptsExceededError: '인증 시도 횟수를 초과했습니다. 인증코드를 다시 발송해 주세요.',
      deliveryNotConfiguredError: '인증 메일 발송 서버(RESEND_API_KEY)가 아직 설정되지 않았습니다. 관리자에게 문의해 주세요.',
      verifyLinkHint: '또는 수신한 메일 안의 인증 버튼을 눌러 바로 완료할 수도 있습니다.',
    },
    legal: {
      closeLabel: '안내 닫기',
      updatedAt: '시행일 2027년 1월 25일 (2026년 12월 26일 공고) · ainvtry.com',
      privacyTitle: '개인정보처리방침',
      privacySections: [
        {
          heading: '1. 얼굴 사진과 피부톤 분석',
          body: '피부톤은 기기 안에서만 분석하고, 얼굴 사진은 기기에 저장합니다. 앱에서 동의한 경우에만 온보딩 추정 시 올린 사진과 성별 · 연령대 힌트를 서버를 거쳐 Google Gemini로 보내 사진에서 추정할 수 있을 때 성별 · 연령대 · 키 · 몸무게 · 체지방률 · 체형을 미리 채우고, 실사 가상 피팅 시 얼굴 사진, 키 · 몸무게 등 신체 · 프로필 정보, 옷 사진을 보냅니다. 온보딩 추정에 쓴 사진은 서버에 저장하지 않습니다. 2026년 12월 25일부터 만든 피팅 결과는 24시간이 지나면 정기적으로 정리합니다.',
        },
        {
          heading: '2. OAuth 토큰 관리 및 스토리지 접근 권한 분리',
          body: '웹에서는 Google 로그인을 사용할 수 있습니다. Apple 로그인은 준비 중입니다. Google 로그인 시 서버가 OIDC 서명을 직접 검증하며 외부 IdP Access/Refresh 토큰은 저장하지 않고 미검증 이메일 자동 병합을 금지합니다. 내부 세션은 HttpOnly 쿠키와 Rate Limit으로 보호되며, 모든 옷장 API 및 파일 스토리지는 사용자별 테넌트 권한 검증으로 타 계정 접근을 차단합니다.',
        },
        {
          heading: '3. Google Gemini를 통한 AI 처리',
          body: '앱에서 동의한 경우에만 Google Gemini로 다음 정보를 보냅니다. 온보딩 추정(올린 사진과 성별 · 연령대 힌트), 실사 피팅(얼굴 사진, 키 · 몸무게 등 신체 · 프로필 정보, 입혀 볼 옷 사진), 옷 등록 · 인식(옷 사진, 상품 링크, 상표 · 세탁 라벨, 화면 캡처), 오늘의 코디 제안(옷장 목록, 장소 이름, 날씨, 퍼스널 컬러), 옷장 질문 대화(질문, 이전 대화, 옷장 목록, 날씨), 실물 · 구매 확인(라이브 촬영 사진과 구매 영수증 사진), 사용 제보(제보 내용과 기기 · 앱 진단 정보, 분류와 수정용). 공유 옷장에서는 동의하지 않은 회원의 옷을 빼고 보냅니다. 동의하지 않으면 저희 Google Gemini로는 보내지 않습니다(직접 연결한 AI 계정은 그 계정으로 계속 동작합니다). 동의하지 않아도 옷 직접 입력, 기기 내 배경 제거, 날씨 · 옷장 규칙 기반 코디 제안, 플랫레이 룩북은 그대로 쓸 수 있습니다. 대신 사진으로 옷 인식, 옷장 질문 대화, 실사 피팅, 실물 확인은 동작하지 않습니다. 동의는 계정 설정에서 언제든 철회할 수 있습니다. 전체 방침은 ainvtry.com/privacy/에 있습니다.',
        },
        {
          heading: '4. 계정 삭제 · 예외 보관 및 문의',
          body: '계정 설정에서 계정을 삭제하면 계정 · 기록 데이터와 로그인 정보는 바로 삭제합니다. 사진 파일도 바로 삭제를 시도하고, 실패하면 다시 시도합니다. 클라우드 업체의 백업에는 백업이 만료될 때까지 사본이 남을 수 있습니다. 2026년 12월 25일부터 만든 피팅 결과는 24시간이 지나면 정기적으로 정리합니다. 다만 결제 기록(5년, 구독은 결제사 고객 번호만 지우고 내부 계정 번호 · 요금제 · 주문번호 · 금액 · 상태 · 결제사 구독 번호는 유지 — 상세는 /account-deletion/), 공유 옷장 항목, 익명 오류 제보, 호스팅 접속 로그, 뉴스레터 구독은 따로 처리됩니다. 자세한 내용은 ainvtry.com/privacy/ 와 ainvtry.com/account-deletion/ 을 보세요. 문의: raymond@ainvtry.com.',
        },
      ],
      termsTitle: '이용약관',
      termsSections: [
        {
          heading: '1. 서비스 범위',
          body: 'Ainvtry(ainvtry.com, 제품명 A inventory)는 디지털 옷장 관리, 의류 자동 분류, 멀티앵글 가상 피팅, Three.js 3D 모션 연출, 세탁 케어 안내, 날씨 · 장소 맞춤 코디 계획 및 구매 이력 기반 판매 글 준비 도구를 제공합니다(앱 내 판매는 예정).',
        },
        {
          heading: '2. 사용자 콘텐츠 소유권',
          body: '사용자가 등록한 모든 의류 사진, 코디 기록, 구매 이력의 소유권은 전적으로 사용자에게 있습니다. Ainvtry는 사용자가 요청한 기능을 처리하고 표시하는 데 필요한 제한적 기술 권한만 사용합니다.',
        },
        {
          heading: '3. 미리보기 및 세탁 안내 참고 기준',
          body: '가상 피팅 이미지, 코디 설명, 세탁 케어 안내는 의사결정을 돕기 위한 참고 자료이며, 브랜드별 실제 의류 치수나 제조사 세탁 라벨을 대체하지 않습니다. 피팅 그림은 AI가 만든 결과이며, 실제 옷의 크기나 입은 모습과 다를 수 있습니다.',
        },
        {
          heading: '4. 운영자 정보',
          body: '운영: Ainvtry (창업자 Raymond Moon, 대한민국 서울). 문의: raymond@ainvtry.com.',
        },
        {
          heading: '5. 제3자 상표 고지',
          body: '© 2026 NVIDIA, the NVIDIA logo, and NVIDIA Inception are trademarks and/or registered trademarks of NVIDIA Corporation in the U.S. and other countries. NVIDIA Inception program 참여는 NVIDIA의 투자, 보증 또는 공식 파트너십을 의미하지 않습니다.',
        },
      ],
    },
    inception: {
      badgeAlt: 'NVIDIA Inception Program 공식 멤버 배지',
      heroLabel: 'Official Member',
      cardEyebrow: 'PROGRAM MEMBERSHIP',
      cardTitle: 'NVIDIA Inception Program',
      cardBody:
        'Ainvtry는 NVIDIA의 AI 스타트업 지원 프로그램인 NVIDIA Inception program 공식 멤버입니다.',
      legalAttribution:
        '© 2026 NVIDIA, the NVIDIA logo, and NVIDIA Inception are trademarks and/or registered trademarks of NVIDIA Corporation in the U.S. and other countries.',
    },
  },
};
