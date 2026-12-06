/// <reference types="node" />
// A host that answers like a studio's Vercel team from memory, for the
// command tests: its env, its domains, its deployments, and whether a host
// answers over HTTPS. `calls` records every call in order, so a test can say
// what a command asked for and what it never did; fakeDeps adds pnpm's runs
// in the studio folder to the same list.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Files, memoryFiles, type Permit } from '../../core/files.ts';
import { LINK_PATH, PROOF_PATH } from '../../core/prototype.ts';
import { type Person, STUDIO_SITE } from '../../core/review/model.ts';
import { createReview, type Review } from '../../core/review/service.ts';
import { memoryKV } from '../../core/review/store.ts';
import type { PermitAsk, Upload } from '../../server/blob.ts';
import { hostCache } from '../../server/hosts.ts';
import { macDoor, type ShareSite } from '../../server/mac.ts';
import type { Mailer } from '../../server/mailer.ts';
import { type Dns, type DnsRecord, manualDns, type Recorded, wildcardDns } from './dns.ts';
import type { Deployment, DomainState, Host } from './host.ts';
import { type Security, writeItem } from './keychain.ts';
import type { MacDeps } from './linked.ts';
import type { Names } from './names.ts';
import type { StudioDeps } from './studio-deps.ts';
import { hasStore, recordJoined, STORE_NAMES } from './studios.ts';

/** What a new or connected database of each kind puts on the fake team's Production env. */
const DATABASES = {
  upstash: { KV_REST_API_URL: 'https://kv.studio.test', KV_REST_API_TOKEN: 'kv-token-xxxxxxxx' },
  postgres: {
    DATABASE_URL: 'postgres://user:pg-secret-xxxxxxxx@db.studio.test/hub?sslmode=require',
    POSTGRES_URL: 'postgres://user:pg-secret-xxxxxxxx@db.studio.test/hub?sslmode=require',
  },
};

export type FakeHost = {
  host: Host;
  calls: string[];
  env: Map<string, string>;
  domains: Map<string, DomainState>;
  deployments: Deployment[];
  /** Hosts whose DNS reaches the studio site; every host does unless a test empties this and adds its own. */
  up: Set<string> | 'all';
  /** What the studio site's gate answers a host proof's ask on a host, or null; fakeDeps answers from its store. */
  gate: (host: string, ask: string) => Promise<string | null>;
  /** Ids Vercel refuses to delete: the proof after deleting must catch them. */
  stuck: Set<string>;
  /** The verification a new domain needs, or none. */
  verify: DomainState['verification'];
  /** Whether the folder is linked to the studio's project, so a second link keeps it. */
  linked: boolean;
  /** The team's plan as Vercel answers it, or the error a read that fails throws. */
  plan: 'free' | 'paid' | Error;
};

export function fakeHost(older = ['dpl_old1', 'dpl_old2']): FakeHost {
  let next = 0;
  const fake: FakeHost = {
    calls: [],
    env: new Map(),
    domains: new Map(),
    deployments: older.map((id) => ({ id, state: 'READY' })),
    up: 'all',
    stuck: new Set(),
    verify: [],
    linked: false,
    plan: 'free',
    gate: async () => null,
    host: undefined as unknown as Host,
  };
  const log = (what: string) => fake.calls.push(what);
  const store = (names: Record<string, string>) => {
    for (const [k, v] of Object.entries(names)) fake.env.set(k, v);
  };
  fake.host = {
    async link(create) {
      log(`link ${create}`);
      if (fake.linked) return 'kept';
      fake.linked = true;
      return create ? 'created' : 'linked';
    },
    async setSecret(name, value) {
      log(`setSecret ${name}`);
      if (fake.env.has(name)) return 'kept';
      fake.env.set(name, value);
      return 'set';
    },
    async removeSecret(name) {
      log(`removeSecret ${name}`);
      return fake.env.delete(name) ? 'removed' : 'absent';
    },
    async hasEnv(name) {
      log(`hasEnv ${name}`);
      return fake.env.has(name);
    },
    async pullEnv(names) {
      log(`pullEnv ${names.join(',')}`);
      return Object.fromEntries(
        names.filter((n) => fake.env.has(n)).map((n) => [n, fake.env.get(n) as string]),
      );
    },
    async provisionDatabase(kind, existing) {
      log(`provisionDatabase${kind === 'upstash' ? '' : ` ${kind}`}${existing ? ` ${existing}` : ''}`);
      if (hasStore(kind, (n) => fake.env.has(n))) return 'kept';
      store(DATABASES[kind]);
      return existing ? 'connected' : 'created';
    },
    async disconnectDatabase(kind, name) {
      log(`disconnectDatabase ${name}`);
      for (const n of STORE_NAMES[kind]) fake.env.delete(n);
      return true;
    },
    async provisionFiles(region) {
      log(`provisionFiles ${region}`);
      if (fake.env.has('BLOB_READ_WRITE_TOKEN')) return 'kept';
      store({ BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_xxxxxxxx' });
      return 'created';
    },
    async addDomain(host) {
      log(`addDomain ${host}`);
      const state = fake.domains.get(host) ?? {
        verified: fake.verify.length === 0,
        verification: fake.verify,
      };
      fake.domains.set(host, state);
      return state;
    },
    async removeDomain(host) {
      log(`removeDomain ${host}`);
      return fake.domains.delete(host) ? 'removed' : 'absent';
    },
    async recordFor(host) {
      log(`recordFor ${host}`);
      return 'abc123.vercel-dns-016.com';
    },
    async reaches(host, proof) {
      log(`reaches ${host}`);
      if (fake.up !== 'all' && !fake.up.has(host)) return false;
      return (await fake.gate(host, proof.ask)) === proof.answer;
    },
    async deploy() {
      log('deploy');
      const d = { id: `dpl_new${++next}`, state: 'READY' };
      fake.deployments.push(d);
      return d;
    },
    async deployments() {
      log('deployments');
      return fake.deployments.map((d) => ({ ...d }));
    },
    async removeDeployment(id) {
      log(`removeDeployment ${id}`);
      if (!fake.stuck.has(id)) fake.deployments = fake.deployments.filter((d) => d.id !== id);
    },
    async plan() {
      log('plan');
      if (fake.plan instanceof Error) throw fake.plan;
      return fake.plan;
    },
  };
  return fake;
}

const text = (status: number, body: string) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });

/**
 * The studio site as a fetch from outside meets it, over the commands' own
 * store, answering as the gate does (server/gate.ts), in short: a host no client has is the plain 404, the
 * host proof's path answers the proof's answer for its ask, a link page is
 * 200 while the link is live and a POST uses it up, anything else is the
 * signed-out 401. It keeps each host's answer a minute, unknown hosts too,
 * with the gate's own cache (server/hosts.ts).
 */
export function fakeSite(review: Review): typeof fetch {
  const hosts = hostCache();
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const client = await hosts(url.hostname, (h) => review.clientOfHost(h));
    if (!client || client === STUDIO_SITE) return text(404, 'Not found.');
    const scope = { client: client.slug };
    const proof = url.pathname.match(PROOF_PATH);
    const answer = proof && request.method === 'GET' ? await review.proofAnswer(scope, proof[1]) : null;
    if (answer) return text(200, answer);
    const link = url.pathname.match(LINK_PATH)?.[1];
    if (!link) return text(401, 'Sign in with the link the studio sent you.');
    // A POST uses the link up, as the gate's Continue does; a read only looks.
    const by = { post: () => review.useLink(scope, link), read: () => review.peekLink(scope, link) };
    const live = await (request.method === 'POST' ? by.post : by.read)();
    return live ? text(request.method === 'POST' ? 303 : 200, '') : text(404, 'Used.');
  }) as typeof fetch;
}

/**
 * Every dependency of the studio and client commands, faked: one host, one
 * review store (one database: a second studio made on it is refused) and one
 * file store. `review` is the test's own view of that store, on the same
 * clock. Cloudflare is a DNS that records each host it is asked to add or
 * remove.
 */
export function fakeDeps(home: string, cwd = home) {
  const fake = fakeHost();
  const kv = memoryKV();
  // The store's clock, which a test moves past REUSE_SECONDS instead of waiting.
  const clock = { at: Date.now() };
  const review = createReview(kv, { now: () => new Date(clock.at) });
  const files = memoryFiles();
  // The gate's answer: the studio's own host's proof there, else the host's client, then the proof's answer in its scope.
  fake.gate = async (host, ask) => {
    const site = await review.siteOfHost(host);
    if (site === STUDIO_SITE) return review.studioProofAnswer(ask);
    return site ? review.proofAnswer({ client: site.slug }, ask) : null;
  };
  const ensured: string[] = [];
  const released: string[] = [];
  /** Each set of mail records the per-host DNS was asked for, and what it answers. */
  const recorded: DnsRecord[][] = [];
  const records = { answer: 'added' as Recorded | Error };
  const perHost: Dns = {
    mode: 'per-host',
    ensure: async (host) => {
      ensured.push(host);
      return 'added';
    },
    release: async (host) => {
      released.push(host);
      return { removed: [`CNAME ${host} abc123.vercel-dns-016.com`], left: [] };
    },
    records: async (wanted) => {
      fake.calls.push(`dns records ${wanted.length}`);
      recorded.push(wanted);
      if (records.answer instanceof Error) throw records.answer;
      return records.answer;
    },
  };
  /**
   * The host's DNS as its zone's nameservers and this machine's resolver see
   * it: every host served and seen unless a test empties a set and adds its
   * own, or makes the nameservers unreachable. Each ask goes in `calls`, so a
   * test can say what came before the proof.
   */
  const dns = {
    served: 'all' as Set<string> | 'all' | 'unreachable',
    seen: 'all' as Set<string> | 'all',
    negative: 1800 as number | null,
  };
  const has = (set: Set<string> | 'all', host: string) => set === 'all' || set.has(host);
  const names: Names = {
    async served(host) {
      fake.calls.push(`served ${host}`);
      if (dns.served === 'unreachable') return { state: 'unreachable', zone: 'example.com', negative: null };
      return {
        state: has(dns.served, host) ? 'served' : 'missing',
        zone: 'example.com',
        negative: dns.negative,
      };
    },
    async seen(host) {
      fake.calls.push(`lookup ${host}`);
      return has(dns.seen, host);
    },
  };
  const hosts: string[] = [];
  /** pnpm runs, by their first argument (install, update, run), that fail as pnpm does. */
  const pnpmFails = new Set<string>();
  /** What an install puts in node_modules: a Design Hub with the Mac door, unless a test says not. */
  const installed = { macDoor: true };
  const deps: StudioDeps = {
    home,
    cwd,
    host: (dir) => {
      hosts.push(dir);
      return fake.host;
    },
    dns: ({ config }, host) =>
      config.dns.provider === 'vercel'
        ? wildcardDns()
        : config.dns.provider === 'manual'
          ? manualDns((h) => host.recordFor(h))
          : perHost,
    names,
    store: () => kv,
    prepareStore: async () => {
      fake.calls.push('prepareStore');
    },
    now: () => new Date(clock.at),
    files: () => files,
    // An install that passes writes the lockfile, as pnpm does, and a Design Hub's `./vercel` entry.
    pnpm: (dir, args) => {
      fake.calls.push(`pnpm ${args.join(' ')}`);
      if (pnpmFails.has(args[0]))
        return {
          status: 1,
          stdout: '',
          stderr: 'ERR_PNPM_META_FETCH_FAIL  GET https://registry.npmjs.org/react',
        };
      if (args[0] === 'install') {
        writeFileSync(join(dir, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n");
        installHub(dir, installed.macDoor);
      }
      return { status: 0, stdout: '', stderr: '' };
    },
    // No mail key in a fake studio's .env: a test that mails sets one.
    mailer: () => null,
    // No network: a test that reaches Resend hands its own.
    fetcher: async () => {
      throw new Error('No network in the command tests.');
    },
    wait: async () => {},
  };
  return {
    deps,
    fake,
    kv,
    review,
    files,
    ensured,
    released,
    recorded,
    records,
    hosts,
    clock,
    pnpmFails,
    installed,
    dns,
  };
}

/**
 * A Design Hub in the folder's node_modules as an install leaves it: its
 * package.json's `./vercel` entry (kept beside what a test wrote there), and
 * that entry's file, with or without the Mac door's export.
 */
function installHub(dir: string, macDoor: boolean): void {
  const at = join(dir, 'node_modules', '@milesroxas', 'design-hub');
  mkdirSync(join(at, 'dist', 'vercel'), { recursive: true });
  const file = join(at, 'package.json');
  const pkg = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { name: '@milesroxas/design-hub' };
  pkg.exports = { './vercel': { types: './dist/vercel/index.d.ts', default: './dist/vercel/index.js' } };
  writeFileSync(file, JSON.stringify(pkg));
  writeFileSync(
    join(at, 'dist', 'vercel', 'index.js'),
    `export function reviewFunction() {}\n${macDoor ? 'export function macFunction(now = () => new Date()) {}\n' : ''}`,
  );
}

/**
 * A Keychain in memory, as /usr/bin/security answers: an item added over
 * stdin (`-i`), read back with `find-generic-password` (44 when it is not
 * there), and deleted. Every argv is kept, so a test can show no secret was
 * in one.
 */
function memoryKeychain() {
  const items = new Map<string, string>();
  const argvs: string[][] = [];
  const security: Security = (args, input) => {
    argvs.push(args);
    if (args[0] === '-i') {
      const m = input?.match(/^add-generic-password -U -a (\S+) -s (\S+) -l "[^"]*" -w (\S+)\n$/);
      if (!m) return { status: 1, stdout: '' };
      items.set(`${m[2]}/${m[1]}`, m[3]);
      return { status: 0, stdout: '' };
    }
    const at = (flag: string) => args[args.indexOf(flag) + 1];
    const key = `${at('-s')}/${at('-a')}`;
    if (args[0] === 'find-generic-password')
      return items.has(key) ? { status: 0, stdout: `${items.get(key)}\n` } : { status: 44, stdout: '' };
    items.delete(key);
    return { status: 0, stdout: '' };
  };
  return { items, argvs, security };
}

/** A Mac with no studio to reach, for a test of a command that must not reach one: any call fails it. */
export const noMac = (): MacDeps => ({
  fetch: async () => {
    throw new Error('A Mac call in a test that has no Mac door.');
  },
  security: memoryKeychain().security,
});

/**
 * A studio's file store with upload permits, in memory: the site's side
 * (`site`, what the Mac door is given) and the Mac's (`upload`). A permit's
 * token is a handle to what the site asked for, and an upload is refused as
 * the real store refuses it (studio-members-findings.md, section 1): a token
 * it never made, another path, a file already there, a body over the size,
 * another type than the one allowed, or past its time. `asked` keeps every
 * ask; `files` is swappable, so a test can make the store fail.
 */
export function fakeBlob(files: Files = memoryFiles(), now: () => number = () => Date.now()) {
  const asked = new Map<string, PermitAsk>();
  let next = 0;
  const site: ShareSite = {
    files,
    permits: async (ask) => {
      const token = `vercel_blob_client_fake_${++next}`;
      asked.set(token, ask);
      return token;
    },
  };
  const upload: Upload = async (permit: Permit, body) => {
    const ask = asked.get(permit.token);
    if (!ask) throw new Error('BlobAccessError: not a client token this store made');
    if (permit.path !== ask.pathname) throw new Error('BlobPathnameMismatchError');
    if (now() > ask.until) throw new Error('BlobClientTokenExpiredError');
    if (body.byteLength > Math.max(1, ask.size)) throw new Error('BlobFileTooLargeError');
    if (permit.type !== ask.type) throw new Error('Content type mismatch');
    if ((await site.files.sizes(ask.pathname)).has(ask.pathname)) throw new Error('This blob already exists');
    await site.files.put(ask.pathname, body, permit.type);
  };
  return { site, upload, asked };
}

/**
 * The studio's Mac door in this process, over the commands' own store
 * (server/mac.ts, the handler the site runs once its store is open), and a
 * Keychain in memory: the Mac side a project command is given. `mailer` is
 * the site's, which a test may set; `share` its file store and permits;
 * `seen` every request the door was sent, by host and op, with its headers.
 * `join` lets this Mac in as `person`, as `design-hub join` does, recording
 * the studio at `address` in `home`.
 */
export function fakeMac(review: Review, share: ShareSite | null = null) {
  const keychain = memoryKeychain();
  const door = { mailer: null as Mailer | null, share };
  const seen: { host: string; op: string; authorization: string | null }[] = [];
  const hosts = hostCache();
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const body = (await request.clone().json()) as { op?: string };
    seen.push({
      host: new URL(request.url).host,
      op: String(body.op),
      authorization: request.headers.get('authorization'),
    });
    return macDoor(request, review, hosts, {}, door.mailer, door.share);
  }) as typeof fetch;
  async function join(home: string, studio: string, person: Person, address: string): Promise<string> {
    const started = await review.startDevice('Test Mac');
    await review.approveDevice(person, started.code);
    const done = await review.collectDevice(started.secret);
    if (done?.state !== 'done') throw new Error('The test Mac did not join.');
    writeItem(keychain.security, 'token', studio, done.token);
    recordJoined(home, studio, { address, owner: done.owner });
    return done.token;
  }
  const mac: MacDeps = { fetch: fetcher, security: keychain.security };
  return { mac, door, seen, keychain, join };
}
