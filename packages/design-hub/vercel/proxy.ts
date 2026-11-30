// Vercel Routing Middleware (a studio site's proxy.ts, named in vercel.json
// as proxy.entrypoint): the gate (server/gate.ts), with its decisions carried
// out the way Vercel's middleware does, `next()` to pass on and `rewrite()`
// to go on to a function. Everything the gate decides is in the gate; this
// file only says it in Vercel's words.
import { next, rewrite } from '@vercel/functions';
import { createGate, type Decision, GATE_FONT, gatePreview, type ProxyOptions } from '../server/gate.ts';

export { GATE_FONT, gatePreview };

/** A gate's decision as Vercel's middleware answers it. */
export function onVercel(decision: Decision): Response {
  if (decision instanceof Response) return decision;
  if (decision.pass === 'rewrite') return rewrite(decision.to, { headers: decision.headers });
  return decision.headers ? next({ headers: decision.headers }) : next();
}

/** The middleware a studio site's proxy.ts default-exports. */
export function createStudioProxy(options: ProxyOptions = {}) {
  const gate = createGate(options);
  return async function proxy(request: Request): Promise<Response> {
    return onVercel(await gate(request));
  };
}
