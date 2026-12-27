// Injected into every page `design-hub dev` serves (vite/desktop.ts), and in
// no build. It does nothing until the page is framed by the desktop app's own
// window, or opened with ?shot by `design-hub screenshot`.
import { appOrigin } from './frame';

const app = appOrigin();
if (app) void import('./bridge').then(({ connect }) => connect(app));
else if (new URLSearchParams(location.search).has('shot'))
  void import('./shot').then(({ settleForShot }) => settleForShot());
