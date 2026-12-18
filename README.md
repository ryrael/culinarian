# Culinarian

Turn any recipe note into a step-by-step cooking view: one step at a time, the ingredients for that step with their amounts, tap timers, servings scaling, and a screen that stays awake while your hands are covered in flour.

It's one of my favourite uses of Obsidian: it works really well, and as someone with ADHD it has nearly revolutionised my cooking.

Culinarian reads ordinary markdown. There is no special format to learn and nothing to convert. If your recipe has an Ingredients heading with a bullet list and a Method heading with a numbered list, it already works.

![Culinarian turns a recipe note into a step-by-step cooking view, with amounts and timers in each step, and reads recipes written in many formats.](docs/showcase.png)

<!-- Screenshots: add three phone-width images here (overview, a step, the timers row). -->

## A note on how it's made

Culinarian was created with AI assistance. If something breaks, please [open an issue](https://github.com/ryrael/culinarian/issues).

## What it does

- **Overview.** Title, servings and times from the frontmatter, a description, tickable ingredients, the full method and your notes, all on one screen.
- **Step by step.** Each step on its own card in large text. Tap the card, swipe, or use the arrow keys to move on. A progress bar shows where you are.
- **Ingredients in the step.** Ingredient names in a step are highlighted, with the amount beside them. Write `{butter}` to force a match, `{butter|half}` for a partial amount, or `{butter|for greasing}` to say what it is for; the rest of the time the plugin works it out.
- **Tap timers.** Any time in a step ("3 minutes", "1 hour 20 minutes", "8 to 10 mins") becomes a button. Timers keep running while you move between steps and can be paused or extended. A finished timer chimes three times over a minute, offers +1 and +5 buttons, and clears itself after five minutes.
- **Servings scaling.** Plus and minus buttons scale every parsed quantity, including per-step amounts, and switch units between singular and plural.
- **Keep awake.** Uses the Screen Wake Lock API where the platform supports it, with a toggle in the header.
- **Groups.** Sub-headings under Ingredients or Method ("### For the sauce") become groups in the view.
- **Text size** in four steps, from the header or the settings.

## Getting a recipe open

Pick whichever suits the moment:

- The chef's hat in the header of any recipe note (on by default for recipe notes; can be set to every note or off).
- The chef's hat in the left ribbon. On a recipe note it opens that recipe; anywhere else it opens a picker. To hide it, right-click the ribbon on desktop, or use the ribbon settings under Appearance.
- Right-click or long-press a note and choose **Open in Culinarian**.
- The commands **Open current note in cooking mode** and **Choose a recipe to cook**.
- A `Start cooking` button inside the note, from a ```culinarian code block or `culinarian: true` in the frontmatter.
- On mobile, a setting to open notes in your recipe folder straight into the cooking view. The note itself is one tap away.

## The recipe format

```markdown
---
servings: 4
prep: 10 min
cook: 25 min
---

# Lemon and herb chicken

A sentence or two about the dish goes here.

## Ingredients

- 4 chicken thighs, skin on
- 2 tbsp olive oil
- 1 lemon, zested and juiced
- Small bunch parsley, chopped
- Salt and pepper

### For the salad

- 1 cucumber, diced
- 200g cherry tomatoes, halved

## Method

1. Rub the chicken with the oil, lemon zest, salt and pepper.
2. Roast at 200°C for 25 minutes until the skin is crisp.
3. Toss the cucumber and tomatoes with {olive oil|half} and the lemon juice.
4. Rest the chicken for 5 minutes, scatter the parsley over and serve.

## Notes

- Keeps 3 days in the fridge.
```

What the parser looks for:

- **Frontmatter.** `servings` (or `serves`, `yield`, `makes`) is what the scaling buttons use. `prep`, `cook` and `total` show in the header; a bare number is read as minutes, and a time written the way recipe websites publish it, such as `PT1H30M`, shows as 1 hr 30 min. `source` shows as a link.
- **Title.** The first `#` heading, or the note name, or `title:` in the frontmatter.
- **Description.** Any paragraph between the title and the first recognised heading.
- **Ingredients.** One per bullet. A leading quantity and unit are parsed ("2 tbsp", "500g", "1½ cups", "2-3 cloves", "a tin of", "x2"). Text in brackets or after a comma becomes a note. "(optional)" is picked up.
- **Method.** A numbered list. Indented lines are folded into the step above. Paragraphs work too.
- **Notes.** Bullets or paragraphs under a Notes, Tips or Variations heading.
- **Headings** are configurable, so "What you need" and "Instructions" work as well as the defaults, in any language you set.

If a note has no recognised headings, bullets are read as ingredients and numbered items as steps, with a warning on the overview.

## Clipping recipes from the web

Most recipe websites publish the recipe as data behind the page, for search engines to read. The [Obsidian Web Clipper](https://obsidian.md/clipper) can read it too, and the template in [`templates/culinarian-recipe.json`](templates/culinarian-recipe.json) writes it straight into the format above: servings, times and the page address in the frontmatter, then the title, a description, the ingredients as bullets, the method as a numbered list, and an empty Notes heading for your own notes. The blog post around the recipe is left behind.

To set it up:

1. Download [`culinarian-recipe.json`](templates/culinarian-recipe.json).
2. Open the Web Clipper and click the **Settings** cog, then go to any template in the list.
3. Click **Import** in the top right and choose the file, or drag the file onto the template area.
4. Check **Note location** in the new Culinarian recipe template. It saves to `Recipes`, the plugin's default folder. If your recipes live somewhere else, change it to match.

The template is picked by itself on any page that has recipe data. Web Clipper uses the first template in your list that matches, so if another of yours also matches recipe pages, drag Culinarian recipe above it. A page with no recipe data gives a mostly empty note: clip that one with your usual template and use **Tidy this recipe** afterwards.

Steps that the site splits into sections ("For the sauce") become groups. Every clipped recipe gets `culinarian: true`, for the Start cooking button, and a `recipe` tag, so the chef's hat still shows if you move the note out of the recipe folder.

## Messy recipes

Most recipes work without being reformatted. Culinarian also understands the shapes recipes arrive in when they're pasted from somewhere else:

- Section labels in **bold**, ALL CAPS, or ending in a colon — `**Ingredients**`, `INGREDIENTS`, `You will need:`
- Ingredients written one per line with no bullets
- `Step 1.`, `Step 1:` and `1 -` prefixes on instructions
- A method written as paragraphs instead of a list
- Section names on a line of their own ("Ingredients", "Instructions"), as typed into a note or copied from a website
- A food blog clipped with Obsidian Web Clipper: the recipe card is read, and the post's own ingredient list and step photos are left out
- Bullets and tick boxes copied from a web page (•, ▢), one step per line, and HTML codes such as `&amp;` left in by recipe importers
- Group labels such as "For the sauce:" inside the ingredient list, as AI chat assistants write them
- Ingredients in a table, ingredients and method inside callouts, and `### Step 1` headings with photos between the steps
- "Serves 4", "Prep time: 10 mins" and "Source:" written as lines in the note, when the frontmatter doesn't have them
- American amounts: "1 ½ teaspoons", "1 (14.5 ounce) can diced tomatoes"
- Metric and imperial amounts split by a slash: "200g/7oz plain flour", "300ml/10fl oz milk", "1 tbsp/15ml oil". The list shows them as written, and scaling changes the first amount
- Section names and timer words in German, French, Spanish, Italian and Dutch, and EL and TL

`test/fixtures` holds an example of each of these, and `npm test` checks every one still reads correctly.

If a recipe still doesn't read properly, two commands help:

**Tidy this recipe** rewrites the open note into proper headings, a bulleted ingredient list and numbered steps. It shows you a full preview of the result first, lists exactly what it would change, and flags anything worth a second look. Nothing is written until you press *Tidy it*, and Ctrl/Cmd+Z undoes it.

**Check the recipes in my folder** is a read-only report: which recipes read cleanly, which don't, and why. Each problem row has its own Tidy button. It never rewrites in bulk.

Tidy is deliberately conservative. It leaves alone any recipe that already has proper `## Ingredients` and `## Method` headings, and if it can't account for part of a note — a table, a section of your own — it backs out rather than moving your writing around.

If neither of those sorts it out, please tell me with the [recipe reading form](https://github.com/ryrael/culinarian/issues/new?template=recipe-reading.yml). Paste the note with anything personal taken out, and say what cooking mode showed and what it should have shown.

## Recipe folder

Culinarian doesn't create anything in your vault on install. When you want the folder, use the **Create the recipe folder with a starter recipe** command or the button in settings — you get a `Recipes` folder with a starter note that doubles as the format guide. Change the folder in settings, or point it at one you already have. Notes in this folder get the header button, come first in the picker, and are the ones the mobile auto-open applies to. The **New recipe** command creates a skeleton note there.

## Settings

| Setting | Default | What it does |
|---|---|---|
| Recipe folder | `Recipes` | Where recipes live. Created when you ask for it, with the command or the button beside this setting. |
| Ingredients / Method / Notes headings | see above | Comma-separated heading names the parser recognises. |
| Detect ingredients automatically | on | Highlight ingredient names in steps without braces. |
| Button in the note header | recipe notes | Chef's hat next to the other view actions. |
| Open recipes straight into Culinarian on mobile | off | Notes in the recipe folder open in the cooking view on phones and tablets. |
| Inline button | on | Render the `Start cooking` button from a code block or frontmatter flag. |
| Show in file menu | on | Right-click and long-press entry. |
| Open in a new tab | on | Off replaces the current note with the view. |
| Keep screen awake | on | Screen Wake Lock while the view is active. |
| Timer sound | on | Chime when a timer finishes; a notice always shows. |
| Finished timers clear after | 5 minutes | How long a finished timer stays up. Never keeps it until you dismiss it. |
| Tap the step card to continue | on | Tapping the step moves to the next one. |
| Start on the steps | off | Skip the overview. |
| Text size | medium | Four sizes. |

## Installation

From the community plugin list: search for Culinarian, install, enable.

Manually: download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/ryrael/culinarian/releases) into `<your vault>/.obsidian/plugins/culinarian/`, then enable it in Settings, Community plugins.

Works on desktop and mobile. Keep-awake needs a platform that offers the Screen Wake Lock API; everything else works everywhere.

## Example recipes

The [`examples`](examples) folder has a handful of recipes written for the plugin, from a one-minute starter to a batch bake with groups, partial amounts and timers. Copy them into your vault to see what the view does with each feature.

## Support the project

Culinarian is free and will stay free. If it has earned its place in your kitchen:

- [Ko-fi](https://ko-fi.com/RYAN0732)
- Star or watch the [repository](https://github.com/ryrael/culinarian); issues and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) says how to build and test it.

## Privacy

Culinarian works only with the notes in your vault. It changes a note only when you ask it to: the star rating when you finish a recipe, or Tidy. Settings go in its own settings file, and running timers are kept in this device's storage so they come back if the app closes. No network access, no analytics.

## Licence

MIT. See [LICENSE](LICENSE).
