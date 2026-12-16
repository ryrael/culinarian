// Checks how finished timers behave: the alert, the chimes while it stands, more time, and the
// alert clearing itself. Runs src/timers.ts with a stand-in for Obsidian's Notice and a clock the
// test moves by hand. Run with `npm test`.
import { build } from "esbuild";
import { rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(tmpdir(), `culinarian-timers-${process.pid}.cjs`);
const obsidian = {
  name: "obsidian-stand-in",
  setup(b) {
    b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stand-in" }));
    b.onLoad({ filter: /.*/, namespace: "stand-in" }, () => ({
      loader: "js",
      contents: `export class Notice { constructor(message) { this.message = message; this.hidden = false; globalThis.NOTICES.push(this); } hide() { this.hidden = true; } }
export function moment() { return { format: () => "12:00" }; }`,
    }));
  },
};
await build({ entryPoints: [path.join(root, "src", "timers.ts")], bundle: true, platform: "node", format: "cjs", outfile: out, logLevel: "warning", plugins: [obsidian] });

globalThis.NOTICES = [];
globalThis.window = { setInterval: () => 1, clearInterval: () => undefined };
let NOW = 1_000_000;
Date.now = () => NOW;
const { TimerManager, CHIME_AT_MS } = createRequire(import.meta.url)(out);
rmSync(out);

let failures = 0;
let checked = 0;
function check(label, got, want) {
  checked++;
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) {
    failures++;
    console.log(`  FAIL ${label}\n       got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`);
  }
}

// A manager whose chime is counted rather than played.
function manager(minutes = 5) {
  NOTICES = [];
  const tm = new TimerManager();
  tm.setAlertMinutes(minutes);
  tm.chimed = 0;
  tm.chime = () => tm.chimed++;
  return tm;
}
const at = (tm, ms) => { NOW = ms; tm.tick(ms); };
const MIN = 60_000;

// 1. A timer finishes: one notice, one chime, and it stays up as an alert.
let tm = manager();
NOW = 0;
let t = tm.start("10 minutes", 600, "Bolognese.md", 4);
at(tm, 599_000);
check("still running a second before the end", [t.done, tm.chimed, NOTICES.length], [false, 0, 0]);
at(tm, 600_000);
check("finished: one notice, one chime", [t.done, tm.chimed, NOTICES.length, NOTICES[0].message], [true, 1, 1, "Timer done: 10 minutes (step 5)"]);
check("it clears in 5 minutes", tm.clearsIn(t), 300);

// 2. The chime comes again while the alert stands, then stops.
at(tm, 600_000 + 29_000);
check("no second chime before 30 seconds", tm.chimed, 1);
at(tm, 600_000 + CHIME_AT_MS[1]);
check("second chime at 30 seconds", tm.chimed, 2);
at(tm, 600_000 + CHIME_AT_MS[2]);
check("third chime at a minute", tm.chimed, 3);
at(tm, 600_000 + 2 * MIN);
check("then quiet", tm.chimed, 3);

// 3. Left alone, the alert clears itself and its notice goes.
at(tm, 600_000 + 5 * MIN - 1000);
check("still up a second before", [tm.list().length, tm.clearsIn(t)], [1, 1]);
at(tm, 600_000 + 5 * MIN);
check("cleared after 5 minutes, notice taken down", [tm.list().length, NOTICES[0].hidden], [0, true]);

// 4. More time on a finished timer starts it again and takes the alert down.
tm = manager();
NOW = 0;
t = tm.start("2 minutes", 120, "Bolognese.md", 0);
at(tm, 120_000);
tm.addTime(t.id, 300);
check("+5 on a finished timer runs again for 5 minutes", [t.done, tm.remainingSeconds(t), NOTICES[0].hidden, tm.clearsIn(t)], [false, 300, true, null]);
at(tm, 150_000);
check("no chime from the old alert", tm.chimed, 1);
at(tm, 420_000);
check("finishes again with a new alert and chime", [t.done, tm.chimed, NOTICES.length, NOTICES[1].hidden], [true, 2, 2, false]);
tm.addTime(t.id, 60);
check("+1 still works the same way", [t.done, tm.remainingSeconds(t)], [false, 60]);
tm.addTime(t.id, 60);
check("+1 on a running timer adds a minute", tm.remainingSeconds(t), 120);

// 5. Dismissing a finished timer takes its notice down and stops its chimes.
tm = manager();
NOW = 0;
t = tm.start("1 minute", 60, "Bolognese.md", 2);
at(tm, 60_000);
tm.remove(t.id);
at(tm, 90_000);
check("dismissed: gone, notice down, no second chime", [tm.list().length, NOTICES[0].hidden, tm.chimed], [0, true, 1]);

// 6. "Never": the alert stays until dismissed, and the chimes still stop.
tm = manager(0);
NOW = 0;
t = tm.start("1 minute", 60, "Bolognese.md", 2);
at(tm, 60_000);
at(tm, 60_000 + CHIME_AT_MS[1]);
at(tm, 60_000 + CHIME_AT_MS[2]);
at(tm, 60_000 + 30 * MIN);
check("never clears: still up after 30 minutes, three chimes", [tm.list().length, tm.chimed, tm.clearsIn(t), NOTICES[0].hidden], [1, 3, null, false]);
tm.setAlertMinutes(5);
at(tm, 60_000 + 30 * MIN + 500);
check("a shorter setting clears an alert that has stood longer", tm.list().length, 0);

// 7. With the sound off, no chimes, and the alert still clears.
tm = manager();
tm.soundEnabled = false;
NOW = 0;
t = tm.start("1 minute", 60, "Bolognese.md", 2);
for (const ms of [60_000, 90_000, 120_000, 60_000 + 5 * MIN]) at(tm, ms);
check("sound off: no chime, cleared", [tm.chimed, tm.list().length], [0, 0]);

// 8. After Obsidian was closed: what was saved comes back sensibly.
const saved = (timers) => ({ savedAt: 0, timers });
const base = { label: "x", total: 60, remaining: 0, filePath: "a.md", stepIndex: 0 };
tm = manager();
NOW = 10 * MIN;
tm.restore(saved([
  { ...base, id: 1, endsAt: null, done: true, finishedAt: 0, alertedAt: 0 },          // shown 10 minutes ago: gone
  { ...base, id: 2, endsAt: null, done: true, finishedAt: 7 * MIN, alertedAt: 8 * MIN }, // shown 2 minutes ago: 3 left
  { ...base, id: 3, endsAt: null, done: true, finishedAt: 9 * MIN },                    // saved before alerts had a time
  { ...base, id: 4, endsAt: 9 * MIN, done: false, remaining: 60 },                     // ran out while closed
]), NOW);
const ids = tm.list().map((x) => x.id);
check("the alert shown 10 minutes ago has gone", ids, [2, 3, 4]);
check("the others clear in their own time", tm.list().map((x) => tm.clearsIn(x)), [180, 300, 300]);
check("the one that ran out while closed gets its notice but no chime", [NOTICES.length, tm.chimed, NOTICES[0].message], [1, 0, "Timer done: x (step 1), finished 1 min ago"]);

// 9. The chime itself builds three notes of three parts each, and stays well under full volume.
tm = new TimerManager();
const made = { osc: 0, peak: 0 };
globalThis.AudioContext = class {
  constructor() { this.currentTime = 0; this.state = "running"; this.destination = {}; }
  createOscillator() { made.osc++; return { frequency: {}, connect: (g) => g, start() {}, stop() {} }; }
  createGain() {
    return {
      gain: { value: 1, setValueAtTime() {}, exponentialRampToValueAtTime(v) { made.peak = Math.max(made.peak, v); } },
      connect: (n) => n,
    };
  }
};
tm.chime();
check("nine sine parts: three notes, each with two overtones", made.osc, 9);
check("loudest part is soft", made.peak <= 0.6, true);

console.log(`${checked} timer checks, ${failures} failed`);
process.exit(failures ? 1 : 0);
