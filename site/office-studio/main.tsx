import React from 'react';
import { createRoot } from 'react-dom/client';
import { OfficeStudioEditorPage } from '/src/office-platform/OfficeStudioEditorPage.tsx';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <OfficeStudioEditorPage />
  </React.StrictMode>
);
