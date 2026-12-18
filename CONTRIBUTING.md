# Contributing

Issues and pull requests are welcome. Reading recipes that weren't written for Culinarian is what the plugin is for, so a recipe that reads badly is the most useful thing you can report. The [recipe reading form](https://github.com/ryrael/culinarian/issues/new?template=recipe-reading.yml) asks for the note and what cooking mode showed.

## Getting set up

Use Node 22, which is what the checks run on.

1. Clone the repo and run `npm ci`.
2. Run `npm run dev` for a build that rebuilds as you save, or `npm run build` for a type-checked production build. Both write `main.js` in the repo folder.
3. To try it in Obsidian, use a test vault. Symlink the repo folder into the vault as `.obsidian/plugins/culinarian`, or copy `main.js`, `manifest.json` and `styles.css` there. Enable Culinarian under Community plugins and reload Obsidian after each build.

The recipes in `examples/` are a quick way to see every feature. Copy them into the test vault.

## Where things are

| File | What it does |
|---|---|
| `src/parser.ts` | Reads a note into a title, ingredients, steps and notes. No Obsidian imports. |
| `src/scale.ts` | Scales amounts and rounds them the way you'd measure them. |
| `src/tidy.ts`, `src/tidy-ui.ts` | Tidy this recipe, and its preview. |
| `src/timers.ts` | Tap timers, including keeping them while the app is closed. |
| `src/view.ts` | The cooking view. |
| `src/main.ts`, `src/settings.ts`, `src/inline.ts` | Commands, settings and the Start cooking button. |
| `src/wakelock.ts` | Keep screen awake. |
| `test/fixtures`, `test/expected.json` | Recipes in the shapes people have them, and what cooking mode should show for each. |

## Checks

Run these before opening a pull request. They also run on every pull request.

- `npm test` reads every recipe in `test/fixtures` with the parser and checks it against `test/expected.json`: ingredient and step counts, amounts, which ingredients light up in which step, timers, and that Tidy never makes a recipe read worse. The examples in `examples/` must read with no warnings and give Tidy nothing to do. It also runs the timer checks in `test/timers.mjs`.
- `npm run lint` runs the rules Obsidian's plugin review uses. It should show 0 errors. One warning about settings search (`prefer-setting-definitions`) is known.
- `npm run build` type-checks and builds.

The parser can be tried with plain Node: bundle it with `npx esbuild src/parser.ts --bundle --format=cjs --platform=node --outfile=/tmp/parser.js` and call `parseRecipe(markdown)`.

## Fixing a recipe that reads badly

1. Add a recipe like it to `test/fixtures`. Write it in your own words, so nobody's recipe is copied.
2. Say in `test/expected.json` what cooking mode should show.
3. Change the parser until `npm test` passes.

Tidy must use the parser's own rules for headings, lists and dividers, so the two always agree.

## Rules the plugin keeps

- No network access, analytics, adverts or paid links inside the plugin.
- A note is created or changed only when the person asks for it.
- No lookbehind in regular expressions. Safari before iOS 16.4 can't load the plugin with one in.
- `minAppVersion` is 1.4.0. Anything from a newer Obsidian goes inside `requireApiVersion`.
- Everything works on phones and tablets as well as desktop.

## Pull requests

Add a plain-English line under Unreleased in `CHANGELOG.md`, and update the README when something people see has changed. Say in the pull request what you tried in the app and on which kind of device.
