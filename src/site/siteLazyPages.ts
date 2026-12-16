/** Lazily loaded pages for the marketing site entry (kept out of main.tsx for fast refresh). */
import { lazy } from 'react';

export const FruitBoxGamePage = lazy(() => import('../minigame/FruitBoxGamePage.tsx'));
