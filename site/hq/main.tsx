import React from 'react';
import { createRoot } from 'react-dom/client';
import { ConnectPage } from '/src/hq/connect/ConnectPage.tsx';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConnectPage />
  </React.StrictMode>
);
