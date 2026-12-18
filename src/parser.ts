/**
 * Recipe parser. Reads a markdown note into ingredients, steps and notes.
 * Pure: no Obsidian imports, so it can be unit-tested with plain Node.
 */
import { NUM_SRC, parseNumber, UNITS, type Quantity } from "./scale";

export interface Ingredient {
  id: number;
  raw: string;
  quantity: Quantity | null;
  /** The quantity as written, e.g. "2 tbsp" or "a few". */
  quantityText: string;
  name: string;
  note: string;
  group: string;
  optional: boolean;
  aliases: string[];
}

export interface IngredientUse {
  ingredient: Ingredient;
  amount: Quantity | null;
  amountText: string | null;
  /** What this step uses it for, from "{oil|for greasing}". Shown as a note, with no amount. */
  note: string;
}

export type Segment =
  | { kind: "text"; text: string }
  | { kind: "ingredient"; text: string; use: IngredientUse }
  | { kind: "missing"; text: string; ref: string }
  | { kind: "timer"; text: string; seconds: number };

export interface Step {
  index: number;
  group: string;
  text: string;
  segments: Segment[];
  uses: IngredientUse[];
}

export interface IngredientGroup {
  name: string;
  items: Ingredient[];
}

export interface Recipe {
  title: string;
  servings: number | null;
  servingsText: string;
  prep: string;
  cook: string;
  total: string;
  source: string;
  description: string;
  ingredients: Ingredient[];
  ingredientGroups: IngredientGroup[];
  steps: Step[];
  notes: string[];
  warnings: string[];
}

export type Frontmatter = Record<string, unknown>;

export interface ParseOptions {
  ingredientsHeadings: string[];
  methodHeadings: string[];
  notesHeadings: string[];
  autoDetectIngredients: boolean;
  fallbackTitle: string;
  /** Frontmatter from Obsidian's metadata cache, preferred over the naive parse. */
  frontmatter?: Frontmatter | null;
}

// Deliberately generous. A recipe someone pasted from a food blog is the normal
// case, not the exception, and every name added here is a recipe that starts
// working without the user editing anything.
export const DEFAULT_PARSE_OPTIONS: ParseOptions = {
  ingredientsHeadings: [
    "ingredients", "ingredient list", "ingredients list", "what you need",
    "you will need", "you'll need", "shopping list",
  ],
  methodHeadings: [
    "method", "steps", "instructions", "directions", "preparation", "prep",
    "how to make it", "how to make", "assembly", "to cook", "let's cook",
  ],
  notesHeadings: [
    "notes", "tips", "tip", "serving suggestions", "serving suggestion",
    "variations", "to serve", "storage", "leftovers",
  ],
  autoDetectIngredients: true,
  fallbackTitle: "Recipe",
};

// ---------------------------------------------------------------------------
// Frontmatter

function splitFrontmatter(md: string): { body: string; fm: Frontmatter } {
  const fm: Frontmatter = {};
  if (!md.startsWith("---")) return { body: md, fm };
  const end = md.indexOf("\n---", 3);
  if (end === -1) return { body: md, fm };
  const block = md.slice(3, end);
  const afterEnd = md.indexOf("\n", end + 1);
  const body = afterEnd === -1 ? "" : md.slice(afterEnd + 1);
  for (const line of block.split("\n")) {
    const m = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (v !== "") fm[m[1]] = v;
  }
  return { body, fm };
}

export function fmString(fm: Frontmatter, keys: string[]): string {
  for (const k of keys) {
    const v = fm[k];
    if (v === undefined || v === null) continue;
    if (typeof v === "number") return String(v);
    if (typeof v === "string" && v.trim()) return v.trim();
    if (Array.isArray(v) && v.length) return v.map(String).join(", ");
  }
  return "";
}

function firstNumber(s: string): number | null {
  const m = s.match(/\d+(?:[.,]\d+)?/);
  return m ? Number(m[0].replace(",", ".")) : null;
}

// A schema.org time, as recipe sites publish them and Web Clipper copies them: "PT15M", "PT1H30M", "P0DT2H".
const ISO_DURATION_RE = /^P(?:(\d+(?:[.,]\d+)?)W)?(?:(\d+(?:[.,]\d+)?)D)?(?:T(?:(\d+(?:[.,]\d+)?)H)?(?:(\d+(?:[.,]\d+)?)M)?(?:(\d+(?:[.,]\d+)?)S)?)?$/i;

/** "PT1H30M" as "1 hr 30 min". Anything else comes back as it was, and a zero time as "". */
function isoDuration(s: string): string | null {
  const m = s.match(ISO_DURATION_RE);
  if (!m || !m.slice(1).some(Boolean)) return null;
  const [w, d, h, min, sec] = m.slice(1).map((x) => (x ? Number(x.replace(",", ".")) : 0));
  let minutes = Math.round(((w * 7 + d) * 24 + h) * 60 + min + sec / 60);
  if (minutes === 0 && sec > 0) minutes = 1;
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  const parts: string[] = [];
  if (days) parts.push(`${days} ${days === 1 ? "day" : "days"}`);
  if (hours) parts.push(`${hours} hr`);
  if (rest) parts.push(`${rest} min`);
  return parts.join(" ");
}

export function timeString(s: string): string {
  if (!s) return "";
  if (/^\d+$/.test(s)) return `${s} min`;
  return isoDuration(s.trim()) ?? s;
}

// ---------------------------------------------------------------------------
// Ingredient lines

const UNIT_ALT = UNITS.map((u) => u.replace(/\s+/g, "\\s+")).join("|");
const QTY_RE = new RegExp(String.raw`^(${NUM_SRC})(?:\s*(?:-|–|—|to)\s*(${NUM_SRC}))?\s*(.*)$`, "i");
const MULT_RE = new RegExp(String.raw`^[x×]\s*(${NUM_SRC})\s*(.*)$`, "i");
// "250 g de farine", "200 g di farina", "50 cl d'huile": the small word after the unit goes too.
// A slash can follow the unit straight away: "200g/7oz".
const UNIT_RE = new RegExp(String.raw`^(${UNIT_ALT})\.?(?=\s|$|\/)\s*(?:(?:of|de|di)\s+|d['’])?(.*)$`, "i");
// The same amount in other units after a slash: "200g/7oz", "200g / 7oz", "1 tbsp/15ml". It stays
// in the amount as written, and only the first amount is scaled.
const ALT_AMOUNT_RE = new RegExp(String.raw`^\/\s*(?:${NUM_SRC})\s*(?:${UNIT_ALT})\.?(?=\s|$)\s*(?:of\s+)?(.*)$`, "i");
// A size word can sit in front of the unit: "1 large head broccoli", "1 small tin tuna", "4 heaped tbsp".
const SIZED_UNIT_RE = new RegExp(
  String.raw`^(small|medium|large|big|heaped|level|generous)\s+(${UNIT_ALT})\.?(?=\s|$|\/)\s*(?:of\s+)?(.+)$`,
  "i",
);
const CONTAINER_RE = /^(?:tins?|cans?|jars?|packs?|packets?|bottles?|sachets?|pots?|tubs?|bags?|box(?:es)?|cartons?|punnets?|blocks?|pouch(?:es)?)\b\s*(?:of\s+)?(.*)$/i;
const DESCRIPTIVE_RE = /^(a few|a couple of|a couple|a little|a bit of|some|plenty of|lots of|a good (?:\w+) of)\s+(.*)$/i;
const ARTICLE_RE = /^(?:a|an|one)\s+(.*)$/i;
// "Pinch of salt", "Large handful coriander": a measure word with no number in front means one of it.
const BARE_MEASURE_RE =
  /^((?:(?:small|large|big|generous|good|heaped|level)\s+)?(?:pinch|pinches|handful|handfuls|splash|dash|drizzle|squeeze|knob|sprig|bunch|glug))\b\s*(?:of\s+)?(.+)$/i;
// "Juice of 1 lemon", "Zest and juice of ½ lime": the fruit is the ingredient and the part is a note,
// so it reads "1 lemon, juiced" and scales like any other count.
const FRUIT_PART_RE =
  /^((?:finely\s+)?(?:grated\s+)?zest(?:\s+and\s+juice)?|juice(?:\s+and\s+(?:finely\s+)?(?:grated\s+)?zest)?)\s+of\s+((?:\d|[½¼¾⅓⅔⅛]|an?\s|one\s).*)$/i;

const LEADING_DESCRIPTORS = [
  "large", "medium", "small", "big", "fresh", "dried", "ground", "whole", "ripe", "frozen", "tinned", "canned",
  "chopped", "finely", "roughly", "thinly", "thickly", "sliced", "diced", "grated", "minced", "crushed", "cubed",
  "free-range", "free range", "organic", "unsalted", "salted", "plain", "extra virgin", "extra-virgin", "raw", "cooked",
  "boneless", "skinless", "skin-on", "bone-in", "light", "dark", "soft", "hard", "hot", "cold", "warm",
  "good quality", "good-quality", "heaped", "level", "thick", "thin", "baby", "new", "mature", "mild", "strong", "sweet",
  "smoked", "toasted", "roasted", "peeled", "trimmed", "washed", "melted", "softened", "cooled", "room temperature",
  "full-fat", "low-fat", "semi-skimmed", "skimmed", "wholemeal", "self-raising", "strong white", "granulated", "caster",
  "icing", "soft brown", "light brown", "dark brown", "runny", "clear", "flat-leaf", "flat leaf", "curly",
  "fine", "coarse", "flaky", "cooking",
];

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const STRIP_WORDS_RE = new RegExp(`^(?:(?:${LEADING_DESCRIPTORS.map(escapeRe).join("|")})\\s+)+`, "i");

export function normalise(s: string): string {
  return s.toLowerCase().replace(/[*_`~=]/g, "").replace(/[^\p{L}\p{N}\s'-]/gu, " ").replace(/\s+/g, " ").trim();
}

function pluralForms(word: string): string[] {
  const out = new Set<string>([word]);
  if (word.endsWith("ies")) out.add(word.slice(0, -3) + "y");
  else if (word.endsWith("oes") || word.endsWith("ches") || word.endsWith("shes") || word.endsWith("sses") || word.endsWith("xes"))
    out.add(word.slice(0, -2));
  else if (word.endsWith("ves")) out.add(word.slice(0, -3) + "f");
  else if (word.endsWith("s") && !word.endsWith("ss")) out.add(word.slice(0, -1));
  if (word.endsWith("y") && !/[aeiou]y$/.test(word)) out.add(word.slice(0, -1) + "ies");
  else if (/(?:o|ch|sh|ss|x)$/.test(word)) out.add(word + "es");
  else if (!word.endsWith("s")) out.add(word + "s");
  return [...out].filter((w) => w.length > 1);
}

const ONE_DESCRIPTOR_RE = new RegExp(`^(?:${LEADING_DESCRIPTORS.map(escapeRe).join("|")})\\s+`, "i");

function buildAliases(name: string): string[] {
  const base = normalise(name);
  if (!base) return [];
  const set = new Set<string>();
  // Every step of stripping counts: "large sweet potatoes" answers to "sweet potatoes" as
  // well as "potatoes", so "sweet potato" in a step lights up as one phrase.
  let candidate = base;
  for (;;) {
    for (const f of pluralForms(candidate)) set.add(f);
    const next = candidate.replace(ONE_DESCRIPTOR_RE, "").trim();
    if (!next || next === candidate) break;
    candidate = next;
  }
  return [...set];
}

export function parseIngredientLine(raw: string, group: string, id: number): Ingredient {
  let text = raw.trim().replace(/\s+/g, " ");
  let optional = false;
  if (/\boptional\b/i.test(text)) {
    optional = true;
    text = text.replace(/^optional\s*:\s*/i, "");
    text = text.replace(/\s*\(\s*optional\s*\)/i, "").replace(/,?\s*optional\b/i, "").trim();
  }
  let part = "";
  const fp = text.match(FRUIT_PART_RE);
  if (fp) {
    part = fp[1].toLowerCase();
    text = fp[2];
  }
  let quantity: Quantity | null = null;
  let quantityText = "";
  const parenNotes: string[] = [];
  let rest = text;
  const desc = rest.match(DESCRIPTIVE_RE);
  const qm = rest.match(QTY_RE);
  if (desc) {
    quantityText = desc[1];
    rest = desc[2];
  } else if (qm) {
    let value = parseNumber(qm[1]);
    let high = qm[2] ? parseNumber(qm[2]) : null;
    rest = qm[3];
    const mult = rest.match(MULT_RE);
    if (mult && value !== null) {
      const m2 = parseNumber(mult[1]);
      if (m2 !== null) {
        value = value * m2;
        if (high !== null) high = high * m2;
      }
      rest = mult[2];
    }
    // "1 (14.5 ounce) can diced tomatoes": the size in brackets is a note, and the unit follows it.
    const sized0 = rest.match(/^\(([^)]*)\)\s*(.*)$/);
    let sizeNote = "";
    if (sized0 && (UNIT_RE.test(sized0[2]) || CONTAINER_RE.test(sized0[2]))) {
      sizeNote = sized0[1].trim();
      rest = sized0[2];
    }
    let unit = "";
    const sized = rest.match(SIZED_UNIT_RE);
    const um = sized ? ([sized[0], `${sized[1]} ${sized[2]}`.toLowerCase(), sized[3]] as const) : rest.match(UNIT_RE);
    if (um) {
      unit = um[1].replace(/\s+/g, " ");
      rest = um[2];
      const alt = rest.match(ALT_AMOUNT_RE);
      if (alt) rest = alt[1];
      const cm = rest.match(CONTAINER_RE);
      if (cm) rest = cm[1];
    }
    if (sizeNote) parenNotes.push(sizeNote);
    if (value !== null) {
      quantity = { value, high, unit };
      quantityText = text.slice(0, text.length - rest.length).trim().replace(/\s+(?:of|de|di)$|\s*d['’]$/i, "");
    }
  } else if (BARE_MEASURE_RE.test(rest) && !ARTICLE_RE.test(rest)) {
    const bm = rest.match(BARE_MEASURE_RE) as RegExpMatchArray;
    quantity = { value: 1, high: null, unit: bm[1].toLowerCase().replace(/\s+/g, " ") };
    quantityText = bm[1];
    rest = bm[2];
  } else {
    const am = rest.match(ARTICLE_RE);
    if (am) {
      const um = am[1].match(UNIT_RE);
      if (um) {
        quantity = { value: 1, high: null, unit: um[1] };
        rest = um[2];
      } else {
        quantity = { value: 1, high: null, unit: "" };
        rest = am[1];
      }
      quantityText = text.slice(0, text.length - rest.length).trim().replace(/\s+(?:of|de|di)$|\s*d['’]$/i, "");
    }
  }
  let name = rest;
  const notes: string[] = [...parenNotes];
  name = name.replace(/\(([^)]*)\)/g, (_m, inner: string) => {
    if (inner.trim()) notes.push(inner.trim());
    return " ";
  });
  const comma = name.indexOf(",");
  if (comma !== -1) {
    const after = name.slice(comma + 1).trim();
    if (after) notes.push(after);
    name = name.slice(0, comma);
  }
  // "1 butternut squash or 2 sweet potatoes": the swap is a note, so the name stays matchable.
  const alt = name.match(/^(.*?)\s+or\s+((?:\d|[½¼¾⅓⅔⅛]).*)$/i);
  if (alt && alt[1].trim()) {
    notes.unshift(`or ${alt[2].trim()}`);
    name = alt[1];
  }
  name = name.replace(/\s+/g, " ").replace(/^[\s:-]+|[\s:-]+$/g, "").trim();
  if (!name && quantity) name = rest.trim();
  const extraAliases: string[] = [];
  if (part) {
    const done = part.match(/zest|juice/g) ?? [];
    notes.unshift(done.map((w) => (w === "zest" ? "zested" : "juiced")).join(" and "));
    // No lookbehinds anywhere in the plugin: Safari before iOS 16.4 can't parse them, and
    // one in main.js stops the whole plugin loading on an older iPad.
    const fruit = normalise(name).replace(/([a-z])s$/, "$1");
    for (const w of done) extraAliases.push(...pluralForms(`${fruit} ${w}`));
  }
  return {
    id,
    raw: raw.trim(),
    quantity,
    quantityText,
    name,
    note: notes.join(", "),
    group,
    optional,
    aliases: [...new Set([...buildAliases(name), ...extraAliases])],
  };
}

// ---------------------------------------------------------------------------
// Steps

const REF_RE = /\{([^{}|]+?)(?:\|([^{}]*?))?\}/g;
// Times can be written in words ("one minute", "half an hour") or with a fraction ("1½ hours").
const TIME_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  "twenty-five": 25, thirty: 30, "thirty-five": 35, forty: 40, "forty-five": 45, fifty: 50, sixty: 60, ninety: 90,
  "half an": 0.5, an: 1, a: 1,
};
const TIME_WORD_SRC = Object.keys(TIME_WORDS)
  .filter((w) => !["a", "an", "half an"].includes(w))
  .sort((a, b) => b.length - a.length)
  .join("|");
const TIME_NUM_SRC = String.raw`\d+(?:[.,]\d+)?|\d*[½¼¾⅓⅔]|${TIME_WORD_SRC}`;
// Group 1 is the character before the time (or nothing at the start), standing in for a
// lookbehind. It is handed back to splitBy as `lead`, so it stays in the text around the timer.
const TIMER_RE = new RegExp(
  String.raw`(^|[^A-Za-z0-9])(${TIME_NUM_SRC}|half an|an|a)(?:\s*(?:-|–|—|to|or)\s*(${TIME_NUM_SRC}))?\s*(hours?|hrs?|minutes?|mins?|seconds?|secs?|stunden?|std|minuten|sekunden|heures?|horas?|minutos?|segundos?|ore|minuti|secondi|uur|seconden)\b(?:\s*(?:and\s+)?(\d+)\s*(minutes?|mins?)\b)?`,
  "gi",
);

function timeNumber(token: string): number | null {
  const t = token.trim().toLowerCase();
  if (t in TIME_WORDS) return TIME_WORDS[t];
  return parseNumber(t);
}

const FRACTION_WORDS: [RegExp, number][] = [
  [/^(?:a\s+)?half(?:\s+(?:of|the|of the))?$|^1\/2$|^½$/, 0.5],
  [/^(?:a\s+|one\s+)?third(?:\s+(?:of|the|of the))?$|^1\/3$|^⅓$/, 1 / 3],
  [/^(?:two|2)\s*thirds?(?:\s+(?:of|the|of the))?$|^2\/3$|^⅔$/, 2 / 3],
  [/^(?:a\s+|one\s+)?quarter(?:\s+(?:of|the|of the))?$|^1\/4$|^¼$/, 0.25],
  [/^(?:three|3)\s*quarters?(?:\s+(?:of|the|of the))?$|^3\/4$|^¾$/, 0.75],
];

function parseAmount(text: string, ingredient: Ingredient): { amount: Quantity | null; amountText: string | null } {
  const t = text.trim();
  if (!t) return { amount: null, amountText: null };
  const lower = t.toLowerCase();
  if (/^(?:all|the rest|rest|remaining|remainder|the remainder|the remaining)$/.test(lower)) {
    return { amount: null, amountText: "the rest" };
  }
  for (const [re, factor] of FRACTION_WORDS) {
    if (re.test(lower)) {
      if (ingredient.quantity) {
        const q = ingredient.quantity;
        return { amount: { value: q.value * factor, high: q.high === null ? null : q.high * factor, unit: q.unit }, amountText: null };
      }
      return { amount: null, amountText: t };
    }
  }
  const pct = lower.match(/^(\d+(?:\.\d+)?)\s*%$/);
  if (pct && ingredient.quantity) {
    const f = Number(pct[1]) / 100;
    const q = ingredient.quantity;
    return { amount: { value: q.value * f, high: q.high === null ? null : q.high * f, unit: q.unit }, amountText: null };
  }
  const probe = parseIngredientLine(t, "", -1);
  // "a little", "a little more", "an extra": an article followed by words describes the amount.
  // Read as a number it came out as a bare "1" in the step.
  if (probe.quantity && !probe.quantity.unit && /^an?\s/i.test(t)) return { amount: null, amountText: t };
  if (probe.quantity) return { amount: probe.quantity, amountText: null };
  return { amount: null, amountText: t };
}

/** Group names compared loosely: "For the sauce" and "Sauce" are the same group. */
function groupKey(g: string): string {
  return normalise(g).replace(/^(?:for the|for|to make the|to make|the)\s+/, "");
}

/** 2 when the ingredient sits under the step's own heading, 1 when one heading contains the other, else 0. */
function groupMatch(ingGroup: string, stepGroup: string): number {
  const a = groupKey(ingGroup);
  const b = groupKey(stepGroup);
  if (!a || !b) return 0;
  if (a === b) return 2;
  return ` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `) ? 1 : 0;
}

/** "For greasing", "to serve": words after the bar that say what the ingredient is for, where an amount usually goes. */
const PURPOSE_RE = /^(?:for|to)\s+\S/i;

/** True when the ingredient's own note says the same thing ("for greasing" in "plus extra for greasing"). */
function noteSays(ing: Ingredient, words: string): boolean {
  const n = normalise(words);
  return !!n && ` ${normalise(ing.note)} `.includes(` ${n} `);
}

/**
 * The words that say what a noted ingredient is for, cut back to a stem: "for greasing" gives
 * "greas", "to serve" gives "serv", "for the tin" gives "tin". Empty when the note is about
 * something else ("finely chopped").
 */
function purposeStems(ing: Ingredient): string[] {
  const out: string[] = [];
  for (const part of ing.note.split(",")) {
    const words = normalise(part).split(" ");
    const at = words.findIndex((w) => w === "for" || w === "to");
    if (at === -1) continue;
    for (const w of words.slice(at + 1)) {
      const stem = w.replace(/(?:ing|e)$/, "");
      if (stem.length > 2 && !/^(?:the|and|you|your)$/.test(stem)) out.push(stem);
    }
  }
  return out;
}

/**
 * How well a noted ingredient suits a step: 2 when the step does what the note says ("Grease
 * the tin" and "oil, for greasing"), 1 when the ingredient has no such note, 0 when its note
 * is about a job this step doesn't do.
 */
function purposeMatch(ing: Ingredient, stepWords: string[]): number {
  const stems = purposeStems(ing);
  if (!stems.length) return 1;
  return stems.some((s) => stepWords.some((w) => w.startsWith(s))) ? 2 : 0;
}

/** The forms of an ingredient's full name, before any descriptor is stripped. */
function exactForms(ing: Ingredient): string[] {
  return pluralForms(normalise(ing.name));
}

function resolveRef(ref: string, ingredients: Ingredient[], stepGroup = "", spent: Set<number> = new Set(), hint = ""): Ingredient | null {
  const n = normalise(ref);
  if (!n) return null;
  const own = pluralForms(n);
  const forms = [...own];
  const stripped = n.replace(STRIP_WORDS_RE, "").trim();
  if (stripped && stripped !== n) forms.push(...pluralForms(stripped));
  let best: Ingredient | null = null;
  let bestScore = 0;
  for (const ing of ingredients) {
    let score = 0;
    // {paprika} means paprika even when smoked paprika is also listed: a match on the full
    // name beats one that only works once "smoked" is stripped. Among equals, the
    // ingredient under the step's own heading wins.
    if (ing.aliases.some((a) => forms.includes(a))) {
      const exact = exactForms(ing);
      const tier = exact.some((f) => own.includes(f)) ? 800 : exact.some((f) => forms.includes(f)) ? 400 : 0;
      // The same name listed twice (oil for the beef, oil for the broccoli): once an earlier step
      // has used one in full, the next mention goes to the other.
      // "{oil|for greasing}" with oil listed twice: the one whose own note says "for greasing".
      const noted = hint && noteSays(ing, hint) ? 300 : 0;
      score = 1000 + tier + noted + groupMatch(ing.group, stepGroup) * 100 + (spent.has(ing.id) ? 0 : 50) + ing.name.length;
    }
    else {
      const name = normalise(ing.name);
      // Whole words only: {oil} used to find "boiling water", because "boiling" contains "oil".
      if (name && (` ${name} `.includes(` ${n} `) || ` ${n} `.includes(` ${name} `))) score = 100 + Math.min(name.length, n.length);
      else {
        const words = new Set(name.split(" "));
        const overlap = n.split(" ").filter((w) => w.length > 2 && words.has(w)).length;
        if (overlap) score = overlap;
      }
    }
    if (score > bestScore) {
      best = ing;
      bestScore = score;
    }
  }
  return best;
}

interface AliasIndex {
  re: RegExp | null;
  map: Map<string, Ingredient[]>;
}

function buildAliasIndex(ingredients: Ingredient[]): AliasIndex {
  const map = new Map<string, Ingredient[]>();
  for (const ing of ingredients) {
    for (const a of ing.aliases) {
      const list = map.get(a) ?? [];
      list.push(ing);
      map.set(a, list);
    }
  }
  const aliases = [...map.keys()].filter((a) => a.length > 2).sort((a, b) => b.length - a.length);
  if (!aliases.length) return { re: null, map };
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${aliases.map(escapeRe).join("|")})(?![\\p{L}\\p{N}])`, "giu");
  return { re, map };
}

type Made = { seg: Segment; lead?: number } | null;

/** `make` also gets the position of the piece in the step, 0 for the piece the step opens with. */
function splitBy(segments: Segment[], re: RegExp, make: (m: RegExpExecArray, at: number) => Made): Segment[] {
  const out: Segment[] = [];
  for (const [at, seg] of segments.entries()) {
    if (seg.kind !== "text") {
      out.push(seg);
      continue;
    }
    let last = 0;
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(seg.text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      const made = make(m, at);
      if (!made) continue;
      const start = m.index + (made.lead ?? 0);
      if (start > last) out.push({ kind: "text", text: seg.text.slice(last, start) });
      out.push(made.seg);
      last = m.index + m[0].length;
    }
    if (last < seg.text.length) out.push({ kind: "text", text: seg.text.slice(last) });
  }
  return out;
}

// A time followed by one of these adjusts another time ("2 minutes less than the packet says").
// It is not a wait, so it gets no timer.
const NOT_A_WAIT_RE = /^[\s*_]*(?:less|fewer|shorter|short of|shy of|under the (?:packet|pack|box|bag))\b/i;

function unitSeconds(unit: string): number {
  const u = unit.toLowerCase();
  // Hours in English, German, French, Spanish, Italian and Dutch ("std" and "stunde" before the "s" of seconds).
  if (/^(?:h|std|stunde|ore|uur)/.test(u)) return 3600;
  if (u.startsWith("m")) return 60;
  return 1;
}

function buildStep(
  index: number,
  group: string,
  text: string,
  ingredients: Ingredient[],
  aliasIndex: AliasIndex,
  autoDetect: boolean,
  warnings: string[],
  spent: Set<number> = new Set(),
): Step {
  const uses: IngredientUse[] = [];
  const used = new Set<number>();
  let segments: Segment[] = [{ kind: "text", text }];
  segments = splitBy(segments, REF_RE, (m) => {
    const ref = m[1].trim();
    const hint = (m[2] ?? "").trim();
    const ing = resolveRef(ref, ingredients, group, spent, hint);
    if (!ing) {
      warnings.push(`Step ${index + 1} mentions "${ref}", which is not in the ingredient list.`);
      return { seg: { kind: "missing", text: ref, ref } };
    }
    // Words after the bar that say what it is for ("for greasing", "to serve") are a note. Read as
    // an amount they gave a "for greasing" badge and "for greasing vegetable oil (of 200ml)".
    const purpose = !!hint && (PURPOSE_RE.test(hint) || noteSays(ing, hint));
    // An unmeasured ingredient that carries the same note is used as listed, and shows its own note.
    const asListed = purpose && !ing.quantity && noteSays(ing, hint);
    const { amount, amountText } = purpose ? { amount: null, amountText: null } : parseAmount(hint, ing);
    const use: IngredientUse = { ingredient: ing, amount, amountText, note: purpose && !asListed ? hint : "" };
    uses.push(use);
    used.add(ing.id);
    return { seg: { kind: "ingredient", text: ref, use } };
  });
  if (autoDetect && aliasIndex.re) {
    const stepWords = normalise(text).split(" ");
    segments = splitBy(segments, aliasIndex.re, (m) => {
      const word = m[2].toLowerCase();
      const free = (aliasIndex.map.get(word) ?? []).filter((c) => !used.has(c.id));
      if (!free.length) return null;
      // Two ingredients can answer to the same word (salt for the chicken, salt for the dip).
      // Prefer the one under this step's heading, then the one whose note fits what the step
      // does (oil "for greasing" when the step greases, the measured oil when it doesn't), then
      // the one whose full name is the word, then one an earlier step hasn't already used in full.
      const rank = (c: Ingredient) =>
        groupMatch(c.group, group) * 12 + purposeMatch(c, stepWords) * 4 + (exactForms(c).includes(word) ? 2 : 0) + (spent.has(c.id) ? 0 : 1);
      const ing = free.reduce((best, c) => (rank(c) > rank(best) ? c : best));
      const use: IngredientUse = { ingredient: ing, amount: null, amountText: null, note: "" };
      uses.push(use);
      used.add(ing.id);
      return { seg: { kind: "ingredient", text: m[2], use }, lead: m[1].length };
    });
  }
  segments = splitBy(segments, TIMER_RE, (full, at) => {
    const lead = full[1].length;
    // Drop the lead group so the rest reads as before: m[1] the number, m[3] the unit.
    const m = [full[0].slice(lead), ...full.slice(2)];
    const before = full.input.slice(0, full.index + lead);
    const after = full.input.slice(full.index + full[0].length);
    if (NOT_A_WAIT_RE.test(after)) return null;
    // "a second batch" is not a one-second timer.
    if (/^an?$/i.test(m[1]) && /^s/i.test(m[3])) return null;
    // "Ten minutes before it's done: start the couscous" opens a sentence to say when to do
    // something. It is a cue, so no timer. "Rest 5 minutes before serving" still gets one.
    const opensSentence = (at === 0 && /^[\s*_]*$/.test(before)) || /[.!?:;][\s*_]+$/.test(before);
    if (opensSentence && /^[\s*_]*before\b/i.test(after)) return null;
    // A time in words after "within" or "in" says how fast something happens ("burnt within a
    // minute", "bitter in about ten seconds"), so no timer. Times in figures keep theirs.
    const inWords = !/[\d½¼¾⅓⅔]/.test(m[1]);
    if (inWords && /\b(?:within|in)\s+(?:about\s+|around\s+|roughly\s+)?$/i.test(before)) return null;
    const low = timeNumber(m[1]);
    if (low === null) return null;
    const secs = low * unitSeconds(m[3]) + (m[4] ? Number(m[4]) * 60 : 0);
    if (!Number.isFinite(secs) || secs <= 0 || secs > 24 * 3600) return null;
    return { seg: { kind: "timer", text: m[0], seconds: Math.round(secs) }, lead };
  });
  uses.sort((a, b) => a.ingredient.id - b.ingredient.id);
  // Used up: named with no part, or with a part that is the whole amount ({oil|1 tbsp} of 1 tbsp).
  for (const u of uses) {
    const q = u.ingredient.quantity;
    const whole = !u.amount && !u.amountText && !u.note;
    const all = !!(u.amount && q && u.amount.value === q.value && u.amount.unit.toLowerCase() === q.unit.toLowerCase());
    if (whole || all) spent.add(u.ingredient.id);
  }
  return { index, group, text, segments, uses };
}


// ---------------------------------------------------------------------------
// Document walk

export const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
/** A divider: three or more of -, * or _ on their own line ("---", "* * *"). */
export const THEMATIC_BREAK_RE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
// Ticking a list item with the Tasks plugin appends a done date ("✅ 2026-08-23").
// It is bookkeeping, not part of the ingredient or step.
const TASKS_DATE_RE = /\s*(?:\u2705|\u274C|\u2795|\u{1F4C5}|\u23F3|\u{1F6EB})\uFE0F?\s*\d{4}-\d{2}-\d{2}/gu;
/**
 * A list item. Besides markdown's -, * and + (and 1. or 1)), text copied from a web page
 * brings its own bullets (•, ·, ▪, –) and the checkbox glyphs recipe cards draw in front of
 * each ingredient (▢, ☐), with or without a bullet before them.
 */
export const LIST_RE = /^(\s*)(?:[-*+•·◦▪‣⁃–]\s+|\d+[.)]\s+|(?=[▢☐□◻]))(?:\[[ xX]\]\s+)?(?:[▢☐□◻]\s*)?(.*)$/;
/** An image on its own: ![[photo.jpg]] or ![alt](https://...). Cooking mode shows text only. */
const IMAGE_RE = /!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g;
/** A line that is only links, like a blog's "Jump to Recipe · Print Recipe". */
const LINKS_ONLY_RE = /^\s*(?:(?:\[[^\]]*\]\([^)]*\)|\[\[[^\]]*\]\])\s*[|·•,-]?\s*)+$/;
/** Blockquote markers, and a callout's first line: "> [!note] Ingredients". */
const QUOTE_RE = /^\s*(?:>\s?)+/;
const CALLOUT_RE = /^\[!([\w-]+)\][+-]?\s*(.*)$/;
const TABLE_ROW_RE = /^\s*\|(.*)\|\s*$/;
const TABLE_RULE_RE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const TABLE_HEADER_WORDS = new Set([
  "ingredient", "ingredients", "amount", "amounts", "quantity", "quantities", "qty", "item", "items",
  "measure", "measurement", "notes", "note", "unit", "units", "weight", "what", "how much",
]);
/** "### Step 2" or "### Step 2: Prepare the tray" inside a method. */
const STEP_HEADING_RE = /^step\s*\d+\s*(?:[:.)-]\s*)?(.*)$/i;

type Section = "none" | "ingredients" | "method" | "notes" | "other";

/**
 * Section names recognised in every vault, on top of the lists in settings: the common ones
 * in German, French, Spanish, Italian and Dutch. The "other" names end a section without
 * starting one Culinarian reads (a recipe card's nutrition panel, a blog's comments), so
 * their lines never turn into ingredients or notes.
 */
const BUILT_IN_HEADINGS: Record<Exclude<Section, "none">, string[]> = {
  ingredients: ["zutaten", "einkaufsliste", "ingrédients", "ingredientes", "ingredienti", "ingrediënten", "ingredienten"],
  method: [
    "zubereitung", "anleitung", "préparation", "étapes", "preparación", "elaboración", "instrucciones", "pasos",
    "preparazione", "procedimento", "bereiding", "bereidingswijze", "werkwijze", "procedure",
  ],
  notes: ["notizen", "tipps", "hinweise", "astuces", "conseils", "notas", "consejos", "consigli", "opmerkingen"],
  other: [
    "nutrition", "nutrition facts", "nutrition information", "nutritional information", "nährwerte",
    "equipment", "comments", "reviews", "video",
  ],
};

/** Frontmatter keys read for servings and total time, here and on the "Start cooking" button. */
export const SERVINGS_KEYS = [
  "servings", "serves", "yield", "yields", "portions", "makes",
  "portionen", "personen", "personnes", "porciones", "raciones", "porzioni", "porties",
];
export const TOTAL_TIME_KEYS = ["total", "total_time", "totalTime", "time"];

/**
 * A line that means "heading" without being one. Recipes pasted from the web
 * are full of these: **Ingredients**, __Method:__, INGREDIENTS, "You will need:".
 * Only accepted when the text is a heading name we already recognise, so a
 * line like "**Note:** don't burn the garlic" can't hijack the section.
 */
const PSEUDO_HEADING_RE = /^\s*(?:\*\*|__|\*|_)?\s*([^*_:]{2,40}?)\s*:?\s*(?:\*\*|__|\*|_)?\s*:?\s*$/;

export function pseudoHeadingText(line: string): string | null {
  if (!line.trim() || LIST_RE.test(line)) return null;
  const bolded = /^\s*(?:\*\*|__)[\s\S]+(?:\*\*|__)\s*:?\s*$/.test(line);
  const colonEnded = /:\s*$/.test(line);
  const shouty = /^\s*[A-Z][A-Z\s'&-]{2,30}\s*$/.test(line);
  if (!bolded && !colonEnded && !shouty) return null;
  const m = line.match(PSEUDO_HEADING_RE);
  return m ? m[1].trim() : null;
}

/** "Step 3:", "Step 3." and "3 -" prefixes that survived a copy-paste. */
export const STEP_PREFIX_RE = /^\s*(?:step\s*)?\d+\s*[.):-]\s+/i;

function stripStepPrefix(s: string): string {
  return s.replace(STEP_PREFIX_RE, "").trim() || s.trim();
}

export function headingKind(text: string, opts: ParseOptions): Section | null {
  const t = normalise(text);
  const match = (list: string[]) =>
    list.some((h) => {
      const k = normalise(h);
      return k && (t === k || t.startsWith(k + " ") || t.startsWith(k + ":") || t.endsWith(" " + k));
    });
  if (match(opts.ingredientsHeadings)) return "ingredients";
  if (match(opts.methodHeadings)) return "method";
  if (match(opts.notesHeadings)) return "notes";
  if (match(BUILT_IN_HEADINGS.ingredients)) return "ingredients";
  if (match(BUILT_IN_HEADINGS.method)) return "method";
  if (match(BUILT_IN_HEADINGS.notes)) return "notes";
  if (match(BUILT_IN_HEADINGS.other)) return "other";
  return null;
}

/**
 * A line that is nothing but a section name ("Ingredients", "Method"), as typed into a note
 * or pasted from a web page. The whole line has to be the name, so "Notes from a cooking
 * class" stays a line of text.
 */
export function bareHeadingKind(line: string, opts: ParseOptions): Section | null {
  const t = normalise(stripInline(line));
  if (!t || t.length > 40) return null;
  const lists: [Section, string[]][] = [
    ["ingredients", opts.ingredientsHeadings],
    ["method", opts.methodHeadings],
    ["notes", opts.notesHeadings],
    ["ingredients", BUILT_IN_HEADINGS.ingredients],
    ["method", BUILT_IN_HEADINGS.method],
    ["notes", BUILT_IN_HEADINGS.notes],
    ["other", BUILT_IN_HEADINGS.other],
  ];
  for (const [kind, list] of lists) if (list.some((h) => normalise(h) === t)) return kind;
  return null;
}

/** Drop wiki links, markdown links and emphasis markers, keeping the visible text. */
export function stripInline(s: string): string {
  return s
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~=]/g, "")
    .trim();
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", deg: "°",
  times: "×", frac12: "½", frac14: "¼", frac34: "¾", frac13: "⅓", frac23: "⅔", frac18: "⅛", rsquo: "’",
  lsquo: "‘", rdquo: "”", ldquo: "“", eacute: "é", egrave: "è", agrave: "à", ccedil: "ç", uuml: "ü",
  ouml: "ö", auml: "ä", szlig: "ß", ntilde: "ñ",
};

/** HTML entities left in by tools that copy a website's recipe data ("Salt &amp; pepper"). */
function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (whole, e: string) => {
    if (e.startsWith("#")) {
      const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole;
    }
    return ENTITIES[e.toLowerCase()] ?? whole;
  });
}

/**
 * Details written as lines in the body: "Serves 4", "Prep time: 10 mins", "Servings 4 people".
 * Recipe cards copied from websites and recipe apps' text exports carry them this way.
 * Frontmatter wins wherever both are given.
 */
const META_RE =
  /^\s*(?:\*\*|__)?\s*(servings?|serves|yields?|makes|portions|prep(?:aration)?(?:\s+time)?|cook(?:ing)?(?:\s+time)?|total(?:\s+time)?|ready\s+in|source)\s*(:)?\s*(?:\*\*|__)?\s*(:)?\s*(?:\*\*|__)?\s*(.+?)\s*$/i;
/** Without a colon, only these words followed by a number count ("Cook the onions" is a sentence). */
const META_NO_COLON_RE = /^(?:servings?|serves|yields?|makes|portions|prep(?:aration)? time|cook(?:ing)? time|total time|ready in)$/;
type MetaKey = "servings" | "prep" | "cook" | "total" | "source";

function metaLine(line: string): { key: MetaKey; value: string } | null {
  if (line.length > 80) return null;
  const m = line.match(META_RE);
  if (!m) return null;
  const word = m[1].toLowerCase().replace(/\s+/g, " ");
  const value = stripInline(m[4]);
  if (!value) return null;
  if (!m[2] && !m[3] && !(META_NO_COLON_RE.test(word) && /^\d/.test(value))) return null;
  const key: MetaKey = /^(?:serv|yield|makes|portion)/.test(word)
    ? "servings"
    : word.startsWith("prep")
      ? "prep"
      : word.startsWith("cook")
        ? "cook"
        : word === "source"
          ? "source"
          : "total";
  return { key, value };
}

/** "For the sauce:" or "**Marinade:**": a line naming a group of ingredients rather than one. */
export function groupLabel(text: string, needColon: boolean): string | null {
  const t = text.trim();
  if (!t || t.length > 50 || /\d/.test(t)) return null;
  const bold = /^(?:\*\*|__)([^*_]+?)(:?)(?:\*\*|__)\s*(:?)\s*$/.exec(t);
  if (bold && (!needColon || bold[2] || bold[3])) return bold[1].trim() || null;
  if (/^[^:]+:\s*$/.test(t)) return stripInline(t).replace(/:\s*$/, "").trim() || null;
  return null;
}

/** A row of an ingredient table, as one ingredient line: amount first, then unit, then the rest. */
function tableIngredient(line: string): string | null {
  const row = line.match(TABLE_ROW_RE);
  if (!row) return null;
  const cells = row[1].split("|").map((c) => c.trim()).filter(Boolean);
  if (!cells.length || cells.every((c) => TABLE_HEADER_WORDS.has(normalise(c)))) return "";
  const isNum = (c: string) => new RegExp(`^(?:${NUM_SRC})`).test(c);
  const isUnit = (c: string) => new RegExp(`^(?:${UNIT_ALT})\\.?$`, "i").test(c);
  const nums = cells.filter(isNum);
  const units = cells.filter((c) => !isNum(c) && isUnit(c));
  const rest = cells.filter((c) => !isNum(c) && !isUnit(c));
  return [...nums, ...units, ...rest].join(" ");
}

interface RawLine {
  text: string;
  group: string;
  /** Which Ingredients or Method section it came from, counting from 1. See dropDuplicateLists. */
  block: number;
}

/**
 * A food blog clipped whole has two ingredient lists: a chatty one in the post ("Gnocchi –
 * shop-bought is fine") and the recipe card's, with amounts. Both name the same things.
 * When one list is mostly the other's ingredients and has clearly fewer amounts, it is the
 * chatty one and is dropped, along with any method that comes before the list that's kept
 * (the post's step photos). Two genuine lists (a cake and its icing) share few names, or
 * both have amounts, so both stay.
 */
function dropDuplicateLists(
  ingredients: RawLine[],
  steps: RawLine[],
  ingredientStarts: number[],
  methodStarts: number[],
): { ingredients: RawLine[]; steps: RawLine[] } {
  const blocks = [...new Set(ingredients.map((r) => r.block))];
  if (blocks.length < 2) return { ingredients, steps };
  const info = blocks.map((b) => {
    const items = ingredients.filter((r) => r.block === b).map((r) => parseIngredientLine(r.text, "", -1));
    return { b, items, measured: items.filter((i) => i.quantity).length / items.length };
  });
  const words = (s: string) => ` ${normalise(s)} `;
  const matches = (x: Ingredient, y: Ingredient) =>
    x.aliases.some((a) => words(y.name).includes(` ${a} `)) || y.aliases.some((a) => words(x.name).includes(` ${a} `));
  const overlap = (x: Ingredient[], y: Ingredient[]) => {
    const [small, large] = x.length <= y.length ? [x, y] : [y, x];
    return small.filter((s) => large.some((l) => matches(s, l))).length / small.length;
  };
  const dropped = new Set<number>();
  for (const a of info) {
    for (const c of info) {
      if (a === c || dropped.has(a.b) || dropped.has(c.b)) continue;
      if (Math.min(a.items.length, c.items.length) < 3) continue;
      if (a.measured + 0.3 > c.measured) continue;
      if (overlap(a.items, c.items) >= 0.6) dropped.add(a.b);
    }
  }
  if (!dropped.size) return { ingredients, steps };
  const keptStart = Math.min(...blocks.filter((b) => !dropped.has(b)).map((b) => ingredientStarts[b - 1]));
  const laterMethods = methodStarts.map((start, i) => (start > keptStart ? i + 1 : 0)).filter(Boolean);
  const keepSteps = laterMethods.length && laterMethods.length < methodStarts.length ? new Set(laterMethods) : null;
  return {
    ingredients: ingredients.filter((r) => !dropped.has(r.block)),
    steps: keepSteps ? steps.filter((s) => keepSteps.has(s.block)) : steps,
  };
}

export function parseRecipe(markdown: string, options: Partial<ParseOptions> = {}): Recipe {
  const opts: ParseOptions = { ...DEFAULT_PARSE_OPTIONS, ...options };
  const { body, fm: ownFm } = splitFrontmatter(markdown.replace(/\r\n?/g, "\n"));
  const fm: Frontmatter = { ...ownFm, ...(opts.frontmatter ?? {}) };
  const warnings: string[] = [];
  const lines = body.split("\n");

  // Widened on purpose: it changes inside enterSection, which the type checker doesn't follow.
  let section = "none" as Section;
  let sectionLevel = 0;
  let group = "";
  let inFence = false;
  let title = "";
  /** Paragraphs of text before the first section: the description. */
  const descriptionParas: string[][] = [[]];
  const meta: Partial<Record<MetaKey, string>> = {};
  let rawIngredients: RawLine[] = [];
  let rawSteps: RawLine[] = [];
  const notes: string[] = [];
  const fallbackBullets: string[] = [];
  const fallbackOrdered: string[] = [];
  const plainIngredients: RawLine[] = [];
  const ingredientStarts: number[] = [];
  const methodStarts: number[] = [];
  let usedPseudoHeadings = false;
  let openStep: (RawLine & { fromList: boolean }) | null = null;
  let lastLineBlank = true;
  let lastMethodLine = "";
  /** The title from a "### Step 2: Prepare the tray" heading, waiting for its step's text. */
  let stepTitle = "";

  const closeStep = () => {
    if (openStep && openStep.text.trim()) rawSteps.push({ text: openStep.text.trim(), group: openStep.group, block: openStep.block });
    openStep = null;
  };
  // A step heading with no text under it is a step of its own.
  const endSection = () => {
    closeStep();
    if (stepTitle) rawSteps.push({ text: stepTitle, group, block: methodStarts.length });
    stepTitle = "";
  };
  const enterSection = (kind: Section, level: number, at: number) => {
    section = kind;
    sectionLevel = level;
    group = "";
    if (kind === "ingredients") ingredientStarts.push(at);
    if (kind === "method") methodStarts.push(at);
  };
  const newStep = (text: string, fromList: boolean) => {
    closeStep();
    const titled = stepTitle ? `**${stepTitle.replace(/[.:]\s*$/, "")}.** ${text}` : text;
    stepTitle = "";
    openStep = { text: titled, group, block: methodStarts.length, fromList };
  };

  for (const [at, rawLine] of lines.entries()) {
    let line = rawLine.replace(/\t/g, "    ").replace(TASKS_DATE_RE, "");
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    line = decodeEntities(line).replace(/[\u2044\u2215]/g, "/");
    // Photos between steps (or in the ingredient list) are skipped, as if the line weren't there.
    const noImages = line.replace(IMAGE_RE, "");
    if (noImages !== line) {
      if (!noImages.trim()) continue;
      line = noImages;
    }
    // Callouts and blockquotes are read as the text inside them. A callout titled with a
    // section name ("> [!note] Ingredients") starts that section.
    const quote = line.match(QUOTE_RE);
    if (quote) {
      line = line.slice(quote[0].length);
      const callout = line.match(CALLOUT_RE);
      if (callout) {
        const kind = callout[2].trim() ? headingKind(stripInline(callout[2]), opts) : null;
        if (kind) {
          endSection();
          enterSection(kind, 2, at);
          lastLineBlank = true;
          continue;
        }
        line = callout[2];
      }
    }
    // A divider separates things; it is never content. Without this, a "---" between the
    // method and the notes was read as one more step.
    if (THEMATIC_BREAK_RE.test(line)) {
      closeStep();
      lastLineBlank = true;
      continue;
    }
    const h = line.match(HEADING_RE);
    if (h) {
      endSection();
      const level = h[1].length;
      const text = stripInline(h[2]);
      // "### Step 2: Prepare the tray" marks a step, not a group of steps.
      const stepHeading = section === "method" ? text.match(STEP_HEADING_RE) : null;
      if (stepHeading) {
        stepTitle = stepHeading[1].trim();
        lastLineBlank = true;
        continue;
      }
      const kind = headingKind(text, opts);
      if (!kind && level === 1 && !title) {
        title = text;
        // Anything above the title isn't its description.
        descriptionParas.splice(0, descriptionParas.length, []);
        if (section === "none") continue;
      }
      // Depth wins over name. "### Prep" inside "## Method" is a sub-group
      // called Prep, not a new Method section -- and since the heading lists
      // include words people also use as group names (Prep, Assembly, Storage),
      // checking the name first would tear a grouped recipe in half.
      if (section !== "none" && section !== "other" && level > sectionLevel) {
        group = text;
      } else {
        enterSection(kind ?? "other", level, at);
      }
      lastLineBlank = true;
      continue;
    }
    // A bold, shouty or colon-ended line naming a section we know about is
    // treated exactly like a real heading. See pseudoHeadingText.
    const pseudo = pseudoHeadingText(line);
    if (pseudo) {
      const kind = headingKind(stripInline(pseudo), opts);
      if (kind) {
        endSection();
        enterSection(kind, 2, at);
        if (kind !== "other") usedPseudoHeadings = true;
        lastLineBlank = true;
        continue;
      }
    }
    // A line that is only a section name, after a blank line ("Ingredients", "Method").
    if (lastLineBlank) {
      const kind = bareHeadingKind(line, opts);
      if (kind) {
        endSection();
        enterSection(kind, 2, at);
        lastLineBlank = true;
        continue;
      }
    }

    const blank = line.trim() === "";
    const li = line.match(LIST_RE);
    if (section === "none" || section === "other") {
      const m = !blank && !li ? metaLine(line) : null;
      if (m) meta[m.key] ??= m.value;
      else if (section === "none") {
        const para = descriptionParas[descriptionParas.length - 1];
        if (blank) {
          if (para.length) descriptionParas.push([]);
        } else if (!li && !LINKS_ONLY_RE.test(line)) para.push(stripInline(line));
        if (li) (/^\s*\d/.test(line) ? fallbackOrdered : fallbackBullets).push(li[2]);
      }
      lastLineBlank = blank;
      continue;
    }
    if (section === "ingredients") {
      const block = ingredientStarts.length;
      const rule = line.includes("|") && TABLE_RULE_RE.test(line);
      const row = rule ? null : tableIngredient(line);
      if (rule || row !== null) {
        if (row) rawIngredients.push({ text: row, group, block });
      } else if (li && li[2].trim()) {
        const label = groupLabel(li[2], true);
        if (label) group = label;
        else rawIngredients.push({ text: li[2], group, block });
      } else if (!blank) {
        // "For the sauce:" or "**Marinade**" on a line of its own names the group that follows.
        const label = groupLabel(line, false);
        if (label) group = label;
        // An ingredient list pasted without bullets -- one per line -- is common.
        // Held aside rather than trusted, and only used below if the section
        // produced no real list items at all, so a stray sentence under a proper
        // bulleted list can't sneak in as an ingredient.
        else if (line.trim().length <= 100) plainIngredients.push({ text: line.trim(), group, block });
      }
      lastLineBlank = blank;
      continue;
    }
    if (section === "method") {
      if (blank) {
        lastLineBlank = true;
        continue;
      }
      const indent = li ? li[1].length : (line.match(/^\s*/) as RegExpMatchArray)[0].length;
      const current = openStep as (RawLine & { fromList: boolean }) | null;
      if (li && indent < 2) {
        newStep(stripStepPrefix(li[2]), true);
      } else if (indent >= 2 && current) {
        current.text += li ? "\n" + li[2] : " " + line.trim();
      } else if (current && !lastLineBlank) {
        // Lines with no blank between them are one paragraph in markdown. A recipe pasted as
        // text puts each step on its own line, though, so a line starting a new sentence
        // after one that finished is a step of its own. Under a list item it stays part of it.
        const sentenceBreak = /[.!?)]["'”’*_]*$/.test(lastMethodLine) && /^[*_"“‘']*\p{Lu}/u.test(line.trim());
        if (!current.fromList && sentenceBreak) newStep(stripStepPrefix(line.trim()), false);
        else current.text += " " + line.trim();
      } else {
        // A method written as paragraphs rather than a list: each block
        // separated by a blank line becomes its own step.
        newStep(stripStepPrefix(line.trim()), false);
      }
      lastMethodLine = line.trim();
      lastLineBlank = false;
      continue;
    }
    if (section === "notes") {
      if (!blank) notes.push(stripInline(li ? li[2] : line.trim()));
      lastLineBlank = blank;
      continue;
    }
    lastLineBlank = blank;
  }
  endSection();

  // Unbulleted ingredient lines, only if the section gave us nothing better.
  if (!rawIngredients.length && plainIngredients.length) rawIngredients.push(...plainIngredients);
  ({ ingredients: rawIngredients, steps: rawSteps } = dropDuplicateLists(rawIngredients, rawSteps, ingredientStarts, methodStarts));

  if (!rawIngredients.length && !rawSteps.length) {
    for (const b of fallbackBullets) rawIngredients.push({ text: b, group: "", block: 0 });
    for (const s of fallbackOrdered) rawSteps.push({ text: s, group: "", block: 0 });
    if (rawIngredients.length || rawSteps.length) {
      warnings.push('No "Ingredients" or "Method" heading found, so bullet points were read as ingredients and numbered items as steps. "Tidy this recipe" can fix the formatting for you.');
    }
  }
  if (!rawIngredients.length) warnings.push('No ingredients found. Add an "## Ingredients" heading followed by a bullet list, or run "Tidy this recipe".');
  if (!rawSteps.length) warnings.push('No steps found. Add a "## Method" heading followed by a numbered list, or run "Tidy this recipe".');
  if (usedPseudoHeadings && rawIngredients.length && rawSteps.length) {
    warnings.push('Read a bold or plain-text line as a section heading. "Tidy this recipe" will turn these into proper "## Ingredients" and "## Method" headings.');
  }
  const only = rawSteps.length === 1 ? rawSteps[0].text : "";
  if (only.length >= 200 && (only.match(/[.!?](?:\s|$)/g) ?? []).length >= 3) {
    warnings.push('The method is one long paragraph, so cooking mode shows it as a single step. "Tidy this recipe" can split it into steps.');
  }

  const ingredients = rawIngredients.map((r, i) => parseIngredientLine(r.text, r.group, i));
  const groups: IngredientGroup[] = [];
  for (const ing of ingredients) {
    let g = groups.find((x) => x.name === ing.group);
    if (!g) {
      g = { name: ing.group, items: [] };
      groups.push(g);
    }
    g.items.push(ing);
  }
  const index = buildAliasIndex(ingredients);
  const spent = new Set<number>();
  const steps = rawSteps.map((r, i) => buildStep(i, r.group, r.text, ingredients, index, opts.autoDetectIngredients, warnings, spent));

  const servingsText = fmString(fm, SERVINGS_KEYS) || meta.servings || "";
  const servings = servingsText ? firstNumber(servingsText) : null;
  const finalTitle = fmString(fm, ["title"]) || title || opts.fallbackTitle;

  // The description: the frontmatter's if it has one (Web Clipper writes it), otherwise the
  // text before the first section. A first line that only repeats the title is left out,
  // and a long story (a blog post) is cut to its opening paragraphs.
  const titles = new Set([finalTitle, title, opts.fallbackTitle].filter(Boolean).map(normalise));
  const paras = descriptionParas.map((p) => p.join(" ").trim()).filter((p) => p && !titles.has(normalise(p)));
  let description = paras.join(" ");
  if (description.length > 800) {
    description = paras[0];
    for (const p of paras.slice(1)) {
      if (description.length + p.length + 1 > 800) break;
      description += " " + p;
    }
  }

  return {
    title: finalTitle,
    servings,
    servingsText,
    prep: timeString(fmString(fm, ["prep", "prep_time", "prepTime", "preptime", "preparation", "preparation_time"]) || meta.prep || ""),
    cook: timeString(fmString(fm, ["cook", "cook_time", "cookTime", "cooktime", "cooking", "cooking_time"]) || meta.cook || ""),
    total: timeString(fmString(fm, TOTAL_TIME_KEYS) || meta.total || ""),
    source: fmString(fm, ["source", "url", "link"]) || meta.source || "",
    description: fmString(fm, ["description", "summary"]) || description.trim(),
    ingredients,
    ingredientGroups: groups,
    steps,
    notes,
    warnings,
  };
}
