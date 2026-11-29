#!/usr/bin/env node
/// <reference types="node" />
// A studio's clients. Each is served on its own host below the studio's
// apex, and sees only its own projects there.
//
//   client add <slug>       its host (DNS record and domain) and the client,
//                           then, once the host proves it is this studio's
//                           site, its first sign-in links, on that host only
//   client archive <slug>   every key and file it has, so the slug used again
//                           starts clean, then its DNS record (one this studio
//                           made) and its host off the site
//   client access [slug]    how long a new person of the client keeps access
//                           (the studio's default without a slug)
//
// No link exists until the host proves it: asked over HTTPS for a proof the
// store holds, it must send back the answer only this studio's gate can give,
// so a host another server answers never gets one. Nothing asks for the host
// through this machine's resolver until the zone's own nameservers serve it,
// so no resolver is left keeping "no such host" for it. A run that stops part way
// (a record to add, a certificate still coming) leaves the client waiting for
// its proof, and the same command run again with the same flags finishes it.
import { clearPrefix, clientPrefix } from '../core/files.ts';
import { ACCESS, type Client, isAdded, isStudioClient, STUDIO_CLIENT_SLUG } from '../core/review/model.ts';
import { REUSE_SECONDS, type Review } from '../core/review/service.ts';
import { localStudio } from '../server/local.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import type { Dns, Ensured, Released } from './lib/dns.ts';
import type { Host } from './lib/host.ts';
import { openReview, realDeps, recordOf, type StudioDeps } from './lib/studio-deps.ts';
import { clientHost, findStudio, type Studio } from './lib/studios.ts';

/** S9: what a per-host or manual record makes public. */
const PUBLIC_HOST =
  'With per-host DNS a client’s host is public in certificate logs from the moment it is added. To keep the client’s name out of them, add it with --host <codename>.';

export const spec = {
  name: 'client',
  summary:
    'Add a client to a studio with its host and first sign-in links, archive one, or set how long its people keep access.',
  positionals: [
    {
      name: 'action',
      required: true,
      description:
        'add <slug>: the client, its host and its first links. archive <slug>: remove it, its people, projects, comments and files, then its DNS record (only one this studio made) and its host on the site; run it again to finish one that stopped part way. An archived slug or host can be added again two minutes later. access [slug]: read or set (--access) the client’s default access length; without a slug, the studio’s.',
    },
    { name: 'slug', description: 'The client, kebab-case; never studio, www, api or site.' },
  ],
  flags: {
    studio: { type: 'string', description: 'The studio’s slug. Absent, the studio folder this runs in.' },
    name: { type: 'string', description: 'For add: the client’s name.' },
    host: {
      type: 'string',
      description: `For add: a codename for the host, served as <codename>.<apex> (or that full host): one label under the apex, never studio, www or api. Absent, <slug>.<apex>. ${PUBLIC_HOST}`,
    },
    person: {
      type: 'string',
      description: 'For add: the client’s first person, by name, who gets the first sign-in link.',
    },
    team: {
      type: 'string',
      description: 'For add: that person’s company, shown beside their name. Absent, --name.',
    },
    access: {
      type: 'string',
      choices: [...ACCESS, 'studio'],
      description:
        'For access: 3m, 6m or open; with a slug, studio hands the client back to the studio’s default. A person’s own length wins over both.',
    },
  },
  output:
    'add: { ok, client, host, dns, links: { client, studio? }, notice?, next }. archive: { ok, client, host, domain: removed | absent | wildcard | kept (another client has the host) | unknown, files, dns?: { removed, left, fix? } | { record, fix } }. access: { ok, client?, access, default }',
} as const satisfies CommandSpec;

type Flags = Args<typeof spec>['flags'];
/** What an action acts on: its studio, and that studio's review store, already shown to be the studio's own. */
type Ctx = { studio: Studio; review: Review; deps: StudioDeps; flags: Flags; slug: string | undefined };

const actor = () => localStudio('cli', 'CLI');

function needSlug(action: string, slug: string | undefined): string {
  if (!slug) throw new CliError(`Name the client: design-hub client ${action} <slug>.`);
  if (!isStudioClient(slug))
    throw new CliError(`${slug} cannot be a client.`, { problems: [STUDIO_CLIENT_SLUG] });
  return slug;
}

/**
 * The client an earlier run of this add left still being added (a record
 * not yet marked proven, isAdded), or null when the slug and the host are
 * free. Anything else the studio already has is refused early, before any
 * DNS or domain change. Not the claim: addClient makes that.
 */
async function free({ review, flags, studio }: Ctx, slug: string, host: string): Promise<Client | null> {
  const existing = await recordOf(review, slug);
  const waiting = existing?.host === host && existing.archivedAt === null && !isAdded(existing);
  // An add that stopped inside addClient left the record without the host's entry, so the site never
  // answers the host's proof, and a run again cannot finish it: only an archive frees the slug and host.
  if (existing && waiting && (await review.clientOfHost(host))?.slug !== slug)
    throw new CliError(`Client ${slug} was left part way through being added, before its host was set up.`, {
      fix: `design-hub client archive ${slug} --studio ${studio.config.slug}, then add it again: the slug and host can be added again ${REUSE_SECONDS / 60} minutes after the archive.`,
    });
  if (existing && waiting) {
    if (existing.name !== flags.name)
      throw new CliError(`Client ${slug} is waiting for its host under another --name.`, {
        name: existing.name,
        fix: `Run this again with --name "${existing.name}", the name it was added with; or archive it and add it again.`,
      });
    return existing;
  }
  if (existing)
    throw new CliError(`Client ${slug} exists.`, {
      fix: 'Pick another slug, or archive that client first (run client archive again if one stopped part way).',
    });
  const wait = await review.clientWait(actor(), { slug, host });
  if (wait)
    throw new CliError(`${slug} or ${host} was archived moments ago and cannot be added yet.`, {
      wait,
      fix: `Run this again in ${wait} seconds: until then a studio site may still hold the archived client's answer for the host.`,
    });
  if (await review.clientOfHost(host))
    throw new CliError(`${host} already serves a client.`, { fix: 'Pick another --host.' });
  return null;
}

/**
 * Points the host at the studio site: its DNS record and, unless the
 * wildcard serves it, its domain on the project (verified). Each step is safe
 * to repeat; one a person must take stops the command with what to do.
 */
async function serve(host: Host, dns: Dns, name: string): Promise<Ensured> {
  const ensured = await dns.ensure(name);
  if (dns.mode !== 'wildcard') {
    const domain = await host.addDomain(name);
    if (!domain.verified)
      throw new CliError(`Vercel asks for proof that the studio may use ${name}.`, {
        records: domain.verification.map((v) => `${v.type} ${v.domain} ${v.value}`),
        fix: 'Add each record at the DNS provider, then run this again with the same flags.',
      });
  }
  return ensured;
}

/**
 * Holds every request for the host back until its DNS serves it. A resolver
 * asked for a name in the seconds before its record is served keeps "no such
 * host" for the zone's negative-cache time, for this machine and everyone
 * behind it; so the host is first asked only of its zone's own nameservers,
 * which never cache, and this machine's resolver once they all serve it. One
 * that already keeps a miss, from before this command or an earlier run,
 * stops it with what to wait for: the proof is never skipped, and without
 * that resolver it cannot be asked.
 */
async function served(ctx: Ctx, host: string, ensured: Ensured, stop: string): Promise<void> {
  const { state, zone, negative } = await ctx.deps.names.served(host, ctx.studio.config.apex);
  const record = typeof ensured === 'object' ? { record: ensured.record } : {};
  if (state === 'unreachable')
    throw new CliError(
      `This network would not let the command ask the nameservers of ${zone ?? ctx.studio.config.apex} whether ${host} is served; no sign-in link was made.`,
      {
        ...record,
        fix: `Run this again with the same flags on a network that lets DNS through to any server. ${stop}`,
      },
    );
  if (state === 'missing')
    throw new CliError(`${host} is not served by its DNS yet; no sign-in link was made.`, {
      ...record,
      fix:
        typeof ensured === 'object'
          ? `Add the record at the DNS provider, then run this again with the same flags. ${stop}`
          : `A new record can take a minute to be served: run this again with the same flags. ${stop}`,
    });
  if (await ctx.deps.names.seen(host)) return;
  const within = negative ? `up to ${Math.ceil(negative / 60)} minutes` : 'some minutes';
  throw new CliError(
    `${host} is set up, and its DNS serves it, but this network does not see it yet; no sign-in link was made.`,
    {
      ...(negative ? { wait: negative } : {}),
      fix: `Nothing is left to set up. This network's resolver keeps an earlier "no such host" for ${within} (the zone's negative-cache time); run this again with the same flags once that has passed. ${stop}`,
    },
  );
}

/**
 * Proves, before any link exists, that the client's host is this studio's
 * site: a new proof in the store, whose answer the host must send back for
 * its ask. Only the gate reading this store has it, so a host that another
 * server answers fails, whatever that server sends. Answered, the client is
 * marked proven (endProof), and only then is it added. A run that stops on
 * the way leaves it unmarked, which the same command finishes.
 */
async function prove(ctx: Ctx, host: Host, client: Client, ensured: Ensured): Promise<void> {
  const { review } = ctx;
  const scope = { client: client.slug };
  const proof = await review.startProof(scope, actor());
  const stop = `To drop it instead: design-hub client archive ${client.slug} --studio ${ctx.studio.config.slug}.`;
  await served(ctx, client.host, ensured, stop);
  if (await host.reaches(client.host, proof)) {
    await review.endProof(scope, actor());
    return;
  }
  throw new CliError(`${client.host} does not answer from the studio site yet; no sign-in link was made.`, {
    ...(typeof ensured === 'object' ? { record: ensured.record } : {}),
    fix:
      typeof ensured === 'object'
        ? `Add the record at the DNS provider, then run this again with the same flags. ${stop}`
        : `A new certificate can take a minute: run this again with the same flags. If ${client.host} has a DNS record of its own, another server answers it: remove that record, or archive the client and add it with another --host. ${stop}`,
  });
}

async function add(ctx: Ctx) {
  const { studio, review, deps, flags } = ctx;
  const slug = needSlug('add', ctx.slug);
  if (!flags.name) throw new CliError('--name is required: the client’s name.');
  if (!flags.person)
    throw new CliError('--person is required: the client’s first person, who gets the first link.');
  const { config } = studio;
  const name = clientHost(slug, config.apex, flags.host);
  const waiting = await free(ctx, slug, name);
  const host = deps.host(studio.dir, config);
  const dns = await serve(host, deps.dns(studio, host), name);
  // The client goes in before the host is asked anything, so the gate never keeps the host as unknown
  // (server/hosts.ts) and the links open at once; nobody can sign in until the proof passes.
  const client = waiting ?? (await review.addClient(actor(), { slug, host: name, name: flags.name }));
  // Its files start clean too, now the slug is its own: whatever a share that raced an archive of an
  // earlier client of the slug left. Again on a run that finishes one, in case the last stopped first;
  // but only while the client is still not added, read again now: another run may have finished it
  // while this one waited on the host, and its projects' builds are live.
  const current = await recordOf(review, slug);
  if (current && !isAdded(current)) await clearPrefix(deps.files(studio), clientPrefix(slug));
  await prove(ctx, host, client, dns);
  const at = (token: string) => `https://${client.host}/invite/${token}`;
  try {
    const first = await review.addPerson({ client: slug }, actor(), {
      name: flags.person,
      team: flags.team ?? flags.name,
      kind: 'client',
    });
    const studioLink = config.owner ? await review.newStudioLink(actor(), config.owner) : null;
    return {
      client: { slug: client.slug, name: client.name },
      host: client.host,
      dns,
      links: { client: at(first.token), ...(studioLink ? { studio: at(studioLink.token) } : {}) },
      ...(config.dns.mode === 'wildcard' ? {} : { notice: PUBLIC_HOST }),
      next: 'Send each person their own link. A link signs in one device on this host, then stops working. One that shows Not found opens within a minute: the site keeps a host’s answer that long.',
    };
  } catch (error) {
    throw new CliError(
      `Client ${slug} was added, but its first links were not: ${(error as Error).message}`,
      {
        fix: `design-hub client archive ${slug} --studio ${config.slug}, then add it again.`,
      },
    );
  }
}

/** Takes an archived client's host off the studio project; a failure says the client is gone but the domain is not. */
async function offSite(host: Host, name: string, again: string): Promise<'removed' | 'absent'> {
  try {
    return await host.removeDomain(name);
  } catch (error) {
    throw new CliError(
      `The client is archived and ${name} serves nothing, but ${name} is still a domain of the studio project.`,
      {
        host: name,
        cause: (error as Error).message,
        fix: `${again} finishes it, or remove ${name} from the studio project’s Domains settings on Vercel.`,
      },
    );
  }
}

/** What archive says of the host's DNS record: what came off, and what a person must remove or check. */
function dnsReport(released: Released): Record<string, unknown> {
  if ('record' in released)
    return {
      record: released.record,
      fix: `Remove this record at the DNS provider: ${released.record}`,
    };
  return {
    ...released,
    ...(released.left.length
      ? {
          fix: 'The records in left were not made by this studio and are left in place: remove them at the DNS provider if nothing else uses them.',
        }
      : {}),
  };
}

async function archive(ctx: Ctx) {
  const { studio, review, deps } = ctx;
  const slug = needSlug('archive', ctx.slug);
  const scope = { client: slug };
  const again = `design-hub client archive ${slug} --studio ${studio.config.slug}`;
  // Everything of the client that can be read goes first: its keys and sessions (its host then
  // serves the plain 404), then its files. Its DNS record and its domain are last, so no failed call
  // leaves the client readable; the record stays, archived, until they are done, so a run again
  // still knows the host and each step finds what is left.
  const archived = await review.archiveClient(scope, actor());
  const files = await clearPrefix(deps.files(studio), clientPrefix(slug));
  const record = archived?.client ?? null;
  const wildcard = studio.config.dns.mode === 'wildcard';
  // Another client's host, or one a live client's record names, is never taken off.
  const own = !!archived?.ownHost && !wildcard;
  const host = own ? deps.host(studio.dir, studio.config) : null;
  const dns = host && record ? dnsReport(await deps.dns(studio, host).release(record.host)) : null;
  const domain = !record
    ? 'unknown'
    : wildcard
      ? 'wildcard'
      : host
        ? await offSite(host, record.host, again)
        : 'kept';
  await review.forgetClient(scope, actor());
  return {
    client: slug,
    host: record?.host ?? null,
    domain,
    files,
    ...(dns ? { dns } : {}),
  };
}

async function access({ review, flags, slug }: Ctx) {
  if (!slug) {
    if (flags.access === 'studio')
      throw new CliError('--access studio needs a client: it hands one back to the studio’s default.');
    const set = flags.access
      ? await review.setStudioAccess(actor(), flags.access)
      : await review.studioAccess(actor());
    return { access: set, default: set };
  }
  const scope = { client: needSlug('access', slug) };
  const client = flags.access
    ? await review.setClientAccess(scope, actor(), flags.access === 'studio' ? null : flags.access)
    : await review.clientRecord(scope, actor());
  return {
    client: client.slug,
    access: client.access ?? 'studio',
    default: await review.defaultAccess(scope, actor()),
  };
}

const ACTIONS: Record<string, (ctx: Ctx) => Promise<Record<string, unknown>>> = { add, archive, access };

export async function run({ positionals: [action, slug], flags }: Args<typeof spec>, deps: StudioDeps) {
  const act = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : undefined;
  if (!act) throw new CliError(`Unknown action ${action}.`, { fix: 'add, archive or access' });
  const studio = findStudio(deps.home, flags.studio, deps.cwd);
  return act({ studio, review: await openReview(deps, studio), deps, flags, slug });
}

export const main = (args: Args<typeof spec>) => run(args, realDeps());
