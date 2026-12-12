import React from 'react';
import { createRoot } from 'react-dom/client';
import { HqRoot } from '/src/hq/HqRoot.tsx';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HqRoot search={window.location.search} charmFlag={import.meta.env.VITE_HQ_CHARM} />
  </React.StrictMode>
);
