/**
 * Lazily loaded route pages shared by the app and site entry points.
 * Kept in a plain module so the entry files stay free of component declarations (fast refresh).
 */
import { lazy } from 'react';

export const FruitBoxGamePage = lazy(() => import('./minigame/FruitBoxGamePage.tsx'));
export const DevHqApp = lazy(() => import('./dev-hq/DevHqApp.tsx'));
export const ExecSuiteSlicePage = lazy(() =>
  import('./dev-hq/exec-slice/ExecSuiteSlicePage.tsx').then((m) => ({ default: m.ExecSuiteSlicePage }))
);
