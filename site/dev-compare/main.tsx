import React from 'react';
import { createRoot } from 'react-dom/client';
import { DevHqComparePage } from '/src/dev-hq/prototypes/DevHqComparePage.tsx';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <DevHqComparePage />
  </React.StrictMode>
);
