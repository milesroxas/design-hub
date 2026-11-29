# A Design Hub studio site

One deployment serves every client of a studio: the sign-in gate, the review
API, each client's hub at `<client>.<apex>`, and every project's build at
`<client>.<apex>/<project>/`, read from a private Vercel Blob store. Projects
stay in their own repos and publish their builds here.

| File | What it is |
| --- | --- |
| `studio.json` | The studio's slug, apex domain and providers. No secrets. |
| `proxy.ts`, `api/review.ts`, `api/files.ts` | One-line entries from `@milesroxas/design-hub/vercel`. |
| `build.mjs` | Builds the client hub page and the gate's font into `dist/`. |
| `seed.mjs`, `seed.example.json` | Sets clients, projects and first sign-in links up by hand, until `design-hub client add`, `project link` and `share` exist. |
| `.env.example` | The names of the studio's secrets. `.env` itself is never committed or deployed. |

Rename `_gitignore` to `.gitignore` after copying this folder.

## Standing it up by hand

`package.json` pins `@milesroxas/design-hub` at a published version, and no published
version has the studio exports yet. Until one does, install the package from a tarball
packed from a Design Hub checkout: run `pnpm build` and then
`pnpm --dir packages/design-hub pack --pack-destination <this folder>` there, and
`pnpm add ./milesroxas-design-hub-<version>.tgz` here in place of step 2. Keep the
tarball in this folder: the deploy uploads it and Vercel installs the package from it.
To take a newer pack at the same version, delete `pnpm-lock.yaml` and `node_modules` and
run `pnpm install`: `pnpm add` keeps the old tarball.

1. Edit `studio.json`: the slug and the apex domain.
2. `pnpm install`.
3. Create a Vercel project and link this folder to it (`vercel project add <name>`,
   then `vercel link --yes --project <name>`), a private Blob store connected to it
   (`vercel blob create-store <name> --access private --yes`), and an Upstash
   store from the Marketplace. If the team already has a free Upstash database,
   the Marketplace offers it only paid plans. Put `GATE_SECRET` (32 random
   characters or more), `KV_REST_API_URL`, `KV_REST_API_TOKEN` and
   `BLOB_READ_WRITE_TOKEN` in `.env` and in the project's Production env. The CLI
   writes the Blob token to `.env.local` and `vercel env pull .env.local` the
   store's, which `pnpm seed` does not read: copy those lines into `.env`.
4. Point `*.<apex>` (or each client's host) at the project.
5. Build each project with its base, from the project's folder:
   `node --input-type=module -e "import { buildHub } from '@milesroxas/design-hub/vite'; await buildHub({ root: process.cwd(), base: '/rebrand/', outDir: '<this folder>/builds/rebrand' })"`.
6. Copy `seed.example.json` to `seed.json`, name the clients, people and builds, and run
   `pnpm --silent seed > seed-output.json` (git and Vercel ignore that file). A client's
   host is `<client>.<apex>` unless it gives its own `host`. The output holds each client's
   host and two one-time links: one for its Client person, one for Studio.
7. Deploy. A client opens their link once per device; Studio opens one link per client host.
