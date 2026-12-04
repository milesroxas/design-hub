# @milesroxas/create-design-hub

Scaffolds a Design Hub project: a thin folder of prototypes, kit materials and docs that installs the `@milesroxas/design-hub` package and keeps nothing else.

```bash
npm create @milesroxas/design-hub@latest -- --path ~/Design/my-project
cd ~/Design/my-project
pnpm dev
```

The scaffolder pins `@milesroxas/design-hub` to its own version, starts a git repo, installs dependencies, copies the skills into `.claude/skills/` and makes the first commit. `--path` is required and absolute. Pass `--help` for the flags, including `--track` and `--platform` for the project's tracks, `--visibility` for creating a GitHub repo and `--link` for developing against a local checkout of the package.

People without a terminal can run the setup app instead: see the `setup/` folder.

MIT. Source: https://github.com/milesroxas/design-hub
