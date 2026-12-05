// Letting a Mac in (M3), over the storage port, as part of the review
// service (createReview spreads these in). `join` on the Mac starts a
// request and shows its code; a signed-in Studio person checks the code on
// the studio's /connect page and allows it; `join` collects a token for the
// Mac, once. The store keeps only hashes of the secret and the token
// (`connect`, `devices` and `seen` in store.ts). Every later Mac call is
// checked again from the store: the Mac not removed, its person not
// revoked and their access not ended, so removing either ends it on the
// next call.
import { base64url, hex, sha256 } from '../bytes.ts';
import { type Device, MAC, macCodeOf, macNameOf, type Person, STUDIO_SITE } from './model.ts';
import { isStudioWide } from './policy.ts';
import { type KV, keyOf } from './store.ts';

/** What the service gives this part of it: its store, its clock and randomness, and its own checks. */
export type DeviceDeps = {
  kv: KV;
  now: () => Date;
  random: (bytes: number) => Uint8Array;
  newId: () => string;
  /** A Studio person by id, with their revocation and epoch, or null. */
  studioPerson: (id: string) => Promise<Person | null>;
  /** Not revoked, and their access has not ended. */
  active: (p: Person | null) => p is Person;
  /** The actor, signed in and Studio who sees every client; throws otherwise. */
  studioActor: (actor: Person | null) => Person;
  /** The owner-only check (M13), naming what only the owner can do. */
  allowOwner: (at: typeof STUDIO_SITE, actor: Person, task: string) => Promise<void>;
  /** A refusal the adapters answer by its code. */
  refuse: (code: 'not_found' | 'forbidden', message: string) => Error;
};

/** A secret or a token as the site makes them: a letter, then 32 random bytes, base64url. Anything else is never looked up. */
const TOKEN = /^[\w-]{20,200}$/;
/**
 * The letters a join's secret and a Mac's token start with. The Mac writes
 * either straight after `-w` in a `security -i` line (scripts/lib/keychain.ts),
 * where a value that began with `-` would read as an option, and base64url
 * starts with one 1 time in 64.
 */
const SECRET_START = 's';
const TOKEN_START = 't';
const hashOf = async (value: string) => hex(await sha256(value));

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

/** `listDevices`'s `of` for every Studio person's Macs, the owner's alone. No person's id is this. */
export const EVERYONE = '*';

/** What a Mac's request to join holds, under the hash of its secret. */
type Request = { code: string; name: string; expiresAt: string };

const OK = (hash: string) => `ok:${hash}`;
const NO_CODE = 'This code no longer works.';
const NO_MAC = 'No such Mac.';

function readRequest(json: string | null | undefined): Request | null {
  try {
    const r = json == null ? null : JSON.parse(json);
    return r && typeof r.code === 'string' && typeof r.name === 'string' && typeof r.expiresAt === 'string'
      ? { code: r.code, name: r.name, expiresAt: r.expiresAt }
      : null;
  } catch {
    return null;
  }
}

/** A stored Mac, without when it was last used. */
type Stored = Omit<Device, 'lastUsedAt'>;

function readDevice(json: string | null | undefined): Stored | null {
  try {
    const d = json == null ? null : JSON.parse(json);
    return d &&
      typeof d.id === 'string' &&
      typeof d.person === 'string' &&
      typeof d.name === 'string' &&
      typeof d.createdAt === 'string'
      ? { id: d.id, person: d.person, name: d.name, createdAt: d.createdAt }
      : null;
  } catch {
    return null;
  }
}

/** A collect's answer: still waiting for Allow, or the token, once, with who the Mac works as. */
export type Collected =
  | { state: 'waiting' }
  | {
      state: 'done';
      token: string;
      person: { id: string; name: string };
      mac: { id: string; name: string };
      /** The studio owner's name, for the Mac to name in "ask <owner>" (M14), or null while there is none. */
      owner: string | null;
    };

export function deviceOps({
  kv,
  now,
  random,
  newId,
  studioPerson,
  active,
  studioActor,
  allowOwner,
  refuse,
}: DeviceDeps) {
  const connect = keyOf('studio', 'connect');
  const devices = keyOf('studio', 'devices');
  const seen = keyOf('studio', 'seen');
  const iso = () => now().toISOString();

  /** Every request still open, by the hash of its secret; ended ones (and their Allow) go when `sweep` says so. */
  async function openRequests(sweep: boolean): Promise<[string, Request][]> {
    const all = await kv.hgetall(connect);
    const open: [string, Request][] = [];
    for (const [field, json] of Object.entries(all)) {
      if (field.startsWith('ok:')) continue;
      const r = readRequest(json);
      if (r && r.expiresAt > iso()) open.push([field, r]);
      else if (sweep) {
        await kv.hdel(connect, field);
        await kv.hdel(connect, OK(field));
      }
    }
    return open;
  }

  /** The open request a code names, or null. */
  async function requestOf(code: unknown): Promise<[string, Request] | null> {
    const given = macCodeOf(code);
    if (given === null) return null;
    return (await openRequests(false)).find(([, r]) => r.code === given) ?? null;
  }

  /**
   * A Mac that joins again sends the token it already holds (`earlier`), so
   * its old row goes (M3, one row a Mac) and a person's list keeps no dead
   * rows. Only that token's row, and only when it is the same person's: the
   * name decides nothing, so two Macs with one name both stay. Run after the
   * new row is written, so a failure between the two leaves an extra row,
   * never none. An unknown or removed token removes nothing.
   */
  async function dropEarlier(earlier: unknown, person: string, kept: string): Promise<void> {
    if (typeof earlier !== 'string' || !TOKEN.test(earlier)) return;
    const hash = await hashOf(earlier);
    if (hash === kept || readDevice(await kv.hget(devices, hash))?.person !== person) return;
    await kv.hdel(devices, hash);
    await kv.hdel(seen, hash);
  }

  /** MAC.length letters, each equally likely, and none an open request has. */
  function newCode(taken: Set<string>): string {
    const letters = MAC.letters;
    // The largest multiple of the alphabet a byte holds: a byte at or past it is drawn again.
    const limit = Math.floor(256 / letters.length) * letters.length;
    for (;;) {
      let code = '';
      while (code.length < MAC.length)
        for (const byte of random(MAC.length))
          if (byte < limit && code.length < MAC.length) code += letters[byte % letters.length];
      if (!taken.has(code)) return code;
    }
  }

  /** Whether `p` may have a Mac: a live Studio person who sees every client. */
  const mayJoin = (p: Person | null): p is Person => active(p) && isStudioWide(p);

  return {
    /**
     * A Mac asks to join, with no sign-in (the caller caps it per network
     * address): the code for the person to check, and a secret only the
     * Mac holds. Ended requests are swept first.
     */
    async startDevice(name: unknown): Promise<{ code: string; secret: string; expiresAt: string }> {
      const open = await openRequests(true);
      const code = newCode(new Set(open.map(([, r]) => r.code)));
      const secret = SECRET_START + base64url(random(32));
      const expiresAt = new Date(now().getTime() + MAC.minutes * MINUTE_MS).toISOString();
      const request: Request = { code, name: macNameOf(name) ?? 'A Mac', expiresAt };
      await kv.hset(connect, await hashOf(secret), JSON.stringify(request));
      return { code, secret, expiresAt };
    },

    /** The Mac an open code names, for the connect page: its name, or null for a code unknown, used or late. Studio only. */
    async peekDevice(asked: Person | null, code: unknown): Promise<{ name: string } | null> {
      const actor = studioActor(asked);
      const found = await requestOf(code);
      if (!found) return null;
      const by = await kv.hget(connect, OK(found[0]));
      return by === null || by === actor.id ? { name: found[1].name } : null;
    },

    /**
     * Allow: the signed-in Studio person lets the Mac a code names work as
     * them. HSETNX, so one Allow holds; the same person pressing again gets
     * the same answer. A code unknown, used by another or late is refused.
     */
    async approveDevice(asked: Person | null, code: unknown): Promise<{ name: string }> {
      const actor = studioActor(asked);
      if (!mayJoin(actor)) throw refuse('forbidden', 'Only the studio’s own people can allow a Mac.');
      const found = await requestOf(code);
      if (!found) throw refuse('not_found', NO_CODE);
      const [hash, request] = found;
      if (!(await kv.hsetnx(connect, OK(hash), actor.id)) && (await kv.hget(connect, OK(hash))) !== actor.id)
        throw refuse('not_found', NO_CODE);
      return { name: request.name };
    },

    /**
     * The Mac collects its token with its secret, once, after Allow: null
     * for a secret that names no open request (unknown, late, collected
     * already), or one whose approver can no longer have a Mac. Deleting the
     * request decides which of two collects at once gets the token.
     * `earlier` is the token this Mac held before, if any (dropEarlier).
     */
    async collectDevice(secret: unknown, earlier?: unknown): Promise<Collected | null> {
      if (typeof secret !== 'string' || !TOKEN.test(secret)) return null;
      const hash = await hashOf(secret);
      const request = readRequest(await kv.hget(connect, hash));
      if (!request) return null;
      const by = await kv.hget(connect, OK(hash));
      if (request.expiresAt > iso() && by === null) return { state: 'waiting' };
      const p = by === null ? null : await studioPerson(by);
      const taken = (await kv.hdel(connect, hash)) === 1;
      await kv.hdel(connect, OK(hash));
      if (!taken || request.expiresAt <= iso() || !mayJoin(p)) return null;
      const token = TOKEN_START + base64url(random(32));
      const device: Stored = { id: newId(), person: p.id, name: request.name, createdAt: iso() };
      const row = await hashOf(token);
      await kv.hsetnx(devices, row, JSON.stringify(device));
      await dropEarlier(earlier, p.id, row);
      const ownerId = await kv.hget(keyOf('studio', 'settings'), 'owner');
      const owner = ownerId === null ? null : ownerId === p.id ? p : await studioPerson(ownerId);
      return {
        state: 'done',
        token,
        person: { id: p.id, name: p.name },
        mac: { id: device.id, name: device.name },
        owner: active(owner) ? owner.name : null,
      };
    },

    /**
     * Who a Mac token works as, checked on every Mac call: the Mac not
     * removed, its person a live Studio person, the Mac used within
     * MAC.idleDays (one past it is removed and must join again). Null for
     * anything else. Last used is written at most once in MAC.seenHours.
     */
    async deviceActor(token: unknown): Promise<{ person: Person; device: Device } | null> {
      if (typeof token !== 'string' || !TOKEN.test(token)) return null;
      const hash = await hashOf(token);
      const [json, last] = await Promise.all([kv.hget(devices, hash), kv.hget(seen, hash)]);
      const stored = readDevice(json);
      if (!stored) return null;
      const person = await studioPerson(stored.person);
      if (!mayJoin(person)) return null;
      const lastUsedAt = last ?? stored.createdAt;
      const idle = now().getTime() - Date.parse(lastUsedAt);
      if (!(idle < MAC.idleDays * DAY_MS)) {
        await kv.hdel(devices, hash);
        await kv.hdel(seen, hash);
        return null;
      }
      if (idle >= MAC.seenHours * HOUR_MS) {
        await kv.hset(seen, hash, iso());
        return { person, device: { ...stored, lastUsedAt: iso() } };
      }
      return { person, device: { ...stored, lastUsedAt } };
    },

    /**
     * Studio people's Macs, oldest first: the actor's own, or (the owner's
     * alone) another person's, or with EVERYONE every person's. A Mac unused
     * for MAC.idleDays is left out: it must join again, and its next call
     * removes it.
     */
    async listDevices(asked: Person | null, of?: string): Promise<Device[]> {
      const actor = studioActor(asked);
      const who = of ?? actor.id;
      if (who !== actor.id) await allowOwner(STUDIO_SITE, actor, 'see another person’s Macs');
      const [all, last] = await Promise.all([kv.hgetall(devices), kv.hgetall(seen)]);
      const since = new Date(now().getTime() - MAC.idleDays * DAY_MS).toISOString();
      return Object.entries(all)
        .map(([hash, json]) => {
          const d = readDevice(json);
          return d && { ...d, lastUsedAt: last[hash] ?? d.createdAt };
        })
        .filter(
          (d): d is Device => d !== null && (who === EVERYONE || d.person === who) && d.lastUsedAt > since,
        )
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    },

    /** Removes one Mac: the actor's own, or (the owner's alone) another person's. Its next call is refused. */
    async revokeDevice(asked: Person | null, id: string): Promise<Device> {
      const actor = studioActor(asked);
      const [all, last] = await Promise.all([kv.hgetall(devices), kv.hgetall(seen)]);
      const found = Object.entries(all)
        .map(([hash, json]) => [hash, readDevice(json)] as const)
        .find(([, d]) => d?.id === id);
      const d = found?.[1];
      if (!found || !d) throw refuse('not_found', NO_MAC);
      if (d.person !== actor.id) await allowOwner(STUDIO_SITE, actor, 'remove another person’s Macs');
      await kv.hdel(devices, found[0]);
      await kv.hdel(seen, found[0]);
      return { ...d, lastUsedAt: last[found[0]] ?? d.createdAt };
    },
  };
}
