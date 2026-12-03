# Plans

A plan lives here while it is being designed or built. Once its last slice ships, it is deleted; git keeps it.

Code comments still cite shipped plans by name and section, such as `(email.md, E10)`. To read one:

```bash
git show d63ce04:docs/plans/<file>
```

| File | What it was | Shipped |
| --- | --- | --- |
| `collaboration.md` | People, sign-in links, comments, what clients see | 0.6.0 to 0.10.0 |
| `studios.md` | One studio site for every client, on any provider | 0.13.0 |
| `studios-findings.md` | The studios learning tests: Blob, DNS, free-plan limits | 0.13.0 |
| `email.md` | Email sign-in beside one-time links | 0.14.0 |
| `email-findings.md` | The Resend learning test | 0.14.0 |
