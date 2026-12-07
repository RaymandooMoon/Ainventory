import React from 'react';
import { createRoot } from 'react-dom/client';
import { DevHqApp } from './DevHqApp';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <DevHqApp />
    </React.StrictMode>
  );
}
