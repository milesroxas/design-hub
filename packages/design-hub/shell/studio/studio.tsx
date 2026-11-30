// A studio site's studio hub, at the root of the studio's own host
// (`studio.<apex>`): every client of the studio and its projects, each with
// an Open that signs the Studio person in on the client's host (a handoff).
// Built apart from the client hub, below /_studio/ (`studioConfig` in
// vite/plugin.ts), so no client's host ever serves it. It wears the hub's
// neutral system look, as the client hub does.
import '@kit/base.css';
import '@kit/prefs';
import '../system.css';
import './hub.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { StudioHub } from './StudioHub';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StudioHub />
  </StrictMode>,
);
