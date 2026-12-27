// A presentation's own link, for people who have no sign-in: anyone with the
// link (`public`), or anyone with its password. As part of the review service
// (createReview spreads these in). Without one, a presentation is for whoever
// its prototype is, the studio alone or the client's people too.
//
// A link opens one presentation and the prototypes on its slides, from a
// build of its own inside the project's share (DECK_DIR), and nothing else:
// no hub, no comments, no other prototype. Its token is random and is the
// link's whole secret; taking the link away ends it for good, and the next
// one has another token. The store keeps a password only as a slow hash. The
// person who set it is the only one who changes it, or takes it off: another
// Studio person can end the link, never open it wider.
import { base64url, hex } from '../bytes.ts';
import { isPrototypeSlug } from '../prototype.ts';
import {
  type Audience,
  type Author,
  authorOf,
  isRecord,
  NOT_VALID,
  type Person,
  type Project,
  type Scope,
} from './model.ts';
import { hasAudiences } from './policy.ts';
import { type KV, keyOf } from './store.ts';

/** Who a presentation can be for: the studio, the client too, or whoever has a link of its own. */
export const DECK_FOR = ['internal', 'client', 'public', 'password'] as const;
export type DeckFor = (typeof DECK_FOR)[number];

/** How long a password may be. It guards a link that is random already, and tries are capped. */
export const PASSWORD = { min: 6, max: 200 } as const;

/** PBKDF2-SHA256 at OWASP's count: what a guess costs someone who has the store. */
const ROUNDS = 600_000;

type Secret = { salt: string; hash: string };
/** A link as stored, under its token: which project (and when it was made, so no later one of the slug has it) and prototype, and who made it. */
type Stored = {
  project: string;
  since: string;
  prototype: string;
  by: Author;
  at: string;
  password: Secret | null;
};

/** A link as the gate needs it. `key` changes with the password, so a pass given for the old one ends. */
export type OpenLink = { project: string; prototype: string; locked: boolean; key: string };

/** Who sees one prototype, with its link when it has one. `mine`: this person made the link. */
export type WhoSees = {
  prototype: string;
  for: DeckFor;
  token: string | null;
  by: string | null;
  mine: boolean;
};

const encoder = new TextEncoder();

async function hashOf(password: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const how = { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations: ROUNDS };
  return hex(new Uint8Array(await crypto.subtle.deriveBits(how, key, 256)));
}

const isText = (v: unknown): v is string => typeof v === 'string';
const isSecret = (v: unknown): v is Secret => isRecord(v) && isText(v.salt) && isText(v.hash);

/** A stored link, or null for anything that is not one. A password that does not read is no link at all, never an open one. */
function readStored(json: string | null | undefined): Stored | null {
  let v: unknown = null;
  try {
    v = json ? JSON.parse(json) : null;
  } catch {
    return null;
  }
  if (!isRecord(v) || !isRecord(v.by) || !isPrototypeSlug(v.project) || !isPrototypeSlug(v.prototype))
    return null;
  if (![v.since, v.at, v.by.id, v.by.name, v.by.team].every(isText)) return null;
  return v.password === null || isSecret(v.password) ? (v as Stored) : null;
}

const checkPassword = (v: unknown): v is string =>
  isText(v) && v.length >= PASSWORD.min && v.length <= PASSWORD.max;

export type DeckDeps = {
  kv: KV;
  now: () => Date;
  random: (bytes: number) => Uint8Array;
  /** Signed in, Studio, in scope, its client live; throws otherwise. */
  allow: (scope: Scope, actor: Person | null) => Promise<Person>;
  audienceOf: (scope: Scope, prototype: string) => Promise<Audience>;
  setAudience: (scope: Scope, actor: Person | null, prototype: string, to: Audience) => Promise<Audience>;
  projectAt: (scope: Scope) => Promise<Project | null>;
  refuse: (
    code: 'not_found' | 'invalid' | 'forbidden',
    message: string,
    problems?: string[],
    said?: { reason: string; fix: string },
  ) => Error;
};

export function deckOps(deps: DeckDeps) {
  const { kv, refuse } = deps;

  async function projectOf(scope: Scope): Promise<Project> {
    const project = await deps.projectAt(scope);
    if (!project) throw refuse('not_found', 'No such project.');
    return project;
  }

  /** The project's links, newest first: a prototype has one, or for a moment two when two people set it at once. */
  async function linksOf(p: Project): Promise<[token: string, link: Stored][]> {
    const all = await kv.hgetall(keyOf({ client: p.client }, 'decks'));
    return Object.entries(all)
      .map(([token, json]): [string, Stored | null] => [token, readStored(json)])
      .filter((l): l is [string, Stored] => l[1]?.project === p.slug && l[1].since === p.createdAt)
      .sort((a, b) => b[1].at.localeCompare(a[1].at));
  }

  async function whoSees(scope: Scope, by: Person, p: Project, prototype: string): Promise<WhoSees> {
    const [token, link] = (await linksOf(p)).find(([, l]) => l.prototype === prototype) ?? [null, null];
    if (!link) {
      const audience = await deps.audienceOf(scope, prototype);
      return { prototype, for: audience, token: null, by: null, mine: false };
    }
    const kind = link.password ? 'password' : 'public';
    return { prototype, for: kind, token, by: link.by.name, mine: link.by.id === by.id };
  }

  /** Stops a change to a password someone else set: to it, or to a link with none. */
  function mustOwn(link: Stored | null, by: Person): void {
    if (!link?.password || link.by.id === by.id) return;
    throw refuse('forbidden', `Only ${link.by.name}, who set this password, can change it.`, [], {
      reason: 'not_yours',
      fix: `Ask ${link.by.name}. Setting it to Internal or Client ends the link for everyone who has it.`,
    });
  }

  /** The link to store for `kind`, or null when the one there says it already. */
  async function nextLink(
    p: Project,
    by: Person,
    had: Stored | null,
    ask: { prototype: string; for: DeckFor; password: unknown },
  ) {
    const locks = ask.for === 'password';
    const keeps = had && !!had.password === locks && (!locks || ask.password == null);
    if (keeps) return null;
    mustOwn(had, by);
    if (locks && !checkPassword(ask.password))
      throw refuse('invalid', `A password has at least ${PASSWORD.min} characters.`, ['password']);
    const salt = locks ? hex(deps.random(16)) : '';
    const next: Stored = {
      project: p.slug,
      since: p.createdAt,
      prototype: ask.prototype,
      by: authorOf(by),
      at: deps.now().toISOString(),
      password: locks ? { salt, hash: await hashOf(ask.password as string, salt) } : null,
    };
    return next;
  }

  const slugOf = (prototype: unknown): string => {
    if (isPrototypeSlug(prototype)) return prototype;
    throw refuse('invalid', NOT_VALID, ['prototype: a prototype slug']);
  };

  return {
    /** Who sees each of these prototypes: a presentation and the ones on its slides. */
    async whoSees(scope: Scope, actor: Person | null, prototypes: unknown): Promise<WhoSees[]> {
      const by = await deps.allow(scope, actor);
      const p = await projectOf(scope);
      if (!Array.isArray(prototypes) || prototypes.length > 100)
        throw refuse('invalid', NOT_VALID, ['prototypes: a list of prototype slugs']);
      return Promise.all(prototypes.map((slug) => whoSees(scope, by, p, slugOf(slug))));
    },

    /**
     * Sets who a presentation is for. Internal and Client are its
     * prototype's audience, and end its link; Public and Password give it
     * one, and the client's people keep what they had.
     */
    async setWhoSees(
      scope: Scope,
      actor: Person | null,
      input: { prototype: unknown; for: unknown; password?: unknown },
    ): Promise<WhoSees> {
      const by = await deps.allow(scope, actor);
      const p = await projectOf(scope);
      const prototype = slugOf(input.prototype);
      const to = DECK_FOR.find((k) => k === input.for);
      if (!to) throw refuse('invalid', NOT_VALID, [`for: ${DECK_FOR.join(', ')}`]);
      if (to === 'client' && !hasAudiences(scope))
        throw refuse('invalid', 'The studio’s own projects have no client.', [
          'for: internal, public or password',
        ]);
      const key = keyOf({ client: p.client }, 'decks');
      const [has, ...rest] = (await linksOf(p)).filter(([, l]) => l.prototype === prototype);
      for (const [token] of rest) await kv.hdel(key, token);
      if (to === 'internal' || to === 'client') {
        if (has) await kv.hdel(key, has[0]);
        await deps.setAudience(scope, by, prototype, to);
      } else {
        const next = await nextLink(p, by, has?.[1] ?? null, {
          prototype,
          for: to,
          password: input.password,
        });
        if (next) await kv.hset(key, has?.[0] ?? base64url(deps.random(16)), JSON.stringify(next));
      }
      return whoSees(scope, by, p, prototype);
    },

    /** The project's links, for a share to build each one's presentation. */
    async deckLinks(scope: Scope, actor: Person | null): Promise<{ prototype: string; token: string }[]> {
      await deps.allow(scope, actor);
      const links = await linksOf(await projectOf(scope));
      return links.map(([token, { prototype }]) => ({ prototype, token }));
    },

    /** The link a token is, on its client's host, asked by the gate with no actor; null for none. */
    async deckLink(client: string, token: string): Promise<OpenLink | null> {
      const link = readStored(await kv.hget(keyOf({ client }, 'decks'), token));
      const p = link && (await deps.projectAt({ client, project: link.project }));
      if (!link || p?.createdAt !== link.since) return null;
      const { project, prototype, password } = link;
      return { project, prototype, locked: password !== null, key: password?.hash ?? '' };
    },

    /** Whether `password` opens the link. */
    async opensDeck(client: string, token: string, password: string): Promise<boolean> {
      const link = readStored(await kv.hget(keyOf({ client }, 'decks'), token));
      if (!link?.password || !checkPassword(password)) return false;
      return (await hashOf(password, link.password.salt)) === link.password.hash;
    },
  };
}
