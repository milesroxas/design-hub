// Injected into every page `design-hub dev` serves (vite/desktop.ts), and in
// no build. It does nothing until the page is framed by the desktop app's own
// window, or opened with ?shot by `design-hub screenshot`.
import { APP_ORIGINS } from '../../core/desktop';

/** The window that frames this page, when it is the app's. */
function appOrigin(): string | null {
  if (window.parent === window) return null;
  // Every engine the app and its checks run on says who frames it; one that does not gets no bridge.
  const origin = location.ancestorOrigins?.[0];
  return origin && APP_ORIGINS.includes(origin) ? origin : null;
}

const app = appOrigin();
if (app) void import('./bridge').then(({ connect }) => connect(app));
else if (new URLSearchParams(location.search).has('shot'))
  void import('./shot').then(({ settleForShot }) => settleForShot());
