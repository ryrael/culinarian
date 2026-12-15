/**
 * "Tidy this recipe" -- turn a messy recipe note into the shape Culinarian
 * reads best, without ever doing it behind the user's back.
 *
 * Added 1.3.0. The parser (see parser.ts) is deliberately tolerant, so most
 * scruffy recipes already work; this is for the ones that don't, and for people
 * who'd rather the note itself were tidy.
 *
 * Two rules this module exists to enforce:
 *
 *   1. It is a PURE FUNCTION. `tidyRecipe(markdown) -> {markdown, changes}`.
 *      No vault access, no file writes, no Obsidian imports. That makes it
 *      testable, and it means the caller -- never this module -- decides
 *      whether anything is saved.
 *
 *   2. It is CONSERVATIVE. Everything it can't confidently classify is kept
 *      verbatim. A tidy that loses a line is worse than no tidy at all, so the
 *      guiding question for each heuristic is "what happens when I'm wrong?"
 *      and the answer has to be "the text is still there".
 *
 * The sentence-splitting of a single-paragraph method is the one genuinely
 * risky transformation, which is why it is reported as a separate change the
 * user can see in the preview before accepting.
 */

import {
  bareHeadingKind,
  DEFAULT_PARSE_OPTIONS,
  groupLabel,
  HEADING_RE,
  headingKind,
  LIST_RE,
  parseRecipe,
  pseudoHeadingText,
  STEP_PREFIX_RE,
  stripInline,
  THEMATIC_BREAK_RE,
  type ParseOptions,
} from "./parser";

export interface TidyChange {
  /** One line, past tense, what was done. Shown as a list in the preview. */
  label: string;
  /** True for anything the user should look at twice before accepting. */
  risky?: boolean;
}

export interface TidyResult {
  markdown: string;
  changes: TidyChange[];
  /** False when the note already looks right and nothing would be written. */
  changed: boolean;
}

/**
 * Sentence boundary: full stop/!/? then a space then a capital or a digit. Written without a
 * lookbehind (older iPads can't parse one), so the punctuation is captured and put back.
 */
const SENTENCE_SPLIT_RE = /([.!?])\s+(?=[A-Z0-9])/g;

/**
 * Words that end in a full stop without ending the sentence: "approx. 5 minutes". Units such
 * as "min." are left out on purpose: "Cook for 5 min. Then add the garlic." is two steps.
 */
const ABBREVIATION_END_RE = /\b(?:approx|appx|ca|e\.g|i\.e|vs|pkg|pkt|fl|st|dr|mr|mrs|ms)\.$/i;

function splitSentences(text: string): string[] {
  const parts = text.replace(SENTENCE_SPLIT_RE, "$1\u0000").split("\u0000");
  const out: string[] = [];
  for (const part of parts) {
    const prev = out[out.length - 1];
    if (prev !== undefined && ABBREVIATION_END_RE.test(prev)) out[out.length - 1] = `${prev} ${part}`;
    else out.push(part);
  }
  return out;
}

/**
 * Lines that look like an ingredient rather than a sentence of prose: they
 * start with a quantity, or they're short and have no sentence punctuation.
 */
function looksLikeIngredient(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (t.length > 90) return false;
  // Blockquotes, callouts, tables, HTML, images and stray headings are structure, not
  // shopping. Without this a quote in the middle of a note becomes "1 lime,
  // > A quote someone left here".
  if (/^(?:>|\||#|<|\[!|!\[)/.test(t)) return false;
  if (/^\d|^[½¼¾⅓⅔⅛]|^(?:a|an|one|two|three|four|five|half|handful|pinch|splash|drizzle)\b/i.test(t)) return true;
  return !/[.!?]\s/.test(t) && t.split(/\s+/).length <= 12;
}

function splitFrontmatter(md: string): { fm: string; body: string } {
  if (!md.startsWith("---")) return { fm: "", body: md };
  const end = md.indexOf("\n---", 3);
  if (end === -1) return { fm: "", body: md };
  const after = md.indexOf("\n", end + 1);
  return {
    fm: md.slice(0, after === -1 ? md.length : after),
    body: after === -1 ? "" : md.slice(after + 1),
  };
}

type Kind = "ingredients" | "method" | "notes";

/**
 * Section names come from the parser, so Tidy and cooking mode always agree on what a
 * section is. The parser's "other" names (Nutrition, Comments) are sections of the user's
 * own as far as Tidy is concerned, and are kept as they are.
 */
function kindOf(text: string, opts: ParseOptions): Kind | null {
  const k = headingKind(text, opts);
  return k === "other" || k === "none" ? null : k;
}

type Section = "none" | "ingredients" | "method" | "notes" | "other";

/** An ingredient or step, with the sub-heading it sat under ("" for none). */
interface Grouped {
  text: string;
  group: string;
}

interface Collected {
  title: string;
  /** Lines before the first section, as written. "" marks a blank line between paragraphs. */
  description: string[];
  ingredients: Grouped[];
  steps: Grouped[];
  /** Grouped like the other two, so "### Storage" under Notes survives a tidy. */
  notes: Grouped[];
  /** Anything we could not place. Appended verbatim so nothing is ever lost. */
  leftovers: string[];
  sawRealIngredientsHeading: boolean;
  sawRealMethodHeading: boolean;
  usedPseudoHeading: boolean;
  unbulletedIngredients: boolean;
  hadStepPrefixes: boolean;
}

function collect(body: string, opts: ParseOptions): Collected {
  const c: Collected = {
    title: "",
    description: [],
    ingredients: [],
    steps: [],
    notes: [],
    leftovers: [],
    sawRealIngredientsHeading: false,
    sawRealMethodHeading: false,
    usedPseudoHeading: false,
    unbulletedIngredients: false,
    hadStepPrefixes: false,
  };

  let section: Section = "none";
  let sectionLevel = 0;
  let group = "";
  let inFence = false;
  const looseBullets: string[] = [];
  const looseOrdered: string[] = [];
  let openStep = "";
  let openFromList = false;
  let lastMethodLine = "";
  let prevBlank = true;
  /** Unbulleted lines under Ingredients. Used only when the section has no bullets, as in the parser. */
  const plain: Grouped[] = [];
  let bulleted = 0;

  const closeStep = () => {
    if (openStep.trim()) c.steps.push({ text: openStep.trim(), group });
    openStep = "";
  };
  /** A pseudo or bare heading naming a section: treated like a real one, and reported. */
  const enterLabelled = (kind: Kind) => {
    closeStep();
    section = kind;
    sectionLevel = 2;
    group = "";
    c.usedPseudoHeading = true;
    if (kind === "ingredients") c.sawRealIngredientsHeading = true;
    if (kind === "method") c.sawRealMethodHeading = true;
  };

  for (const rawLine of body.split("\n")) {
    const line = rawLine.replace(/\t/g, "    ");
    const blank = line.trim() === "";
    const wasBlank = prevBlank;
    prevBlank = blank;

    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      c.leftovers.push(line);
      continue;
    }
    if (inFence) {
      c.leftovers.push(line);
      continue;
    }

    // A divider is layout. The rebuilt note has its own, so it goes, except in a section of
    // the user's own, which is kept exactly. (Without this, the "---" under a description was
    // taken for an unbulleted ingredient, and every such note was offered a pointless tidy.)
    if (THEMATIC_BREAK_RE.test(line)) {
      closeStep();
      if (section === "other") c.leftovers.push(line);
      prevBlank = true;
      continue;
    }

    const h = line.match(HEADING_RE);
    if (h) {
      closeStep();
      prevBlank = true;
      const level = h[1].length;
      const text = stripInline(h[2]);
      const kind = kindOf(text, opts);
      // Depth beats name, exactly as in parser.ts: a deeper heading inside a
      // section is a sub-group ("### For the sauce", "### Prep"), even when its
      // name happens to appear in one of the section heading lists.
      if (section !== "none" && section !== "other" && level > sectionLevel) {
        group = text;
        continue;
      }
      if (kind) {
        section = kind;
        sectionLevel = level;
        group = "";
        if (kind === "ingredients") c.sawRealIngredientsHeading = true;
        if (kind === "method") c.sawRealMethodHeading = true;
        continue;
      }
      if (level === 1 && !c.title) {
        c.title = text;
        continue;
      }
      section = section === "none" ? "none" : "other";
      group = "";
      c.leftovers.push(line);
      continue;
    }

    const pseudo = pseudoHeadingText(line);
    const pseudoKind = pseudo ? kindOf(stripInline(pseudo), opts) : null;
    if (pseudoKind) {
      enterLabelled(pseudoKind);
      prevBlank = true;
      continue;
    }
    // "Ingredients" or "Method" alone on a line after a blank one, as the parser reads it.
    const bare = wasBlank ? bareHeadingKind(line, opts) : null;
    if (bare && bare !== "none") {
      prevBlank = true;
      if (bare === "other") {
        closeStep();
        section = "other";
        group = "";
        c.leftovers.push(line);
      } else enterLabelled(bare);
      continue;
    }

    const li = line.match(LIST_RE);

    if (section === "ingredients") {
      if (li && li[2].trim()) {
        const label = groupLabel(li[2], true);
        if (label) group = label;
        else {
          c.ingredients.push({ text: li[2].trim(), group });
          bulleted++;
        }
      } else if (!blank && groupLabel(line, false)) {
        // "For the sauce:" names the group that follows; it becomes a ### heading.
        group = groupLabel(line, false) as string;
      } else if (!blank && looksLikeIngredient(line)) {
        plain.push({ text: line.trim(), group });
      } else if (!blank) c.leftovers.push(line);
      continue;
    }

    if (section === "method") {
      if (blank) {
        closeStep();
        continue;
      }
      if (li && li[1].length < 2) {
        closeStep();
        if (STEP_PREFIX_RE.test(li[2])) c.hadStepPrefixes = true;
        openStep = li[2].replace(STEP_PREFIX_RE, "").trim() || li[2].trim();
        openFromList = true;
      } else if (li) {
        openStep += (openStep ? "\n" : "") + li[2].trim();
      } else if (STEP_PREFIX_RE.test(line)) {
        closeStep();
        c.hadStepPrefixes = true;
        openStep = line.replace(STEP_PREFIX_RE, "").trim();
        openFromList = false;
      } else if (
        openStep &&
        !openFromList &&
        /[.!?)]["'”’*_]*$/.test(lastMethodLine) &&
        /^[*_"“‘']*\p{Lu}/u.test(line.trim())
      ) {
        // One step per line, as a recipe pasted as text has it: the parser reads each line
        // that starts a new sentence as its own step, so Tidy numbers them that way too.
        closeStep();
        openStep = line.trim();
      } else {
        if (!openStep) openFromList = false;
        openStep += (openStep ? " " : "") + line.trim();
      }
      lastMethodLine = line.trim();
      continue;
    }

    if (section === "notes") {
      if (!blank) c.notes.push({ text: li ? li[2].trim() : line.trim(), group });
      continue;
    }

    // Before any recognised section.
    if (li) {
      (/^\s*\d/.test(line) ? looseOrdered : looseBullets).push(li[2].trim());
      continue;
    }
    if (section === "other") {
      if (!blank) c.leftovers.push(line);
    } else if (blank) {
      if (c.description.length && c.description[c.description.length - 1] !== "") c.description.push("");
    } else c.description.push(line.trimEnd());
  }
  closeStep();

  // A website's "1x 2x 3x" or "US Customary Metric" sitting above a bulleted list is not an
  // ingredient; the parser ignores such lines, so Tidy keeps them aside instead of bulleting them.
  if (!bulleted && plain.length) {
    c.ingredients.push(...plain);
    c.unbulletedIngredients = true;
  } else c.leftovers.push(...plain.map((p) => p.text));

  // No headings at all: bullets are the shopping list, numbers are the steps.
  if (!c.ingredients.length && looseBullets.length) {
    c.ingredients.push(...looseBullets.map((text) => ({ text, group: "" })));
  } else c.leftovers.push(...looseBullets.map((b) => `- ${b}`));
  if (!c.steps.length && looseOrdered.length) {
    c.steps.push(...looseOrdered.map((s) => ({ text: s.replace(STEP_PREFIX_RE, "").trim() || s, group: "" })));
  } else c.leftovers.push(...looseOrdered.map((s) => `1. ${s}`));

  return c;
}

/**
 * A method that arrived as one long paragraph. Split on sentence boundaries so
 * each instruction becomes its own step. Reported as risky in the preview,
 * because prose doesn't always break where the cooking does.
 */
function splitProseSteps(steps: Grouped[]): { steps: Grouped[]; split: boolean } {
  if (steps.length !== 1) return { steps, split: false };
  const only = steps[0];
  if (only.text.length < 160) return { steps, split: false };
  const parts = splitSentences(only.text).map((s) => s.trim()).filter(Boolean);
  if (parts.length < 3) return { steps, split: false };
  return { steps: parts.map((text) => ({ text, group: only.group })), split: true };
}

function ensureFrontmatter(fm: string, changes: TidyChange[]): string {
  if (!fm) {
    changes.push({ label: "Added frontmatter with culinarian: true" });
    return "---\nculinarian: true\n---";
  }
  if (/^culinarian\s*:/m.test(fm)) return fm;
  changes.push({ label: "Added culinarian: true to the frontmatter" });
  const lines = fm.split("\n");
  // Insert before the closing --- so the rest of the block is untouched.
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim() === "---") {
      lines.splice(i, 0, "culinarian: true");
      return lines.join("\n");
    }
  }
  return fm + "\nculinarian: true";
}

export function tidyRecipe(markdown: string, options: Partial<ParseOptions> = {}): TidyResult {
  const opts: ParseOptions = { ...DEFAULT_PARSE_OPTIONS, ...options };
  const source = markdown.replace(/\r\n?/g, "\n");
  const { fm, body } = splitFrontmatter(source);
  const changes: TidyChange[] = [];

  const c = collect(body, opts);
  const prose = splitProseSteps(c.steps);

  if (!c.ingredients.length && !c.steps.length) {
    // Nothing recognisable. Refuse rather than mangle it.
    return { markdown: source, changes: [], changed: false };
  }

  // If the note already has real Ingredients and Method headings and parses to
  // both, it is structurally fine and we leave it entirely alone -- even if it
  // also has sections of the user's own ("## Portion logic", "## Buying it at
  // Aldi"). Rebuilding such a note would sweep those sections into the
  // leftovers bin at the bottom, which is a destructive answer to a problem
  // that doesn't exist. Tidy is for recipes that DON'T work.
  const structurallySound =
    c.sawRealIngredientsHeading &&
    c.sawRealMethodHeading &&
    !c.usedPseudoHeading &&
    !c.unbulletedIngredients &&
    !c.hadStepPrefixes &&
    c.ingredients.length > 0 &&
    c.steps.length > 0;
  // The one exception: a method that's a single wall of prose still reads badly
  // step by step, and splitting it is worth offering.
  if (structurallySound && !prose.split) {
    return { markdown: source, changes: [], changed: false };
  }

  c.steps = prose.steps;

  if (!c.sawRealIngredientsHeading && c.ingredients.length) {
    changes.push({ label: 'Added an "## Ingredients" heading' });
  }
  if (!c.sawRealMethodHeading && c.steps.length) {
    changes.push({ label: 'Added a "## Method" heading' });
  }
  if (c.usedPseudoHeading) changes.push({ label: "Turned bold or plain-text section labels into real headings" });
  if (c.unbulletedIngredients) changes.push({ label: "Made the ingredient lines into a bullet list" });
  if (c.hadStepPrefixes) changes.push({ label: 'Removed "Step 1." style prefixes -- the numbering is automatic' });
  if (prose.split) {
    changes.push({
      label: `Split a single block of prose into ${c.steps.length} steps -- check the breaks are in sensible places`,
      risky: true,
    });
  }

  // `culinarian: true` is a nice-to-have, never a reason. Culinarian already
  // finds recipes by their headings, so most notes don't need the flag -- and
  // offering to rewrite someone's whole folder to add one key to each file is
  // exactly the kind of "helpful" churn this plugin shouldn't do. It rides
  // along only when we're rewriting the note anyway.
  const structural = changes.length > 0;
  const nextFm = structural ? ensureFrontmatter(fm, changes) : fm;

  const out: string[] = [];
  if (nextFm) out.push(nextFm, "");
  if (c.title) out.push(`# ${c.title}`, "");
  // The description is kept line for line: a callout, a list of details ("Serves 4", "Prep: 10 min")
  // or two paragraphs read differently once they are joined into one.
  while (c.description.length && c.description[c.description.length - 1] === "") c.description.pop();
  if (c.description.length) out.push(...c.description, "");
  if (c.ingredients.length) {
    out.push("## Ingredients", "");
    let last = "";
    for (const i of c.ingredients) {
      if (i.group !== last) {
        if (last) out.push("");
        if (i.group) out.push(`### ${i.group}`, "");
        last = i.group;
      }
      out.push(`- ${i.text}`);
    }
    out.push("");
  }
  if (c.steps.length) {
    out.push("## Method", "");
    let last = "";
    let n = 0;
    for (const s of c.steps) {
      if (s.group !== last) {
        if (last) out.push("");
        if (s.group) out.push(`### ${s.group}`, "");
        last = s.group;
        n = 0; // numbering restarts inside a group, as Culinarian renders it
      }
      out.push(`${++n}. ${s.text.replace(/\n/g, "\n   ")}`);
    }
    out.push("");
  }
  if (c.notes.length) {
    out.push("## Notes", "");
    let last = "";
    for (const n of c.notes) {
      if (n.group !== last) {
        if (last) out.push("");
        if (n.group) out.push(`### ${n.group}`, "");
        last = n.group;
      }
      out.push(`- ${n.text}`);
    }
    out.push("");
  }
  const leftovers = c.leftovers.filter((l) => l.trim());

  // Leftovers mean we could not faithfully account for part of the note --
  // typically a section of the user's own ("## Swaps", "## Portion logic") with
  // a table or prose under it. On a note that already had proper Ingredients
  // and Method headings, that is a reason to back out entirely, not to shove
  // their writing into a bin at the bottom. The recipe worked; we don't get to
  // rearrange the rest of their note for them.
  if (leftovers.length && c.sawRealIngredientsHeading && c.sawRealMethodHeading && !c.usedPseudoHeading) {
    return { markdown: source, changes: [], changed: false };
  }

  if (leftovers.length) {
    // Never silently dropped. If we couldn't place it, it goes back on the end
    // with a heading that says so, and the user can move it.
    out.push("## Not sure where this goes", "");
    out.push(...leftovers);
    out.push("");
    changes.push({ label: `Moved ${leftovers.length} line(s) we couldn't classify to the end under a heading`, risky: true });
  }

  const result = out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";

  // A tidy is only offered when there is a NAMED reason for it. Rebuilding a
  // note always shifts some whitespace around, and rewriting someone's file to
  // move a blank line -- with nothing to show them in the preview -- is churn,
  // not help. Without this, every already-correct recipe in a vault sprouts a
  // "Tidy" button it doesn't need.
  if (!changes.length) return { markdown: source, changes: [], changed: false };
  if (result.trim() === source.trim()) return { markdown: source, changes: [], changed: false };
  return { markdown: result, changes, changed: true };
}

/** How well a note parses right now -- used by the folder report. */
export interface RecipeHealth {
  /** Is this a recipe at all? A shopping list shouldn't be reported as broken. */
  isRecipe: boolean;
  ok: boolean;
  ingredients: number;
  steps: number;
  warnings: string[];
  tidyable: boolean;
  /**
   * Ingredients no step names, so cooking mode never shows their amount at the moment
   * they go in. Optional ones and "to taste" or "to serve" lines are left out.
   */
  unused: string[];
}

function unusedIngredients(r: ReturnType<typeof parseRecipe>): string[] {
  const used = new Set<number>();
  for (const s of r.steps) for (const u of s.uses) used.add(u.ingredient.id);
  return r.ingredients
    .filter((i) => !used.has(i.id) && !i.optional && !/\b(to taste|to serve|for serving|for greasing)\b/i.test(i.raw))
    .map((i) => i.name || i.raw);
}

export function recipeHealth(markdown: string, options: Partial<ParseOptions> = {}): RecipeHealth {
  const r = parseRecipe(markdown, options);
  const tidy = tidyRecipe(markdown, options);
  const declared = /^culinarian\s*:\s*true\s*$/m.test(splitFrontmatter(markdown).fm);
  return {
    // Either the note says it's a recipe, or it walks like one. A note with a
    // bullet list and no steps is a shopping list, and nothing is wrong with it.
    isRecipe: declared || (r.ingredients.length >= 2 && r.steps.length >= 1),
    ok: r.warnings.length === 0 && r.ingredients.length > 0 && r.steps.length > 0,
    ingredients: r.ingredients.length,
    steps: r.steps.length,
    warnings: r.warnings,
    tidyable: tidy.changed,
    unused: unusedIngredients(r),
  };
}
