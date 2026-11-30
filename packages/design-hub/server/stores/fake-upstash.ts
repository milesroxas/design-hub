/// <reference types="node" />
// A fetch that answers like Upstash's REST API from memory, for tests that
// exercise a studio site's code path (its gate and functions) without an account.
import { memoryKV, type Snapshot } from '../../core/review/store.ts';

/** How many keys one SCAN call looks at: few, so a walk takes many calls, some of them finding nothing. */
const SCAN_PAGE = 2;

/** A Redis glob as a RegExp: `*`, `?`, `[…]`, and `\` before a character that stands for itself. */
function globToRegExp(glob: string): RegExp {
  const plain = (c: string) => c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    const end = c === '[' ? glob.indexOf(']', i + 1) : -1;
    if (c === '\\' && i + 1 < glob.length) out += plain(glob[++i]);
    else if (c === '*') out += '[\\s\\S]*';
    else if (c === '?') out += '[\\s\\S]';
    else if (end > i) {
      out += `[${glob.slice(i + 1, end)}]`;
      i = end;
    } else out += plain(c);
  }
  return new RegExp(`^${out}$`);
}

export function fakeUpstash(): typeof fetch {
  // Every key Redis would have: a hash with no fields, or an empty set, is no key at all.
  let live: string[] = [];
  const kv = memoryKV(undefined, (s: Snapshot) => {
    live = [
      ...Object.entries(s.hashes).filter(([, v]) => Object.keys(v).length),
      ...Object.entries(s.sets).filter(([, v]) => v.length),
    ]
      .map(([k]) => k)
      .sort();
  });
  function scan(cursor: string, args: string[]): [string, string[]] {
    const at = Number(cursor);
    const m = args.indexOf('MATCH');
    const match = m < 0 ? '*' : args[m + 1];
    const page = live.slice(at, at + SCAN_PAGE).filter((k) => globToRegExp(match).test(k));
    return [at + SCAN_PAGE >= live.length ? '0' : String(at + SCAN_PAGE), page];
  }
  async function run(cmd: string, args: string[]): Promise<unknown> {
    const [key, a, b] = args;
    switch (cmd) {
      case 'HGET':
        return kv.hget(key, a);
      case 'HSET':
        await kv.hset(key, a, b);
        return 1;
      case 'HDEL':
        return kv.hdel(key, a);
      case 'HSETNX':
        return (await kv.hsetnx(key, a, b)) ? 1 : 0;
      case 'HINCRBY':
        return kv.hincrby(key, a, Number(b));
      case 'HGETALL':
        return Object.entries(await kv.hgetall(key)).flat();
      case 'SADD':
        await kv.sadd(key, a);
        return 1;
      case 'SMEMBERS':
        return kv.smembers(key);
      case 'DEL':
        for (const k of args) await kv.del(k);
        return args.length;
      case 'SCAN':
        return scan(key, args.slice(1));
      default:
        throw new Error(`unknown command ${cmd}`);
    }
  }
  return (async (_url: unknown, init?: RequestInit) => {
    const [cmd, ...args] = JSON.parse(String(init?.body)) as string[];
    try {
      return new Response(JSON.stringify({ result: await run(cmd, args) }));
    } catch (error) {
      return new Response(JSON.stringify({ error: String(error) }), { status: 400 });
    }
  }) as typeof fetch;
}
