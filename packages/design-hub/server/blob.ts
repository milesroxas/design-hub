// The files port on a private Vercel Blob store (`studios-findings.md`,
// section 1). Nothing is ever public: a blob's own URL is 403 without the
// store's credential. With no `token`, the SDK finds its credential itself
// (OIDC with a store id, else BLOB_READ_WRITE_TOKEN), so the studio site's
// functions work either way; a script on a person's machine passes the
// read-write token. That token reads and deletes every client's files: it
// lives in the studio folder's ignored env file and the site's env, nowhere else.
import { del, get, list, put } from '@vercel/blob';
import type { Files } from '../core/files.ts';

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
  return {
    async put(path, body, type) {
      if (!unchanged(path)) throw new Error(`Not a file path: ${JSON.stringify(path)}.`);
      // A build's paths are new: without allowOverwrite the store refuses one that exists, and that is a bug.
      await sdk.put(path, new Blob([body]), { access: 'private', contentType: type, ...auth });
    },
    async get(path) {
      if (!unchanged(path)) return null;
      const found = await sdk.get(path, { access: 'private', ...auth });
      return found?.statusCode === 200 ? { body: found.stream, type: found.blob.contentType } : null;
    },
    async list(prefix) {
      const paths: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await sdk.list({ prefix, limit: 1000, cursor, ...auth });
        paths.push(...page.blobs.map((b) => b.pathname));
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return paths;
    },
    async remove(paths) {
      if (paths.length) await sdk.del(paths, auth);
    },
  };
}
