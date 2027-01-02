import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { Broken } from './Broken.tsx';
import './tokens.css';
import './app.css';
import './chat.css';
import './canvas/canvas.css';
import './inspect/inspect.css';
import './panels.css';
import './window.css';

// In the app the window has no title bar of its own: the headers hold the window's buttons.
const inApp = '__TAURI_INTERNALS__' in window;
if (inApp) document.documentElement.classList.add('in-app');

// The system's page menu (Reload, Back) belongs to a browser. Text keeps its own: copy, paste.
addEventListener('contextmenu', (event) => {
  const on = event.target instanceof Element ? event.target : null;
  const text = on?.closest('input, textarea') || !getSelection()?.isCollapsed;
  if (!text) event.preventDefault();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* `pnpm app` only, so it is never taken for the installed app. */}
    {inApp && import.meta.env.DEV && <div className="dev-band" data-tauri-drag-region />}
    <Broken>
      <App />
    </Broken>
  </StrictMode>,
);
