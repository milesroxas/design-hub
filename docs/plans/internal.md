# Internal: the studio's own projects

Status: one slice, built.

Read before building: `AGENTS.md` (root and `packages/design-hub/`), `core/review/model.ts` and `policy.ts`, `server/gate.ts` (`session`), `server/api.ts` (`studioOps`, `viewAsIn`), `scripts/client.ts` (`add`).

## 1. Problem and success

Every project belongs to a client, so a studio's own work (its site, a shared kit, an experiment) has no home. Today it goes under a made-up client, with people and wording that assume a client.

Done when a studio member starts an internal project, shares it, and only the studio's own people open it, from an Internal view on the studio page beside Clients.

## 2. Decisions (Miles)

- I1. Its own host, `internal.<apex>`, one per studio. A route below the studio's host (`studio.<apex>/internal/<project>/`) was built first and dropped: it put every internal project's code on the studio page's origin, so a member's prototype, or any package in it, opened by the owner could act as the owner (approve a Mac, add a Studio person, send sign-in links). A host of its own holds only what a client's host holds.
- I2. Studio people only. A Client never sees it, never signs in to it and can never be added to it.
- I3. Hosting only. Shared kit or brand materials across clients is a separate card.

## 3. Design

- I4. The space is a client record with the reserved slug `internal` (`INTERNAL_SPACE` in `model.ts`). The owner adds it once with `client add internal`: no `--name` (it is Internal), no `--person` (refused), its host made and proven as any client's, and no link. Everything a client's projects do (project new, link, share, requests, Open's handoff) works on it unchanged; `project new` names the repo `internal-<project>`.
- I5. Policy: no Client is ever in its scope (`inScope`), whatever their record says, and nobody runs people there (`can(…, 'people')`): the studio's own people are the only people it has.
- I6. The gate holds only a Studio session on its host, as on the studio's own (`session`).
- I7. Nothing in it has an audience (`hasAudiences`): the index shows no internal or client-facing switch and no Client view, and the API ignores `viewAs` there, so a browser that kept Client view on from a client's hub still sees everything.
- I8. The studio page: the list op sends the space apart from the clients (`internal`). An Internal view between Clients and Team shows its projects as tiles, then the owner's requests and New project. Each project's home is a client project's, with "Open to: the studio's people" in place of the client. Before the space is added, or while its host is not proven, the view gives the owner the prompt that runs `client add internal`, and tells a member the owner sets it up.

## 4. Not in this slice

- A studio with a client already slugged `internal` would show it as Internal. None is known.
- Internal kit or brand materials shared across clients (I3).
