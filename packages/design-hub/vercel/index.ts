// What the deployed entry files import. Each is one line. A project's two:
//
//   api/review.ts   export default reviewFunction(checks)   with its .design-hub/checks.json
//   proxy.ts        export default createProxy({ siteName: 'Prototypes' })
//
// A studio site's three (templates/studio/):
//
//   proxy.ts        export default createStudioProxy()
//   api/review.ts   export default studioReviewFunction()
//   api/files.ts    export default filesFunction()
import { loadChecks } from '../core/checks.ts';
import { deployedHandler, studioHandler } from '../server/api.ts';
import { hostCache } from '../server/hosts.ts';

export { filesFunction } from './files.ts';
export { createProxy, createStudioProxy, GATE_FONT, gatePreview } from './proxy.ts';

/** The /api/review function. `checks` is the project's checks.json, so triage runs on the project's thresholds. */
export function reviewFunction(checks: unknown = null) {
  const loaded = loadChecks(checks).checks;
  return { fetch: (request: Request) => deployedHandler(request, loaded) };
}

/** A studio site's /api/review: scoped by the host's client and the project the request names. */
export function studioReviewFunction(checks: unknown = null, now: () => Date = () => new Date()) {
  const loaded = loadChecks(checks).checks;
  const hosts = hostCache(now);
  return { fetch: (request: Request) => studioHandler(request, loaded, hosts) };
}
