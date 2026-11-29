// A studio site's client hub, at the root of a client's host: every project
// of that client, each a link to its own hub at /<project>/. Built by
// `studioConfig` (vite/plugin.ts). It wears the hub's neutral system look,
// and lists only what the server sends for this host, which is one client's.
import '@kit/base.css';
import '@kit/prefs';
import '../system.css';
import './hub.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ClientHub } from './ClientHub';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ClientHub />
  </StrictMode>,
);
