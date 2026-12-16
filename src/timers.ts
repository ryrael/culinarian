import { Notice, moment } from "obsidian";

export interface Timer {
  id: number;
  label: string;
  /** Total length in seconds, including added minutes. */
  total: number;
  /** Epoch ms when it finishes, or null while paused. */
  endsAt: number | null;
  /** Seconds left while paused. */
  remaining: number;
  done: boolean;
  filePath: string;
  stepIndex: number;
  /** Epoch ms when it finished. */
  finishedAt?: number;
  /** Epoch ms when its finish was shown, which can be later than finishedAt. The alert clears itself counting from here. */
  alertedAt?: number;
}

/** What is kept on the device, so the timer bar comes back after the phone closed Obsidian. */
export interface SavedTimers {
  savedAt: number;
  timers: Timer[];
}

/** A timer that ended longer ago than this is old news by the time Obsidian opens again. */
const KEEP_FINISHED_MS = 60 * 60 * 1000;
/** How long a paused timer is kept while Obsidian is closed. */
const KEEP_PAUSED_MS = 12 * 60 * 60 * 1000;
/** Noticed this late, a timer finished while the phone was locked or Obsidian was in the background. */
const LATE_MS = 60 * 1000;
/** When the chime plays while a finished timer's alert stands, counted from the alert: at once, then twice more. */
export const CHIME_AT_MS = [0, 30_000, 60_000];
/** How long a finished timer stays up as an alert unless a setting says otherwise. 0 keeps it until dismissed. */
export const DEFAULT_ALERT_MINUTES = 5;

function finishedAgo(lateMs: number, endedAt: number): string {
  const min = Math.round(lateMs / 60_000);
  return min < 60 ? `${min} min ago` : `at ${moment(endedAt).format("LT")}`;
}

/** A saved timer, checked field by field: the stored copy could come from an older version. */
function savedTimer(raw: unknown): Timer | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  if (!num(r.id) || typeof r.label !== "string" || !num(r.total) || !num(r.remaining)) return null;
  if (!(r.endsAt === null || num(r.endsAt)) || typeof r.done !== "boolean") return null;
  if (typeof r.filePath !== "string" || !num(r.stepIndex)) return null;
  return {
    id: r.id as number,
    label: r.label,
    total: r.total as number,
    endsAt: r.endsAt as number | null,
    remaining: r.remaining as number,
    done: r.done,
    filePath: r.filePath,
    stepIndex: r.stepIndex as number,
    finishedAt: num(r.finishedAt) ? (r.finishedAt as number) : undefined,
    alertedAt: num(r.alertedAt) ? (r.alertedAt as number) : undefined,
  };
}

/** Owns every running timer in the plugin so they survive view re-renders. */
export class TimerManager {
  private timers: Timer[] = [];
  private listeners = new Set<() => void>();
  private nextId = 1;
  private interval: number | null = null;
  private audio: AudioContext | null = null;
  /** The "Timer done" notice of each finished timer, closed with its alert. */
  private notices = new Map<number, Notice>();
  /** How many chimes each finished timer has had, of CHIME_AT_MS. */
  private chimes = new Map<number, number>();
  soundEnabled = true;
  /** Minutes a finished timer stays up as an alert before it clears itself. 0 keeps it until dismissed. */
  private alertMs = DEFAULT_ALERT_MINUTES * 60_000;
  /** Called when a timer starts, changes, finishes or goes; not on every tick. */
  onSave: ((saved: SavedTimers) => void) | null = null;

  list(filePath?: string): Timer[] {
    return filePath ? this.timers.filter((t) => t.filePath === filePath) : [...this.timers];
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Must be called from a user gesture so mobile browsers allow audio later. */
  primeAudio(): void {
    if (!this.soundEnabled) return;
    try {
      if (!this.audio) this.audio = new AudioContext();
      if (this.audio.state === "suspended") void this.audio.resume();
    } catch {
      this.audio = null;
    }
  }

  start(label: string, seconds: number, filePath: string, stepIndex: number): Timer {
    this.primeAudio();
    const t: Timer = {
      id: this.nextId++,
      label,
      total: seconds,
      endsAt: Date.now() + seconds * 1000,
      remaining: seconds,
      done: false,
      filePath,
      stepIndex,
    };
    this.timers.push(t);
    this.ensureTicking();
    this.changed();
    return t;
  }

  pause(id: number): void {
    const t = this.find(id);
    if (!t || t.done || t.endsAt === null) return;
    t.remaining = Math.max(0, Math.ceil((t.endsAt - Date.now()) / 1000));
    t.endsAt = null;
    this.changed();
  }

  resume(id: number): void {
    const t = this.find(id);
    if (!t || t.done || t.endsAt !== null) return;
    this.primeAudio();
    t.endsAt = Date.now() + t.remaining * 1000;
    this.ensureTicking();
    this.changed();
  }

  /** Sets how long a finished timer stays up; alerts already up count from when they were shown. */
  setAlertMinutes(minutes: number): void {
    this.alertMs = Math.max(0, minutes) * 60_000;
    if (this.needsTicking()) this.ensureTicking();
  }

  /** Seconds until a finished timer's alert clears itself, or null if it stays until dismissed. */
  clearsIn(t: Timer, now = Date.now()): number | null {
    if (!t.done || !this.alertMs || t.alertedAt === undefined) return null;
    return Math.max(0, Math.ceil((t.alertedAt + this.alertMs - now) / 1000));
  }

  /** More time on a timer. A finished one starts again with just that time, and its alert goes. */
  addTime(id: number, seconds: number): void {
    const t = this.find(id);
    if (!t || !(seconds > 0)) return;
    if (t.done) {
      this.closeAlert(t.id);
      t.done = false;
      t.finishedAt = undefined;
      t.alertedAt = undefined;
      t.remaining = seconds;
      t.endsAt = Date.now() + seconds * 1000;
      this.ensureTicking();
    } else if (t.endsAt !== null) {
      t.endsAt += seconds * 1000;
    } else {
      t.remaining += seconds;
    }
    t.total += seconds;
    this.changed();
  }

  addMinute(id: number): void {
    this.addTime(id, 60);
  }

  remove(id: number): void {
    this.closeAlert(id);
    this.timers = this.timers.filter((t) => t.id !== id);
    this.changed();
    if (!this.needsTicking()) this.stopTicking();
  }

  /** Keeps timers with their note when it, or a folder it's in, is renamed or moved. */
  renamePath(oldPath: string, newPath: string): void {
    let moved = false;
    for (const t of this.timers) {
      if (t.filePath === oldPath) t.filePath = newPath;
      else if (t.filePath.startsWith(oldPath + "/")) t.filePath = newPath + t.filePath.slice(oldPath.length);
      else continue;
      moved = true;
    }
    if (moved) this.changed();
  }

  snapshot(): SavedTimers {
    return { savedAt: Date.now(), timers: this.timers.map((t) => ({ ...t })) };
  }

  /**
   * Puts back what onSave stored, after the phone closed Obsidian in the background or it was
   * quit. Timers that ran out meanwhile get their notice now, saying when they finished.
   */
  restore(data: unknown, now = Date.now()): void {
    if (!data || typeof data !== "object") return;
    const saved = data as Partial<SavedTimers>;
    if (!Array.isArray(saved.timers)) return;
    const savedAt = typeof saved.savedAt === "number" ? saved.savedAt : 0;
    for (const raw of saved.timers) {
      const t = savedTimer(raw);
      if (!t || this.timers.some((x) => x.id === t.id)) continue;
      if (!t.done && t.endsAt === null) {
        if (now - savedAt > KEEP_PAUSED_MS) continue;
      } else {
        const ended = t.done ? (t.finishedAt ?? savedAt) : (t.endsAt as number);
        if (now - ended > KEEP_FINISHED_MS) continue;
        if (!t.done && ended <= now) {
          t.done = true;
          t.remaining = 0;
          t.finishedAt = ended;
          // No chime: a phone only allows sound after a tap, and this runs as Obsidian opens.
          this.finish(t, now - ended, false, now);
        } else if (t.done) {
          // Saved by a version that had no alert time: it counts from now.
          t.alertedAt ??= now;
          if (this.alertMs && now - t.alertedAt >= this.alertMs) continue;
        }
      }
      this.timers.push(t);
    }
    this.nextId = Math.max(this.nextId, ...this.timers.map((t) => t.id + 1));
    if (this.needsTicking()) this.ensureTicking();
    this.changed();
  }

  destroy(): void {
    this.onSave = null;
    this.stopTicking();
    for (const id of [...this.notices.keys()]) this.closeAlert(id);
    this.timers = [];
    this.listeners.clear();
    if (this.audio) void this.audio.close().catch(() => undefined);
    this.audio = null;
  }

  remainingSeconds(t: Timer): number {
    if (t.done) return 0;
    if (t.endsAt === null) return t.remaining;
    return Math.max(0, Math.ceil((t.endsAt - Date.now()) / 1000));
  }

  private find(id: number): Timer | undefined {
    return this.timers.find((t) => t.id === id);
  }

  private ensureTicking(): void {
    if (this.interval !== null) return;
    this.interval = window.setInterval(() => this.tick(), 500);
  }

  /** Something to watch: a running timer, or a finished one whose alert still has to chime or clear. */
  private needsTicking(): boolean {
    return this.timers.some(
      (t) => (!t.done && t.endsAt !== null) || (t.done && t.alertedAt !== undefined && (this.alertMs > 0 || this.chimes.has(t.id))),
    );
  }

  private stopTicking(): void {
    if (this.interval !== null) window.clearInterval(this.interval);
    this.interval = null;
  }

  private tick(now = Date.now()): void {
    let anyFinished = false;
    for (const t of this.timers) {
      if (t.done || t.endsAt === null) continue;
      if (now >= t.endsAt) {
        t.done = true;
        t.remaining = 0;
        t.finishedAt = t.endsAt;
        // Late when the phone was locked or Obsidian was in the background: the phone pauses it.
        this.finish(t, now - t.endsAt, true, now);
        anyFinished = true;
      }
    }
    // The chime again while an alert stands, so a timer that went off while you were away
    // from the hob is still heard; then quiet.
    for (const t of this.timers) {
      const played = this.chimes.get(t.id);
      if (!t.done || t.alertedAt === undefined || played === undefined) continue;
      if (played >= CHIME_AT_MS.length) {
        this.chimes.delete(t.id);
      } else if (now - t.alertedAt >= CHIME_AT_MS[played]) {
        this.chimes.set(t.id, played + 1);
        if (this.soundEnabled) this.chime();
      }
    }
    // An alert left alone clears itself.
    const gone = this.timers.filter((t) => this.clearsIn(t, now) === 0);
    for (const t of gone) this.closeAlert(t.id);
    if (gone.length) this.timers = this.timers.filter((t) => !gone.includes(t));
    if (anyFinished || gone.length) this.changed();
    else this.emit();
    if (!this.needsTicking()) this.stopTicking();
  }

  private finish(t: Timer, lateMs: number, sound: boolean, now: number): void {
    const late = lateMs >= LATE_MS && t.finishedAt ? `, finished ${finishedAgo(lateMs, t.finishedAt)}` : "";
    this.closeAlert(t.id);
    this.notices.set(t.id, new Notice(`Timer done: ${t.label} (step ${t.stepIndex + 1})${late}`, 0));
    t.alertedAt = now;
    if (sound) this.chimes.set(t.id, 0);
    this.ensureTicking();
  }

  /** Takes a finished timer's notice down and stops its chimes. */
  private closeAlert(id: number): void {
    this.notices.get(id)?.hide();
    this.notices.delete(id);
    this.chimes.delete(id);
  }

  private changed(): void {
    this.emit();
    this.onSave?.(this.snapshot());
  }

  /** A rising three-note bell (G, C, E), the last note left to ring out. */
  private chime(): void {
    try {
      if (!this.audio) this.audio = new AudioContext();
      const ctx = this.audio;
      if (ctx.state === "suspended") void ctx.resume();
      const start = ctx.currentTime + 0.03;
      const out = ctx.createGain();
      out.gain.value = 0.45;
      out.connect(ctx.destination);
      const notes = [783.99, 1046.5, 1318.51];
      notes.forEach((freq, i) => this.bell(ctx, out, freq, start + i * 0.16, i === notes.length - 1 ? 1.8 : 0.9));
    } catch (e) {
      console.debug("Culinarian: unable to play chime", e);
    }
  }

  /** One soft strike: the note, its octave and a faint bright overtone, each fading at its own pace. */
  private bell(ctx: AudioContext, out: AudioNode, freq: number, at: number, ring: number): void {
    const partials: [number, number, number][] = [
      [1, 0.6, ring],
      [2, 0.18, ring * 0.6],
      [3.01, 0.06, ring * 0.35],
    ];
    for (const [mult, level, decay] of partials) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq * mult;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(level, at + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + decay);
      osc.connect(gain).connect(out);
      osc.start(at);
      osc.stop(at + decay + 0.05);
    }
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(sec).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}
