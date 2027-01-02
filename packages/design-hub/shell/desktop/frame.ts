// Whether the desktop app's own window frames this page. Another page that
// frames it gets nothing: no bridge, and no editor.
import { APP_ORIGINS, EDITOR_PARAM } from '../../core/desktop';

/** The window that frames this page, when it is the app's. */
export function appOrigin(): string | null {
  if (window.parent === window) return null;
  // Every engine the app and its checks run on says who frames it; one that does not gets no bridge.
  const origin = location.ancestorOrigins?.[0];
  return origin && APP_ORIGINS.includes(origin) ? origin : null;
}

/** Whether this page is a deck's editor, which is in the app's window alone and in no build. */
export const isEditor = () =>
  import.meta.env.DEV && new URLSearchParams(location.search).has(EDITOR_PARAM) && appOrigin() !== null;
