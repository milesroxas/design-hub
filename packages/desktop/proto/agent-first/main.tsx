// PROTOTYPE, thrown away once it is built into the app: the window with the agent first. Its folder's
// NOTES.md says how to run it.

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/tokens.css';
import '../../src/app.css';
import '../../src/chat.css';
import '../../src/canvas/canvas.css';
import '../../src/inspect/inspect.css';
import '../../src/panels.css';
import './window.css';
import { call } from '../../src/api.ts';
import { Combined } from './Combined.tsx';
import { Said } from './shared.tsx';

document.documentElement.classList.add('in-app');
// The mock's one chat waits on an answer, and would refuse to keep a hand edit.
void call('chat_answer', { chat: 'mock', id: 'k4', allow: true });
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <main className="window" aria-label="Design Hub">
      {/* In the app's own window the real ones are there. */}
      {!('__TAURI_INTERNALS__' in window) && (
        <div className="lights" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
      )}
      <Combined />
      <Said />
    </main>
  </StrictMode>,
);
