import { useSyncExternalStore } from 'react';

// Theme, reduced motion and speed for the page, mirrored onto <html>
// (.dark-mode, [data-motion="reduce"]) so CSS and JS read one source.
// Also whether the comments button and pins are hidden, and whether Studio
// is in Client view: choices about the page a person is looking at, kept the
// same way as their theme.

export type Appearance = 'system' | 'light' | 'dark';

/** What the Lapse panel hands back when a project has it installed: its clock engine. */
export type LapseHandle = { engine: { setSpeed(x: number): void; getSpeed(): number } };

const root = document.documentElement;
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
const params = new URLSearchParams(location.search);
const urlReduce = params.get('motion') === 'reduce';
const listeners = new Set<() => void>();

const THEME_KEY = 'proto:theme';
const COMMENTS_KEY = 'proto:comments';
const CLIENT_VIEW_KEY = 'proto:client-view';

let appearance: Appearance = readAppearance();
let pinned: 'light' | 'dark' | null = null;
let commentsHidden = readStored(COMMENTS_KEY) === 'hidden';
let clientView = readStored(CLIENT_VIEW_KEY) === 'on';
let forceReduce = false;
let speed = 1;
let lapse: LapseHandle | null = null;

// A page opens in the system theme, so a reviewer sees what their OS asks for, until the person picks
// one (the sidebar's foot, or View): that choice is remembered per browser. ?theme= overrides both.
function readAppearance(): Appearance {
  const fromUrl = params.get('theme');
  if (fromUrl === 'light' || fromUrl === 'dark' || fromUrl === 'system') return fromUrl;
  const kept = readStored(THEME_KEY);
  return kept === 'light' || kept === 'dark' ? kept : 'system';
}

// Storage throws in a private window or with site data blocked: the page then runs on its defaults.
function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

function emit() {
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function applyTheme() {
  const shown = pinned ?? appearance;
  const dark = shown === 'dark' || (shown === 'system' && darkQuery.matches);
  // The browser chrome and native controls follow the app's theme, not the OS: the class decides. The
  // status bar takes the page's own dark background, so the top of a phone reads as one surface.
  root.style.colorScheme = dark ? 'dark' : 'light';
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', dark ? darkChrome() : lightChrome());
  if (dark === root.classList.contains('dark-mode')) return;
  root.classList.add('no-tx');
  root.classList.toggle('dark-mode', dark);
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('no-tx')));
}

/** The dark page background: the hub's own (.sys, --bg-primary), or a project's tokens on a prototype. */
const darkChrome = () => (root.classList.contains('sys') ? '#0b0c0e' : '#0c0e12');
/** The light one: the hub's paper, or white on a prototype. */
const lightChrome = () => (root.classList.contains('sys') ? '#f9f8f5' : '#ffffff');

function applyMotion() {
  if (motionQuery.matches || urlReduce || forceReduce) root.dataset.motion = 'reduce';
  else delete root.dataset.motion;
}

/**
 * Holds the page to one look whatever the person's own theme is, without
 * changing or storing that choice; null lets it go. A `Board` pins the look
 * its files export in, so what is on screen is what `pnpm export` writes.
 */
export function pinAppearance(next: 'light' | 'dark' | null) {
  if (next === pinned) return;
  pinned = next;
  applyTheme();
  emit();
}

/** The look `?theme=` asks for, when it names one: what an export of this page is written in. */
export const urlAppearance = (): 'light' | 'dark' | null => {
  const asked = params.get('theme');
  return asked === 'light' || asked === 'dark' ? asked : null;
};

export function setAppearance(next: Appearance) {
  if (next === appearance) return;
  appearance = next;
  store(THEME_KEY, next);
  applyTheme();
  emit();
}

export function setForceReduce(on: boolean) {
  forceReduce = on;
  applyMotion();
  emit();
}

/** Whether the comments button and pins are off the page. Remembered per browser. */
export const areCommentsHidden = () => commentsHidden;

export function setCommentsHidden(hidden: boolean) {
  if (hidden === commentsHidden) return;
  commentsHidden = hidden;
  store(COMMENTS_KEY, hidden ? 'hidden' : 'shown');
  emit();
}

/**
 * Whether Studio is looking as a Client does. Remembered per browser. Only a
 * view: the server decides what each person receives, so for a Client it
 * changes nothing.
 */
export const isClientView = () => clientView;

export function setClientView(on: boolean) {
  if (on === clientView) return;
  clientView = on;
  store(CLIENT_VIEW_KEY, on ? 'on' : 'off');
  emit();
}

export const isDark = () => root.classList.contains('dark-mode');
export const prefersReducedMotion = () => root.dataset.motion === 'reduce';

/** Client view, for the controls that step aside in it (kit/audience.ts). */
export const useClientView = () => useSyncExternalStore(subscribe, isClientView);
export const useAppearance = () => useSyncExternalStore(subscribe, () => appearance);
export const useDark = () => useSyncExternalStore(subscribe, isDark);
export const useReducedMotion = () => useSyncExternalStore(subscribe, prefersReducedMotion);

/** Lapse owns the clocks once attached; the speed dial drives it instead of retiming animations itself. */
export function attachLapse(handle: LapseHandle) {
  lapse = handle;
}

export function setSpeed(x: number) {
  speed = x;
  if (lapse) lapse.engine.setSpeed(x);
  emit();
}

export const getSpeed = () => (lapse ? lapse.engine.getSpeed() : speed);
export const useSpeed = () => useSyncExternalStore(subscribe, getSpeed);

function retime(e: Event) {
  if (lapse || speed === 1) return;
  for (const a of (e.target as Element).getAnimations?.() ?? []) {
    if (a.playbackRate === 1) a.playbackRate = speed;
  }
}

darkQuery.addEventListener('change', () => {
  applyTheme();
  emit();
});
motionQuery.addEventListener('change', () => {
  applyMotion();
  emit();
});
document.addEventListener('transitionrun', retime);
document.addEventListener('animationstart', retime);
applyTheme();
applyMotion();
