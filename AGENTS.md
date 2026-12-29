# AGENTS.md

Instructions for AI coding agents working on this repository. For writing card
YAML for a user, see [llms.txt](llms.txt) and [CONFIGURATION.md](CONFIGURATION.md).

## What this is

A Home Assistant Lovelace card, `custom:simple-timer-card`, built with Lit and
installed through Marketplace (fka HACS). The optional companion integration
lives in a separate repository,
[simple-timer-card-integration](https://github.com/eyalgal/simple-timer-card-integration).

## Layout

- `src/simple-timer-card.js`: the whole card, in one file.
  - `TRANSLATIONS`: UI strings for every language.
  - `SimpleTimerCard`: the card.
  - `SimpleTimerCardEditor`: the visual editor.
- `simple-timer-card.js`: the build output, which Marketplace serves. It is committed.
- `tests/*.test.mjs`: `node:test` + jsdom tests against the built file.
- `CONFIGURATION.md`: the full option reference. `README.md`: the overview.
- `assets/`: images for the README, docs and release notes.
- `blueprints/`, `examples/`, `voice-pe/`: automations and setup guides that the tests check.

## Commands

```sh
npm install
npm run build   # rollup: src/simple-timer-card.js -> simple-timer-card.js
npm test        # builds, then runs every test
```

Run `npm test` before committing. Commit `src/simple-timer-card.js` and the
rebuilt `simple-timer-card.js` together, and never edit the build output by
hand.

## Rules

- **Configs keep working.** A user's existing YAML must work after an update.
  When renaming an option or value, keep the old one as an alias (for example
  `_normalizeCardStyle` maps `flipdown` to `flipdown_vertical`).
- **New options** need three things:
  - a default in `setConfig`;
  - the same default in the editor's `_removeDefaultValues`, so saved YAML stays minimal;
  - an editor control (mark it `advanced` unless it's essential), and a row in CONFIGURATION.md.
- **Translations:** every key in `TRANSLATIONS` must exist in every language
  (en, de, es, da, it, fr, he, pl, nl, sv, pt, pt-br, zh, zh-hant). A test enforces it. Hebrew is
  right-to-left, so check layouts with `dir="rtl"`.
- **Timer sources:** each source has a `_parse*` method that returns timer
  objects, and `_updateTimers` collects them every 250 ms.
  - Controls must respect what a source supports. Alexa and Google Home are read-only.
  - `timer_list.*` entities advertise their features in `supported_features`.
- **Never list every state while rendering:** no `Object.keys(hass.states)` or
  `for...in`. It makes Kiosk Satellite stop filtering updates for the whole
  view. Find IDs with `_registryIndex(hass)` and read those states by ID. The
  editor, searches the user opens and the legacy `auto_voice_pe` discovery may
  still list them. Tests enforce it.
- **Companion integration:** it is the `sensor.*` entity with the
  `simple_timer_card_api` attribute (`_isCompanionList`). The card talks to it
  over the websocket subscription `simple_timer_card/item/subscribe` and its
  `simple_timer_card.*` actions. Keep the card working without the integration.
- **Styles:** the style names are in `CARD_STYLES`, and each style renders in
  `_renderItem`, `_renderItemVertical` or `_renderItemFlip`. Flipdown rows have a
  fixed height of two Sections rows (120px), so new text must not change it.
- **Editor previews:** sample timers render only inside HA's card picker and
  editor dialog (`_findEditorDialog`). They must stay inert: never stored,
  never ringing, never calling Home Assistant.
- **Docs:** update CONFIGURATION.md (and README.md for headline features) in
  the same change. Call HACS "Marketplace (fka HACS)".
- **Comments:** only where the code needs explaining.

## Tests

Tests import the built file into jsdom and drive a card with a fake `hass`
(see `makeCard` / `withTimers` in `tests/v3-features.test.mjs` and
`tests/companion.test.mjs`).

- Add a test for each behaviour you add or fix, and check that it fails without the change.
- Read `Date.now()` once per check, so timing never makes a test flaky.

## Releases

The version is in two places in `src/simple-timer-card.js`: the header comment
and `const cardVersion`. To release:

1. Work on a branch whose name differs from the tag. Open a PR to `main`.
2. `gh release create vX.Y.Z --target <full commit SHA>`, as a pre-release
   first if it needs testing.
3. The release workflow builds and attaches `simple-timer-card.js` when the
   release is published. If it doesn't run, upload the built file with
   `gh release upload --clobber`.
4. Check that the attached file is byte-identical to the build.
5. To promote, merge the PR with a merge commit (so the tag stays in `main`'s
   history), then mark the release Latest.

Release notes describe the release as final, with no install steps.
Screenshots are rendered from the real card.
