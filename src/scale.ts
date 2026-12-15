/** Quantity parsing, scaling and formatting. Pure functions, no Obsidian imports. */

export interface Quantity {
  value: number;
  /** Upper bound of a range such as "2-3 tbsp", or null. */
  high: number | null;
  unit: string;
}

const VULGAR: Record<string, number> = {
  "½": 0.5, "⅓": 1 / 3, "⅔": 2 / 3, "¼": 0.25, "¾": 0.75,
  "⅛": 0.125, "⅜": 0.375, "⅝": 0.625, "⅞": 0.875,
  "⅕": 0.2, "⅖": 0.4, "⅗": 0.6, "⅘": 0.8, "⅙": 1 / 6, "⅚": 5 / 6,
};

/** Regex source matching a number: "1 1/2", "1 ½", "3/4", "2.5", "1½", "½". */
export const NUM_SRC = String.raw`(?:\d+\s+\d+\/\d+|\d+\s+[½⅓⅔¼¾⅛⅜⅝⅞⅕⅖⅗⅘⅙⅚]|\d+\/\d+|\d+(?:[.,]\d+)?[½⅓⅔¼¾⅛⅜⅝⅞⅕⅖⅗⅘⅙⅚]?|[½⅓⅔¼¾⅛⅜⅝⅞⅕⅖⅗⅘⅙⅚])`;

export function parseNumber(token: string): number | null {
  const t = token.trim();
  if (!t) return null;
  const mixed = t.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const frac = t.match(/^(\d+)\/(\d+)$/);
  if (frac) return Number(frac[2]) === 0 ? null : Number(frac[1]) / Number(frac[2]);
  // "1½" and "1 ½" (American recipes often put a space before the fraction).
  const withVulgar = t.match(/^(\d*(?:[.,]\d+)?)\s*([½⅓⅔¼¾⅛⅜⅝⅞⅕⅖⅗⅘⅙⅚])$/);
  if (withVulgar) {
    const whole = withVulgar[1] ? Number(withVulgar[1].replace(",", ".")) : 0;
    return whole + VULGAR[withVulgar[2]];
  }
  const n = Number(t.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/** Units the ingredient parser recognises, longest forms first where it matters. */
export const UNITS = [
  "tablespoons", "tablespoon", "teaspoons", "teaspoon", "tbsps", "tbsp", "tsps", "tsp", "tbs",
  "kilograms", "kilogram", "kgs", "kg", "grams", "gram", "g", "milligrams", "mg",
  "millilitres", "milliliters", "millilitre", "milliliter", "ml", "litres", "liters", "litre", "liter", "l", "cl", "dl",
  "fl oz", "fluid ounces", "fluid ounce", "ounces", "ounce", "oz", "pounds", "pound", "lbs", "lb",
  "cups", "cup", "pints", "pint", "quarts", "quart", "gallons", "gallon",
  "pinches", "pinch", "handfuls", "handful", "cloves", "clove", "tins", "tin", "cans", "can", "jars", "jar",
  "packs", "pack", "packets", "packet", "sachets", "sachet", "bunches", "bunch", "sprigs", "sprig",
  "stalks", "stalk", "sticks", "stick", "slices", "slice", "pieces", "piece", "knobs", "knob",
  "splashes", "splash", "dashes", "dash", "drizzle", "glasses", "glass", "sheets", "sheet",
  "rashers", "rasher", "fillets", "fillet", "leaves", "leaf", "heads", "head", "drops", "drop",
  "cubes", "cube", "blocks", "block", "balls", "ball", "wedges", "wedge", "squares", "square",
  "bottles", "bottle", "cartons", "carton", "punnets", "punnet", "bags", "bag", "portions", "portion",
  "servings", "serving", "scoops", "scoop", "shots", "shot", "thumbs", "thumb", "inches", "inch", "cm", "mm",
  "batches", "batch",
  // German spoons and pinches: EL (Esslöffel), TL (Teelöffel), Prise.
  "el", "tl", "prisen", "prise",
];

const ABBREVIATIONS = new Set([
  "tbsp", "tbsps", "tbs", "tsp", "tsps", "kg", "kgs", "g", "mg", "ml", "l", "cl", "dl", "oz", "fl oz", "lb", "lbs", "cm", "mm",
  "el", "tl",
]);

const IRREGULAR_PLURAL: Record<string, string> = {
  leaf: "leaves", pinch: "pinches", bunch: "bunches", dash: "dashes", splash: "splashes", batch: "batches",
  glass: "glasses", inch: "inches", punnet: "punnets", prise: "prisen",
};
const IRREGULAR_SINGULAR: Record<string, string> = Object.fromEntries(
  Object.entries(IRREGULAR_PLURAL).map(([s, p]) => [p, s]),
);

export function singularUnit(unit: string): string {
  // "large handfuls", "small bunches": only the last word changes.
  const sp = unit.lastIndexOf(" ");
  if (sp > 0 && !ABBREVIATIONS.has(unit.toLowerCase())) return unit.slice(0, sp + 1) + singularUnit(unit.slice(sp + 1));
  const u = unit.toLowerCase();
  if (ABBREVIATIONS.has(u)) return unit;
  if (IRREGULAR_SINGULAR[u]) return IRREGULAR_SINGULAR[u];
  if (u.endsWith("s") && !u.endsWith("ss")) return unit.slice(0, -1);
  return unit;
}

export function pluralUnit(unit: string): string {
  const sp = unit.lastIndexOf(" ");
  if (sp > 0 && !ABBREVIATIONS.has(unit.toLowerCase())) return unit.slice(0, sp + 1) + pluralUnit(unit.slice(sp + 1));
  const u = unit.toLowerCase();
  if (ABBREVIATIONS.has(u)) return unit;
  const sing = singularUnit(u);
  if (IRREGULAR_PLURAL[sing]) return IRREGULAR_PLURAL[sing];
  if (sing.endsWith("s")) return sing;
  return sing + "s";
}

const FRACTIONS: [number, string][] = [
  [0.125, "⅛"], [0.2, "⅕"], [0.25, "¼"], [1 / 3, "⅓"], [0.375, "⅜"], [0.4, "⅖"], [0.5, "½"],
  [0.6, "⅗"], [0.625, "⅝"], [2 / 3, "⅔"], [0.75, "¾"], [0.8, "⅘"], [0.875, "⅞"],
];

/** Units measured on a scale or a jug. These read as decimals ("1.4 litres"), never as glyphs. */
const METRIC_UNITS = new Set([
  "g", "gram", "grams", "kg", "kgs", "kilogram", "kilograms", "mg", "milligram", "milligrams",
  "ml", "millilitre", "millilitres", "milliliter", "milliliters", "l", "litre", "litres", "liter", "liters",
  "cl", "dl", "cm", "mm",
]);

export function isMetricUnit(unit: string): boolean {
  return METRIC_UNITS.has(unit.trim().toLowerCase());
}

/**
 * Human-friendly number: whole numbers stay whole, small fractions become glyphs.
 * With `decimal` set (metric units), the fraction stays a decimal: 1.4, 2.1, 0.25.
 */
/**
 * How an amount is written. Grams and millilitres are weighed or poured, so they read as
 * whole numbers or one decimal; kilos and litres keep two decimals (0.75 litres). Spoons and cups use the fractions a measuring spoon has. Counts
 * (onions, eggs, tins) use any common fraction.
 */
export type NumberStyle = "metric" | "metric-large" | "spoon" | "count";

const LARGE_METRIC_UNITS = new Set(["kg", "kgs", "kilogram", "kilograms", "l", "litre", "litres", "liter", "liters"]);
const SPOON_UNITS = new Set([
  "tsp", "tsps", "teaspoon", "teaspoons", "tbsp", "tbsps", "tbs", "tablespoon", "tablespoons", "cup", "cups", "el", "tl",
]);
const SPOON_FRACTIONS = FRACTIONS.filter(([v]) => [0.125, 0.25, 1 / 3, 0.375, 0.5, 0.625, 2 / 3, 0.75, 0.875].includes(v));

export function numberStyle(unit: string): NumberStyle {
  const u = unit.trim().toLowerCase().split(/\s+/).pop() ?? "";
  if (LARGE_METRIC_UNITS.has(u)) return "metric-large";
  if (METRIC_UNITS.has(u)) return "metric";
  if (SPOON_UNITS.has(u)) return "spoon";
  return "count";
}

export function formatNumber(n: number, style: NumberStyle | boolean = "count"): string {
  const mode: NumberStyle = style === true ? "metric" : style === false ? "count" : style;
  if (!Number.isFinite(n)) return "";
  if (n < 0) return "-" + formatNumber(-n, mode);
  const rounded = Math.round(n);
  if (rounded > 0 && Math.abs(n - rounded) < 0.03) return String(rounded);
  if (mode === "metric-large") return String(n >= 100 ? rounded : Math.round(n * 100) / 100);
  if (mode === "metric") {
    // Nobody weighs 66.7g of cheese: whole numbers from 10 up, one decimal below.
    if (n >= 10) return String(rounded);
    return String(Math.round(n * 10) / 10);
  }
  if (n >= 10) {
    // Large counts and spoonfuls go to the nearest half.
    const half = Math.round(n * 2) / 2;
    return half % 1 ? `${Math.floor(half)}½` : String(half);
  }
  // Below ten, the nearest fraction (or whole number) always wins, so scaling never
  // shows a decimal such as "0.56 tsp". Spoons skip fifths, which no spoon measures.
  const whole = Math.floor(n);
  const frac = n - whole;
  const options: [number, string][] = [[0, ""], ...(mode === "spoon" ? SPOON_FRACTIONS : FRACTIONS), [1, ""]];
  let best = options[0];
  // A tie rounds up: ¾ tsp at three quarters is ¼ tsp less a bit, so ¼ rather than ⅛.
  for (const o of options) if (Math.abs(frac - o[0]) <= Math.abs(frac - best[0]) + 1e-9) best = o;
  const w = whole + (best[0] === 1 ? 1 : 0);
  let glyph = best[0] === 1 ? "" : best[1];
  if (w === 0 && !glyph) glyph = (mode === "spoon" ? SPOON_FRACTIONS : FRACTIONS)[0][1]; // never show 0
  return w ? `${w}${glyph}` : glyph;
}

export function scaleQuantity(q: Quantity, factor: number): Quantity {
  if (factor === 1) return q;
  return { value: q.value * factor, high: q.high === null ? null : q.high * factor, unit: q.unit };
}

export function formatQuantity(q: Quantity | null, factor = 1): string {
  if (!q) return "";
  const s = scaleQuantity(q, factor);
  const style = numberStyle(s.unit);
  const num = s.high === null ? formatNumber(s.value, style) : `${formatNumber(s.value, style)}-${formatNumber(s.high, style)}`;
  if (!s.unit) return num;
  const ref = s.high === null ? s.value : s.high;
  let unit = s.unit;
  // The unit follows the number shown, including a part of the whole: half of "2 tins"
  // is "½ tin". Abbreviations never change.
  if (!ABBREVIATIONS.has(unit.toLowerCase())) {
    unit = ref > 1 ? pluralUnit(unit) : singularUnit(unit);
  }
  return `${num} ${unit}`;
}
