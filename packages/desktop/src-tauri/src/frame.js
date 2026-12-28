// Runs in every frame of the app's window before the page's own scripts. In a frame (the
// project's hub) it tells the app's window where the frame is, since the two are different
// origins and the app cannot read a frame's address; and it hands links that leave the hub
// to the app, which opens them in a plain window of their own. It reads nothing of the page
// but its address, size and title. It also moves the frame when the app's window asks: back,
// forward, or to another page of the same hub, and tells the hub that the app takes its requests. In the app's own page it does nothing.
(() => {
  if (window.top === window) return;
  // The hub's buttons send their requests to the app's window (shell/ask.ts).
  window.__designHubAsks = true;
  const tell = () => {
    try {
      window.parent.postMessage(
        { dh: 'frame', href: location.href, width: innerWidth, height: innerHeight, title: document.title },
        '*',
      );
    } catch {}
  };
  for (const name of ['pushState', 'replaceState']) {
    const own = history[name];
    history[name] = function (...args) {
      const result = own.apply(this, args);
      tell();
      return result;
    };
  }
  for (const event of ['popstate', 'hashchange', 'load', 'resize', 'DOMContentLoaded']) addEventListener(event, tell);
  addEventListener(
    'click',
    (event) => {
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!link || event.defaultPrevented) return;
      const to = new URL(link.href, location.href);
      if (to.origin === location.origin || !/^https?:$/.test(to.protocol)) return;
      event.preventDefault();
      window.parent.postMessage({ dh: 'open', href: to.href }, '*');
    },
    true,
  );
  addEventListener('message', (event) => {
    if (event.source !== window.parent) return;
    const said = event.data;
    if (said?.dh === 'go' && (said.delta === -1 || said.delta === 1)) {
      history.go(said.delta);
    } else if (said?.dh === 'to' && typeof said.href === 'string') {
      const to = new URL(said.href, location.href);
      if (to.origin === location.origin) location.assign(to.href);
    }
  });
  tell();
})();
