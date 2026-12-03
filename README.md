# Neuronix Metrics for Google Sheets

A Google Sheets add-on that brings Neuronix Metrics data into a spreadsheet as clean
tables, with the cost of an import shown before it runs.

**Status:** work in progress. Version 1 targets stock data through the public
Neuronix Metrics REST API, using each analyst's own API key.

## What it does

- Import datasets for a list of tickers into a sheet from a sidebar.
- Show an estimate of the API units an import will use before you run it.
- Refresh an imported table in place.
- Keep your API key in your own Google account's add-on storage, never in a cell.

## Repository layout

| Path | Purpose |
| --- | --- |
| `src/core` | Logic with no Google or network calls, tested with Vitest |
| `src/gas` | Apps Script entry points, sheet writing and the adapters that carry out the core's requests |
| `src/sidebar` | The sidebar page |
| `scripts` | Build script and the leak check |
| `config` | An example config; your real config stays local and is gitignored |

## Getting started

- Install it in a spreadsheet: [docs/INSTALL.md](docs/INSTALL.md)
- Work on the code: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)

## Safety

This repository is public. It contains code only: no host names, addresses, keys,
real API responses or internal details. Anything specific to a deployment is read at
build time from a local, gitignored config file. A leak check runs before every
commit and in CI.

## License

No license has been chosen yet.
