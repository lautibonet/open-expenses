# Agents

## Agent skills

### Issue tracker

GitHub Issues via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: one `GLOSSARY.md` at repo root + `docs/adr/`. See `docs/agents/domain.md`.

### Releases

Version bumps and GitHub Releases tied to `v*` tags, published automatically by CI. Write `.github/release-notes/<tag>.md` before tagging. See `docs/agents/release.md`.

## Unit tests

`npm run test:quiet -- <spec path>...` runs specs once with plain output (no colour codes, failures and summary only); with no path it runs the full suite.

Components render as soon as `createComponent` runs: seed the database first, then wait with `vi.waitFor`.

`npm run check:waits` fails when a unit spec gains a fixed wait (a sleep).

## End-to-end tests

`npm run e2e:quiet -- <spec path>...` runs Playwright once with plain output and exits by itself, also on failure; it accepts Playwright flags such as `--project=chromium`, and with no path it runs the full suite.

## Language

The code must be in English (e.g., names of methods, variables, constants, etc.). This does not apply to translations into other languages.