// Resolves on the node's own transitionend (not a child's) or after ms, whichever comes first.
export function afterTransition(node: Element | null, ms: number) {
  return new Promise<void>((resolve) => {
    if (!node) return resolve();
    let done = false;
    const finish = (e?: Event) => {
      if (e && e.target !== node) return;
      if (done) return;
      done = true;
      node.removeEventListener('transitionend', finish);
      resolve();
    };
    node.addEventListener('transitionend', finish);
    setTimeout(finish, ms + 60);
  });
}

export const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function trapTab(e: KeyboardEvent, root: HTMLElement) {
  if (e.key !== 'Tab') return;
  const list = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null);
  if (!list.length) return;
  const i = list.indexOf(document.activeElement as HTMLElement);
  if (e.shiftKey && i <= 0) {
    e.preventDefault();
    list.at(-1)?.focus();
  } else if (!e.shiftKey && (i === list.length - 1 || i === -1)) {
    e.preventDefault();
    list[0].focus();
  }
}

let pressInstalled = false;

// Menu items and rows press on pointerdown; buttons do it with :active alone.
export function installPressFeedback() {
  if (pressInstalled) return;
  pressInstalled = true;
  const lift = () => {
    for (const n of document.querySelectorAll('.is-pressed')) n.classList.remove('is-pressed');
  };
  document.addEventListener('pointerdown', (e) => {
    const b = (e.target as Element).closest?.('.menu-item, .list-row') as HTMLButtonElement | null;
    if (b && !b.disabled) b.classList.add('is-pressed');
  });
  document.addEventListener('pointerup', lift);
  document.addEventListener('pointercancel', lift);
  document.addEventListener('pointerleave', lift, true);
}

type Box = { top: number; bottom: number; left: number; right: number };

/**
 * Where a menu goes for its trigger. Below when it fits, above when it does
 * not, on the trigger's end or start edge and 8px inside the viewport. With
 * `within` (the card or panel the trigger sits in), the side that stays
 * inside it wins, and when neither does, the side that leaves it least. The
 * origin is the trigger's own edge, in the menu's pixels, so the menu grows
 * out of its button even when the viewport pushed it sideways.
 */
export function placeMenu(
  trigger: Box,
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
  align: 'start' | 'end',
  within?: Box | null,
) {
  const GAP = 4;
  const EDGE = 8;
  const below = trigger.bottom + GAP + menu.height;
  const above = trigger.top - GAP - menu.height;
  const fitsBelow = below <= viewport.height - EDGE;
  const fitsAbove = above >= EDGE;
  let down = fitsBelow || !fitsAbove;
  if (within && fitsBelow && fitsAbove) {
    const overBelow = Math.max(0, below - within.bottom);
    const overAbove = Math.max(0, within.top - above);
    down = overBelow <= overAbove;
  }
  const anchor = align === 'end' ? trigger.right : trigger.left;
  const wanted = align === 'end' ? trigger.right - menu.width : trigger.left;
  const left = Math.max(EDGE, Math.min(wanted, viewport.width - menu.width - EDGE));
  const x = Math.max(0, Math.min(anchor - left, menu.width));
  return {
    side: down ? ('below' as const) : ('above' as const),
    top: down ? trigger.bottom + GAP : above,
    left,
    origin: `${x}px ${down ? 'top' : 'bottom'}`,
  };
}
