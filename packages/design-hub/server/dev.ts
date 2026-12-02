/// <reference types="node" />
// The review API in `design-hub dev`: the same handler as a studio site's, over
// a local store at .design-hub/review.json, in its one scope, with no gate.
// Whoever runs the dev server is a local Studio person (named from git
// config), so the whole review UI, people panel included, works offline and
// needs no account.
import type { ServerResponse } from 'node:http';
import type { Connect, Plugin } from 'vite';
import { createReview, type Review } from '../core/review/service.ts';
import { keyOf } from '../core/review/store.ts';
import { jevTriager } from '../core/review/triage.ts';
import { API_PATH, handleReview } from './api.ts';
import { checks } from './checks.ts';
import { readEnv } from './env.ts';
import { fileKV } from './file-kv.ts';
import { LOCAL_SCOPE, LOCAL_STORE, localStudio } from './local.ts';
import type { Mailer } from './mailer.ts';
import { fakeMailer } from './mailers/fake.ts';
import { ROOT } from './paths.ts';

// Connect strips the mount path from req.url; originalUrl keeps the query the handler reads.
export async function toRequest(req: Connect.IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  return new Request(`http://${req.headers.host ?? 'localhost'}${req.originalUrl ?? req.url}`, {
    method: req.method,
    headers,
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
  });
}

export async function send(res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  res.end(Buffer.from(await response.arrayBuffer()));
}

/**
 * A mailer that keeps mail in memory, for seeing the People tab's mail lines
 * in dev: `DESIGN_HUB_DEV_MAIL=on` sends, `failing` refuses, each recorded
 * once at start so the tab opens in that state, and `off` has none. Unset,
 * there is none and the tab shows no sign-in line: dev cannot know how the
 * project's studio sends mail. Nothing leaves the machine.
 */
export function devMailer(review: Review): Mailer | null {
  const mode = process.env.DESIGN_HUB_DEV_MAIL;
  if (mode !== 'on' && mode !== 'failing') return null;
  const mailer = fakeMailer('Dev Studio');
  mailer.answer = mode === 'on' ? 'sent' : 'refused';
  void review.recordMail(mailer.answer);
  return mailer;
}

/** Unset, dev says nothing of sign-in mail; `off`, `on` and `failing` show each state. */
export const mailUnknown = () => !['off', 'on', 'failing'].includes(process.env.DESIGN_HUB_DEV_MAIL ?? '');

export function devReview(): Plugin {
  return {
    name: 'dev-review',
    apply: 'serve',
    configureServer(server) {
      const kv = fileKV(LOCAL_STORE);
      // The project's .env only, never the shell: TypeSafe is on only where the project opted in.
      const review = createReview(kv, {
        triage: jevTriager(readEnv(ROOT).TYPESAFE_API_KEY ?? '', checks),
      });
      const actor = localStudio();
      const mailer = devMailer(review);
      // The local Studio person is in the people list like anyone else, so the people panel shows them.
      void kv.hset(keyOf('studio', 'people'), actor.id, JSON.stringify(actor));
      server.middlewares.use(API_PATH, (req, res, nextMiddleware) => {
        toRequest(req)
          .then((request) =>
            handleReview(request, { review, actor, scope: LOCAL_SCOPE, mailer, mailUnknown: mailUnknown() }),
          )
          .then((response) => send(res, response))
          .catch(nextMiddleware);
      });
    },
  };
}
