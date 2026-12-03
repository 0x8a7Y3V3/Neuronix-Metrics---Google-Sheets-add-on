# Development

## Requirements

- Node.js 22 or newer
- A Google account, to try the add-on in a spreadsheet

## Setup

```sh
npm ci
cp config/config.example.json config/config.local.json
```

Edit `config/config.local.json` with your own values. This file is gitignored and must
never be committed.

| Key | Meaning |
| --- | --- |
| `apiOrigin` | Origin of the REST API, for example `https://api.example.com` |
| `apiBasePath` | Path prefix of the API, default `/api/v1` |
| `authHeader` | Header that carries the key, default `Authorization` |
| `authScheme` | Scheme before the key, default `Bearer`; use an empty string to send the bare key |
| `forbiddenStrings` | Extra strings the leak check must never find in tracked files or commits |

## Commands

| Command | What it does |
| --- | --- |
| `npm run typecheck` | Type-check the code |
| `npm test` | Run the unit tests |
| `npm run check:leaks` | Run the leak check on the working tree |
| `npm run build` | Build `dist/` from your local config |
| `npm run build:example` | Build `dist/` from the example config |
| `npm run verify` | Typecheck, test, leak check and example build |

`npm ci` also points git at `.githooks`, so the leak check runs before each commit and
on each commit message.

## The leak check

`scripts/check-leaks.mjs` fails on private IP addresses, host names that look internal,
mentions of non-production environments, secret-looking values, personal email
addresses, machine paths, and anything on your local `forbiddenStrings` list. It prints
the rule and line, never the matched text. In CI it also checks the commit messages and
commit identities in a pull request.

Commits use a GitHub no-reply identity. Commit messages, branch names, pull request
text and issues are public too, so keep them free of internal details.

## How the code is organised

- `src/core` has no Google, browser or network calls. It plans imports, estimates cost,
  builds requests, interprets responses and shapes tables, so it can be tested without
  Google and reused by another host.
- `src/gas` is the thin layer that calls Apps Script services.
- `scripts/build.mjs` bundles everything into `dist/`, injects the values from your
  local config and generates the manifest from `appsscript.template.json`.

`dist/` contains your API address. It is gitignored; do not commit or share it publicly.
