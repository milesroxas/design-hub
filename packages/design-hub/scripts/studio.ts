#!/usr/bin/env node
/// <reference types="node" />
// A studio: one hosting team, one review store, one file store, one secret
// and one apex domain, serving every client of the studio from one site.
//
//   studio create   scaffolds the studio folder from templates/studio/,
//                   installs and builds it here, sets it up on its team,
//                   deploys it, sets up the studio's own host
//                   (`studio.<apex>`) and lists it on this machine
//   studio deploy   installs and builds the folder here and deploys it again (a
//                   package upgrade reaches the site this way), then puts every
//                   older deployment out of reach, and sets up the studio's
//                   own host if it is not yet. Before the deploy, once, it
//                   sets the studio's owner and clears Studio people's end
//                   dates (ownerStep); it also gives a folder made by an
//                   older version the Mac door (macDoor)
//   studio link     lists a studio folder that already exists on this machine
//                   and links it to the studio's project on its team
//   studio brand    sets the studio's name and logo in its store, as the
//                   owner does on the studio's Settings page; with neither,
//                   prints them (lib/studio-brand.ts)
//   studio email    turns email sign-in on (email.md, "Turning it on"): the
//                   sender's domain at Resend, its DNS records, a send-only
//                   key, a test mail, and only then the site's two secrets and
//                   a deploy; `--off` takes the two secrets off and deploys
//
// Every step checks before it acts, so a command stopped part way is safe to
// run again. Secrets go only to the folder's gitignored .env and the site's
// env; nothing printed here holds one.
import { randomBytes } from 'node:crypto';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { escapeHtml } from '../core/html.ts';
import { emailOf, hasAccess, KEY_HOLDER, STUDIO_SITE } from '../core/review/model.ts';
import type { Review } from '../core/review/service.ts';
import type { Plan } from '../core/review/shares.ts';
import { readEnv, removeEnv, writeEnv } from '../server/env.ts';
import { localStudio } from '../server/local.ts';
import type { Mail } from '../server/mailer.ts';
import { resendMailer } from '../server/mailers/resend.ts';
import { claimDatabase, claimFiles, MarkError } from '../server/mark.ts';
import { PACKAGE, TEMPLATES } from '../server/paths.ts';
import type { StoreKind } from '../server/stores/index.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import { keepingGitignore } from './lib/deploy.ts';
import { type DnsRecord, pointHost, type Recorded, waitServed } from './lib/dns.ts';
import { deployAlone, type Host } from './lib/host.ts';
import { COPY_FLAG } from './lib/links.ts';
import { type ResendAccount, type ResendDomain, type ResendRecord, resendAccount } from './lib/resend.ts';
import { brand } from './lib/studio-brand.ts';
import { openReview, realDeps, type StudioDeps } from './lib/studio-deps.ts';
import {
  addToList,
  BLOB_NAME,
  CLOUDFLARE_NAME,
  DNS_PROVIDERS,
  type DnsProvider,
  findStudio,
  hasStore,
  KV_PROVIDERS,
  MODE_OF,
  readStudio,
  STORE_NAMES,
  STUDIO_FILE,
  type Studio,
  type StudioConfig,
  studioHost,
  studioProblems,
  writeStudio,
} from './lib/studios.ts';
import { newer } from './lib/update.ts';

export const spec = {
  name: 'studio',
  summary:
    'Create a studio (its folder, its site on a Vercel team, its stores), deploy it again, or list an existing studio folder on this machine.',
  positionals: [
    {
      name: 'action',
      required: true,
      description:
        'create: scaffold --dir, install and build it here, set it up on --team, deploy, set up studio.<apex> (its DNS record and domain) and list it. deploy: install and build the studio folder here, so the site installs the package its package.json names; once, make the studio’s owner (studio.json’s owner, else its one Studio person, else --owner) the one person who adds and removes Studio people, and clear every Studio person’s end date; give a folder made by an older version the Mac door that design-hub join uses (api/mac.ts and its vercel.json entry); deploy it again, remove every older deployment, and set up studio.<apex> if it is not yet. link: list an existing studio folder (--dir) on this machine and link it to the studio’s project. email: turn email sign-in on, in this order, each step safe to run again: the full Resend key into .env; the sender’s domain at Resend (one already verified, or a verified parent, is used as it is, with no DNS change); else the domain made and its records added (Cloudflare by its API; Vercel DNS and manual print them and stop) and verified; a new send-only key for that domain; a test mail to --test; only then RESEND_API_KEY and MAIL_FROM on the site, a deploy, and the earlier send-only key removed. With --off: take the two off the site and deploy; links work as before. brand: set the studio’s name (--name), its logo (--logo, a PNG, JPEG or SVG of 40 KB at most) or take the logo off (--remove-logo), straight in the studio’s store, so no deploy is needed; with none of them, print the name and logo it has. The studio hub, every client’s hub and the sign-in pages show them. A new name is written to studio.json too.',
    },
  ],
  flags: {
    copy: COPY_FLAG,
    dir: { type: 'string', description: 'For create and link: the studio folder.' },
    slug: { type: 'string', description: 'For create: the studio’s slug, kebab-case.' },
    apex: {
      type: 'string',
      description: 'For create: the apex domain clients are hosted under, such as example.com.',
    },
    name: {
      type: 'string',
      description:
        'For create: the studio’s name, shown beside its people on comments. For brand: the studio’s new name, 80 characters at most, shown on every hub and sign-in page.',
    },
    owner: {
      type: 'string',
      description:
        'For create: your name. You are the studio’s first Studio person and get the first sign-in link, on studio.<apex>, where every client opens. For deploy: the studio’s owner, by id or by a name only one Studio person has. Needed when the studio has several Studio people with access and none of them is its owner yet (studio.json’s owner revoked or ended, or none). deploy lists them when it needs one.',
    },
    team: {
      type: 'string',
      description:
        'For create: the Vercel team (its slug) the studio lives in. Required: the CLI’s current team is never used.',
    },
    project: { type: 'string', description: 'For create: the Vercel project name. Absent, the slug.' },
    dns: {
      type: 'string',
      choices: DNS_PROVIDERS,
      description:
        'For create: who serves DNS for the apex. vercel: one wildcard for every client (only *.<apex> reaches certificate logs). cloudflare: a record per client by its API (each host is public in certificate logs). manual: a record per client, printed for you to add.',
    },
    zone: {
      type: 'string',
      description: 'For create with --dns cloudflare: the zone id. Absent, it is found from the apex.',
    },
    'cloudflare-token-file': {
      type: 'string',
      description:
        'For create and link with Cloudflare DNS: a file holding an API token with DNS edit on the apex’s zone. It is copied into the studio’s .env; never pass a token itself.',
    },
    region: {
      type: 'string',
      default: 'iad1',
      description: 'For create: the file store’s region, the site’s function region.',
    },
    kv: {
      type: 'string',
      choices: KV_PROVIDERS,
      default: 'upstash',
      description:
        'For create: the studio’s database. upstash: Upstash for Redis. postgres: Postgres, a new Neon database on its free plan, or with --database any Postgres the team has from the Vercel Marketplace (Neon, Supabase). Kept in studio.json; a rerun must give the same.',
    },
    database: {
      type: 'string',
      description:
        'For create: the name of a database (of the --kv kind) the team already has and no studio uses, connected to the studio in place of a new one. A database serves one studio only: create marks it as this studio’s, and refuses one that is another studio’s or already holds a studio’s data, before writing to it, disconnecting it again and keeping none of its credentials. Absent, a new one is made, only ever on the free plan; a team refused the free plan stops here with nothing bought.',
    },
    package: {
      type: 'string',
      description:
        'For create and deploy: a .tgz of @milesroxas/design-hub (pnpm pack in a checkout), copied into the studio folder and installed in place of the package it named, even one packed again at the same version. Without it, deploy installs what the folder’s package.json names: to move to the newest published version, --latest.',
    },
    latest: {
      type: 'boolean',
      description:
        'For deploy: move the studio to the Design Hub version this command runs, before it is deployed. Run it from npm’s newest: npx -y @milesroxas/design-hub@latest studio deploy --latest. A folder on a newer version, or given --package, is refused.',
    },
    studio: {
      type: 'string',
      description:
        'For deploy, email and brand: the studio’s slug, or its own host (studio.<apex>). Absent, the studio folder this runs in.',
    },
    from: {
      type: 'string',
      description:
        'For email: who sign-in mail is from, "<Name> <address>", the address at the apex or below it, such as "North Studio <signin@mail.example.com>". The name is the studio’s in every mail.',
    },
    'resend-key-file': {
      type: 'string',
      description:
        'For email: a file holding a full-access Resend API key, copied into the studio’s .env as RESEND_FULL_KEY; never pass a key itself. Absent, the one already in .env.',
    },
    test: { type: 'string', description: 'For email: the address the test mail goes to.' },
    logo: {
      type: 'string',
      description:
        'For brand: a .png, .jpg or .svg file, 40 KB at most, that becomes the studio’s logo. A logo at least twice as wide as tall is a wordmark and stands alone; any other sits beside the name.',
    },
    'remove-logo': { type: 'boolean', description: 'For brand: take the studio’s logo off.' },
    off: {
      type: 'boolean',
      description:
        'For email: turn email sign-in off. Takes RESEND_API_KEY and MAIL_FROM off the site and deploys it.',
    },
  },
  output:
    'create: { ok, studio, dir, folder, list, package, vercel, env: { GATE_SECRET: set | kept, database: created | connected | kept, files: created | kept, pulled }, mark: claimed | kept (the database marked as this studio’s), filesMark: claimed | kept (the file store, the same), dns, owner, deployment, removed, studioHost: { host, state: ready | waiting, error?, fix?, record? }, plan, link? (the owner’s, on the studio’s host, the run it first answers), next }. plan, for create and deploy: { plan: free | paid, read: team | failed, error?, fix? }, the team’s Vercel plan, recorded in the studio’s store; a read that fails records free. On free, the studio’s file budget holds: shares may send 1,800 files in 32 days. state: waiting, with error and fix, when the store could not be written. deploy: { ok, studio, package, owner: { id, name, state: set | kept | changed, from? { id, name } (the owner before, revoked or ended, when it changed), endDates: cleared | kept, cleared: [{ id, name }] (whose end dates this run cleared; one already ended stays ended) } or, when the store cannot be read or written, { state: waiting, error, fix } and the deploy goes on, macDoor: added | kept (api/mac.ts and its vercel.json entry, written into a folder made before they existed) or, when the folder’s installed package has no Mac door, { state: waiting, error, fix } with neither written, deployment, removed, studioHost, plan, link? }. The deploy is done whatever studioHost says; while it is waiting, its fix says what to do (a record to add, a certificate still coming) and the next deploy finishes it. package is what the folder’s package.json names for @milesroxas/design-hub. link: { ok, studio, dir, list, env, warnings }. email: { ok, studio, from, domain, dns: none (already verified) | added | exists | printed, key (the send-only key’s name at Resend), test: sent, secrets, package, deployment, removed, keysRemoved, next }; while a step waits on a person it stops with ok: false, what to do (records to add, a domain not verified yet) and “run this again”. email --off: { ok, studio, secrets, package, deployment, removed, next }. brand: { ok, studio, changed, brand: { name, logo: { url, wide } | null }, studioJson: updated | kept, next }',
} as const satisfies CommandSpec;

type Flags = Args<typeof spec>['flags'];

const need = (value: string | undefined, flag: string, action: string): string => {
  if (!value)
    throw new CliError(`--${flag} is required for studio ${action}.`, { fix: 'design-hub studio --help' });
  return value;
};

/** The settings `studio create` is asked for, every problem named at once. */
function configFrom(flags: Flags): StudioConfig {
  const provider = need(flags.dns, 'dns', 'create') as DnsProvider;
  const config: StudioConfig = {
    id: randomBytes(16).toString('hex'),
    slug: need(flags.slug, 'slug', 'create'),
    apex: need(flags.apex, 'apex', 'create').toLowerCase(),
    name: need(flags.name, 'name', 'create').trim(),
    vercel: { team: need(flags.team, 'team', 'create'), project: flags.project ?? flags.slug ?? '' },
    dns: { provider, mode: MODE_OF[provider], zone: flags.zone ?? null },
    owner: null,
    providers: { kv: (flags.kv ?? 'upstash') as StoreKind, files: 'vercel-blob', host: 'vercel' },
  };
  need(flags.owner, 'owner', 'create');
  const problems = studioProblems(config);
  if (problems.length) throw new CliError('Some flags are not valid.', { problems });
  if (provider === 'cloudflare') need(flags['cloudflare-token-file'], 'cloudflare-token-file', 'create');
  if (provider !== 'cloudflare' && (flags.zone || flags['cloudflare-token-file']))
    throw new CliError('--zone and --cloudflare-token-file are for --dns cloudflare.');
  return config;
}

/** The settings a rerun must agree with: the same studio on the same team, apex and DNS. */
function sameStudio(kept: StudioConfig, asked: StudioConfig): void {
  const pairs: [string, string, string][] = [
    ['slug', kept.slug, asked.slug],
    ['apex', kept.apex, asked.apex],
    ['team', kept.vercel.team, asked.vercel.team],
    ['project', kept.vercel.project, asked.vercel.project],
    ['dns', kept.dns.provider, asked.dns.provider],
    ['kv', kept.providers.kv, asked.providers.kv],
  ];
  const differs = pairs.filter(([, a, b]) => a !== b).map(([flag]) => flag);
  if (differs.length)
    throw new CliError(`${STUDIO_FILE} in this folder is another studio's.`, {
      differs,
      fix: 'Pick an empty --dir for a new studio; run it again with the same flags to finish this one.',
    });
}

const HUB = '@milesroxas/design-hub';
const LOCKFILE = 'pnpm-lock.yaml';

type Manifest = { dependencies: Record<string, string> };
const manifestOf = (dir: string): Manifest =>
  JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Manifest;

/** The first Design Hub whose gate has the email form and the code routes (email.md, slice 3). */
const EMAIL_SINCE = [0, 14, 0];
const versionOf = (v: unknown) =>
  typeof v === 'string'
    ? (v
        .match(/^\D*(\d+)\.(\d+)\.(\d+)/)
        ?.slice(1)
        .map(Number) ?? null)
    : null;
const olderThan = (v: number[], than: number[]) => {
  const i = v.findIndex((n, k) => n !== than[k]);
  return i >= 0 && v[i] < than[i];
};

/**
 * Refuses a studio folder whose Design Hub has no email sign-in, before
 * anything is written: a site on it would hold the mail secrets with no code
 * form, and invites would promise one. It judges the version installed in the
 * folder and the one its package.json names; a `file:` pack, by the installed
 * one alone.
 */
function emailReady(dir: string, slug: string): void {
  const spec = manifestOf(dir).dependencies[HUB] ?? '';
  let installed: unknown;
  try {
    installed = (
      JSON.parse(readFileSync(join(dir, 'node_modules', HUB, 'package.json'), 'utf8')) as {
        version?: unknown;
      }
    ).version;
  } catch {}
  const seen = [installed, spec.startsWith('file:') ? undefined : spec]
    .map(versionOf)
    .filter((v) => v !== null);
  const old = seen.find((v) => olderThan(v, EMAIL_SINCE));
  if (!old && seen.length > 0) return;
  const since = EMAIL_SINCE.join('.');
  throw new CliError(
    old
      ? `The studio folder has ${HUB} ${old.join('.')}, which has no email sign-in; nothing was changed.`
      : `The studio folder's ${HUB} version could not be read; nothing was changed.`,
    {
      named: spec,
      fix: `Move the studio folder to ${since} or newer first: pnpm add ${HUB}@<version> in ${dir}, or pnpm studio deploy --studio ${slug} --package <tgz>. Then run this again.`,
    },
  );
}

/** The --package file, checked before anything is written. */
function packFile(tgz: string | undefined): string | undefined {
  if (tgz === undefined) return undefined;
  if (!tgz.endsWith('.tgz') || !existsSync(tgz))
    throw new CliError('--package takes a .tgz file that exists.', { got: tgz });
  return resolve(tgz);
}

/** This package's version: what a studio folder is moved to. */
const ownVersion = () =>
  (JSON.parse(readFileSync(join(PACKAGE, 'package.json'), 'utf8')) as { version: string }).version;

/**
 * Names the package the studio site installs in its package.json: this one's
 * published version, or a packed .tgz copied beside it. A pack the folder
 * named before under another file name is removed, so the deploy uploads one.
 */
function namePackage(dir: string, tgz: string | undefined): void {
  const pkg = manifestOf(dir);
  const before = pkg.dependencies[HUB] ?? '';
  let spec = ownVersion();
  if (tgz) {
    const copy = join(dir, basename(tgz));
    if (copy !== tgz) copyFileSync(tgz, copy);
    spec = `file:${basename(tgz)}`;
  }
  pkg.dependencies[HUB] = spec;
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
  const old = before.match(/^file:([\w.-]+\.tgz)$/)?.[1];
  if (old && `file:${old}` !== spec) rmSync(join(dir, old), { force: true });
}

/**
 * Installs and builds the studio folder here, before any deploy, and returns
 * the package it installed. The install writes pnpm-lock.yaml, which Vercel's
 * install needs: without one, Vercel runs pnpm 6, which fails on the Node it
 * builds with (ERR_INVALID_THIS); with one, it takes pnpm from the lockfile's
 * version. It also brings the lockfile in step with package.json, so the
 * site installs what the folder names. A packed package is updated as well:
 * packed again at the same version it keeps its file name, and the lockfile
 * would keep the old pack's hash. The build is the one Vercel runs next.
 */
function installAndBuild(dir: string, deps: StudioDeps): string {
  const spec = manifestOf(dir).dependencies[HUB] ?? '';
  const steps = [
    ['install', '--no-frozen-lockfile'],
    ...(spec.startsWith('file:') ? [['update', HUB]] : []),
    ['run', 'build'],
  ];
  for (const args of steps) {
    const step = `pnpm ${args.join(' ')}`;
    const out = deps.pnpm(dir, args);
    if (!out)
      throw new CliError('pnpm is not installed; nothing was deployed.', {
        fix: 'npm i -g pnpm, then run this again.',
      });
    if (out.status !== 0)
      throw new CliError(`${step} failed in the studio folder; nothing was deployed.`, {
        dir,
        output: `${out.stdout}\n${out.stderr}`.trim().slice(-600),
        fix: `Run ${step} in ${dir} and fix what it names (most often the @milesroxas/design-hub version in package.json, or the network), then run this again.`,
      });
    if (args[0] === 'install' && !existsSync(join(dir, LOCKFILE)))
      throw new CliError(`pnpm install wrote no ${LOCKFILE}; nothing was deployed.`, {
        dir,
        fix: `Vercel needs ${LOCKFILE} to pick its pnpm. Remove lockfile=false from your pnpm or npm config, then run this again.`,
      });
  }
  return spec;
}

/** The Mac door's function file and its vercel.json entry, as the template has them. */
const MAC_FILE = 'api/mac.ts';

/**
 * Whether the package installed in the studio folder has the Mac door: its
 * `./vercel` entry exports macFunction. Judged by what is installed, never by
 * a version number, after the install step.
 */
function hasMacDoor(dir: string): boolean {
  const at = join(dir, 'node_modules', HUB);
  try {
    const { exports } = JSON.parse(readFileSync(join(at, 'package.json'), 'utf8')) as {
      exports?: Record<string, string | { default?: string }>;
    };
    const entry = exports?.['./vercel'];
    const file = typeof entry === 'string' ? entry : entry?.default;
    if (typeof file !== 'string') return false;
    return /\bexport\s+(?:async\s+)?function\s+macFunction\b|\bexport\s+(?:const|let)\s+macFunction\b|\bexport\s*\{[^}]*\bmacFunction\b/.test(
      readFileSync(join(at, file), 'utf8'),
    );
  } catch {
    return false;
  }
}

/**
 * The Mac door for a deploy: added or kept when the folder's package has it;
 * otherwise neither file is written (api/mac.ts would import what the package
 * lacks) and the answer says how to move the folder, as emailReady does.
 */
function macDoorFor(dir: string, slug: string) {
  if (hasMacDoor(dir)) return macDoor(dir);
  return {
    state: 'waiting' as const,
    error: `The studio folder’s ${HUB} has no Mac door, so design-hub join cannot reach this studio yet; the deploy went on without it.`,
    fix: `Move the studio folder to a newer ${HUB}: pnpm add ${HUB}@${ownVersion()} in ${dir}, or design-hub studio deploy --studio ${slug} --package <tgz>. Then run design-hub studio deploy --studio ${slug} again.`,
  };
}

type SiteConfig = {
  functions?: Record<string, { maxDuration?: number }>;
  headers?: { source: string; headers: { key: string; value: string }[] }[];
};

/** The functions an older folder's vercel.json has another entry for: the Mac door, and the files function, whose video takes longer to send than a page. */
const BROUGHT_UP = [MAC_FILE, 'api/files.ts'];

/**
 * Brings a folder's vercel.json up to what this version's site needs, and says
 * whether anything changed: the template's functions entries, and frames from
 * the same host, since a presentation shows its project's prototypes in one.
 */
function broughtUp(config: SiteConfig, template: SiteConfig): boolean {
  const before = JSON.stringify(config);
  for (const name of BROUGHT_UP)
    config.functions = { ...config.functions, [name]: { ...template.functions?.[name] } };
  for (const { headers } of config.headers ?? [])
    for (const header of headers)
      if (header.key.toLowerCase() === 'x-frame-options' && header.value.toUpperCase() === 'DENY')
        header.value = 'SAMEORIGIN';
  return JSON.stringify(config) !== before;
}

/**
 * Gives a studio folder the Mac door (`/api/mac`) when it lacks it: the
 * template's `api/mac.ts`, and a vercel.json brought up to it (`broughtUp`). The
 * template reaches only a new folder (scaffold keeps one that exists), so
 * without this `join` would meet a 404 on every studio made before. Safe to
 * run again: `kept` when both are there as the template has them.
 */
export function macDoor(dir: string): 'added' | 'kept' {
  const template = join(TEMPLATES, 'studio');
  const want = readFileSync(join(template, MAC_FILE), 'utf8');
  const file = join(dir, MAC_FILE);
  let added = false;
  if (!existsSync(file) || readFileSync(file, 'utf8') !== want) {
    mkdirSync(join(dir, 'api'), { recursive: true });
    writeFileSync(file, want);
    added = true;
  }
  const configFile = join(dir, 'vercel.json');
  // A folder with no vercel.json is not one Vercel can serve; the link check stops its deploy, not this.
  if (!existsSync(configFile)) return added ? 'added' : 'kept';
  let config: SiteConfig;
  try {
    config = JSON.parse(readFileSync(configFile, 'utf8'));
  } catch {
    throw new CliError(`${configFile} is not valid JSON; nothing was deployed.`, {
      fix: `Copy vercel.json from a new studio folder (${join(template, 'vercel.json')}), then run this again.`,
    });
  }
  if (broughtUp(config, JSON.parse(readFileSync(join(template, 'vercel.json'), 'utf8')))) {
    writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
    added = true;
  }
  return added ? 'added' : 'kept';
}

/** The studio folder from the template, or the one already there when it is this studio's. */
function scaffold(
  dir: string,
  config: StudioConfig,
  tgz: string | undefined,
): { folder: 'scaffolded' | 'kept'; config: StudioConfig } {
  if (existsSync(join(dir, STUDIO_FILE))) {
    const kept = readStudio(dir);
    sameStudio(kept, config);
    // A folder made before studios had ids gets one now; one already there never changes.
    if (!kept.id) writeStudio(dir, Object.assign(kept, { id: config.id }));
    return { folder: 'kept', config: kept };
  }
  if (existsSync(dir) && readdirSync(dir).length)
    throw new CliError(`${dir} is not empty and holds no ${STUDIO_FILE}.`, {
      fix: 'Pick an empty or new --dir.',
    });
  cpSync(join(TEMPLATES, 'studio'), dir, { recursive: true });
  renameSync(join(dir, '_gitignore'), join(dir, '.gitignore'));
  namePackage(dir, tgz);
  writeStudio(dir, config);
  return { folder: 'scaffolded', config };
}

/** A token read from a file, so it never shows in a process list or a shell's history. */
function tokenFrom(file: string | undefined): string | null {
  if (!file) return null;
  let token: string;
  try {
    token = readFileSync(resolve(file), 'utf8').trim();
  } catch {
    throw new CliError('--cloudflare-token-file could not be read.', {
      fix: 'Pass the path of a file that holds the token, never the token itself.',
    });
  }
  if (!/^[\w-]{20,200}$/.test(token))
    throw new CliError('--cloudflare-token-file does not hold one API token on one line.');
  return token;
}

/**
 * The store and file credentials the CLI needs, read back from Production
 * into .env where missing: the database's names of the studio's kind (for
 * Postgres, whichever of DATABASE_URL and POSTGRES_URL the site has) and the
 * file store's token.
 */
async function pullMissing(dir: string, host: Host, kind: StoreKind): Promise<string[]> {
  const env = readEnv(dir);
  const store = hasStore(kind, (n) => !!env[n]) ? [] : STORE_NAMES[kind].filter((n) => !env[n]);
  const missing = [...store, ...(env[BLOB_NAME] ? [] : [BLOB_NAME])];
  if (!missing.length) return [];
  const values = await host.pullEnv(missing);
  writeEnv(dir, values);
  const now = { ...env, ...values };
  const still = [...(hasStore(kind, (n) => !!now[n]) ? [] : store), ...(now[BLOB_NAME] ? [] : [BLOB_NAME])];
  if (still.length)
    throw new CliError(`Could not read ${still.join(', ')} back from the studio's Production env.`, {
      fix: 'Copy them from the store’s page on Vercel into the studio’s .env, then run this again.',
    });
  return Object.keys(values);
}

/**
 * The gate's signing secret: the one in .env, else a new one, set on the
 * site's Production env once. A site that has one while the folder does not
 * is refused: a sensitive value cannot be read back, and a new one in the
 * folder alone would sign links the site never accepts.
 */
async function gateSecret(dir: string, host: Host): Promise<'set' | 'kept'> {
  const current = readEnv(dir).GATE_SECRET ?? '';
  if (current.length >= 32) return host.setSecret('GATE_SECRET', current);
  if (await host.hasEnv('GATE_SECRET'))
    throw new CliError(
      "The studio site has a GATE_SECRET and this folder's .env has none; nothing was changed.",
      {
        fix: "Put the site's GATE_SECRET in the studio's .env, from wherever it was kept, then run this again. If it is lost: remove GATE_SECRET from the studio project's Production env on Vercel and run this again; the new one signs every person out.",
      },
    );
  const secret = randomBytes(32).toString('base64url');
  writeEnv(dir, { GATE_SECRET: secret });
  return host.setSecret('GATE_SECRET', secret);
}

/** The wildcard every client's host falls under, on Vercel DNS; refused when Vercel cannot issue it. */
async function wildcard(host: Host, apex: string): Promise<'added'> {
  const name = `*.${apex}`;
  const state = await host.addDomain(name);
  if (!state.verified)
    throw new CliError(`Vercel cannot serve ${name} yet.`, {
      records: state.verification.map((v) => `${v.type} ${v.domain} ${v.value}`),
      fix: `A wildcard needs ${apex} on Vercel's nameservers (ns1.vercel-dns.com, ns2.vercel-dns.com). Move it there, or use --dns cloudflare or manual, then run this again.`,
    });
  return 'added';
}

/**
 * Marks the connected database as this studio's (server/mark.ts). One that
 * is not this studio's is let go before the refusal: its credentials leave
 * the folder's .env, and, when this run connected it, it leaves the studio's
 * project, so nothing of the other studio's is kept here and a rerun with a
 * database of its own starts clean.
 */
async function claimOrLetGo(
  deps: StudioDeps,
  host: Host,
  studio: Studio,
  connected: string | null,
): Promise<'claimed' | 'kept'> {
  const kind = studio.config.providers.kv;
  try {
    return await claimDatabase(deps.store(studio), studio);
  } catch (error) {
    if (!(error instanceof MarkError)) throw error;
    removeEnv(studio.dir, STORE_NAMES[kind]);
    const gone = connected !== null && (await host.disconnectDatabase(kind, connected));
    const { dir, config } = studio;
    const rerun = `then run design-hub studio create again in ${dir} with the same flags, without --database (a new free one) or with --database <a database no studio uses>.`;
    throw new CliError(error.message, {
      ...error.detail,
      fix: gone
        ? `It was disconnected from project ${config.vercel.project} and its credentials taken out of ${join(dir, '.env')}. A database serves one studio only: ${rerun}`
        : `Its credentials were taken out of ${join(dir, '.env')}. A database serves one studio only; never connect one another studio uses. On team ${config.vercel.team}'s Storage page on Vercel, disconnect it from project ${config.vercel.project}, ${rerun}`,
    });
  }
}

/** What the studio-host step says: the host, ready or still waiting (with why and what to do), and the owner's link the run it first answered. */
type StudioHostStep = { host: string; state: 'ready' | 'waiting'; link?: string } & Record<string, unknown>;

/**
 * The studio's own host, `studio.<apex>`, where Studio signs in and opens
 * every client, set up as `client add` sets up a client's: its DNS record and
 * its domain on the site, its entry in the store (which the gate reads), then
 * a wait until its DNS serves it and a proof that the host answers from this
 * studio's site. Only then is the owner's link made, on the run that first
 * proves it; once proven, later runs leave the host alone. Each step is safe
 * to repeat, so a run that stopped part way is finished by the next.
 */
async function studioHostUp(deps: StudioDeps, studio: Studio, host: Host): Promise<StudioHostStep> {
  const { config } = studio;
  const name = studioHost(config.apex);
  const cli = localStudio('cli', 'CLI');
  const review = await openReview(deps, studio);
  if (await review.studioHostProven(cli)) return { host: name, state: 'ready' };
  const again = {
    run: `run design-hub studio deploy --studio ${config.slug} again`,
    stop: 'It prints your sign-in link once the host answers.',
  };
  const ensured = await pointHost(host, deps.dns(studio, host), name, again);
  await review.setStudioHost(cli, name);
  const proof = await review.startStudioProof(cli);
  await waitServed(deps.names, config.apex, name, ensured, again);
  if (!(await host.reaches(name, proof)))
    throw new CliError(`${name} does not answer from the studio site yet; no sign-in link was made.`, {
      ...(typeof ensured === 'object' ? { record: ensured.record } : {}),
      fix:
        typeof ensured === 'object'
          ? `Add the record at the DNS provider, then ${again.run}. ${again.stop}`
          : `A new certificate can take a minute: ${again.run}. If ${name} has a DNS record of its own, another server answers it: remove that record, then ${again.run}.`,
    });
  await review.endStudioProof(cli);
  return { host: name, state: 'ready', ...(config.owner ? { link: await ownerLink(review, config) } : {}) };
}

/**
 * The studio-host step after a deploy, which is done whatever happens here:
 * a step that fails (a record to add, a certificate still coming, the DNS
 * token or the store missing from .env) is reported as the studio host's,
 * with what to do, never as a failed deploy.
 */
async function setUpStudioHost(deps: StudioDeps, studio: Studio, host: Host): Promise<StudioHostStep> {
  try {
    return await studioHostUp(deps, studio, host);
  } catch (error) {
    const detail = error instanceof CliError || error instanceof MarkError ? error.detail : {};
    return {
      fix: `Fix what error names, then run design-hub studio deploy --studio ${studio.config.slug} again.`,
      ...detail,
      host: studioHost(studio.config.apex),
      state: 'waiting',
      error: (error as Error).message,
    };
  }
}

/** Someone the owner step names: their id and name. */
type Named = { id: string; name: string };

/** What the owner step says: who owns the studio, and what this run changed; or why the store could not be read. */
type OwnerStep =
  | (Named & {
      state: 'set' | 'kept' | 'changed';
      from?: Named;
      endDates: 'cleared' | 'kept';
      cleared: Named[];
    })
  | ({ state: 'waiting'; error: string; fix: string } & Record<string, unknown>);

/** A stop of the owner step: no owner can be told, or `--owner` names no one or someone else. It stops the deploy. */
class OwnerStop extends CliError {}

type Live = Named & { email: string | null };

/**
 * The live Studio person `--owner` names: by id, or by a name exactly one of
 * them has. Refused, listing them, for anything else.
 */
function ownerAsked(live: Live[], asked: string | undefined, again: string): string | undefined {
  if (asked === undefined || live.some((p) => p.id === asked)) return asked;
  const called = live.filter((p) => p.name === asked);
  if (called.length === 1) return called[0].id;
  throw new OwnerStop(
    called.length
      ? `More than one Studio person is called ${asked}; nothing was deployed.`
      : `--owner ${asked} is not the id or the name of a Studio person who still has access; nothing was deployed.`,
    { people: live, fix: `Run ${again} --owner <id> again, with an id from people.` },
  );
}

/**
 * Who owns the studio, among the live Studio people (not revoked, access
 * not ended): the owner already set while they are live; else studio.json's
 * owner when live; else the one live Studio person; else `--owner`. Refused
 * when `--owner` names someone else, or nobody can be told.
 */
function chooseOwner(
  live: Live[],
  { kept, named, asked }: { kept: string | null; named: string | null; asked: string | undefined },
  slug: string,
): string {
  const again = `design-hub studio deploy --studio ${slug}`;
  const isLive = (id: string | null) => live.some((p) => p.id === id);
  const wanted = ownerAsked(live, asked, again);
  const chosen = isLive(kept) ? kept : isLive(named) ? named : live.length === 1 ? live[0].id : null;
  if (chosen && wanted !== undefined && wanted !== chosen)
    throw new OwnerStop("--owner names someone other than the studio's owner; nothing was deployed.", {
      owner: chosen,
      fix: `Run ${again} again without --owner. The owner stays who they are.`,
    });
  const owner = chosen ?? wanted;
  if (owner) return owner;
  throw new OwnerStop(
    live.length
      ? `The studio has ${live.length} Studio people and none of them is its owner yet; nothing was deployed.`
      : 'The studio has no Studio people, so no one can be its owner; nothing was deployed.',
    {
      people: live,
      fix: live.length
        ? `Run ${again} --owner <id>, with the id from people of the person who owns the studio. Only they will add and remove Studio people.`
        : `Add the owner with design-hub people add --studio ${slug} --name "<their name>", then run ${again} again.`,
    },
  );
}

/** The owner step against the store: choose (chooseOwner), set, then clear end dates once. */
async function setOwnerUp(deps: StudioDeps, studio: Studio, asked: string | undefined): Promise<OwnerStep> {
  const review = await openReview(deps, studio);
  const keys = localStudio(KEY_HOLDER, 'CLI');
  const at = deps.now?.() ?? new Date();
  const all = await review.listPeople(STUDIO_SITE, keys);
  const live = all.filter((p) => hasAccess(p, at)).map(({ id, name, email }) => ({ id, name, email }));
  const kept = await review.owner(keys);
  const owner = chooseOwner(live, { kept, named: studio.config.owner, asked }, studio.config.slug);
  const set = await review.setOwner(keys, owner);
  const opened = await review.openStudioPeople(keys);
  const named = (id: string): Named => ({ id, name: all.find((p) => p.id === id)?.name ?? '' });
  return {
    ...named(set.owner),
    state: set.state,
    ...(set.from ? { from: named(set.from) } : {}),
    endDates: opened.state,
    cleared: opened.cleared,
  };
}

/**
 * The one-time step of M12 and M13, safe to run again: the studio's owner
 * set in the store (chooseOwner), then the end date of every live Studio
 * person cleared, once. A live owner is kept; one revoked or past their end
 * date is chosen again. It stops before anything changes when no owner can
 * be told, or `--owner` names someone else (OwnerStop). Any other failure,
 * the store not opening or a call to it failing, is reported, never a stop:
 * the deploy goes on, and the next run finishes the step.
 */
async function ownerStep(deps: StudioDeps, studio: Studio, asked: string | undefined): Promise<OwnerStep> {
  try {
    return await setOwnerUp(deps, studio, asked);
  } catch (error) {
    if (error instanceof OwnerStop) throw error;
    const detail = error instanceof CliError || error instanceof MarkError ? error.detail : {};
    return {
      fix: `Fix what error names, then run design-hub studio deploy --studio ${studio.config.slug} again.`,
      ...detail,
      state: 'waiting',
      error: (error as Error).message,
    };
  }
}

/** What the plan step says: the plan recorded, and whether the team's was read; or why the store could not be written. */
type PlanStep = { plan: Plan; read: 'team' | 'failed'; state?: 'waiting'; error?: string; fix?: string };

/**
 * Records the studio's hosting plan in its store (answer 8): the team's,
 * read with the owner's sign-in, never asked. A read that fails counts as
 * free, so the file budget holds; an upgrade lifts it at the next deploy.
 * A store that cannot be written is reported, never a stop.
 */
async function planStep(deps: StudioDeps, studio: Studio, host: Host): Promise<PlanStep> {
  let plan: Plan = 'free';
  let unread: string | null = null;
  try {
    plan = await host.plan();
  } catch (error) {
    unread = (error as Error).message;
  }
  const again = `run design-hub studio deploy --studio ${studio.config.slug} again`;
  const read = unread === null ? ('team' as const) : ('failed' as const);
  try {
    await (await openReview(deps, studio)).setPlan(localStudio(KEY_HOLDER, 'CLI'), plan);
  } catch (error) {
    return {
      plan,
      read,
      state: 'waiting',
      error: (error as Error).message,
      fix: `Fix what error names, then ${again}.`,
    };
  }
  if (unread === null) return { plan, read };
  return {
    plan,
    read,
    error: `Reading the team’s plan failed: ${unread.replace(/\.?$/, '.')} The studio counts as free, so the file budget is on. Shares may send 1,800 files in 32 days.`,
    fix: `If the team is on a paid plan, sign in to Vercel as someone whose role on the team can see its plan (vercel login), then ${again}.`,
  };
}

/** A new one-time link for the studio's owner, on the studio's own host. */
async function ownerLink(review: Review, config: StudioConfig): Promise<string> {
  const { token } = await review.newStudioLink(localStudio('cli', 'CLI'), String(config.owner));
  return `https://${studioHost(config.apex)}/invite/${token}`;
}

/**
 * What `studio create` says to do next: sign in with the link; or, when the
 * studio host answered on an earlier run, how to get a new link; or what the
 * studio host still needs first.
 */
function createNext(config: StudioConfig, own: StudioHostStep): string {
  const add = `design-hub client add <client> --studio ${config.slug} --name "<client name>" --person "<their name>" --team "<their company>"`;
  if (own.link)
    return `Open the link to sign in at ${own.host} (it signs in one device, then stops working), then add a client: ${add}`;
  if (own.state === 'ready')
    return `${own.host} already answers, so no new sign-in link was made. For a new one: design-hub people link ${config.owner} --studio ${config.slug}. Add a client with: ${add}`;
  return `${own.host} does not answer yet: do what studioHost.fix says, then design-hub studio deploy --studio ${config.slug} prints your sign-in link. Clients can be added meanwhile: ${add}`;
}

async function create(flags: Flags, deps: StudioDeps) {
  const asked = configFrom(flags);
  const owner = need(flags.owner, 'owner', 'create').trim();
  const dir = resolve(need(flags.dir, 'dir', 'create'));
  const token = tokenFrom(flags['cloudflare-token-file']);
  const { folder, config } = scaffold(dir, asked, packFile(flags.package));
  const list = addToList(deps.home, config.slug, dir);
  if (token) writeEnv(dir, { [CLOUDFLARE_NAME]: token });
  // Here first, before anything on the team: a folder that cannot install or build is never set up or deployed.
  const pkg = installAndBuild(dir, deps);
  const host = deps.host(dir, config);
  const link = await keepingGitignore(dir, () => host.link(true));
  const kind = config.providers.kv;
  const env = {
    GATE_SECRET: await gateSecret(dir, host),
    database: await host.provisionDatabase(kind, flags.database),
    files: await host.provisionFiles(flags.region),
    pulled: await pullMissing(dir, host, kind),
  };
  const studio = { dir, config };
  // Postgres's table, made here and only here, never by a visitor's request.
  await deps.prepareStore(studio);
  // Before anything is written to the database: it serves this studio only, or nothing goes on.
  const connected = env.database === 'connected' ? (flags.database ?? null) : null;
  const mark = await claimOrLetGo(deps, host, studio, connected);
  // The file store too: one marked as another studio's is refused before a file is written.
  const filesMark = await claimFiles(deps.files(studio), studio);
  const dns = { provider: config.dns.provider, mode: config.dns.mode } as Record<string, string>;
  if (config.dns.mode === 'wildcard') dns.wildcard = await wildcard(host, config.apex);
  const review = await openReview(deps, studio);
  if (!config.owner) {
    const person = await review.addStudioPerson(localStudio('cli', 'CLI'), {
      name: owner,
      team: config.name,
    });
    config.owner = person.id;
    writeStudio(dir, config);
  }
  // A new studio's owner is set before anyone else can be added (M13).
  await ownerStep(deps, studio, undefined);
  const deployed = await deployAlone(host);
  const { link: first, ...own } = await setUpStudioHost(deps, studio, host);
  const plan = await planStep(deps, studio, host);
  return {
    studio: config.slug,
    dir,
    folder,
    list,
    package: pkg,
    vercel: { team: config.vercel.team, project: config.vercel.project, link },
    env,
    mark,
    filesMark,
    dns,
    owner: config.owner,
    ...deployed,
    studioHost: own,
    plan,
    ...(first ? { link: first } : {}),
    next: createNext(config, { ...own, link: first }),
  };
}

/** Names this command's own version in the studio folder, never an older one than it has: that would take a live site back. */
function toLatest(dir: string, tgz: string | undefined): void {
  if (tgz) throw new CliError('studio deploy takes --latest or --package, not both.');
  const has = (manifestOf(dir).dependencies[HUB] ?? '').replace(/^[\^~]/, '');
  if (newer(has, ownVersion()))
    throw new CliError(
      `The studio is on Design Hub ${has}, newer than this ${ownVersion()}; nothing was changed.`,
      {
        fix: 'Run it from npm’s newest: npx -y @milesroxas/design-hub@latest studio deploy --latest.',
      },
    );
  namePackage(dir, undefined);
}

async function deploy(flags: Flags, deps: StudioDeps) {
  const { dir, config } = findStudio(deps.home, flags.studio, deps.cwd);
  const tgz = packFile(flags.package);
  if (flags.latest) toLatest(dir, tgz);
  else if (tgz) namePackage(dir, tgz);
  const pkg = installAndBuild(dir, deps);
  // After the install: what the installed package has decides the Mac door.
  const mac = macDoorFor(dir, config.slug);
  const studio = { dir, config };
  // A Postgres studio's table, made or closed to other roles again, so an upgrade applies what a newer package needs.
  if (config.providers.kv === 'postgres') await deps.prepareStore(studio);
  // Before the deploy: a studio whose owner cannot be told is never deployed without one.
  const owner = await ownerStep(deps, studio, flags.owner);
  const host = deps.host(dir, config);
  const deployed = await deployAlone(host);
  // For a studio made before it had one, the owner's first link on the studio's host comes the run it answers.
  const { link: first, ...own } = await setUpStudioHost(deps, studio, host);
  const plan = await planStep(deps, studio, host);
  return {
    studio: config.slug,
    package: pkg,
    macDoor: mac,
    owner,
    ...deployed,
    studioHost: own,
    plan,
    ...(first ? { link: first } : {}),
  };
}

async function link(flags: Flags, deps: StudioDeps) {
  const dir = resolve(need(flags.dir, 'dir', 'link'));
  const config = readStudio(dir);
  const list = addToList(deps.home, config.slug, dir);
  const token = tokenFrom(flags['cloudflare-token-file']);
  if (token) writeEnv(dir, { [CLOUDFLARE_NAME]: token });
  // Linked every time, credentials or not: `.vercel/` is gitignored, so a copied
  // folder can hold a full .env and no link, and a deploy follows the link.
  const host = deps.host(dir, config);
  await keepingGitignore(dir, () => host.link(false));
  const pulled = await pullMissing(dir, host, config.providers.kv);
  const warnings =
    config.dns.provider === 'cloudflare' && !readEnv(dir)[CLOUDFLARE_NAME]
      ? [
          `No ${CLOUDFLARE_NAME} in .env: client add needs it, and studio deploy until studio.${config.apex} answers. Run this again with --cloudflare-token-file <file>.`,
        ]
      : [];
  return { studio: config.slug, dir, list, env: { pulled }, warnings };
}

/** The names the site reads its mail by (chooseMailer), and the full key's, which stays in the folder. */
const MAIL_NAMES = ['RESEND_API_KEY', 'MAIL_FROM'] as const;
const FULL_KEY = 'RESEND_FULL_KEY';
/** A Resend API key as a file holds it: `re_`, then letters, digits, `_` and `-`. */
const RESEND_KEY = /^re_[\w-]{8,200}$/;
/** Resend verified a new domain in about a minute (email-findings.md, b): looked at for up to two. */
const VERIFY_TRIES = 12;
const VERIFY_GAP_MS = 10_000;

type Sender = { name: string; address: string; domain: string; from: string };

/** The sender `--from` names, its address at the apex or below it. */
function senderFrom(given: string | undefined, apex: string): Sender {
  const raw = need(given, 'from', 'email');
  const parts = raw.match(/^\s*"?([^"<>\\\r\n]*?)"?\s*<([^<>]+)>\s*$/);
  const name = parts?.[1].trim() ?? '';
  const address = emailOf(parts?.[2]);
  if (!name || !address)
    throw new CliError(
      '--from takes a name and an address, such as "North Studio <signin@mail.example.com>".',
      {
        got: raw,
      },
    );
  const domain = address.slice(address.indexOf('@') + 1);
  if (domain !== apex && !domain.endsWith(`.${apex}`))
    throw new CliError(`The sender’s address must be at ${apex} or below it.`, {
      got: address,
      fix: `Use an address such as signin@mail.${apex}.`,
    });
  // A name with a comma, a period or another special goes in quotes, or Resend reads it as more than one sender.
  const shown = /[()<>[\]:;@,."]/.test(name) ? `"${name}"` : name;
  return { name, address, domain, from: `${shown} <${address}>` };
}

/**
 * Step 1: the full key, from the file into the folder's .env, or the one
 * already there. Read from a file, so it never shows in a process list or a
 * shell's history; no error repeats it.
 */
function fullKey(dir: string, file: string | undefined): string {
  if (!file) {
    const kept = readEnv(dir)[FULL_KEY];
    if (kept) return kept;
    throw new CliError(`No ${FULL_KEY} in the studio's .env.`, {
      fix: 'Run this again with --resend-key-file <a file holding a full-access Resend API key>.',
    });
  }
  let key: string;
  try {
    key = readFileSync(resolve(file), 'utf8').trim();
  } catch {
    throw new CliError('--resend-key-file could not be read.', {
      fix: 'Pass the path of a file that holds the key, never the key itself.',
    });
  }
  if (!RESEND_KEY.test(key))
    throw new CliError('--resend-key-file does not hold one Resend API key on one line.');
  writeEnv(dir, { [FULL_KEY]: key });
  return key;
}

/**
 * The sender's domain, and each of its parents under the apex, is no host
 * the studio serves: not `studio.<apex>`, and no client's, even one named
 * `mail` before that name was kept.
 */
async function notServed(deps: StudioDeps, studio: Studio, domain: string): Promise<void> {
  const review = await openReview(deps, studio);
  const { apex } = studio.config;
  for (let name = domain; name.endsWith(`.${apex}`); name = name.slice(name.indexOf('.') + 1))
    if (await review.siteOfHost(name))
      throw new CliError(`${name} is a host this studio serves, so mail cannot be sent from it.`, {
        fix: `Send from another domain under the apex, such as signin@mail.${apex}, if no client is there.`,
      });
}

/** The account's domain for the sender: a verified one that is the sender's domain or a parent of it, the nearest; else the sender's own, as it stands. */
function domainFor(domains: ResendDomain[], domain: string): ResendDomain | null {
  const covers = (d: ResendDomain) => domain === d.name || domain.endsWith(`.${d.name}`);
  const verified = domains
    .filter((d) => d.status === 'verified' && covers(d))
    .sort((a, b) => b.name.length - a.name.length);
  return verified[0] ?? domains.find((d) => d.name === domain) ?? null;
}

/** Resend's records as the DNS port takes them, each name in full: Resend names them relative to the apex (email-findings.md, a). */
function wantedOf(records: ResendRecord[], apex: string): DnsRecord[] {
  return records.map((r) => {
    const type = r.type.toUpperCase();
    if (type !== 'TXT' && type !== 'MX' && type !== 'CNAME')
      throw new CliError(`Resend asks for a ${r.type} record, which this command cannot add.`, {
        fix: 'Add the domain’s records at the DNS provider from its page at resend.com/domains, then run this again.',
      });
    const relative = r.name.toLowerCase().replace(/\.$/, '');
    const name = relative === apex || relative.endsWith(`.${apex}`) ? relative : `${relative}.${apex}`;
    return { type, name, value: r.value, ...(type === 'MX' ? { priority: Number(r.priority ?? 10) } : {}) };
  });
}

/** Step 4: Resend asked to verify, then looked at until it says verified, for up to two minutes. */
async function verifiedDomain(deps: StudioDeps, account: ResendAccount, id: string): Promise<ResendDomain> {
  await account.verify(id);
  let domain = await account.domain(id);
  for (let i = 1; i < VERIFY_TRIES && domain.status !== 'verified'; i++) {
    await deps.wait(VERIFY_GAP_MS);
    domain = await account.domain(id);
  }
  return domain;
}

/**
 * Steps 2 to 4: the domain the sender sends from. One the account has
 * verified, or a verified parent, is used as it is: no DNS record is read or
 * written. Else the sender's domain is made at Resend (once: a second make is
 * refused, so the list is read first), its records go through the DNS port,
 * and Resend verifies it, or the command stops to be run again.
 */
async function mailDomain(
  deps: StudioDeps,
  studio: Studio,
  account: ResendAccount,
  wanted: string,
): Promise<{ domain: ResendDomain; dns: Recorded | 'none' }> {
  const found = domainFor(await account.domains(), wanted);
  if (found?.status === 'verified') return { domain: found, dns: 'none' };
  const made = found ?? (await account.createDomain(wanted));
  const records = made.records ?? (await account.domain(made.id)).records ?? [];
  const dns = deps.dns(studio, deps.host(studio.dir, studio.config));
  const recorded = await dns.records(wantedOf(records, studio.config.apex));
  // Records only printed, for a domain this run made, cannot be there yet: show them now, wait for nothing.
  if (typeof recorded === 'object' && !found)
    throw new CliError(
      'Add the records listed at the DNS provider, then run this again; nothing was set on the site.',
      { records: recorded.records, fix: 'Add each record at the DNS provider, then run this again.' },
    );
  const domain = await verifiedDomain(deps, account, made.id);
  if (domain.status !== 'verified')
    throw new CliError(`Resend has not verified ${made.name} yet; nothing was set on the site.`, {
      status: domain.status,
      ...(typeof recorded === 'object'
        ? { records: recorded.records, fix: 'Add each record at the DNS provider, then run this again.' }
        : { fix: 'New records can take some minutes to be served: run this again.' }),
    });
  return { domain, dns: recorded };
}

/** The send-only key's name at Resend: the studio's slug and id, so an earlier run's is found by it and no other studio's is. */
const keyName = (config: StudioConfig) => `design-hub-${config.slug}-${String(config.id).slice(0, 8)}`;

/** Step 6's mail: it names the studio and the sender, so the inbox shows what sign-in mail will look like. */
function testMail(sender: Sender, to: string, key: string): Mail {
  const subject = `Email sign-in is ready for ${sender.name}`;
  const line = `Sign-in codes and invites for ${sender.name} will come from ${sender.address}.`;
  const text = `${subject}.\n\n${line}\n\nNothing to do: this mail only proves that mail is sent.\n`;
  const html = `<!doctype html><html lang="en"><body><p>${escapeHtml(line)}</p><p>Nothing to do: this mail only proves that mail is sent.</p></body></html>`;
  return { to, subject, text, html, key: `test-${key}` };
}

/** A fetch that keeps the status and message of what it last heard back, and nothing else (no header, no key). */
function heard(fetcher: typeof fetch, said: { status?: number; message?: string }): typeof fetch {
  return async (input, init) => {
    const res = await fetcher(input, init);
    const body = (await res
      .clone()
      .json()
      .catch(() => null)) as { message?: unknown } | null;
    said.status = res.status;
    said.message = typeof body?.message === 'string' ? body.message.slice(0, 300) : undefined;
    return res;
  };
}

/** Puts a secret on the site in place of the one there, which setSecret alone keeps. */
async function replaceSecret(host: Host, name: string, value: string): Promise<void> {
  await host.removeSecret(name);
  await host.setSecret(name, value);
}

async function emailOn(flags: Flags, deps: StudioDeps, keys: string[]) {
  const studio = findStudio(deps.home, flags.studio, deps.cwd);
  const { dir, config } = studio;
  emailReady(dir, config.slug);
  const sender = senderFrom(flags.from, config.apex);
  const to = emailOf(need(flags.test, 'test', 'email'));
  if (!to) throw new CliError('--test takes an email address.', { got: flags.test });
  // 1. The full key, into .env.
  const full = fullKey(dir, flags['resend-key-file']);
  keys.push(full);
  await notServed(deps, studio, sender.domain);
  const account = resendAccount({ key: full, fetcher: deps.fetcher });
  // 2 to 4. The domain, verified.
  const { domain, dns } = await mailDomain(deps, studio, account, sender.domain);
  // 5. A new send-only key for it. An earlier run's goes only once the site holds this one.
  const name = keyName(config);
  const key = await account.createKey(name, domain.id);
  keys.push(key.token);
  // 6. The test mail, by the site's own adapter, with the key the site will hold.
  const said: { status?: number; message?: string } = {};
  const test = await resendMailer({
    key: key.token,
    from: sender.from,
    fetcher: heard(deps.fetcher, said),
  }).send(testMail(sender, to, key.id));
  if (test !== 'sent')
    throw new CliError(
      test === 'down'
        ? 'Resend did not answer the test mail; nothing was set on the site.'
        : `Resend refused the test mail; nothing was set on the site. Resend said (${said.status ?? 'no status'}): ${said.message ?? 'no message'}`,
      {
        to,
        ...(said.status === undefined ? {} : { status: said.status }),
        fix: 'Check the --test address and that Resend sends from the sender’s domain, then run this again.',
      },
    );
  // 7. Only now: the folder's .env, the site's two secrets, a deploy, and then the earlier keys removed.
  writeEnv(dir, { RESEND_API_KEY: key.token, MAIL_FROM: sender.from });
  const pkg = installAndBuild(dir, deps);
  const host = deps.host(dir, config);
  await replaceSecret(host, 'RESEND_API_KEY', key.token);
  await replaceSecret(host, 'MAIL_FROM', sender.from);
  const deployed = await deployAlone(host);
  const older = (await account.keys()).filter((k) => k.name === name && k.id !== key.id);
  for (const k of older) await account.deleteKey(k.id);
  return {
    studio: config.slug,
    from: sender.from,
    domain: domain.name,
    dns: typeof dns === 'object' ? 'printed' : dns,
    key: name,
    test,
    secrets: [...MAIL_NAMES],
    package: pkg,
    ...deployed,
    keysRemoved: older.length,
    next: `Email sign-in is on: a person with an email signs in alone with a code. A test mail went to ${to}.`,
  };
}

async function emailOff(flags: Flags, deps: StudioDeps) {
  if (flags.from || flags.test || flags['resend-key-file'])
    throw new CliError('--off takes no --from, --test or --resend-key-file.');
  const { dir, config } = findStudio(deps.home, flags.studio, deps.cwd);
  const pkg = installAndBuild(dir, deps);
  const host = deps.host(dir, config);
  const secrets: Record<string, string> = {};
  for (const name of MAIL_NAMES) secrets[name] = await host.removeSecret(name);
  const deployed = await deployAlone(host);
  // The folder too, so `people add` mails no more; the full key stays, for turning it on again.
  removeEnv(dir, MAIL_NAMES);
  return {
    studio: config.slug,
    secrets,
    package: pkg,
    ...deployed,
    next: `Email sign-in is off; links work as before. ${FULL_KEY} stays in the studio's .env, so turning it on again needs only --from and --test.`,
  };
}

/** An error with every key this run knows put out of it, whatever made it. */
function withoutKeys(error: unknown, keys: string[]): CliError {
  const scrub = (text: string) => keys.reduce((t, k) => t.split(k).join('<key>'), text);
  const problems = (error as { problems?: unknown })?.problems;
  const detail =
    error instanceof CliError || error instanceof MarkError
      ? error.detail
      : Array.isArray(problems)
        ? { problems }
        : {};
  const message = error instanceof Error ? error.message : String(error);
  return new CliError(scrub(message), JSON.parse(scrub(JSON.stringify(detail))));
}

/** Email on or off. No key is ever in what it prints, an error's words and detail included. */
async function email(flags: Flags, deps: StudioDeps) {
  const keys: string[] = [];
  try {
    return await (flags.off ? emailOff(flags, deps) : emailOn(flags, deps, keys));
  } catch (error) {
    throw withoutKeys(error, keys.filter(Boolean));
  }
}

const ACTIONS: Record<string, (flags: Flags, deps: StudioDeps) => Promise<Record<string, unknown>>> = {
  create,
  deploy,
  link,
  email,
  brand,
};

export async function run({ positionals: [action], flags }: Args<typeof spec>, deps: StudioDeps) {
  const act = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : undefined;
  if (!act) throw new CliError(`Unknown action ${action}.`, { fix: 'create, deploy, link, email or brand' });
  return act(flags, deps);
}

export const main = (args: Args<typeof spec>) => run(args, realDeps());
