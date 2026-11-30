// What a studio site's entry files import (templates/studio/). Each is one line:
//
//   proxy.ts        export default createStudioProxy()
//   api/review.ts   export default studioReviewFunction()
//   api/files.ts    export default filesFunction()
import { loadChecks } from '../core/checks.ts';
import { studioHandler } from '../server/api.ts';
import { hostCache } from '../server/hosts.ts';

export { filesFunction } from './files.ts';
export { createStudioProxy, GATE_FONT, gatePreview } from './proxy.ts';

/** A studio site's /api/review: scoped by the host's client and the project the request names. */
export function studioReviewFunction(checks: unknown = null, now: () => Date = () => new Date()) {
  const loaded = loadChecks(checks).checks;
  const hosts = hostCache(now);
  return { fetch: (request: Request) => studioHandler(request, loaded, hosts) };
}
