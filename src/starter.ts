/** The recipe dropped into a freshly created recipe folder, so the format is visible. */

export const STARTER_RECIPE_NAME = "Welcome to Culinarian";

export const STARTER_RECIPE = `---
servings: 2
prep: 5 min
cook: 10 min
culinarian: true
---

# Welcome to Culinarian

This note is a working recipe and a guide to the format. Open it in Culinarian with the chef's hat at the top of the note, the ribbon icon, the right-click menu, or the button below. Delete it whenever you like.

## Ingredients

- 2 eggs
- 1 tbsp butter
- 2 slices bread
- Pinch of salt
- Chives, chopped (optional)

## Method

1. Melt the {butter} in a small pan over a low heat.
2. Beat the {eggs} with the {salt} and pour them in. Stir slowly for 3 minutes until just set.
3. Toast the {bread} while the eggs finish, about 2 minutes.
4. Eggs on toast, chives over the top if you have them.

## Notes

- Frontmatter: \`servings\`, \`prep\`, \`cook\` and \`total\` show in the header. \`servings\` is what the plus and minus buttons scale.
- Ingredients: one per bullet. A quantity and unit at the start are parsed, so "2 tbsp olive oil" scales; "a handful of spinach" does not, and is shown as written.
- Steps: a numbered list. A time such as "3 minutes" or "1 hour 20 minutes" becomes a tap timer. Ingredient names are highlighted automatically; write {name} to force one, or {name|half} for a partial amount.
- Sub-headings under Ingredients or Method become groups, for example "### For the sauce".
- Notes: anything under a Notes, Tips or Variations heading shows on the overview.
- The \`culinarian: true\` line in the frontmatter puts a Start cooking button at the top of reading view. A \`\`\`culinarian code block does the same wherever you put it.
`;
