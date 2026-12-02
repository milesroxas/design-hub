/// <reference types="node" />
// Resend's account API, as `studio email` uses it with the full key: the
// domains, their DNS records and verification, and the send-only keys
// (email-findings.md, a, b, c and f). Every request is `fetch` with the key
// in the Authorization header alone; no error here repeats it. Sending is
// not here: the test mail goes through the site's own adapter
// (server/mailers/resend.ts), with the send-only key the site gets.
import { CliError } from './cli.ts';

const API = 'https://api.resend.com';
const TIMEOUT_MS = 15_000;

export type ResendRecord = { record?: string; name: string; type: string; value: string; priority?: number };
export type ResendDomain = { id: string; name: string; status: string; records?: ResendRecord[] };
export type ResendKey = { id: string; name: string };

export type ResendAccount = {
  domains(): Promise<ResendDomain[]>;
  domain(id: string): Promise<ResendDomain>;
  /** Makes a domain; Resend answers it with its records. Made twice is refused (403), so read `domains` first. */
  createDomain(name: string): Promise<ResendDomain>;
  /** Starts Resend's check of the domain's records; its answer says nothing of the result. */
  verify(id: string): Promise<void>;
  keys(): Promise<ResendKey[]>;
  /** A key that can only send, and only from this domain. Its token is in this answer alone. */
  createKey(name: string, domain: string): Promise<{ id: string; token: string }>;
  deleteKey(id: string): Promise<void>;
};

/** What to do about a refusal, by its status: a key that is not a full one, or anything else. */
const fixFor = (status: number) =>
  status === 401 || status === 403
    ? 'The key in RESEND_FULL_KEY was refused: make a full-access key at resend.com/api-keys, put it in a file, and run this again with --resend-key-file <file>.'
    : 'Run this again in a minute. If it stops here again, read the message: it is Resend’s.';

export function resendAccount({ key, fetcher }: { key: string; fetcher: typeof fetch }): ResendAccount {
  async function call<T>(method: string, path: string, body?: object): Promise<T> {
    const what = `${method} ${path}`;
    let res: Response;
    try {
      res = await fetcher(`${API}${path}`, {
        method,
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new CliError(`Resend did not answer ${what}.`, {
        fix: 'Check the network, then run this again.',
      });
    }
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok)
      throw new CliError(`Resend refused ${what} (${res.status}).`, {
        status: res.status,
        message: typeof json?.message === 'string' ? json.message : null,
        fix: fixFor(res.status),
      });
    return (json ?? {}) as T;
  }
  const id = (value: string) => encodeURIComponent(value);
  return {
    domains: async () => (await call<{ data?: ResendDomain[] }>('GET', '/domains')).data ?? [],
    domain: (domain) => call<ResendDomain>('GET', `/domains/${id(domain)}`),
    createDomain: (name) => call<ResendDomain>('POST', '/domains', { name }),
    verify: async (domain) => {
      await call('POST', `/domains/${id(domain)}/verify`);
    },
    keys: async () => (await call<{ data?: ResendKey[] }>('GET', '/api-keys')).data ?? [],
    async createKey(name, domain) {
      const made = await call<{ id?: unknown; token?: unknown }>('POST', '/api-keys', {
        name,
        permission: 'sending_access',
        domain_id: domain,
      });
      if (typeof made.id !== 'string' || typeof made.token !== 'string')
        throw new CliError('Resend made a key but did not answer with it.', {
          fix: 'Run this again: a key this run made is removed by the next run that finishes.',
        });
      return { id: made.id, token: made.token };
    },
    deleteKey: async (key) => {
      await call('DELETE', `/api-keys/${id(key)}`);
    },
  };
}
