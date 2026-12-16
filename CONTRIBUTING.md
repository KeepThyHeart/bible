# Contributing

Thank you for helping. Bug reports, fixes, translations, and corrections to module text are all welcome.

## Licensing

This project is GPL-3.0-or-later. By submitting a contribution you agree that it may be distributed under that license.

## Reporting problems

- Bug in the app: open an issue with the "Bug report" form.
- Idea for a feature: use the "Feature request" form.
- Typo or error in a Bible text, commentary, lexicon, or other module: use the "Module content issue" form. Give the module name, the reference, what it says, what it should say, and your source or edition.
- Security problems: do not use issues; see [SECURITY.md](SECURITY.md).

## Setting up

You need Node.js 20.19 or newer (24 is recommended; `.nvmrc` pins it), pnpm (the version is pinned by `packageManager` in `package.json`; run `corepack enable`), and git. The [README](README.md) has the full Quick Start, platform notes, and Troubleshooting.

```bash
pnpm install
pnpm run setup       # downloads starter modules and the Electron binary
pnpm run dev         # desktop app
pnpm run dev:web     # web app
```

## Checks before a pull request

```bash
pnpm run typecheck
pnpm test
pnpm --filter @bible/desktop run lint
```

Please run the checks for the part you changed, and add or update tests with your change.

## Coding standards

See [admin/coding-standards/index.md](admin/coding-standards/index.md). Keep changes small and focused, and match the surrounding code.

## Translations

See [apps/desktop/locales/README.md](apps/desktop/locales/README.md) and the glossary beside it.

## Pull requests

Branch from the default branch, describe what changed and why, and link the issue if there is one. Please do not add analytics, telemetry, or any new network request without discussing it first; see the "Privacy" section of the README.
