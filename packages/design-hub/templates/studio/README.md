# A Design Hub studio site

One deployment serves every client of a studio: the sign-in gate, the review
API, each client's hub at `<client>.<apex>`, every project's build at
`<client>.<apex>/<project>/`, read from a private Vercel Blob store, and the
studio hub at `studio.<apex>`. Studio people sign in there and see every
client with its projects; Open goes into a client's hub with one click,
already signed in; and each client's people, and the studio's own, are
managed there. No client's host serves the studio hub. Projects
stay in their own repos: each is linked to a client once (`design-hub project
link`), and `design-hub share` run in it uploads its build here.

| File | What it is |
| --- | --- |
| `studio.json` | The studio's id, slug, apex, name, Vercel team and project, and DNS mode. No secrets. |
| `proxy.ts`, `api/review.ts`, `api/files.ts` | One-line entries from `@milesroxas/design-hub/vercel`. |
| `build.mjs` | Builds the client hub page, the studio hub page and the gate's font into `dist/`. |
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
design-hub client list --studio <studio>
design-hub studio deploy --studio <studio>     # installs and builds here, deploys, removes every older deployment
design-hub studio link --dir <folder>          # this folder on another machine
design-hub studio email --studio <studio> --from "<Name> <address>" \
  --resend-key-file <file> --test <address>    # sign-in by a code sent by email; --off turns it off
design-hub studio brand --studio <studio> --name "<name>" --logo <file>   # the name and logo every hub and sign-in page shows
design-hub people link <your id> --studio <studio>   # a new sign-in link for you, on studio.<apex>
design-hub people add --name "<name>" --studio <studio>   # a Studio person, their link on studio.<apex>
```

`people` here, or with `--studio` from anywhere on the machine, is the
studio's own people: Studio people only. `people list` names each id, your
own (`owner` in `studio.json`) too.

In a project, once its studio is listed on the machine:

```bash
design-hub project link --studio <studio> --client <client> --project <project>   # commit .design-hub/studio.json
design-hub share                                                                   # prints https://<client host>/<project>/
design-hub people add --name "<name>"                                             # a Client person, their link on the client's host
```

- **DNS.** `vercel`: the apex is on Vercel's nameservers and one wildcard serves
  every client; only `*.<apex>` reaches certificate logs. `cloudflare`: a
  DNS-only record per client through Cloudflare's API, from a token with DNS
  edit on the zone (`--cloudflare-token-file`, copied into `.env`). `manual`:
  `client add` prints the record to add, then is run again. With either of the
  last two a client's host is public in certificate logs: `--host <codename>`
  keeps its name out.
- **The database.** Upstash for Redis (`--kv upstash`, the default) or
  Postgres (`--kv postgres`): a new Neon database on its free plan, or any
  Postgres the team has on Vercel (Neon, Supabase) with `--database <name>`.
  The site finds it from its env: `KV_REST_API_URL` and `KV_REST_API_TOKEN`
  for Upstash, `DATABASE_URL` or `POSTGRES_URL` for Postgres. If both kinds
  are set, the site says it is not set up and every command stops: remove
  the one the studio does not use. Postgres keeps everything in one table,
  `design_hub_kv`, which `studio create` and `studio deploy` make. The table
  is closed to every role but its owner, so a Supabase anon key reads nothing.
- **One database per studio.** `studio create` marks the studio's database
  with the id in `studio.json`, and refuses one that is another studio's or
  already holds a studio's data, before writing to it; refused, it takes the
  database's credentials out of `.env` and disconnects it again if it
  connected it. Every `client` and `project` command, `people`, and `share`
  and `comments` in a linked project, check the mark first. `comments` does
  not run in this folder: it acts for a linked project's client. Never
  connect one database to two studios (`--database` names one no studio
  uses).
- **One file store per studio.** `studio create` marks the file store with
  the same id (`studio/id.txt`), and refuses one another studio marked.
  `share`, `client add` and `client archive` check it before they write or
  remove a file; a store from before the mark gets it on first use.
- **Shares.** `share` builds the project at `/<project>/`, uploads every file
  (dotfiles skipped) under a new random build id, and only then points the
  project at it, so a half-finished upload is never served; one that fails is
  removed. The live build and the two newest others are kept. The address it
  prints is the client's own host, never a deployment.
- **The studio host.** `studio create` (or `studio deploy`, for a studio made
  before it had one) adds `studio.<apex>`: its DNS record, its domain on the
  site, and a proof that it answers as this studio. The run that first proves
  it prints the owner's link there; later runs leave it alone and print none.
  A new link for the owner: `people link <owner id> --studio <studio>`.
- **Links.** `client add` prints one link, for the client's first person, on
  the client's own host. A Studio person's link is on `studio.<apex>` once it
  answers, from `people` and from the studio hub. Each link signs in one
  device, then stops working. A session works on its own host only, a Studio
  person's too, and is checked against the store again every five minutes.
  Open on the studio hub signs the Studio person in on the client's host with
  a one-time handoff that lasts 60 seconds.
- **Email sign-in.** `studio email` turns it on, each step safe to run
  again: the full-access Resend key goes into `.env` as `RESEND_FULL_KEY`,
  the sender's domain is verified at Resend, a send-only key is made for it,
  a test mail goes to `--test`, and only then are `RESEND_API_KEY` and
  `MAIL_FROM` set on the site and the site deployed. A person with an address
  (`people add --email`) is then mailed their link, and can sign in with a
  code sent to that address. `studio email --off` takes the two off the site;
  links work as before.
- **Brand.** The studio's name and logo top every hub page and the sign-in
  pages, on every host. The owner sets them on the studio hub's Settings, or
  `studio brand` sets them from here. Both live in the store, so no deploy is
  needed; the logo (a PNG, JPEG or SVG of 40 KB at most) is served before
  sign-in at `/_gate/logo`.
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
