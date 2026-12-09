export type StageId = 'hero' | 'studio' | 'architecture' | 'specs' | 'about';
export type ActiveStageId = Exclude<StageId, 'hero'>;
export type MoodMode = 'luxury' | 'aurora';
export type ThemeMode = 'dark' | 'light';

export interface StageInteractionState {
  studioSubtab: 'preview' | 'atelier' | 'intelligence';
  studioPreviewScreen: 'outfits' | 'closet' | 'calendar' | 'stats' | 'profile';
  studioPose: 'stand' | 'walk' | 'rain';
  studioModelMode: 'dressform' | 'mannequin';
  studioAngleRad: number;
  architectureSubtab: 'blueprint' | 'maps' | 'metrics' | 'privacy' | 'live-demo';
  architectureMetricsMode: 'kpi' | 'stack';
  architectureTier: number; // 0..6 (01 Client -> 07 Governance)
  architectureMode: 'mvp' | 'prod';
  architectureTechIndex: number | null; // 0..N active tech icon synced between 3D blades & HUD
  privacyShieldId: 'biometric' | 'oidc' | 'vault' | 'exif';
  googleApiIndex: number; // 0..5
  weatherMood: 'sunny' | 'rain' | 'wind';
  specsSubtab: 'fitting' | 'care';
  specsFocusedIndex: number; // 0..5
  aboutSubtab: 'journey' | 'mission' | 'founder' | 'connect';
  aboutJourneyIndex: number; // 0..5
  aboutLoopIndex: number; // 0..4
  aboutLoopPaused: boolean;
}

export const DEFAULT_STAGE_INTERACTION_STATE: Readonly<StageInteractionState> = {
  studioSubtab: 'atelier',
  studioPreviewScreen: 'outfits',
  studioPose: 'stand',
  studioModelMode: 'mannequin',
  studioAngleRad: 0,
  architectureSubtab: 'blueprint',
  architectureMetricsMode: 'kpi',
  architectureTier: 3, // 04 iNVTRY Core active by default
  architectureMode: 'mvp',
  architectureTechIndex: null,
  privacyShieldId: 'biometric',
  googleApiIndex: 0,
  weatherMood: 'rain',
  specsSubtab: 'fitting',
  specsFocusedIndex: 0,
  aboutSubtab: 'journey',
  aboutJourneyIndex: 0,
  aboutLoopIndex: 0,
  aboutLoopPaused: false,
};
