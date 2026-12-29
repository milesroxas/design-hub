// Runs in every frame of the app's window before the page's own scripts. In a frame (a page of
// the project's hub) it hands links that leave the hub to the app, which opens them in a plain
// window of their own, and tells the hub that the app takes its requests. It reads nothing of the
// page but whether it is drawn whole. In the app's own page it does nothing.
(() => {
  if (window.top === window) return;
  // The hub's buttons send their requests to the app's window (shell/ask.ts).
  window.__designHubAsks = true;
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
  // When the page is whole, so the app never shows one half drawn: something stands in it, nothing was
  // added for a moment, and its fonts and the pictures in view are in.
  const TICK = 50;
  const CALM = 3;
  // A page that never comes to rest shows this long after its first element.
  const MOST = 2500;
  let changed = true;
  let calm = 0;
  let since = 0;
  const watch = new MutationObserver(() => {
    changed = true;
  });
  watch.observe(document, { childList: true, subtree: true });
  const waits = (picture) => {
    if (picture.complete) return false;
    const { top, bottom, left, right } = picture.getBoundingClientRect();
    return bottom > 0 && right > 0 && top < innerHeight && left < innerWidth;
  };
  const say = (dh) => window.parent.postMessage({ dh }, '*');
  // Until something stands in it, the page takes the window's light or dark. It is then see-through, not a
  // plain white one in a dark window, for the frame or two before the cover is over it.
  const EITHER = 'light dark';
  const scheme = document.documentElement?.style;
  if (scheme) scheme.colorScheme = EITHER;
  const look = () => {
    if (document.querySelector('#root > *')) {
      if (!since && scheme?.colorScheme === EITHER) scheme.colorScheme = '';
      since ||= performance.now();
      const rests = !changed && document.fonts.status === 'loaded' && ![...document.images].some(waits);
      calm = rests ? calm + 1 : 0;
      changed = false;
      if (calm >= CALM || performance.now() - since > MOST) {
        watch.disconnect();
        return say('drawn');
      }
    }
    setTimeout(look, TICK);
  };
  // Said by the page that comes: a message from the one that leaves arrives without its frame.
  say('coming');
  look();
  addEventListener('pageshow', (event) => event.persisted && say('drawn'));
})();
