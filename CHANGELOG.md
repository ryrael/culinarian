# Changelog

## Unreleased

- **"For greasing" reads as a note.** With oil listed twice, "200ml vegetable oil" and "vegetable oil, for greasing", a step written `{vegetable oil|for greasing}` showed "for greasing" as the amount, and "for greasing vegetable oil (of 200ml)" under In this step. It now picks the oil listed for greasing and shows "vegetable oil, for greasing". The same goes for "to serve", "for dusting" and other words after the bar that say what an ingredient is for. A step that names the ingredient without braces picks the right one too: "Grease the tin with vegetable oil" gets the greasing oil and "beat in the vegetable oil" gets the 200ml.
- The README says near the top what Culinarian has done for my own cooking, as someone with ADHD.
- A social preview image for the repository, `docs/social-preview.png`, with the page that makes it.
- The README image shows a vegan example recipe (crispy tofu strips), and its wording about where recipes come from is simpler.

## 1.5.0 (2026-12-20)

Reads recipes in the shapes other people's vaults have them, and fixes a round of bugs.

- Culinarian has its own icon: a chef's hat with a crystal on the front. It is on the ribbon, the note header button, the right-click menu, the Start cooking button and the cooking view's tab, and it takes its colour from your theme.
- **Recipes from anywhere read properly.** A test set in `test/fixtures` holds recipes in fourteen shapes people really have, and each one now reads as it should.
  - A food blog clipped with Obsidian Web Clipper reads the recipe card. The post's chatty ingredient list and its step photos are left out, and servings, prep, cook and total time come from the card.
  - Text pasted from a recipe card or a recipe app: section names on a line of their own ("Ingredients", "Instructions"), the site's bullets and tick boxes (•, ▢), one step per line, and "Servings: 4" or "Prep time: 10 mins" lines. The site's "1x 2x 3x" buttons and nutrition panel are skipped.
  - AI-written recipes: `**For the marinade:**` inside the ingredient list starts a group.
  - Ingredients in a table, ingredients and method inside callouts, `### Step 1` headings, and photos between steps.
  - HTML codes left in by recipe importers (`Salt &amp; pepper`) are decoded.
  - American amounts: "1 ½ teaspoons", "1 (14.5 ounce) can diced tomatoes", and "1⁄2 cup" written with a fraction slash.
  - Two amounts split by a slash: "200g/7oz plain flour", "200g / 7oz butter", "300ml/10fl oz milk" and "1 tbsp/15ml oil". These used to lose their unit, so the ingredient was named "g/7oz plain flour", didn't light up in the steps and scaled as a bare number. The ingredient list shows the amount as written, and changing the servings scales the first amount and leaves the second out.
  - Section names and timer words in German, French, Spanish, Italian and Dutch, EL, TL and Prise, and "de" after a unit ("250 g de farine").
  - A recipe with no `# Title` line keeps its description, and a `description` in the frontmatter is used when there is one. A first line that only repeats the title is left out, and a blog's long story is cut to its opening paragraphs.
  - A method written as one long paragraph gets a warning that points to Tidy.
- **A Web Clipper template for recipes.** Import `templates/culinarian-recipe.json` into Obsidian Web Clipper and a recipe page arrives already in Culinarian's format, built from the recipe data the site publishes: servings and times in the frontmatter, ingredients as bullets, the method as numbered steps, and the site's step sections as groups. The README says how to import it.
- **Times such as `PT1H30M` read properly.** Prep, cook and total times written the way recipe websites publish them show as "1 hr 30 min" in the header and on the Start cooking button.
- **Tidy agrees with cooking mode.** Tidy now reads headings, lists and dividers with the parser's own rules, so the two can't drift apart. It no longer offers to tidy a note because of a `---` divider, keeps sub-headings under Notes, keeps the lines above the ingredients as they were written, leaves a website's "1x 2x 3x" out of the ingredient list, and doesn't split a step after "approx.".
- **Finished timers clear themselves.** A finished timer stays at the top as an alert, chimes again at 30 seconds and a minute, and has +1 and +5 buttons for when it needs longer. Left alone, it clears itself after 5 minutes, and its notice goes with it; "Finished timers clear after" in the settings changes that, or keeps them until dismissed. The notice used to stay on screen until tapped away.
- **A softer chime.** The two-tone beep is now a rising three-note bell that rings out.
- **Timer buttons answer every tap.** The timer bar was rebuilt twice a second, so a tap that landed during a rebuild did nothing. Only the clock and the progress bar change now.
- **Loads on older iPads.** The plugin used a kind of regular expression that Safari before iOS 16.4 can't read, so it didn't load there at all.
- **No second tab after a restart.** Opening a recipe whose tab was left open from before Obsidian restarted opened another tab for it.
- **Enter on a focused button does that button's job.** Enter on Back used to go forward a step.
- **`{oil}` finds the olive oil.** A reference that matched no ingredient name exactly could land on a name with the word inside another word: "boiling water" contains "oil".
- **Settings apply straight away.** Turning off the timer sound silences a timer that's already running. "Keep screen awake" changes cooking views that are already open. Changing the heading names, the recipe folder or ingredient detection reads open recipes again and updates the header buttons, and the inline button setting redraws notes in reading view. Tapping the servings or batch number to reset it is now remembered after a restart, as + and − already were.
- **The ribbon icon setting has gone.** It only took effect after a reload, and Obsidian's own ribbon settings hide the icon on desktop and mobile.
- **Timers survive a locked phone and a closed app.** Running timers are kept on the device, so when a phone closes Obsidian in the background, or you quit it, the timer bar is back when you open it again. A timer that ran out in the meantime shows its notice then, saying when it finished, and the timer bar shows the time, such as "Done at 14:32". Timers that finished over an hour ago, and paused ones left for over 12 hours, are dropped. A locked phone still can't chime; "Keep screen awake" stops it locking while a recipe is open. Keeping timers needs Obsidian 1.8.7 or later.
- **Renaming a note keeps its timers.** Renaming or moving a recipe mid-cook, or the folder it's in, made its timers vanish from the cooking view.
- **Amounts come first in the steps.** An ingredient in a step now shows its amount before the name, the way a recipe writes it: "[50g] plain flour".
- **Smaller fixes.** Images under Notes no longer show as text such as "!photo.jpg|400". The "Start cooking" button no longer shows "[object Object]" when servings or time is a list in the frontmatter. Keep-awake follows the window the recipe is open in, popout windows included. The command "Open Culinarian for current note" is now "Open current note in cooking mode", as Obsidian's plugin review asks.
- **A form for recipes that don't read properly.** On GitHub, New issue now offers "A recipe doesn't read properly", which asks for the recipe note, what cooking mode showed, what it should have shown, the Obsidian version and the kind of device.
- **For developers.** `npm test` runs the test set and `npm run lint` runs Obsidian's review rules. Both run on every pull request, with the build. CONTRIBUTING.md now covers setting up, where things are in the source, and the rules the plugin keeps. `builtin-modules` is no longer needed.

## 1.4.0 (2026-10-10)

Reads more of the way recipes are really written, and scales and checks them better.

- **More ingredient lines read properly.**
  - "Pinch of salt", "Large handful coriander" and "Squeeze of lemon juice" read as one pinch, handful or squeeze of the ingredient, so they scale and light up in steps. Before, the whole line was the name.
  - "Juice of 1 lemon", "Zest of ½ lime" and "Zest and juice of 2 limes" read as the fruit with a note ("1 lemon, juiced"), so they scale, and a step that says "lemon juice" or "lime zest" lights up the right one.
  - A size in front of the unit works: "1 large head broccoli", "1 small tin tuna", "4 heaped tbsp peanut butter".
  - "4 × 85g packets" multiplies like "4 x 85g". "Optional:" at the start of a line marks it optional. "1 butternut squash or 2 sweet potatoes" keeps the swap as a note. "Block", "pouch" and "batch" are understood.
  - Each step of stripping a descriptor counts, so "sweet potato" in a step lights up "large sweet potatoes" as one phrase. "Fine", "coarse", "flaky" and "cooking" are descriptors now, so "fine salt" answers to "salt".
- **Timers read words and fractions.** "Stir for a minute", "ten minutes", "half an hour" and "1½ hours" all get tap timers. A time that says when to do something ("Ten minutes before it's done: start the couscous") or how fast something happens ("burnt within a minute") gets none, and neither does "a second batch".
- **Duplicate ingredients are used in order.** When a recipe lists the same thing twice (oil for the beef, oil for the broccoli), a step that names it goes to the one an earlier step hasn't used up.
- **Recipes without servings still scale.** The header shows a batch control in place of servings: ½, 1, 1½, 2, 3 or 4 batches.
- **Amounts round the way you'd measure them.** Grams and millilitres show whole numbers from 10 up (67 g where it used to say 66.7 g) and one decimal below; kilos and litres keep two. Spoons and cups always land on a fraction a measuring spoon has, so ¾ tsp scaled down shows ⅝ tsp where it used to show 0.56 tsp, and fifths no longer appear. Counts use the nearest fraction. Multi-word units pluralise properly ("2 small bunches").
- **The recipe check lists unnamed ingredients.** "Check the recipes in my folder" now flags recipes that read cleanly but have ingredients no step names, so cooking mode can't show their amounts at the right moment. "To taste", "to serve" and optional lines are left out.

## 1.3.2 (2026-10-10)

Fixes to what cooking mode shows. Nothing changes in how recipes are written.

- **Bold across a timer or an ingredient renders as bold.** "Bake for **25-30 minutes**" showed its asterisks, because the timer split the bold in two and each half was drawn on its own. Bold, italic and highlight are now paired over the whole step. A step with bold phrases either side of a timer (the Pecan Pie bake) also pairs them the right way round.
- **"2 minutes less than the packet" has no timer.** A time followed by "less", "fewer", "shorter", "short of", "shy of" or "under the packet" adjusts another time, so it no longer gets a tap timer.
- **The right ingredient lights up when two share a word.** With salt for the chicken and salt for the dip, a dip step lit up the chicken's salt, because the first one listed always won. A step now prefers the ingredient under its own heading (`### Avocado tzatziki` in both lists), then the one whose full name is the word. `{paprika}` now means paprika when smoked paprika is also listed; before, the longer name won.
- **Units follow the number.** Half of "2 tins" showed as "½ tins". A part of an ingredient now gets the singular or plural that matches the amount shown, at any servings.
- **Tasks plugin dates are ignored.** Ticking an ingredient with the Tasks plugin adds a done date ("✅ 2026-08-23") to the line, which became part of the ingredient's name, so steps stopped matching it. Done, created, due, scheduled and start dates are now dropped when the recipe is read. The tick and the date stay in the note.

## 1.3.1 (2026-10-10)

Fixes to what cooking mode shows. Ingredient names, highlighting and timers work as before.

- **Metric amounts show as decimals.** Grams, kilos, millilitres and litres used to be shown with fraction glyphs, so 1.4 litres came out as "1⅜ litres" and 2.1 litres as "2⅛ litres". They now read 1.4 and 2.1. Spoons, cups and counts keep their fractions.
- **The nearest fraction wins.** Fractions were matched to the first glyph within range rather than the closest, so 0.4 showed as ⅜ and 0.625 as ⅗. That second one was common: ½ tsp scaled up by a quarter showed "⅗ tsp" where it should be "⅝ tsp".
- **`{oil|a little}` shows "a little".** A part starting with "a" or "an" followed by words was read as the number 1, so the step showed a bare "1". It now shows the words. Parts with a unit ("a pinch", "a splash") still show as an amount.
- **Dividers are skipped.** A `---` line between the method and the notes was read as one more step, so the last step of the recipe was "---". Divider lines (`---`, `***`, `___`) are now ignored wherever they appear.

## 1.3.0 — 2026-09-16

Read messier recipes, and offer to fix the ones that still don't work.

**Reads more recipes as they are, changing nothing on disk:**

- Bold, ALL-CAPS and colon-ended section labels (`**Ingredients**`, `INGREDIENTS`, `You will need:`) are now understood as headings, which covers most recipes pasted from a food blog.
- Wider default heading lists — `Ingredient list`, `You will need`, `Assembly`, `To cook`, `Storage`, `Leftovers` and more. If you never edited these in settings, you get the new lists automatically; if you did, yours are left alone.
- Ingredients written one per line without bullets are read as a list.
- `Step 1.` / `Step 1:` / `1 -` prefixes are stripped, so the numbering doesn't come out doubled.
- A sub-heading now beats a section name at depth: `### Prep` inside `## Method` is a group called Prep, not a second Method section. **This fixes grouped recipes losing everything after the first sub-heading.**

**New command — "Tidy this recipe":** rewrites a scruffy recipe into proper headings, a bulleted ingredient list and numbered steps. It always shows a preview of exactly what it will do first, flags anything risky, and never runs on its own.

**New command — "Check the recipes in my folder":** a read-only report of what parses and what doesn't, with a Tidy button per recipe. Never bulk-writes.

Tidy is deliberately cautious. It does nothing to a recipe that already has proper `## Ingredients` and `## Method` headings, and it backs out entirely rather than relocating sections of your own — a "## Swaps" table or a "## Portion logic" note stays exactly where you put it.

## 1.2.0 — 2026-09-16

Pre-submission pass, ahead of the Obsidian community directory.

- **Nothing is written to your vault on install.** The recipe folder and its starter recipe used to be created automatically on first load. They're now created only when you ask: the new command **Create the recipe folder with a starter recipe**, the **Create** button in settings, or **New recipe**, which creates the folder if it's missing. Existing vaults are unaffected — the folder is already there.
- Progress bar width moved from an inline style to the `--ckm-progress` custom property, so all styling lives in `styles.css`.
- `fundingUrl` set.

## 1.1.0 — 2026-09-16

- **Rating on the finish screen.** Five stars on "All done"; tapping one writes `rating` to the recipe's frontmatter, and `lastCooked` alongside it. Tapping the star that's already set clears the rating. New setting **Ask for a rating when you finish** (on by default) turns it off.
- Frontmatter is written through `fileManager.processFrontMatter`, so the note body is untouched and it's safe if the note is open in another pane.

## 1.0.0

First public release, renamed from the private "Cooking Mode" build.

- Recipe folder: created on first load with a starter recipe; location is a setting; "New recipe" command.
- Chef's hat action in the note header, on recipe notes by default.
- Optional mobile behaviour: notes in the recipe folder open straight into the cooking view.
- Inline "Start cooking" button from a ```culinarian code block or `culinarian: true` in frontmatter.
- Picker lists the recipe folder first.
- Ribbon icon can be switched off.
- Everything from the private build: overview, step cards, per-step amounts, {name|amount} references, tap timers with pause and +1 minute, servings scaling, keep-awake, groups, text size, file menu entry.
