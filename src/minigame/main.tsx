import { StrictMode } from 'react';
import { mountReactRoot } from '../utils/mountReactRoot.ts';
import FruitBoxGamePage from './FruitBoxGamePage.tsx';

const rootEl = document.getElementById('root');
if (rootEl) {
  mountReactRoot(
    rootEl,
    <StrictMode>
      <FruitBoxGamePage />
    </StrictMode>
  );
}
