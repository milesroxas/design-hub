// The gate in front of every path of every client's host, the review API
// included, free of any host: it answers each request with a Decision (pass
// on, pass on with headers, go on to another URL, or a Response it makes
// itself), and a host's adapter carries that out. On Vercel that is Routing
// Middleware (vercel/proxy.ts, a studio site's proxy.ts). There is one way in, a one-time link that
// Studio makes for one named person, on that person's client's host:
//
//   GET  /invite/<token>   shows who the link is for, and uses nothing up, so
//                          a mail or chat preview that opens it costs nothing
//   POST /invite/<token>   uses the link up, sets the person's signed cookie
//                          (server/session.ts) and goes to the client's hub
//
// A used, expired or unknown link is 404. Studio has its own host as well,
// `studio.<apex>`, where only a Studio person's link and cookie hold, and
// from which a Studio person opens any client with a one-time handoff that
// the client's host claims (`/_gate/handoff/<token>`). Every other path needs
// the cookie, signed to the host's client. It carries when the store last said yes;
// after CHECK_SECONDS (5 minutes) the gate asks the store again on the next
// request of any kind, so a revoke, a sign out everywhere or a changed access
// end reaches every request within minutes. A store that does not answer is
// 503, never a sign out. A Client asking for a prototype that is not
// client-facing, its page or any file built from it under
// /<project>/_p/<slug>/, gets 404. Without a session a page gets the sign-in
// page (401), which says what to do, and anything else a plain-text 401.
// Without GATE_SECRET or the store the gate fails closed (503).
//
// With a mailer (server/mailer.ts: the studio set a mail key and a sender),
// there is a second way in, on both kinds of host (email.md): the sign-in
// page has an email field, `POST /_gate/code` asks for a code and always
// answers the code page, whatever the address (the mail goes after the
// response), and `POST /_gate/code/use` signs in with it. Without one there
// is no form, and both paths are what any other path is. A link's page and
// the code page set a `try` cookie, so a second press of Continue or of a
// right code signs the same browser in again (the service's claim), and
// every sign-in POST and link view counts against a cap per network address,
// when the host's adapter gives one.
//
// Whichever way a person signs in, they land on the page they asked for: the
// code form carries it (`next`), a one-time link finds it in a cookie the
// sign-in page set (NEXT_COOKIE), and the studio's people, sent to the
// studio's own host, come back to it through a handoff (openPage).
import { base64, base64url, sha256 } from '../core/bytes.ts';
import { escapeHtml } from '../core/html.ts';
import {
  CODE_ASK,
  CODE_USE,
  CONNECT_PATH,
  deckPath,
  GATE_FONT,
  handoffPath,
  hostName,
  isFingerprinted,
  isPrototypeSlug,
  openPath,
  PROOF_PATH,
  type Route,
  routeOf,
  STUDIO_PAGE,
  studioRouteOf,
} from '../core/prototype.ts';
import { type Brand, GATE_LOGO } from '../core/review/brand.ts';
import type { OpenLink } from '../core/review/decks.ts';
import {
  type Client,
  CODE,
  INTERNAL_SPACE,
  MAC,
  macCodeOf,
  type Person,
  type PersonKind,
  type Project,
  type Scope,
  STUDIO_SITE,
  showCode,
} from '../core/review/model.ts';
import { type CapKind, type HostScope, type Review, ReviewError } from '../core/review/service.ts';
import { studioReview } from './api.ts';
import { type HostLookup, hostCache, hostOf } from './hosts.ts';
import { chooseMailer, codeMail, inviteHeadline, type Mailer, STUDIO_SEES, sendAndRecord } from './mailer.ts';
import {
  clearedCookie,
  DECK_COOKIE,
  deckCookie,
  deckPass,
  type Gate,
  type GateKeys,
  isFresh,
  issuePersonToken,
  PERSON_COOKIE,
  passHolds,
  readCookie,
  readPersonToken,
  type SessionClaim,
  sameOrigin,
  sessionCookie,
  sessionSeconds,
  studioGate,
} from './session.ts';

export const DEFAULT_SITE_NAME = 'Prototypes';

/**
 * What the gate decides for one request, for a host's adapter to carry out:
 * a Response the gate made itself (a gate page, a refusal, a redirect), or
 * the request let through, on to what the site serves at its own path
 * (`next`) or to another URL of the site (`rewrite`, a function), each with
 * the headers to add to the answer.
 */
export type Decision =
  | Response
  | Later
  | { pass: 'next'; headers?: Record<string, string> }
  | { pass: 'rewrite'; to: URL; headers: Record<string, string> };

/**
 * A Response with work to finish after it is sent (a code's mail): the
 * adapter answers at once and keeps the work running (on Vercel, waitUntil).
 * The work never rejects, and the answer never waits for it (E7).
 */
export type Later = { answer: Response; after: Promise<void> };

// What the gate pages load before sign-in: the hub's face (the Vite plugin
// emits it at this fixed path, at the host root) and the favicon. Nothing else.
export { GATE_FONT };

// The gate pages. The CSS is a constant so its CSP hash is computed once and
// the pages carry no 'unsafe-inline', and they run no script at all. The gate
// is hub chrome, so it wears the hub's own look (the values in shell/surface.css)
// inlined, never the project's brand. Geist (latin, variable) is the one
// font, preloaded so the first paint is already in it. The pages are one set
// (email.md, section 3): no card, the words on the page, the studio's name
// as the masthead, the task as the title, one filled button.
const CSS = `
@font-face{font-family:Geist;src:url(${GATE_FONT}) format("woff2");font-weight:100 900;font-style:normal;font-display:swap}
:root{color-scheme:light;--bg:oklch(.98 .005 95);--surface:oklch(.995 .002 95);--ink:oklch(.177 .035 267.3);--ink-3:oklch(.483 .011 140);--brand:oklch(.88 .145 98);--brand-hover:color-mix(in oklch,var(--brand),black 6%);--on-brand:oklch(.177 .035 267.3);--ring:0 0 0 2px var(--bg),0 0 0 4px var(--line-strong);--line:oklch(.177 .035 267.3/.2);--line-strong:color-mix(in oklch,var(--ink) 60%,transparent);--danger:oklch(.52 .199 27);--ease-out:cubic-bezier(.23,1,.32,1);--ease-press:cubic-bezier(.33,1,.68,1);--ease-hover:cubic-bezier(.25,.46,.45,.94)}
@media(prefers-color-scheme:dark){:root{color-scheme:dark;--bg:oklch(.155 .004 267.3);--surface:oklch(.18 .004 267.3);--ink:oklch(.961 .01 94);--ink-3:oklch(.78 .008 267.3);--line:oklch(.31 .004 267.3);--brand:oklch(.928 .168 109);--danger:oklch(.76 .134 25)}}
*{box-sizing:border-box}
html{height:100%;-webkit-text-size-adjust:100%;-webkit-tap-highlight-color:transparent}
body{margin:0;min-height:100%;display:grid;place-items:start center;padding:max(24px,env(safe-area-inset-top),min(20vh,160px)) max(16px,env(safe-area-inset-right)) max(24px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));background:var(--bg);color:var(--ink);font:14px/20px Geist,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-optical-sizing:auto;font-synthesis:none;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;text-rendering:optimizeLegibility}
.gate{width:100%;max-width:360px;transition:opacity 240ms var(--ease-out),transform 240ms var(--ease-out)}
@starting-style{.gate{opacity:0;transform:translateY(6px)}}
.brand{margin-bottom:48px;font-weight:500;overflow-wrap:anywhere;display:flex;align-items:center;gap:10px;min-height:28px}
.brand img{display:block;flex:none;height:28px;width:auto;max-width:28px;object-fit:contain}
.brand img.wide{max-width:min(100%,200px)}
h1{margin:0;font-size:22px;line-height:30px;font-weight:600;letter-spacing:-.01em;text-wrap:balance;overflow-wrap:anywhere}
p{margin:0;text-wrap:pretty}
.lead{margin-top:8px;font-size:15px;line-height:24px;overflow-wrap:anywhere}
.note,.hint,.help{font-size:13px}
.note{margin-top:8px;color:var(--ink-3)}
strong{font-weight:500;overflow-wrap:anywhere}
form{margin:0}
.field{margin-top:32px}
label{display:block;font-size:13px;font-weight:500}
input{display:block;width:100%;height:44px;margin:8px 0 0;padding:0 12px;border:1px solid var(--line);border-radius:4px;background:var(--surface);color:var(--ink);font:inherit;outline:2px solid transparent;outline-offset:2px;touch-action:manipulation;transition:border-color 120ms var(--ease-hover)}
input:focus-visible{border-color:var(--line-strong)}
input[aria-invalid=true]{border-color:var(--danger)}
input[inputmode=numeric]{font-variant-numeric:tabular-nums}
.hint{margin-top:8px;color:var(--ink-3)}
.hint[data-error]{color:var(--danger)}
.go{display:block;width:100%;height:44px;margin-top:24px;padding:0;border:0;border-radius:4px;background:var(--brand);color:var(--on-brand);font:inherit;font-weight:500;line-height:44px;text-align:center;text-decoration:none;cursor:pointer;touch-action:manipulation;-webkit-user-select:none;user-select:none;transition:background-color 120ms var(--ease-hover),color 120ms var(--ease-hover),transform 160ms var(--ease-press)}
.go:focus-visible{outline:2px solid transparent;outline-offset:2px;box-shadow:var(--ring)}
.go:active{transform:scale(.97)}
.alt{width:auto;margin-top:4px;background:transparent;color:var(--ink);text-align:left}
.help{margin-top:32px;color:var(--ink-3)}
.help a{color:var(--ink);text-underline-offset:3px;border-radius:2px}
.help a:focus-visible{outline:2px solid transparent;box-shadow:var(--ring)}
.code{margin-top:8px;font-size:28px;line-height:1.15;font-weight:600;letter-spacing:.08em;font-variant-numeric:tabular-nums}
.tile{margin-top:24px;padding:20px 16px;border:1px solid var(--line);border-radius:4px;background:var(--surface);font-size:32px;text-align:center;overflow-wrap:anywhere}
.facts{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 16px;margin:20px 0 0}
.facts dt{color:var(--ink-3)}
.facts dd{margin:0;overflow-wrap:anywhere}
.go[aria-busy=true]{background:var(--brand-hover);cursor:progress}
.alt+.help,form+form+.help{margin-top:12px}
@media(hover:hover) and (pointer:fine){.go:hover{background:var(--brand-hover)}.alt:hover{background:transparent;color:var(--ink-3)}}
@media(pointer:coarse){input{font-size:16px}}
@media(prefers-contrast:more){input:focus-visible{box-shadow:var(--ring)}}
@media(max-width:640px){body,.lead{font-size:16px;line-height:24px}.note,.hint,.help,label{font-size:14px;line-height:20px}}
@media(max-width:400px){.brand{margin-bottom:32px}}
@media(prefers-reduced-motion:reduce){.gate{transition:opacity 240ms var(--ease-out)}@starting-style{.gate{transform:none}}.go:active{transform:none}}
@media(forced-colors:active){input:focus-visible,.help a:focus-visible{outline-color:Highlight}}
`;

/** Which gate page this is, on its main element, so `design-hub share` can tell the sign-in page from anything else. */
type GatePage =
  | 'sign-in'
  | 'link'
  | 'used'
  | 'stopped'
  | 'code'
  | 'slow'
  | 'connect'
  | 'connected'
  | 'connect-gone'
  | 'connect-refused'
  | 'deck'
  | 'deck-gone';

/**
 * Whose pages these are: the site's name, in the tab, and the studio's
 * mailer when it has one, whose name is the studio's own (the name in
 * MAIL_FROM). A Ctx is one. `studio`: on a client's host, where on the
 * studio's own host the sign-in page sends its people.
 */
type Face = {
  siteName: string;
  mailer?: Pick<Mailer, 'name'> | null;
  brand?: Brand | null;
  studio?: string | null;
};

/**
 * The line over every title: the studio's name as its owner set it (its
 * brand), else its mailer's, else the site's. Never a client's (S10).
 */
const brandOf = ({ siteName, mailer, brand }: Face) =>
  brand?.name ?? (mailer && !mailer.name.includes('@') ? mailer.name : siteName);

/**
 * The masthead: the studio's logo when it has one, then its name. A wide
 * logo is a wordmark, which already says the name, so it stands alone with
 * the name as its text; a mark sits beside the name and says nothing itself.
 */
function masthead(face: Face): string {
  const name = escapeHtml(brandOf(face));
  const logo = face.brand?.logo;
  if (!logo) return name;
  const src = escapeHtml(logo.src);
  return logo.wide
    ? `<img class="wide" src="${src}" alt="${name}">`
    : `<img src="${src}" alt=""><span>${name}</span>`;
}

/**
 * A page's words, already HTML: the title, the line under it, a quieter
 * second line, the form or button, and one line of help. `script`: the one
 * script a page may run (one of SCRIPTS), which only its hash in that page's
 * policy lets run.
 */
type Parts = { title: string; lead: string; note?: string; body?: string; help?: string; script?: string };

const line = (name: string, html?: string) => (html ? `<p class="${name}">${html}</p>\n` : '');

function shell(face: Face, page: GatePage, { title, lead, note, body, help, script }: Parts): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="format-detection" content="telephone=no, date=no, email=no, address=no">
<meta name="robots" content="noindex, nofollow">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(face.brand?.name ?? face.siteName)}</title>
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="preload" href="${GATE_FONT}" as="font" type="font/woff2" crossorigin>
<style>${CSS}</style>
</head>
<body>
<main class="gate" data-gate="${page}">
<p class="brand">${masthead(face)}</p>
<h1>${title}</h1>
${line('lead', lead)}${line('note', note)}${body ? `${body}\n` : ''}${line('help', help)}</main>
${script ? `<script>${script}</script>\n` : ''}</body>
</html>
`;
}

const hidden = (fields: Record<string, string | number>) =>
  Object.entries(fields)
    .map(([name, value]) => `<input type="hidden" name="${name}" value="${escapeHtml(String(value))}">`)
    .join('');

/** With a mailer, the sign-in page asks for an address: `next` is the path the person asked for. */
const emailForm = (next: string) => `<form method="post" action="${CODE_ASK}">${hidden({ next })}
<div class="field"><label for="email">Email</label>
<input id="email" name="email" type="email" autocomplete="email" spellcheck="false" maxlength="254" required></div>
<button class="go" type="submit">Send code</button></form>`;

/** On a client's host, the way to the studio's own sign-in page. Everyone sees it, so it tells nobody who has access (E7). */
const studioWay = ({ studio }: Face) =>
  studio ? `<br>Work at the studio? <a href="${escapeHtml(studio)}">Sign in here</a>.` : '';

/**
 * The sign-in page's one script: a server never sees what follows `#` in an
 * address, where a prototype keeps its screen, so this adds it to where the
 * form and the studio link go on to. Set, never appended twice, so Back is
 * safe. Without it sign-in works and opens the prototype's first screen.
 */
const HASH_SCRIPT = `if(location.hash.length>1){const w=p=>p.split('#')[0]+location.hash,n=document.querySelector('input[name=next]'),a=document.querySelector('.help a');if(n)n.value=w(n.value);if(a){const u=new URL(a.href);u.searchParams.set('to',w(u.searchParams.get('to')||'/'));a.href=u.href}}`;

/** The sign-in page; `next` (a path on this host) makes it the email form, given only when the studio has a mailer. */
const signInPage = (face: Face, next: string | null = null) =>
  shell(
    face,
    'sign-in',
    next === null
      ? {
          title: 'Sign in',
          lead: 'Open the link the studio sent you.',
          note: 'Each link works once, on one device.',
          help: `Need a new link? Ask the studio.${studioWay(face)}`,
          script: face.studio ? HASH_SCRIPT : undefined,
        }
      : {
          title: 'Sign in',
          lead: 'Get a sign-in code by email.',
          body: emailForm(next),
          help: `Have a link from the studio? Open it instead.${studioWay(face)}`,
          script: HASH_SCRIPT,
        },
  );

/** What the code page says under its field: nothing wrong yet, a wrong code, or a code that is dead. */
type CodeProblem = null | 'wrong' | 'expired' | 'tries';
const CODE_HINTS: Record<Exclude<CodeProblem, null>, string> = {
  wrong: 'That code did not work. Try again.',
  expired: 'That code expired. Send another.',
  tries: 'Too many tries. Send another.',
};
const CODE_HINT = `The ${CODE.digits} digits from the email.`;
const CODE_SENT = 'If that address has access, a code is on its way.';

/**
 * Where a code page is in its tries, carried by the page itself: the
 * address, where to go after, when the code was asked for, and the wrong
 * tries so far. Only the words depend on `sent` and `tries`, never who signs
 * in: the service counts the tries that count.
 */
type CodeState = { email: string; next: string; sent: number; tries: number; problem: CodeProblem };

// A dead code (expired, or out of tries) cannot sign anyone in, so its page
// shows one button, Send another, and no Sign in.
const codePage = (face: Face, { email, next, sent, tries, problem }: CodeState) => {
  const who = email ? `<strong>${escapeHtml(email)}</strong>` : 'that address';
  const invalid = problem ? ' aria-invalid="true"' : '';
  const dead = problem === 'expired' || problem === 'tries';
  const hint = problem
    ? `<p class="hint" id="code-hint" data-error>${CODE_HINTS[problem]}</p>`
    : `<p class="hint" id="code-hint">${CODE_HINT}</p>`;
  return shell(face, 'code', {
    title: 'Check your email',
    lead: `If ${who} has access, a code is on its way.`,
    body: `<form method="post" action="${CODE_USE}">${hidden({ email, next, sent, tries })}
<div class="field"><label for="code">Code</label>
<input id="code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" spellcheck="false" maxlength="12" required aria-describedby="code-hint"${invalid}>
${hint}</div>${dead ? '' : '\n<button class="go" type="submit">Sign in</button>'}</form>
<form method="post" action="${CODE_ASK}">${hidden({ email, next })}<button class="go${dead ? '' : ' alt'}" type="submit">Send another</button></form>`,
    help: 'No code? Check spam or ask the studio.',
  });
};

const SLOW = 'Too many tries. Wait a minute, then try again.';
/** The cap's answer, the same whatever was typed. */
const slowPage = (face: Face) =>
  shell(face, 'slow', { title: 'Too many tries', lead: 'Wait a minute, then try again.' });

// A GET shows who the link is for and a POST signs them in, so a mail
// scanner that opens every link never uses it up. `byEmail`: their address
// gets a code on this host (they have one), so "next time" is true for them.
const linkPage = (face: Face, person: Pick<Person, 'name' | 'kind' | 'team'>, byEmail: boolean) =>
  shell(face, 'link', {
    title: escapeHtml(inviteHeadline(person)),
    lead: `Signing in as ${escapeHtml(person.name)}.${person.kind === 'studio' ? ` ${STUDIO_SEES}` : ''} This link works once, on this device.`,
    body: '<form method="post"><button class="go" type="submit" autofocus>Continue</button></form>',
    help:
      face.mailer && byEmail
        ? 'Next time, sign in with your email.'
        : 'For another device, ask the studio for a new link.',
  });

// Someone who opens their link again on a device it already signed in gets
// here too, so the page offers the way in as well: the prototypes on a
// client's host, the list of clients on the studio's own.
const usedPage = (face: Face, home: 'prototypes' | 'clients' = 'prototypes') =>
  shell(face, 'used', {
    title: 'This link no longer works',
    lead: 'It has been used, has expired or was removed. Each link signs in one device.',
    note: `Ask the studio for a new one. If this device is already signed in, open the ${home}.`,
    body: `<a class="go" href="/">Open the ${home}</a>`,
  });

/**
 * On the studio's own host, after Open: why the client did not open, and the
 * way back to the clients. Only a Studio person signed in there meets it.
 */
const stoppedPage = (face: Face, why: string) =>
  shell(face, 'stopped', {
    title: 'This did not open',
    lead: escapeHtml(why),
    body: '<a class="go" href="/">Back to the clients</a>',
  });

/**
 * The connect page's one script: Allow shows it is sending and ignores a
 * second press. A page the browser brings back from its cache (Back after
 * Allow) shows Allow again instead of sending forever. The form posts
 * without it too.
 */
const CONNECT_SCRIPT = `for(const f of document.querySelectorAll('form[data-once]')){const b=f.querySelector('button'),t=b.textContent;f.addEventListener('submit',e=>{if(b.getAttribute('aria-busy')){e.preventDefault();return}b.setAttribute('aria-busy','true');b.textContent='Allowing…'});addEventListener('pageshow',e=>{if(e.persisted){b.removeAttribute('aria-busy');b.textContent=t}})}`;

/** What the connect page shows: the code to check, the name the Mac gave, and who it will work as. */
type Asked = { code: string; mac: string; as: string };

/**
 * /connect, for a Studio person signed in on the studio's own host: Allow
 * lets the Mac whose code this is work as them (M3). The code is what they
 * check, so it is the one framed thing; the Mac's name is the asker's to
 * choose, so it is a fact under the code and the page never rests on it.
 * `busy` shows the sending state, for the preview; in a browser the script
 * sets it.
 */
const connectPage = (face: Face, { code, mac, as }: Asked, busy = false) =>
  shell(face, 'connect', {
    title: 'Allow this Mac?',
    lead: 'Only if Claude on it shows this code now.',
    body: `<p class="code tile">${escapeHtml(showCode(code))}</p>
<dl class="facts"><dt>Mac</dt><dd>${escapeHtml(mac)}</dd><dt>Works as</dt><dd>${escapeHtml(as)}</dd></dl>
<form method="post" action="${CONNECT_PATH}" data-once>${hidden({ code })}<button class="go" type="submit"${busy ? ' aria-busy="true">Allowing…' : '>Allow'}</button></form>`,
    help: 'A different code? Close this page.',
    script: CONNECT_SCRIPT,
  });

const connectedPage = (face: Face, as: string) =>
  shell(face, 'connected', {
    title: `This Mac can now work as ${escapeHtml(as)}`,
    lead: 'Go back to Claude.',
  });

const CODE_GONE = 'This code no longer works.';
const connectGonePage = (face: Face) =>
  shell(face, 'connect-gone', {
    title: 'This code no longer works',
    lead: 'A code works once, for 10 minutes. Ask Claude on your Mac for a new one.',
  });

const NOT_YOURS = 'Only the studio’s own people can allow a Mac.';
const connectRefusedPage = (face: Face) =>
  shell(face, 'connect-refused', {
    title: 'You cannot allow this Mac',
    lead: 'Only the studio’s own people can.',
  });

const DECK_LOCKED = 'This presentation has a password.';
const DECK_WRONG = 'That password did not work. Try again.';
/** A presentation's link with a password: its form posts back to the link itself. */
const deckPage = (face: Face, path: string, wrong = false) =>
  shell(face, 'deck', {
    title: 'Enter the password',
    lead: DECK_LOCKED,
    body: `<form method="post" action="${escapeHtml(path)}">
<div class="field"><label for="password">Password</label>
<input id="password" name="password" type="password" autocomplete="current-password" maxlength="200" required${wrong ? ' aria-describedby="password-hint" aria-invalid="true"' : ''}>
${wrong ? `<p class="hint" id="password-hint" data-error>${DECK_WRONG}</p>\n` : ''}</div>
<button class="go" type="submit">Open</button></form>`,
    help: 'No password? Ask the person who sent you the link.',
  });

const DECK_GONE = 'This link no longer works.';
const deckGonePage = (face: Face) =>
  shell(face, 'deck-gone', { title: DECK_GONE, lead: 'Ask the person who sent it for a new one.' });

const SIGNED_OUT = 'Sign in with the link the studio sent you.';
const USED = 'This link has been used, has expired or was removed.';
const OPEN_IN_BROWSER = 'Open this link in a browser to sign in.';

const SAMPLE = { email: 'rae@acme.example', next: '/', sent: 0, tries: 0 };
const SAMPLE_MAC: Asked = { code: 'BCDFGHJK', mac: 'Rae’s MacBook Pro', as: 'Rae Chen' };
const LONG_MAC: Asked = {
  ...SAMPLE_MAC,
  mac: 'Rae Chen-Montgomery’s MacBook Pro (16-inch, Nov 2024) in the Design Review Room',
  as: 'Rae Chen-Montgomery of the Product Studio',
};
const LONG_EMAIL = 'rae.chen-montgomery.design-review@product-studio.acme-international.example';
const sampleCode = (face: Face, problem: CodeProblem, email = SAMPLE.email) =>
  codePage(face, { ...SAMPLE, email, problem });

const PREVIEWS: Record<string, (face: Face) => string> = {
  'sign-in': (face) => signInPage(face),
  email: (face) => signInPage(face, '/'),
  'email-client': (face) => signInPage({ ...face, studio: 'https://studio.acme.example/' }, '/'),
  // As with email on, the link's page says how to sign in next time; link-no-email
  // is someone with no address.
  link: (face) =>
    linkPage(
      { ...face, mailer: { name: face.siteName } },
      { name: 'Rae Chen', team: 'Acme', kind: 'client' },
      true,
    ),
  'link-no-email': (face) =>
    linkPage(
      { ...face, mailer: { name: face.siteName } },
      { name: 'Rae Chen', team: 'Acme', kind: 'client' },
      false,
    ),
  // A Studio person's link, on the studio's own host: they join the studio.
  'link-studio': (face) =>
    linkPage(
      { ...face, mailer: { name: face.siteName } },
      { name: 'Rae Chen', team: face.siteName, kind: 'studio' },
      true,
    ),
  used: (face) => usedPage(face),
  stopped: (face) => stoppedPage(face, NOT_OPENED),
  code: (face) => sampleCode(face, null),
  'code-wrong': (face) => sampleCode(face, 'wrong'),
  'code-expired': (face) => sampleCode(face, 'expired'),
  'code-tries': (face) => sampleCode(face, 'tries'),
  'code-long': (face) => sampleCode(face, 'wrong', LONG_EMAIL),
  slow: slowPage,
  connect: (face) => connectPage(face, SAMPLE_MAC),
  'connect-sending': (face) => connectPage(face, SAMPLE_MAC, true),
  'connect-long': (face) => connectPage(face, LONG_MAC),
  connected: (face) => connectedPage(face, SAMPLE_MAC.as),
  'connect-gone': connectGonePage,
  'connect-refused': connectRefusedPage,
  deck: (face) => deckPage(face, '/_gate/'),
  'deck-wrong': (face) => deckPage(face, '/_gate/', true),
  'deck-gone': deckGonePage,
};

// `design-hub dev` has no gate; the Vite plugin serves this at /_gate/ so the pages can be reviewed:
// ?page=link, link-no-email, link-studio, used, stopped, email (sign-in with the email form), email-client (the same on a client's host), code, code-wrong, code-expired,
// code-tries, code-long (a long address), slow (the cap's 429), and the connect page's states: connect,
// connect-sending, connect-long (a long Mac name and person), connected, connect-gone and connect-refused;
// and a presentation's link: deck (its password), deck-wrong and deck-gone.
export async function gatePreview(
  page: string | null,
  siteName = DEFAULT_SITE_NAME,
): Promise<{ html: string; csp: string }> {
  // hasOwn, so ?page=__proto__ or toString never reaches Object.prototype.
  const name = page !== null && Object.hasOwn(PREVIEWS, page) ? page : 'sign-in';
  const html = PREVIEWS[name]({ siteName });
  return { html, csp: await csp(scriptIn(html)) };
}

const SCRIPTS = [CONNECT_SCRIPT, HASH_SCRIPT];
/** The script a gate page holds, or null; any text a person typed is escaped, so it is never one. */
const scriptIn = (html: string) => SCRIPTS.find((s) => html.includes(`<script>${s}</script>`)) ?? null;

const policies = new Map<string | null, Promise<string>>();
/** The gate pages' policy: no script, or only `script`, by its hash. */
function csp(script: string | null): Promise<string> {
  let policy = policies.get(script);
  if (!policy) {
    policy = Promise.all([sha256(CSS), script ? sha256(script) : null]).then(
      ([css, js]) =>
        `default-src 'none'; style-src 'sha256-${base64(css)}'; script-src ${js ? `'sha256-${base64(js)}'` : "'none'"}; font-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    );
    policies.set(script, policy);
  }
  return policy;
}

const NO_STORE = 'no-store, max-age=0';

function wantsHtml(request: Request): boolean {
  const dest = request.headers.get('sec-fetch-dest');
  if (dest) return dest === 'document' || dest === 'iframe';
  return (request.headers.get('accept') ?? '').includes('text/html');
}

export const isRead = (request: Request) => request.method === 'GET' || request.method === 'HEAD';

type Extra = {
  /** One cookie to set, or several. */
  cookie?: string | (string | undefined)[];
  allow?: string;
  referrer?: 'no-referrer' | 'same-origin';
  /** Seconds, on a 503 that passes (a store that did not answer), so the review panel retries instead of switching off. */
  retryAfter?: number;
};

/**
 * Every answer the gate makes itself carries these: never cached, never
 * indexed, no referrer. The link page alone sends a same-origin referrer, so
 * its Continue POST carries a real Origin: with no-referrer a browser sends
 * `Origin: null`, which sameOrigin trusts only beside Sec-Fetch-Site, and
 * older Safari sends no Sec-Fetch-Site.
 */
function gateHeaders(type: string, { cookie, allow, referrer = 'no-referrer', retryAfter }: Extra): Headers {
  const headers = new Headers({
    'cache-control': NO_STORE,
    'content-type': type,
    'x-robots-tag': 'noindex, nofollow',
    'referrer-policy': referrer,
  });
  for (const one of [cookie].flat()) if (one) headers.append('set-cookie', one);
  if (allow) headers.set('allow', allow);
  if (retryAfter) headers.set('retry-after', String(retryAfter));
  return headers;
}

export const plain = (request: Request, status: number, text: string, extra: Extra = {}) =>
  new Response(request.method === 'HEAD' ? null : text, {
    status,
    headers: gateHeaders('text/plain; charset=utf-8', extra),
  });

/** A gate page for a browser, or `text` for anything else (a fetch, an asset, a preview bot). */
async function page(request: Request, status: number, html: string, text: string, extra: Extra = {}) {
  if (!wantsHtml(request)) return plain(request, status, text, extra);
  const headers = gateHeaders('text/html; charset=utf-8', extra);
  headers.set('content-security-policy', await csp(scriptIn(html)));
  return new Response(request.method === 'HEAD' ? null : html, { status, headers });
}

const unavailable = (request: Request, error: string) => plain(request, 503, error);
/** One answer for a prototype a Client may not have, whether it is internal or not there at all. */
export const notFound = (request: Request) => plain(request, 404, NOT_FOUND);
const NOT_FOUND = 'Not found.';
/** The store did not answer: a 503 that passes, so it says when to try again. */
export const storeDown = (request: Request) => plain(request, 503, STORE_DOWN, { retryAfter: 30 });
const STORE_DOWN = 'The review store did not answer. Try again in a minute.';

/**
 * One request at one moment: `at` is the gate's clock, so freshness is tested
 * without waiting. `mailer`: the studio's, or none (no email sign-in).
 * `address`: the network address the host's adapter gives, never a header
 * the gate reads itself; none is not counted against the cap.
 */
export type Ctx = {
  siteName: string;
  /** The studio's name and logo, for every page's masthead; none while the store has not answered. */
  brand?: Brand | null;
  /** On a client's host, the studio's own address for this page (openPath); none before it has one, or while the store has not answered. */
  studio?: string | null;
  request: Request;
  at: Date;
  mailer?: Mailer | null;
  address?: string | null;
};

/** The page a person who is signed out sees: with a mailer, the email form, sending them back to `request`'s path. */
const signInFor = (ctx: Ctx) => signInPage(ctx, ctx.mailer ? askedPath(ctx.request) : null);

/** The page a request asked for, as somewhere a sign-in can go on to. */
function askedPath(request: Request): string {
  const url = new URL(request.url);
  return safeNext(`${url.pathname}${url.search}`);
}

/**
 * A page holding a form that POSTs here sends a same-origin referrer, as the
 * link page does, so the POST carries a real Origin (Safari 14 to 16.3 sends
 * no Sec-Fetch-Site, and `Origin: null` under no-referrer). Without a mailer
 * the sign-in page holds no form and keeps no-referrer.
 */
const FORM_PAGE = { referrer: 'same-origin' } as const;
const signInExtra = (ctx: Ctx) => (ctx.mailer ? FORM_PAGE : {});

/**
 * Where a sign-in goes on to (E9): `value` when it is a path on this host,
 * otherwise `/`. Resolved against a host nothing can name, so a `//host`,
 * a backslash or a tab that a URL parser would turn into another host is `/`.
 * The gate's own routes (`/_gate/…`) are `/` too: they answer a POST, so a
 * sign-in sent back to one with a GET (Open pressed with the session ended)
 * would meet "Method not allowed". So are the functions (`/api/…`), which
 * answer no page.
 */
function safeNext(value: string | null): string {
  if (!value || value.length > 2048 || !value.startsWith('/')) return '/';
  try {
    const url = new URL(value, 'https://next.invalid');
    // A path the parser left starting `//` (`/.//host`, `/..//host`, `/./\\host`) is another host to a browser.
    if (url.origin !== 'https://next.invalid' || /^[/\\]{2}/.test(url.pathname)) return '/';
    if (/^\/(_gate|api)(\/|$)/.test(url.pathname)) return '/';
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return '/';
  }
}

// The second press (email.md, section 3): a page that holds a form which uses
// a link or a code sets this, and the claim keeps its hash.
const TRY_COOKIE = '__Host-hub_try';
const TRY_SECONDS = 10 * 60;
const tryCookie = () =>
  `${TRY_COOKIE}=${base64url(crypto.getRandomValues(new Uint8Array(32)))}; Path=/; Max-Age=${TRY_SECONDS}; HttpOnly; Secure; SameSite=Strict`;
const browserOf = (request: Request) => readCookie(request, TRY_COOKIE) ?? null;

// A signed-out visit to /connect on the studio's own host (M3) keeps the
// Mac's code, and only the code, for as long as a code lasts, so the
// sign-in that follows (a link or an email code) comes back to it. The way
// back is built here from the code's own letters, checked again when read,
// never a path the request sent: no open redirect. A client's host never
// sets or reads it. Only a page the person opened themselves keeps it
// (`join` opening the browser is Sec-Fetch-Site: none): a link or an image
// on another site, or on a client's host (same-site), could plant a code
// anyone can start, and the next sign-in would land on its Allow.
const CONNECT_COOKIE = '__Host-hub_connect';

/** Whether a request is a document the person opened here themselves: no Fetch Metadata, or a document from no site or this origin. */
function openedHere(request: Request): boolean {
  const dest = request.headers.get('sec-fetch-dest');
  const site = request.headers.get('sec-fetch-site');
  return (
    (dest === null || dest === 'document') && (site === null || site === 'none' || site === 'same-origin')
  );
}

/** The cookie that keeps a signed-out GET /connect?code='s code, opened here by the person; none for anything else. */
function connectKept(request: Request): string | undefined {
  if (request.method !== 'GET' || !openedHere(request)) return undefined;
  const code = macCodeOf(new URL(request.url).searchParams.get('code'));
  return code === null
    ? undefined
    : `${CONNECT_COOKIE}=${code}; Path=/; Max-Age=${MAC.minutes * 60}; HttpOnly; Secure; SameSite=Strict`;
}

// A one-time link is opened from a mail or a chat, so it cannot say which
// page the person was after. The sign-in page they met there keeps it here
// for an hour, and the link goes on to it. It is only ever a path on this
// host (safeNext, on writing and on reading). /connect is never kept: its
// code has a cookie of its own, with stricter rules.
const NEXT_COOKIE = '__Host-hub_next';
const NEXT_SECONDS = 60 * 60;
const MAX_NEXT_COOKIE = 3000;

/** The cookie that keeps the page a signed-out person asked for; none for the hub's own, or for anything but a page. */
function nextKept(request: Request): string | undefined {
  if (request.method !== 'GET' || !wantsHtml(request)) return undefined;
  const next = askedPath(request);
  const value = encodeURIComponent(next);
  if (next === '/' || new URL(request.url).pathname === CONNECT_PATH || value.length > MAX_NEXT_COOKIE)
    return undefined;
  return `${NEXT_COOKIE}=${value}; Path=/; Max-Age=${NEXT_SECONDS}; HttpOnly; Secure; SameSite=Lax`;
}

/** The page kept for this browser, or `/`. */
function keptNext(request: Request): string {
  try {
    return safeNext(decodeURIComponent(readCookie(request, NEXT_COOKIE) ?? ''));
  } catch {
    return '/';
  }
}

/**
 * A sign-in that holds: on to `next`, or, on the studio's own host with a
 * kept code, back to /connect for it, the kept code cleared.
 */
function signedInOnward(ctx: Ctx, at: HostScope, cookie: string, next: string): Response {
  const kept = at === STUDIO_SITE ? macCodeOf(readCookie(ctx.request, CONNECT_COOKIE)) : null;
  const cookies = [cookie, readCookie(ctx.request, NEXT_COOKIE) ? clearedCookie(NEXT_COOKIE) : undefined];
  return kept === null
    ? signedIn(cookies, next)
    : signedIn([...cookies, clearedCookie(CONNECT_COOKIE)], `${CONNECT_PATH}?code=${kept}`);
}

/**
 * Counts one request against the cap per network address, before any person
 * is looked up: null when it may go on (or the adapter gave no address), the
 * 429 when it is over, the same whatever was typed, or a 503 when the store
 * did not answer.
 */
async function capped(ctx: Ctx, review: Review, kind: CapKind): Promise<Response | null> {
  const { address, request } = ctx;
  if (!address) return null;
  const within = await ask(() => review.hit(kind, address));
  if (within === undefined) return storeDown(request);
  if (within) return null;
  const retryAfter = 60 - ctx.at.getUTCSeconds();
  return page(request, 429, slowPage(ctx), SLOW, { retryAfter });
}

/** The review service and the gate a request is checked with: the gate's client is the one the request is for. */
type Setup = { review: Review; gate: Gate };

/**
 * A store call that can fail without signing anyone out: `undefined` when the
 * store did not answer, so the caller answers 503 and leaves the cookie alone.
 */
async function ask<T>(run: () => Promise<T>): Promise<T | undefined> {
  try {
    return await run();
  } catch (error) {
    console.error('[gate]', error);
    return undefined;
  }
}

/**
 * What a link that signs nobody in here answers, on any host: the used page,
 * 404, its way in the host's own `/`. On the studio's own host only Studio
 * links are looked up, so a Client's link there reads as an unknown one.
 */
const noLink = (ctx: Ctx, at: HostScope) =>
  page(ctx.request, 404, usedPage(ctx, at === STUDIO_SITE ? 'clients' : 'prototypes'), USED);

async function showLink(ctx: Ctx, review: Review, at: HostScope, token: string): Promise<Response> {
  const { request } = ctx;
  const person = await ask(() => review.peekLink(at, token));
  if (person === undefined) return storeDown(request);
  return person
    ? page(request, 200, linkPage(ctx, person, person.email !== null), OPEN_IN_BROWSER, {
        referrer: 'same-origin',
        cookie: tryCookie(),
      })
    : noLink(ctx, at);
}

/** The cookie for someone the store just said yes to, lasting to their access end. */
async function sessionFor(gate: Gate, person: Person, at: Date): Promise<string> {
  const claim = { id: person.id, epoch: person.epoch, kind: person.kind };
  const token = await issuePersonToken(gate, claim, person.accessEndsAt, at);
  return sessionCookie(PERSON_COOKIE, token, sessionSeconds(person.accessEndsAt, at));
}

/** A 303 to `location` on this host, setting `cookie`: where a link or a handoff sends the person it signed in. */
function signedIn(cookie: Extra['cookie'], location: string): Response {
  const headers = gateHeaders('text/plain; charset=utf-8', { cookie });
  headers.set('location', location);
  return new Response(null, { status: 303, headers });
}

async function signInWithLink(
  ctx: Ctx,
  { review, gate }: Setup,
  at: HostScope,
  token: string,
): Promise<Response> {
  const { request } = ctx;
  const person = await ask(() => review.useLink(at, token, browserOf(request)));
  if (person === undefined) return storeDown(request);
  if (!person) return noLink(ctx, at);
  return signedInOnward(ctx, at, await sessionFor(gate, person, ctx.at), keptNext(request));
}

/** A one-time link where `at` reaches: shown on a read, used on a same-origin POST. */
async function link(ctx: Ctx, setup: Setup, at: HostScope, token: string): Promise<Response> {
  const { request } = ctx;
  if (request.method === 'POST' && !sameOrigin(request)) return plain(request, 403, 'Forbidden');
  if (request.method !== 'POST' && !isRead(request))
    return plain(request, 405, 'Method not allowed', { allow: 'GET, HEAD, POST' });
  const over = await capped(ctx, setup.review, request.method === 'POST' ? 'post' : 'view');
  if (over) return over;
  return request.method === 'POST'
    ? signInWithLink(ctx, setup, at, token)
    : showLink(ctx, setup.review, at, token);
}

/** Form bodies the code pages send: an address, a code, a path and two numbers, never more than this. */
const MAX_CODE_FORM_BYTES = 4096;

/** A same-origin form's fields; empty for any other body, so it is answered as a form with nothing typed. */
async function formOf(request: Request): Promise<URLSearchParams> {
  const type = request.headers.get('content-type') ?? '';
  if (!type.startsWith('application/x-www-form-urlencoded')) return new URLSearchParams();
  const text = await request.text();
  return text.length > MAX_CODE_FORM_BYTES ? new URLSearchParams() : new URLSearchParams(text);
}

/** The code page, with a fresh `try` cookie for its Sign in: for a fetch, its one sentence. */
const codeAnswer = (ctx: Ctx, status: number, state: CodeState) =>
  page(ctx.request, status, codePage(ctx, state), state.problem ? CODE_HINTS[state.problem] : CODE_SENT, {
    ...FORM_PAGE,
    cookie: tryCookie(),
  });

/**
 * Mails a code, after the response, and records the answer for Studio
 * (email.md, "When mail breaks"). Never rejects: a mailer that fails or
 * hangs changes nothing a person sees. The idempotency key is the person and
 * the code's hash, so a second send of one code is one mail.
 */
async function mailCode(
  mailer: Mailer,
  review: Review,
  asked: { person: Person; code: string; hash: string },
) {
  const { person, code, hash } = asked;
  await sendAndRecord(
    mailer,
    review,
    codeMail(mailer.name, person.email ?? '', code, `${person.id}-${hash}`),
  );
}

/**
 * POST /_gate/code: a code for whoever holds the address where `at` is. The
 * answer is the code page, whatever the address: unknown, another client's,
 * revoked, over a limit, or known. The mail, if
 * any, is work after the response.
 */
async function askForCode(ctx: Ctx, mailer: Mailer, { review }: Setup, at: HostScope, form: URLSearchParams) {
  const email = (form.get('email') ?? '').trim();
  const next = safeNext(form.get('next'));
  const asked = await ask(() => review.askCode(at, email));
  if (asked === undefined) return storeDown(ctx.request);
  const answer = await codeAnswer(ctx, 200, { email, next, sent: ctx.at.getTime(), tries: 0, problem: null });
  return asked ? { answer, after: mailCode(mailer, review, asked) } : answer;
}

/** The words a refused code gets, from what the page carried: past the code's time, past its tries, or wrong. */
function problemOf(sent: number, tries: number, at: Date): CodeProblem {
  if (at.getTime() - sent >= CODE.minutes * 60_000) return 'expired';
  return tries >= CODE.tries ? 'tries' : 'wrong';
}

/** A whole count the page carried, or 0. */
const countOf = (value: string | null) => {
  const n = Number(value ?? '');
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
};

/** POST /_gate/code/use: a 303 to `next` with the cookie, or the code page again with what went wrong. */
async function signInWithCode(ctx: Ctx, { review, gate }: Setup, at: HostScope, form: URLSearchParams) {
  const { request } = ctx;
  const email = (form.get('email') ?? '').trim();
  const next = safeNext(form.get('next'));
  const person = await ask(() => review.useCode(at, email, form.get('code') ?? '', browserOf(request)));
  if (person === undefined) return storeDown(request);
  if (person) return signedInOnward(ctx, at, await sessionFor(gate, person, ctx.at), next);
  const sent = countOf(form.get('sent')) || ctx.at.getTime();
  const tries = Math.min(countOf(form.get('tries')) + 1, CODE.tries);
  return codeAnswer(ctx, 401, { email, next, sent, tries, problem: problemOf(sent, tries, ctx.at) });
}

/**
 * Email sign-in where `at` is, only with a mailer: a same-origin POST,
 * counted against the cap before anyone is looked up.
 */
async function code(
  ctx: Ctx,
  mailer: Mailer,
  setup: Setup,
  at: HostScope,
  step: 'ask' | 'use',
): Promise<Decision> {
  const { request } = ctx;
  if (request.method !== 'POST') return plain(request, 405, 'Method not allowed', { allow: 'POST' });
  if (!sameOrigin(request)) return plain(request, 403, 'Forbidden');
  const over = await capped(ctx, setup.review, 'post');
  if (over) return over;
  const form = await formOf(request);
  return step === 'ask' ? askForCode(ctx, mailer, setup, at, form) : signInWithCode(ctx, setup, at, form);
}

/**
 * No session. A page gets the sign-in page, and anything else (an asset, a
 * fetch, a POST to any path but a link) a plain 401: there is nothing to
 * sign in with here. A cookie that was sent but does not hold is cleared.
 */
function signedOut(ctx: Ctx, staleCookie: boolean, kept?: string): Promise<Response> | Response {
  const { request } = ctx;
  const extra = { cookie: [staleCookie ? clearedCookie(PERSON_COOKIE) : undefined, kept, nextKept(request)] };
  if (!isRead(request)) return plain(request, 401, SIGNED_OUT, extra);
  return page(request, 401, signInFor(ctx), SIGNED_OUT, { ...extra, ...signInExtra(ctx) });
}

const passHeaders = (cookie?: string) => ({
  'cache-control': 'private, no-store',
  ...(cookie ? { 'set-cookie': cookie } : {}),
});

/**
 * Whether a prototype is open to a Client in `scope`: client-facing, asked of
 * the store on every request, no cache. A name that is no prototype slug
 * (`all.js`, or '' for a path that could mean more than one file) is never
 * open, without asking. `undefined` when the store did not answer.
 */
async function prototypeOpen(review: Review, scope: Scope, slug: string): Promise<boolean | undefined> {
  if (!isPrototypeSlug(slug)) return false;
  const audience = await ask(() => review.audienceOf(scope, slug));
  return audience === undefined ? undefined : audience === 'client';
}

// The studio site: every client's host on one deployment, and the studio's
// own. The host names the client, from one store lookup kept a minute per
// instance (server/hosts.ts), and that one answer gives both the client a
// cookie must be signed to and the scope every store call runs in. A host no
// client has is the plain 404, before anything else is read. The files
// function (vercel/files.ts) runs the same checks again, so nothing it serves
// depends on this gate.

export type ProxyOptions = {
  /** The gate pages' title, the same on every client's host. */
  siteName?: string;
  /** The gate's clock; tests move it instead of waiting. */
  now?: () => Date;
  /** The studio's mailer, or null for none; absent, it is chosen from the env on each request (chooseMailer). */
  mailer?: Mailer | null;
};

/** What the host's adapter knows of a request that no header the caller sends can say: its network address. */
export type From = { address?: string | null };

/** Who a request's host is: its client, and the gate and the client's scope built from that one lookup. */
export type Place = { client: Client; gate: Gate; scope: Scope };

/** A request on a studio site that names a known client. */
export type Found = { review: Review; place: Place; route: Route };

/** Why a studio request ends before it is served; `refuse` answers each one the same wherever it is met. */
export type Refusal =
  | { refused: 'not-found' }
  | { refused: 'store-down' }
  | { refused: 'unavailable'; error: string }
  | { refused: 'signed-out'; stale: boolean }
  /** A presentation's link that is no more, and one whose password this browser has not given. */
  | { refused: 'deck-gone' }
  | { refused: 'deck-locked'; path: string };

const NOT_THERE: Refusal = { refused: 'not-found' };
const DOWN: Refusal = { refused: 'store-down' };

/** A request's host, looked up once: the review service, the gate's keys, and what the host serves. */
type Looked = { review: Review; keys: GateKeys; site: Client | typeof STUDIO_SITE };

/** What the request's host serves, or why nothing: a site not set up, a store that did not answer, or the plain 404. */
async function lookUp(request: Request, hosts: HostLookup, at: Date): Promise<Looked | Refusal> {
  const setup = studioReview(process.env, null, () => at);
  if ('error' in setup) return { refused: 'unavailable', error: setup.error };
  const host = hostName(hostOf(request));
  const site = host ? await ask(() => hosts(host, (h) => setup.review.siteOfHost(h))) : null;
  if (site === undefined) return DOWN;
  return site ? { review: setup.review, keys: setup.keys, site } : NOT_THERE;
}

/** A client's host: its gate and scope, and where `pathname` goes on it. */
function placeOf({ review, keys }: Looked, client: Client, request: Request, pathname: string): Found {
  const gate = { ...keys, client: client.slug, since: client.createdAt };
  const place = { client, gate, scope: { client: client.slug } };
  return { review, place, route: routeOf(hostOf(request), pathname) };
}

/**
 * The client `pathname` is asked of on the request's host, or why there is
 * none: an unknown host is the plain 404, and so is the studio's own host,
 * which serves no client's anything.
 */
export async function findPlace(
  request: Request,
  pathname: string,
  hosts: HostLookup,
  at: Date,
): Promise<Found | Refusal> {
  const looked = await lookUp(request, hosts, at);
  if ('refused' in looked) return looked;
  if (looked.site === STUDIO_SITE) return NOT_THERE;
  return placeOf(looked, looked.site, request, pathname);
}

/** A request that may go on: who asks, the person to re-issue a cookie for, and the project it is for. */
export type Admitted = Found & { kind: PersonKind; current: Person | null; project: Project | null };

/**
 * The project a route names, when it is the client's, and for a Client, only
 * a client-facing prototype's files. Every other answer is the plain 404, so
 * another client's project, a project with no build (its files and its
 * review API alike) and an internal prototype read the same as a path that
 * is not there.
 */
async function boundary(
  { review, place, route }: Found,
  kind: PersonKind,
): Promise<Project | null | Refusal> {
  if (['none', 'link', 'handoff', 'deck'].includes(route.kind)) return NOT_THERE;
  const named = route.kind === 'file' || route.kind === 'api' ? route.project : null;
  if (named === null) return null;
  const scope = { client: place.client.slug, project: named };
  const project = await ask(() => review.projectOf(scope));
  if (project === undefined) return DOWN;
  if (!project || project.build === null) return NOT_THERE;
  if (route.kind !== 'file' || route.prototype === null || kind === 'studio') return project;
  const open = await prototypeOpen(review, scope, route.prototype);
  return open === undefined ? DOWN : open ? project : NOT_THERE;
}

/** A session that holds: the claim it carries, and the person the store just said yes to (null while the claim is fresh). */
type Session = { claim: SessionClaim; current: Person | null };

/**
 * The session a request's cookie carries where `at` is, signed to `gate`'s
 * client, and asked of the store again once its stamp is stale. On the
 * studio's own host, and on the internal space's (internal.md, I2), only a
 * Studio person's holds.
 */
async function session(
  review: Review,
  gate: Gate,
  at: HostScope,
  request: Request,
  time: Date,
): Promise<Session | Refusal> {
  const cookie = readCookie(request, PERSON_COOKIE);
  const claim = await readPersonToken(gate, cookie, time);
  const studioOnly = at === STUDIO_SITE || at.client === INTERNAL_SPACE;
  if (!claim || (studioOnly && claim.kind !== 'studio'))
    return { refused: 'signed-out', stale: cookie !== undefined };
  if (isFresh(claim, time)) return { claim, current: null };
  const asked = await ask(() => review.sessionPerson(at, claim.id, claim.epoch));
  if (asked === undefined) return DOWN;
  return asked ? { claim, current: asked } : { refused: 'signed-out', stale: true };
}

/**
 * The checks every studio request passes, in the gate and again in the files
 * function: a session signed to this host's client (asked of the store again
 * once its stamp is stale), then the boundary.
 */
export async function admit(found: Found, request: Request, at: Date): Promise<Admitted | Refusal> {
  const held = await session(found.review, found.place.gate, found.place.scope, request, at);
  if ('refused' in held) return held;
  const { claim, current } = held;
  const kind = current ? current.kind : claim.kind;
  const project = await boundary(found, kind);
  return project && 'refused' in project ? project : { ...found, kind, current, project };
}

/** The answer for a refusal: the same from the gate and from the files function. */
export function refuse(ctx: Ctx, refusal: Refusal): Promise<Response> | Response {
  switch (refusal.refused) {
    case 'not-found':
      return notFound(ctx.request);
    case 'store-down':
      return storeDown(ctx.request);
    case 'unavailable':
      return unavailable(ctx.request, refusal.error);
    case 'signed-out':
      return signedOut(ctx, refusal.stale);
    case 'deck-gone':
      return page(ctx.request, 404, deckGonePage(ctx), DECK_GONE);
    case 'deck-locked':
      return page(ctx.request, 401, deckPage(ctx, refusal.path), DECK_LOCKED, FORM_PAGE);
  }
}

/** A presentation a request may have by its link: the project it is in, and the prototype it is. */
export type OpenDeck = { project: Project; prototype: string };

const deckLock = (token: string, link: OpenLink) => ({ token, key: link.key });

/**
 * The checks a presentation's own link passes, in the gate and again in the
 * files function, with no session: the link is one the store holds for this
 * host's client, its project is shared, and this browser gave its password
 * when it has one.
 */
export async function admitDeck(
  { review, place }: Found,
  token: string,
  request: Request,
  at: Date,
): Promise<OpenDeck | Refusal> {
  const client = place.client.slug;
  const link = await ask(() => review.deckLink(client, token));
  if (link === undefined) return DOWN;
  if (!link) return { refused: 'deck-gone' };
  const pass = readCookie(request, DECK_COOKIE);
  if (link.locked && !(await passHolds(place.gate, deckLock(token, link), pass, at)))
    return { refused: 'deck-locked', path: deckPath(token) };
  const project = await ask(() => review.projectOf({ client, project: link.project }));
  if (project === undefined) return DOWN;
  return project?.build ? { project, prototype: link.prototype } : { refused: 'deck-gone' };
}

/** A password typed on a link's page: its cookie and the presentation, or the page again. */
async function unlockDeck(ctx: Ctx, { review, place }: Found, token: string): Promise<Response> {
  const { request } = ctx;
  if (!sameOrigin(request)) return plain(request, 403, 'Cross-origin request refused');
  const over = await capped(ctx, review, 'deck');
  if (over) return over;
  const password = (await formOf(request)).get('password') ?? '';
  const client = place.client.slug;
  const opened = await ask(() => review.opensDeck(client, token, password));
  const link = opened ? await ask(() => review.deckLink(client, token)) : null;
  if (opened === undefined || link === undefined) return storeDown(request);
  const path = deckPath(token);
  if (!link) return page(request, 401, deckPage(ctx, path, true), DECK_WRONG, FORM_PAGE);
  return signedIn(deckCookie(path, await deckPass(place.gate, deckLock(token, link), ctx.at)), path);
}

/** A presentation's own link (`/_deck/<token>/`): its password, or its files from the files function. */
async function openDeck(ctx: Ctx, found: Found, token: string, url: URL): Promise<Decision> {
  const { request } = ctx;
  if (request.method === 'POST') return unlockDeck(ctx, found, token);
  if (!isRead(request)) return plain(request, 405, 'Method not allowed', { allow: 'GET, HEAD, POST' });
  // Its cookie is sent below the slash alone.
  if (url.pathname === deckPath(token).slice(0, -1)) return signedIn(undefined, deckPath(token));
  const admitted = await admitDeck(found, token, request, ctx.at);
  if ('refused' in admitted) return refuse(ctx, admitted);
  const to = new URL(`/api/files?path=${encodeURIComponent(url.pathname)}`, url);
  return { pass: 'rewrite', to, headers: {} };
}

/**
 * Where an admitted request goes on to: a project's file to the files
 * function and its review API to the review function, each with the project
 * the path named, and anything else on to the site's own files.
 */
function onward(url: URL, route: Route, cookie: string | undefined): Decision {
  const headers = passHeaders(cookie);
  if (route.kind === 'file')
    return {
      pass: 'rewrite',
      to: new URL(`/api/files?path=${encodeURIComponent(url.pathname)}`, url),
      // A fingerprinted file's caching is the files function's to say: a header set here would be laid over its own.
      headers: isFingerprinted(route.file) ? (cookie ? { 'set-cookie': cookie } : {}) : headers,
    };
  if (route.kind !== 'api' || route.project === null) return { pass: 'next', headers };
  const to = new URL(`/api/review${url.search}`, url);
  to.searchParams.set('project', route.project);
  return { pass: 'rewrite', to, headers };
}

/**
 * The host proof `client add` asks a new client's host for (PROOF_PATH): its
 * answer, on a GET whose ask the store holds for this host's client. Any
 * other ask, method or store failure goes on as the hub path it is, so the
 * path tells a caller without the ask nothing, and a host no client has
 * never gets here (findPlace's plain 404).
 */
async function proven({ review, place, route }: Found, request: Request, pathname: string) {
  const given =
    route.kind === 'hub' && request.method === 'GET' ? pathname.match(PROOF_PATH)?.[1] : undefined;
  const answer = given ? await ask(() => review.proofAnswer(place.scope, given)) : null;
  return answer ? plain(request, 200, answer) : null;
}

/**
 * A handoff's claim on a client's host (`/_gate/handoff/<token>`), a GET the
 * studio's host redirected here: the store gives up the handoff once, only
 * when it was made for this host's client and is not past its minute, and
 * the gate sets this host's own cookie for the Studio person it names. It
 * goes on to the client's hub, or to the project (or prototype) the handoff named, a path
 * built here from the stored slug, or to the page stored with it (openPage), never to one from the request. Anything else is
 * a used link's answer; nothing is used up by a HEAD or a POST.
 */
async function openHandoff(ctx: Ctx, { review, place }: Found, token: string): Promise<Response> {
  const { request } = ctx;
  if (request.method !== 'GET') return plain(request, 405, 'Method not allowed', { allow: 'GET' });
  const claimed = await ask(() => review.claimHandoff(place.scope, token));
  if (claimed === undefined) return storeDown(request);
  if (!claimed) return page(request, 404, usedPage(ctx), USED);
  const named = [claimed.project, claimed.prototype].filter((slug) => slug !== null);
  const to = claimed.path === null ? `/${named.map((slug) => `${slug}/`).join('')}` : safeNext(claimed.path);
  return signedIn(await sessionFor(place.gate, claimed.person, ctx.at), to);
}

const NOT_OPENED =
  'This client or project cannot be opened now. It may still be waiting for its address, or it was archived or is not shared yet.';
const PICK_A_CLIENT = 'Open a client from the list of clients.';

/** A handoff that did not start, for a browser the stopped page, for anything else its text. */
const stopped = (ctx: Ctx, status: number, why: string, extra: Extra = {}) =>
  page(ctx.request, status, stoppedPage(ctx, why), why, extra);

/** Form bodies the studio hub sends: three slugs at most, never more than this. */
const MAX_FORM_BYTES = 1024;

/** The client, project and prototype a handoff is asked for, from a same-origin form POST; null for anything else. */
async function handoffAsked(
  request: Request,
): Promise<{ client: string; project: string | null; prototype: string | null } | null> {
  const type = request.headers.get('content-type') ?? '';
  if (!type.startsWith('application/x-www-form-urlencoded')) return null;
  const text = await request.text();
  if (text.length > MAX_FORM_BYTES) return null;
  const form = new URLSearchParams(text);
  return {
    client: form.get('client') ?? '',
    project: form.get('project') || null,
    prototype: form.get('prototype') || null,
  };
}

/**
 * A handoff asked for on the studio's own host (POST /_gate/handoff): the
 * Studio person is read from the store, whatever the cookie's stamp says,
 * the service writes a one-time handoff for that one client, and the answer
 * sends the browser to the client's host to claim it. The address is the
 * client's stored host and the token, never text the request sent; a client
 * still being added, archived or unknown, or a project it has not built, is
 * the plain 404.
 */
async function startHandoff(ctx: Ctx, review: Review, { claim }: Session): Promise<Response> {
  const { request } = ctx;
  if (request.method !== 'POST') return plain(request, 405, 'Method not allowed', { allow: 'POST' });
  if (!sameOrigin(request)) return plain(request, 403, 'Forbidden');
  const asked = await handoffAsked(request);
  return asked ? handOff(ctx, review, claim, asked) : stopped(ctx, 400, PICK_A_CLIENT);
}

/**
 * /open on the studio's own host: a Studio person who met the sign-in
 * page on a client's host goes back to the page they asked for, signed in.
 * `at` is looked up, so the redirect is a client's stored host, and `to` is
 * a path on it (safeNext). It is a GET, as a link and a sign-in arrive by
 * one: all it can do is open a client's page as the person already signed in.
 */
async function openPage(ctx: Ctx, review: Review, { claim }: Session): Promise<Response> {
  const { request } = ctx;
  if (request.method !== 'GET') return plain(request, 405, 'Method not allowed', { allow: 'GET' });
  const query = new URL(request.url).searchParams;
  const site = await ask(() => review.siteOfHost(query.get('at') ?? ''));
  if (site === undefined) return stopped(ctx, 503, STORE_DOWN, { retryAfter: 30 });
  if (site === null || site === STUDIO_SITE) return stopped(ctx, 404, NOT_OPENED);
  return handOff(ctx, review, claim, { client: site.slug, project: null, path: safeNext(query.get('to')) });
}

/** The handoff itself, for the person the store says the session still is: a 303 to the client's host to claim it. */
async function handOff(
  ctx: Ctx,
  review: Review,
  claim: SessionClaim,
  asked: Parameters<Review['startHandoff']>[1],
): Promise<Response> {
  const { request } = ctx;
  const person = await ask(() => review.sessionPerson(STUDIO_SITE, claim.id, claim.epoch));
  if (person === undefined) return stopped(ctx, 503, STORE_DOWN, { retryAfter: 30 });
  if (!person)
    return page(request, 401, signInFor(ctx), SIGNED_OUT, {
      cookie: [clearedCookie(PERSON_COOKIE), nextKept(request)],
      ...signInExtra(ctx),
    });
  let made: { host: string; token: string };
  try {
    made = await review.startHandoff(person, asked);
  } catch (error) {
    if (error instanceof ReviewError) return stopped(ctx, 404, NOT_OPENED);
    console.error('[gate]', error);
    return stopped(ctx, 503, STORE_DOWN, { retryAfter: 30 });
  }
  const headers = gateHeaders('text/plain; charset=utf-8', {});
  headers.set('location', `https://${made.host}${handoffPath(made.token)}`);
  return new Response(null, { status: 303, headers });
}

/**
 * /connect on the studio's own host (M3): a GET shows the Mac a code names,
 * for the signed-in Studio person to check; Allow, a same-origin form POST,
 * lets it work as them. The person is read from the store on both, whatever
 * the cookie's stamp says. A code unknown, used or late is one page; a
 * person who may not have a Mac is another.
 */
async function connect(ctx: Ctx, review: Review, { claim }: Session): Promise<Response> {
  const { request } = ctx;
  const post = request.method === 'POST';
  if (!post && !isRead(request))
    return plain(request, 405, 'Method not allowed', { allow: 'GET, HEAD, POST' });
  if (post && !sameOrigin(request)) return plain(request, 403, 'Forbidden');
  const person = await ask(() => review.sessionPerson(STUDIO_SITE, claim.id, claim.epoch));
  if (person === undefined) return storeDown(request);
  if (!person)
    return page(request, 401, signInFor(ctx), SIGNED_OUT, {
      cookie: [clearedCookie(PERSON_COOKIE), connectKept(request)],
      ...signInExtra(ctx),
    });
  try {
    return post ? await allowMac(ctx, review, person) : await showMac(ctx, review, person);
  } catch (error) {
    if (!(error instanceof ReviewError)) {
      console.error('[gate]', error);
      return storeDown(request);
    }
    return error.code === 'forbidden'
      ? page(request, 403, connectRefusedPage(ctx), NOT_YOURS)
      : page(request, 404, connectGonePage(ctx), CODE_GONE);
  }
}

/** GET /connect?code=: the Mac the code names, for the person to check, or the page for a code that no longer works. */
async function showMac(ctx: Ctx, review: Review, person: Person): Promise<Response> {
  const { request } = ctx;
  const code = macCodeOf(new URL(request.url).searchParams.get('code'));
  const asked = code === null ? null : await review.peekDevice(person, code);
  if (!asked || code === null) return page(request, 404, connectGonePage(ctx), CODE_GONE);
  const html = connectPage(ctx, { code, mac: asked.name, as: person.name });
  return page(request, 200, html, 'Open this page in a browser.', FORM_PAGE);
}

/** Allow: the Mac the form's code names works as this person from now on. */
async function allowMac(ctx: Ctx, review: Review, person: Person): Promise<Response> {
  await review.approveDevice(person, macCodeOf((await formOf(ctx.request)).get('code')));
  return page(ctx.request, 200, connectedPage(ctx, person.name), `This Mac can now work as ${person.name}.`);
}

/**
 * The host proof `studio create` and `studio deploy` ask the studio's own
 * host for: its answer, on a GET whose ask the store holds. Any other ask,
 * method or store failure is the plain 404 every unknown path there gets.
 */
async function studioProof(ctx: Ctx, review: Review, given: string): Promise<Response> {
  const { request } = ctx;
  const answer = request.method === 'GET' ? await ask(() => review.studioProofAnswer(given)) : null;
  return answer ? plain(request, 200, answer) : notFound(request);
}

/** A refusal on the studio's own host: the one any host gives, except that a signed-out visit to /connect keeps its code. */
const refuseOnStudioHost = (ctx: Ctx, refusal: Refusal, connecting: boolean) =>
  connecting && refusal.refused === 'signed-out'
    ? signedOut(ctx, refusal.stale, connectKept(ctx.request))
    : refuse(ctx, refusal);

/**
 * `/api/mac`, before any session is read: the Mac door checks its own token
 * and never reads a cookie (M15), so a POST passes with no session and
 * nothing in its headers, and anything else is 405.
 */
const macDoor = (request: Request): Decision =>
  request.method === 'POST' ? { pass: 'next' } : plain(request, 405, 'Method not allowed', { allow: 'POST' });

/**
 * The studio's own host (`studio.<apex>`): Studio signs in here with a
 * Studio person's link, and nobody else gets in. Its session is signed to
 * `studio`, so a client host's cookie never holds here, and a Client's
 * cookie answers the sign-in page a client host shows (without its link to
 * the studio); a Client's link reads as an unknown one (the used page). Its host proof
 * is answered before any session, and so is a POST to `/api/mac`, the Mac
 * door, which checks a Mac's token itself. Signed in, `/` is the studio hub and `/api/review` its data (the
 * review function checks the session again), a POST to /_gate/handoff
 * opens a client, /open a page of one, and /connect lets a Mac in. Everything else is the plain 404, every path a client's
 * host answers included.
 */
async function studioHost(ctx: Ctx, { review, keys }: Looked, url: URL): Promise<Decision> {
  const { request } = ctx;
  const where = studioRouteOf(url.pathname);
  const gate = studioGate(keys);
  if (where.kind === 'none') return notFound(request);
  if (where.kind === 'code')
    return ctx.mailer ? code(ctx, ctx.mailer, { review, gate }, STUDIO_SITE, where.step) : notFound(request);
  if (where.kind === 'link') return link(ctx, { review, gate }, STUDIO_SITE, where.token);
  if (where.kind === 'proof') return studioProof(ctx, review, where.ask);
  if (where.kind === 'asset' && isRead(request)) return { pass: 'next' };
  if (where.kind === 'mac') return macDoor(request);
  const held = await session(review, gate, STUDIO_SITE, request, ctx.at);
  if ('refused' in held) return refuseOnStudioHost(ctx, held, where.kind === 'connect');
  if (where.kind === 'handoff') return startHandoff(ctx, review, held);
  if (where.kind === 'connect') return connect(ctx, review, held);
  if (where.kind === 'open') return openPage(ctx, review, held);
  const headers = passHeaders(held.current ? await sessionFor(gate, held.current, ctx.at) : undefined);
  return where.kind === 'page'
    ? { pass: 'rewrite', to: new URL(STUDIO_PAGE, url), headers }
    : { pass: 'next', headers };
}

/**
 * Whether a signed-in person opened a page under a first path segment that
 * names no project of this client with a build: a link saved from an older
 * address (`/<prototype>/`, before projects had their own path), or a project
 * since removed. They go to their hub in place of the plain 404. Another
 * client's project reads the same as a name nobody has, and a page inside a
 * real project (an internal prototype, for a Client) keeps the plain 404.
 */
async function lost({ review, place, route }: Found, refusal: Refusal, request: Request): Promise<boolean> {
  if (refusal.refused !== 'not-found' || route.kind !== 'file') return false;
  if (request.method !== 'GET' || !wantsHtml(request)) return false;
  const project = await ask(() => review.projectOf({ client: place.client.slug, project: route.project }));
  return project === null || project?.build === null;
}

/**
 * The studio's logo, on every host and before sign-in, as its pages show it.
 * Named by `?v=` (core/review/brand.ts): the one it names is kept a year,
 * any other address is checked each time. It is served under a policy that
 * runs nothing, should anyone open an SVG on its own.
 */
async function logoAnswer(request: Request, review: Review): Promise<Response> {
  const logo = await ask(() => review.logo());
  if (logo === undefined) return storeDown(request);
  if (logo === null) return notFound(request);
  const named = new URL(request.url).searchParams.get('v') === logo.id;
  const headers = new Headers({
    'content-type': logo.type,
    'cache-control': named ? 'public, max-age=31536000, immutable' : 'no-cache',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    'x-content-type-options': 'nosniff',
    'x-robots-tag': 'noindex, nofollow',
  });
  return new Response(request.method === 'HEAD' ? null : (logo.bytes as Uint8Array<ArrayBuffer>), {
    status: 200,
    headers,
  });
}

/** How long one instance keeps the studio's brand and host before it reads them again: a change shows on the sign-in pages within it. */
const STUDIO_MS = 60_000;

/** What the gate's pages say of the studio: its brand, and its own host. */
type StudioFace = { brand: Brand | null; host: string | null };

/** The studio for the gate's pages, read at most once a minute; a store that does not answer keeps the last one. */
function studioCache(now: () => Date) {
  let held: { studio: StudioFace; at: number } | null = null;
  return async (review: Review): Promise<StudioFace> => {
    const at = now().getTime();
    if (held && at - held.at < STUDIO_MS) return held.studio;
    const read = await ask(() => Promise.all([review.brand(), review.signInHost()]));
    if (read === undefined) return held?.studio ?? { brand: null, host: null };
    held = { studio: { brand: read[0], host: read[1] }, at };
    return held.studio;
  };
}

/** Where the studio's own people sign in for a page of a client's host, and come back to it (openPage); null before the studio has a host. */
const studioOpen = (host: string | null, request: Request) =>
  host && `https://${host}${openPath(hostName(hostOf(request)), askedPath(request))}`;

/** A 303 to the host's hub, for a page that is not there (lost). */
function toHub(): Response {
  const headers = gateHeaders('text/plain; charset=utf-8', {});
  headers.set('location', '/');
  return new Response(null, { status: 303, headers });
}

/** The routes that need no session: each brings its own proof, a link's token or a code. Null for every other. */
function opensItself(ctx: Ctx, found: ReturnType<typeof placeOf>, url: URL): Promise<Decision> | null {
  const { route, place, review } = found;
  const at = { review, gate: place.gate };
  if (route.kind === 'link') return link(ctx, at, place.scope, route.token);
  if (route.kind === 'handoff') return openHandoff(ctx, found, route.token);
  if (route.kind === 'deck') return openDeck(ctx, found, route.token, url);
  if (route.kind === 'code' && ctx.mailer) return code(ctx, ctx.mailer, at, place.scope, route.step);
  return null;
}

/** The gate a host's adapter runs on every request (vercel/proxy.ts on Vercel). Its sign-in page names no client (S10). */
export function createGate(options: ProxyOptions = {}) {
  const { siteName = DEFAULT_SITE_NAME, now = () => new Date() } = options;
  const hosts = hostCache(now);
  const studios = studioCache(now);
  const mailerNow = () => ('mailer' in options ? (options.mailer ?? null) : chooseMailer(process.env));
  return async function gate(request: Request, { address = null }: From = {}): Promise<Decision> {
    const ctx: Ctx = { siteName, request, at: now(), mailer: mailerNow(), address };
    const url = new URL(request.url);
    const looked = await lookUp(request, hosts, ctx.at);
    if ('refused' in looked) return refuse(ctx, looked);
    if (url.pathname === GATE_LOGO && isRead(request)) return logoAnswer(request, looked.review);
    const studio = await studios(looked.review);
    ctx.brand = studio.brand;
    if (looked.site === STUDIO_SITE) return studioHost(ctx, looked, url);
    ctx.studio = studioOpen(studio.host, request);
    const found = placeOf(looked, looked.site, request, url.pathname);
    const proof = await proven(found, request, url.pathname);
    if (proof) return proof;
    const { route, place } = found;
    const opened = opensItself(ctx, found, url);
    if (opened) return opened;
    if (route.kind === 'asset' && isRead(request)) return { pass: 'next' };
    const admitted = await admit(found, request, ctx.at);
    if ('refused' in admitted)
      return (await lost(found, admitted, request)) ? toHub() : refuse(ctx, admitted);
    const cookie = admitted.current ? await sessionFor(place.gate, admitted.current, ctx.at) : undefined;
    return onward(url, route, cookie);
  };
}
