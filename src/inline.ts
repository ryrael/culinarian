/** Minimal inline markdown renderer for step and note text. */

const TOKEN_RE = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*|_[^_\n]+_|`[^`]+`|==[^=]+==|\[\[[^\]]+\]\]|\[[^\]]+\]\([^)]*\)|\n)/g;

export function renderInline(parent: HTMLElement, text: string): void {
  let last = 0;
  let m: RegExpExecArray | null;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(text)) !== null) {
    if (m.index > last) parent.appendText(text.slice(last, m.index));
    const tok = m[0];
    if (tok === "\n") parent.createEl("br");
    else if (tok.startsWith("**") || tok.startsWith("__")) parent.createEl("strong", { text: tok.slice(2, -2) });
    else if (tok.startsWith("`")) parent.createEl("code", { text: tok.slice(1, -1) });
    else if (tok.startsWith("==")) parent.createEl("mark", { text: tok.slice(2, -2) });
    else if (tok.startsWith("[[")) {
      const inner = tok.slice(2, -2);
      const bar = inner.indexOf("|");
      parent.appendText(bar === -1 ? inner : inner.slice(bar + 1));
    } else if (tok.startsWith("[")) {
      const close = tok.indexOf("](");
      parent.appendText(tok.slice(1, close));
    } else parent.createEl("em", { text: tok.slice(1, -1) });
    last = m.index + tok.length;
  }
  if (last < text.length) parent.appendText(text.slice(last));
}

export type Wrap = "strong" | "em" | "mark";
const MARKERS: [string, Wrap][] = [["**", "strong"], ["__", "strong"], ["==", "mark"], ["*", "em"]];
// Code and links keep their characters as written, so markers inside them are not markup.
const MASK_RE = /`[^`]+`|\[\[[^\]]+\]\]|\[[^\]]+\]\([^)]*\)/g;

interface Mark {
  at: number;
  len: number;
  marker: string;
  wrap: Wrap;
}

/**
 * A step is cut into pieces (text, ingredient chips, timers). Bold that runs across a chip
 * or a timer ("Bake for **25-30 minutes**") showed its asterisks when each piece was
 * rendered alone, and a piece that closed one bold and opened another paired them the
 * wrong way round. This pairs bold, italic and highlight markers over the whole step,
 * drops them, and returns each piece with the wrappers that cover it. Links, code and
 * line breaks are left for renderInline.
 */
export function spanMarkup<T extends { text: string }>(
  pieces: T[],
  isText: (p: T) => boolean,
): { piece: T; text: string; wraps: Wrap[] }[] {
  const starts: number[] = [];
  let scan = "";
  for (const p of pieces) {
    starts.push(scan.length);
    scan += isText(p) ? p.text.replace(MASK_RE, (t) => "x".repeat(t.length)) : "x".repeat(p.text.length);
  }
  const marks: Mark[] = [];
  for (let g = 0; g < scan.length; ) {
    const hit = MARKERS.find(([m]) => scan.startsWith(m, g));
    if (!hit) {
      g++;
      continue;
    }
    marks.push({ at: g, len: hit[0].length, marker: hit[0], wrap: hit[1] });
    g += hit[0].length;
  }
  // An opener has text straight after it, a closer has text straight before it, as in
  // Markdown, so "5 * 3" stays a sum.
  const pairs: [Mark, Mark][] = [];
  const open = new Map<string, Mark>();
  for (const m of marks) {
    const before = scan[m.at - 1] ?? " ";
    const after = scan[m.at + m.len] ?? " ";
    const o = open.get(m.marker);
    if (o && !/\s/.test(before)) {
      pairs.push([o, m]);
      open.delete(m.marker);
    } else if (!/\s/.test(after)) open.set(m.marker, m);
  }
  const cutAt = new Map<number, number>();
  const ranges = pairs
    .map(([o, c]) => {
      cutAt.set(o.at, o.len);
      cutAt.set(c.at, c.len);
      return { from: o.at + o.len, to: c.at, wrap: o.wrap };
    })
    .sort((a, b) => a.from - b.from || b.to - a.to);
  const wrapsAt = (g: number) => ranges.filter((r) => g >= r.from && g < r.to).map((r) => r.wrap);
  const out: { piece: T; text: string; wraps: Wrap[] }[] = [];
  pieces.forEach((p, i) => {
    const s0 = starts[i];
    if (!isText(p)) {
      out.push({ piece: p, text: p.text, wraps: wrapsAt(s0) });
      return;
    }
    let pos = 0;
    const flush = (end: number) => {
      if (end > pos) out.push({ piece: p, text: p.text.slice(pos, end), wraps: wrapsAt(s0 + pos) });
    };
    for (let k = 0; k < p.text.length; k++) {
      const len = cutAt.get(s0 + k);
      if (len === undefined) continue;
      flush(k);
      pos = k + len;
      k += len - 1;
    }
    flush(p.text.length);
  });
  return out;
}
