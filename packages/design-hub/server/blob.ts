// The files port on a private Vercel Blob store (`studios-findings.md`,
// section 1). Nothing is ever public: a blob's own URL is 403 without the
// store's credential. With no `token`, the SDK finds its credential itself
// (OIDC with a store id, else BLOB_READ_WRITE_TOKEN), so the studio site's
// functions work either way; a script on a person's machine passes the
// read-write token. That token reads and deletes every client's files: it
// lives in the studio folder's ignored env file and the site's env, nowhere else.
import { del, get, list, put } from '@vercel/blob';
import { generateClientTokenFromReadWriteToken, put as putWithPermit } from '@vercel/blob/client';
import type { Files, Permit } from '../core/files.ts';

/** The four SDK calls the port makes, so a test can stand in for the store. */
export type BlobSdk = { put: typeof put; get: typeof get; list: typeof list; del: typeof del };

/**
 * Whether the store's URL for `path` names `path` and nothing else. The SDK
 * puts a path into a URL as it is, and a URL parser drops a tab or a newline,
 * resolves `..` and `%2e%2e`, and cuts at `?` and `#`: a path it would rewrite
 * is never sent, so no read leaves the folder it names.
 */
function unchanged(path: string): boolean {
  try {
    return decodeURIComponent(new URL(path, 'https://store.invalid/').pathname) === `/${path}`;
  } catch {
    return false;
  }
}

export function blobFiles(token?: string, sdk: BlobSdk = { put, get, list, del }): Files {
  const auth = token ? { token } : {};
  /** Every path under `prefix` with its size, page by page. */
  async function sizes(prefix: string): Promise<Map<string, number>> {
    const sized = new Map<string, number>();
    let cursor: string | undefined;
    do {
      const page = await sdk.list({ prefix, limit: 1000, cursor, ...auth });
      for (const b of page.blobs) sized.set(b.pathname, b.size);
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return sized;
  }
  return {
    async put(path, body, type) {
      if (!unchanged(path)) throw new Error(`Not a file path: ${JSON.stringify(path)}.`);
      // A build's paths are new: without allowOverwrite the store refuses one that exists, and that is a bug.
      await sdk.put(path, new Blob([body]), { access: 'private', contentType: type, ...auth });
    },
    async get(path, range) {
      if (!unchanged(path)) return null;
      const whole = { access: 'private', ...auth } as const;
      const found = range
        ? // A part the file does not have is refused: then it is the whole file, as with no range.
          await sdk.get(path, { ...whole, headers: { range } }).catch(() => sdk.get(path, whole))
        : await sdk.get(path, whole);
      if (found?.statusCode !== 200) return null;
      const { headers, stream, blob } = found;
      return {
        body: stream,
        type: blob.contentType,
        // The length of a compressed answer is not the length of what comes out of it.
        size: headers.has('content-encoding')
          ? undefined
          : Number(headers.get('content-length')) || undefined,
        part: headers.get('content-range') ?? undefined,
      };
    },
    list: async (prefix) => [...(await sizes(prefix)).keys()],
    sizes,
    async remove(paths) {
      if (paths.length) await sdk.del(paths, auth);
    },
  };
}

/** What the site asks a permit for: one store path, at most `size` bytes, this type, until `until` (ms). */
export type PermitAsk = { pathname: string; size: number; type: string; until: number };
/** Makes a permit's token for one file of a share. */
export type Permits = (ask: PermitAsk) => Promise<string>;

/** A read-write token's shape: `vercel_blob_rw_<store id>_<secret>`, the store id the SDK reads from it. */
export const isReadWriteToken = (token: unknown): token is string =>
  typeof token === 'string' && /^vercel_blob_rw_[A-Za-z0-9]+_[\w-]+$/.test(token);

/**
 * The studio site's permits (studio-members-findings.md, section 5): a
 * Blob client token signed with the store's read-write token, made here
 * with no network call, for the build's exact path, never over a file,
 * never with a random suffix, at most the file's size (an empty file gets
 * one byte, the store's least), only this type, until `until`. A token
 * names one path: the store refuses it anywhere else, and for list, read
 * and delete.
 */
export function blobPermits(token: string, make = generateClientTokenFromReadWriteToken): Permits {
  return ({ pathname, size, type, until }) =>
    make({
      token,
      pathname,
      allowOverwrite: false,
      addRandomSuffix: false,
      maximumSizeInBytes: Math.max(1, size),
      allowedContentTypes: [type],
      validUntil: until,
    });
}

/** Uploads one file of a share with its permit. */
export type Upload = (permit: Permit, body: Uint8Array<ArrayBuffer>) => Promise<void>;

/**
 * A Mac's upload, straight to the studio's file store with the permit's
 * token: private, and the permit's type to the letter, since the store
 * matches it as an exact string and the SDK's own guess differs.
 */
export const blobUpload: Upload = async (permit, body) => {
  await putWithPermit(permit.path, new Blob([body]), {
    access: 'private',
    token: permit.token,
    contentType: permit.type,
  });
};
