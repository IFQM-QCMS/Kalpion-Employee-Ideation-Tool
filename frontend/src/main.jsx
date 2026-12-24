import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';

/*
 * Staging builds (VITE_APP_ENV=staging) say so on every screen, so a tester never mistakes
 * the copy for the live site - and nobody signs in to staging thinking their work is real.
 * Production builds leave VITE_APP_ENV unset and none of this runs.
 */
if (import.meta.env.VITE_APP_ENV === 'staging') {
  document.title = `[STAGING] ${document.title}`;
  const ribbon = document.createElement('div');
  ribbon.textContent = 'STAGING · test copy, not the live site';
  ribbon.setAttribute('role', 'note');
  ribbon.style.cssText = [
    'position:fixed', 'left:50%', 'bottom:10px', 'transform:translateX(-50%)', 'z-index:2147483000',
    'background:#b35c00', 'color:#fff', 'font:600 11px/1 system-ui,sans-serif', 'letter-spacing:.06em',
    'padding:6px 12px', 'border-radius:999px', 'box-shadow:0 2px 8px rgba(0,0,0,.2)', 'pointer-events:none',
  ].join(';');
  document.body.appendChild(ribbon);
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
