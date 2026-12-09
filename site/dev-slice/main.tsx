import React from 'react';
import { createRoot } from 'react-dom/client';
import { ExecSuiteSlicePage } from '/src/dev-hq/exec-slice/ExecSuiteSlicePage.tsx';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ExecSuiteSlicePage />
  </React.StrictMode>
);
