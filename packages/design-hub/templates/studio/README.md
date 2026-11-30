# A Design Hub studio site

One deployment serves every client of a studio: the sign-in gate, the review
API, each client's hub at `<client>.<apex>`, and every project's build at
`<client>.<apex>/<project>/`, read from a private Vercel Blob store. Projects
stay in their own repos: each is linked to a client once (`design-hub project
link`), and `design-hub share` run in it uploads its build here.

| File | What it is |
| --- | --- |
| `studio.json` | The studio's id, slug, apex, name, Vercel team and project, and DNS mode. No secrets. |
| `proxy.ts`, `api/review.ts`, `api/files.ts` | One-line entries from `@milesroxas/design-hub/vercel`. |
| `build.mjs` | Builds the client hub page and the gate's font into `dist/`. |
| `.env` | The studio's secrets, gitignored. `.env.example` names them. |
| `pnpm-lock.yaml` | Written by the install `studio create` and `studio deploy` run here. Kept and deployed: Vercel picks its pnpm from it, and without one its install fails. |

## Commands

`design-hub studio create` makes this folder from the package's template; nobody
copies it by hand.

```bash
design-hub studio create --dir <folder> --slug <studio> --apex <domain> \
  --name "<studio name>" --owner "<your name>" --team <vercel team> --dns vercel|cloudflare|manual
design-hub client add <client> --studio <studio> --name "<client name>" --person "<their name>"
design-hub client access <client> --studio <studio> --access 3m|6m|open|studio
design-hub client archive <client> --studio <studio>
design-hub studio deploy --studio <studio>     # installs and builds here, deploys, removes every older deployment
design-hub studio link --dir <folder>          # this folder on another machine
```

In a project, once its studio is listed on the machine:

```bash
design-hub project link --studio <studio> --client <client> --project <project>   # commit .design-hub/studio.json
design-hub share                                                                   # prints https://<client host>/<project>/
design-hub people add --name "<name>" --team "<team>"                              # a link on the client's host
```

- **DNS.** `vercel`: the apex is on Vercel's nameservers and one wildcard serves
  every client; only `*.<apex>` reaches certificate logs. `cloudflare`: a
  DNS-only record per client through Cloudflare's API, from a token with DNS
  edit on the zone (`--cloudflare-token-file`, copied into `.env`). `manual`:
  `client add` prints the record to add, then is run again. With either of the
  last two a client's host is public in certificate logs: `--host <codename>`
  keeps its name out.
- **One database per studio.** `studio create` marks the studio's database
  with the id in `studio.json`, and refuses one that is another studio's or
  already holds a studio's data, before writing to it; refused, it takes the
  database's credentials out of `.env` and disconnects it again if it
  connected it. Every `client` and `project` command, and `share`,
  `design-hub people` and `comments` in a linked project, check the mark
  first. `people` and `comments` do not run in this folder: they act for a
  linked project's client. Never connect one database to two studios
  (`--database` names one no studio uses).
- **Shares.** `share` builds the project at `/<project>/`, uploads every file
  (dotfiles skipped) under a new random build id, and only then points the
  project at it, so a half-finished upload is never served; one that fails is
  removed. The live build and the two newest others are kept. The address it
  prints is the client's own host, never a deployment.
- **Links.** `client add` prints one link for the client's first person and one
  for you, both on the client's own host. Each signs in one device, then stops
  working. A session works on its own client's host only, a Studio person's
  too, and is checked against the store again every five minutes.
- **Access.** A person's own length, else the client's (`client access`), else
  the studio's (`client access` with no client), else three months.
- **Archive.** First everything of the client that can be read: its host stops
  serving it, then every person, project, comment and file goes, so the slug
  used again starts clean. Then its DNS record: with `cloudflare`, the record
  `client add` made is removed and any other record at the host is named and
  left; with `manual`, the record to remove is printed. Last, the host comes
  off the site. A host another client has is never taken off. Stopped part
  way, the same command run again finishes it.
- **Install and build.** `studio create` and `studio deploy` run
  `pnpm install` and `pnpm build` in this folder before each deploy, and stop
  there if either fails. The install keeps `pnpm-lock.yaml` in step with
  `package.json`, so the site installs what `package.json` names.
- **Upgrade.** `pnpm add @milesroxas/design-hub@<version>` here, then
  `studio deploy`.
- **From a checkout.** `--package <file>.tgz` on `studio create` or
  `studio deploy` installs a pack of `@milesroxas/design-hub`
  (`pnpm --dir packages/design-hub pack`) in place of the package named before,
  even one packed again at the same version. The deploy uploads the file and
  Vercel installs it.
