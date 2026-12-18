# Contributing

Clone, `npm install`, then `npm run dev` for a watching build or `npm run build` for a type-checked production build. Point a test vault at the repo folder (symlink it into `.obsidian/plugins/culinarian`) and reload Obsidian after each build.

The parser (`src/parser.ts`, `src/scale.ts`) has no Obsidian imports, so it can be exercised with plain Node: bundle it with `npx esbuild src/parser.ts --bundle --format=cjs --platform=node --outfile=/tmp/parser.js` and call `parseRecipe(markdown)`.

`npm test` reads every recipe in `test/fixtures` with the parser and checks it against `test/expected.json`: ingredient and step counts, amounts, which ingredients light up in which step, timers, and that Tidy never makes a recipe read worse. The examples in `examples/` must read with no warnings and give Tidy nothing to do. `npm run lint` runs the rules Obsidian's plugin review uses.

When a recipe doesn't read properly, add one like it to `test/fixtures` (in your own words, so nobody's recipe is copied), say in `test/expected.json` what cooking mode should show, and change the parser until `npm test` passes.

Bug reports are most useful with the recipe note that misbehaves attached. For a recipe that doesn't read properly, the [recipe reading form](https://github.com/ryrael/culinarian/issues/new?template=recipe-reading.yml) asks for the note and what cooking mode showed.
