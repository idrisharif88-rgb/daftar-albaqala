import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';

// Night follows the phone: dark while Android (or the browser) is in dark mode,
// and it switches live when the phone does. Set before the first paint so a
// night-mode phone never flashes white.
const night = window.matchMedia?.('(prefers-color-scheme: dark)');
const applyNight = () => document.documentElement.classList.toggle('ion-palette-dark', !!night?.matches);
applyNight();
night?.addEventListener?.('change', applyNight);

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
