// Reads every recipe in test/fixtures with Culinarian's own parser and checks it against
// test/expected.json. The example recipes in examples/ must read with no warnings and give
// Tidy nothing to do. Run with `npm test`.
//
// Each fixture is a recipe in a shape people really have in their vaults: clipped from a
// blog, pasted from a recipe card, written by an AI chat, typed into a note. When someone
// reports a recipe that doesn't read, add it here (in your own words), say what cooking mode
// should show, and fix the parser until it passes.
import { build } from "esbuild";
import { readFileSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(tmpdir(), `culinarian-test-${process.pid}.cjs`);
await build({
  stdin: { contents: 'export * from "./src/parser"; export { tidyRecipe } from "./src/tidy"; export { formatQuantity } from "./src/scale";', resolveDir: root, loader: "ts" },
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: out,
  logLevel: "warning",
});
const { parseRecipe, tidyRecipe, formatQuantity, normalise, timeString } = createRequire(import.meta.url)(out);
rmSync(out);

const expected = JSON.parse(readFileSync(path.join(root, "test", "expected.json"), "utf8"));
const same = (a, b) => normalise(a) === normalise(b);
// Things that only appear when a line was read wrongly: checkbox glyphs, markdown, links, entities, table pipes.
const JUNK = [/▢|☐|•/, /!\[|\]\(|\[\[/, /https?:\/\//, /&(?:amp|nbsp|#\d+|frac12);/, /\|/];

let failures = 0;
let checked = 0;
function check(file, label, ok, detail = "") {
  checked++;
  if (ok) return;
  failures++;
  console.log(`  FAIL ${file}: ${label}${detail ? `\n       ${detail}` : ""}`);
}

for (const [file, exp] of Object.entries(expected)) {
  const md = readFileSync(path.join(root, "test", "fixtures", file), "utf8");
  const r = parseRecipe(md, { fallbackTitle: exp.fallbackTitle ?? path.basename(file, ".txt") });
  const names = r.ingredients.map((i) => i.name);
  const find = (name) => r.ingredients.find((i) => same(i.name, name));
  const show = (v) => JSON.stringify(v);

  if ("title" in exp) check(file, "title", r.title === exp.title, `got ${show(r.title)}`);
  if ("ingredients" in exp) check(file, `${exp.ingredients} ingredients`, r.ingredients.length === exp.ingredients, `got ${r.ingredients.length}: ${show(names)}`);
  if ("steps" in exp) check(file, `${exp.steps} steps`, r.steps.length === exp.steps, `got ${r.steps.length}: ${show(r.steps.map((s) => s.text.slice(0, 50)))}`);
  for (const key of ["servings", "prep", "cook", "total", "source", "description"]) {
    if (key in exp) check(file, key, r[key] === exp[key], `got ${show(r[key])}`);
  }
  if (exp.groups) {
    const groups = r.ingredientGroups.map((g) => g.name).filter(Boolean);
    check(file, "ingredient groups", show(groups) === show(exp.groups), `got ${show(groups)}`);
  }
  if (exp.stepGroups) {
    const groups = [...new Set(r.steps.map((s) => s.group))];
    check(file, "step groups", show(groups) === show(exp.stepGroups), `got ${show(groups)}`);
  }
  for (const name of exp.has ?? []) check(file, `has "${name}"`, !!find(name), `ingredients are ${show(names)}`);
  for (const [name, want] of Object.entries(exp.quantities ?? {})) {
    const ing = find(name);
    const got = ing ? formatQuantity(ing.quantity) : "(no such ingredient)";
    check(file, `amount of ${name}`, got === want, `want ${show(want)}, got ${show(got)}`);
  }
  // The amount in the ingredient list before any scaling, exactly as the recipe wrote it.
  for (const [name, want] of Object.entries(exp.asWritten ?? {})) {
    const got = find(name)?.quantityText ?? "(no such ingredient)";
    check(file, `${name} reads as written`, got === want, `want ${show(want)}, got ${show(got)}`);
  }
  // Servings changed to the key: each amount scaled the way cooking mode shows it.
  for (const [serves, wants] of Object.entries(exp.scaled ?? {})) {
    const factor = Number(serves) / (r.servings ?? 1);
    for (const [name, want] of Object.entries(wants)) {
      const ing = find(name);
      const got = ing ? formatQuantity(ing.quantity, factor) : "(no such ingredient)";
      check(file, `${name} for ${serves}`, got === want, `want ${show(want)}, got ${show(got)}`);
    }
  }
  for (const [i, want] of Object.entries(exp.chips ?? {})) {
    const step = r.steps[Number(i)];
    const lit = step ? step.uses.map((u) => u.ingredient.name) : [];
    const missing = want.filter((w) => !lit.some((l) => same(l, w)));
    check(file, `step ${Number(i) + 1} lights up ${show(want)}`, missing.length === 0, `missing ${show(missing)}; lit ${show(lit)}`);
  }
  // The "In this step" list under a step, each line the way cooking mode writes it: the amount,
  // the name, then a note. A part of a measured ingredient adds "(of 200ml)".
  for (const [i, want] of Object.entries(exp.inStep ?? {})) {
    const got = (r.steps[Number(i)]?.uses ?? []).map((u) => {
      const full = u.ingredient.quantityText;
      const part = u.amount ? formatQuantity(u.amount) : u.amountText;
      const amount = u.note ? "" : part ?? full;
      const note = u.note || (part ? (full && full !== part ? `(of ${full})` : "") : u.ingredient.note);
      return [amount, u.ingredient.name].filter(Boolean).join(" ") + (note ? (note.startsWith("(") ? " " : ", ") + note : "");
    });
    check(file, `step ${Number(i) + 1} lists ${show(want)}`, show(got) === show(want), `got ${show(got)}`);
  }
  for (const [i, want] of Object.entries(exp.stepIncludes ?? {})) {
    const text = r.steps[Number(i)]?.text ?? "";
    for (const w of want) check(file, `step ${Number(i) + 1} says "${w}"`, text.includes(w), `step is ${show(text)}`);
  }
  if ("timers" in exp) {
    const timers = r.steps.flatMap((s) => s.segments.filter((g) => g.kind === "timer").map((g) => g.text));
    check(file, `${exp.timers} timers`, timers.length === exp.timers, `got ${show(timers)}`);
  }
  for (const n of exp.notesInclude ?? []) check(file, `notes include "${n}"`, r.notes.includes(n), `notes are ${show(r.notes)}`);
  for (const n of exp.notesExclude ?? []) check(file, `notes leave out "${n}"`, !r.notes.some((x) => x.includes(n)), `notes are ${show(r.notes)}`);
  if ("warnings" in exp) check(file, `${exp.warnings} warnings`, r.warnings.length === exp.warnings, `got ${show(r.warnings)}`);
  for (const w of exp.warningsInclude ?? []) check(file, `a warning mentions "${w}"`, r.warnings.some((x) => x.includes(w)), `got ${show(r.warnings)}`);
  if ("tidySteps" in exp) {
    const t = tidyRecipe(md);
    const after = parseRecipe(t.markdown).steps.length;
    check(file, `${exp.tidySteps} steps after Tidy`, after === exp.tidySteps, `got ${after}: ${show(parseRecipe(t.markdown).steps.map((s) => s.text.slice(0, 50)))}`);
  }
  // Tidy must never make a recipe read worse: same ingredients, groups and servings after it.
  const tidied = tidyRecipe(md);
  if (tidied.changed) {
    const r2 = parseRecipe(tidied.markdown, { fallbackTitle: exp.fallbackTitle ?? path.basename(file, ".txt") });
    const groupsOf = (x) => show(x.ingredientGroups.map((g) => [g.name, g.items.length]));
    check(file, "Tidy keeps the ingredients", show(r2.ingredients.map((i) => i.name)) === show(names), `after Tidy: ${show(r2.ingredients.map((i) => i.name))}`);
    check(file, "Tidy keeps the groups", groupsOf(r2) === groupsOf(r), `after Tidy: ${groupsOf(r2)}`);
    if (!("tidySteps" in exp)) check(file, "Tidy keeps the steps", r2.steps.length === r.steps.length, `after Tidy: ${show(r2.steps.map((s) => s.text.slice(0, 50)))}`);
    for (const key of ["title", "servings", "prep", "cook", "total", "source"]) check(file, `Tidy keeps ${key}`, r2[key] === r[key], `${show(r[key])} became ${show(r2[key])}`);
  }
  // Every fixture: nothing that only shows up when a line was misread.
  for (const ing of r.ingredients) {
    const bad = JUNK.find((re) => re.test(ing.name));
    check(file, `ingredient name is clean`, !bad, `${show(ing.name)} (from ${show(ing.raw)})`);
  }
  for (const s of r.steps) {
    // "{butter|half}" is the plugin's own way to name an ingredient, so its | is not a table's.
    const plain = s.text.replace(/\{[^{}]*\}/g, "");
    const bad = JUNK.find((re) => re.test(plain)) || !stripMarks(s.text);
    check(file, `step text is clean`, !bad, show(s.text));
  }
}

function stripMarks(s) {
  return s.replace(/[*_`~=\s]/g, "");
}

// Times in the frontmatter: a bare number is minutes, and a schema.org time (what recipe sites
// publish and the Web Clipper template copies) is written out. Anything else is shown as it was.
const TIMES = {
  "15": "15 min", "10 mins": "10 mins", "1 hour": "1 hour",
  PT15M: "15 min", PT1H: "1 hr", PT1H30M: "1 hr 30 min", PT90M: "1 hr 30 min", P0DT0H45M: "45 min",
  "PT1.5H": "1 hr 30 min", P1DT2H: "1 day 2 hr", P2D: "2 days", PT30S: "1 min", PT0M: "", pt20m: "20 min", PT: "PT",
};
for (const [input, want] of Object.entries(TIMES)) {
  const got = timeString(input);
  check("times", `"${input}" reads as ${JSON.stringify(want)}`, got === want, `got ${JSON.stringify(got)}`);
}

// The bundled examples are written the way Culinarian likes: no warnings, nothing to tidy.
const examples = path.join(root, "examples");
for (const file of readdirSync(examples).filter((f) => f.endsWith(".md"))) {
  const md = readFileSync(path.join(examples, file), "utf8");
  const r = parseRecipe(md, { fallbackTitle: path.basename(file, ".md") });
  if (!r.steps.length) continue; // a guide note rather than a recipe
  check(file, "no warnings", r.warnings.length === 0, JSON.stringify(r.warnings));
  check(file, "nothing to tidy", !tidyRecipe(md).changed);
}

console.log(failures ? `\n${failures} of ${checked} checks failed.` : `All ${checked} checks passed.`);
process.exit(failures ? 1 : 0);
