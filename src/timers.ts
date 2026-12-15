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
  };
}

/** Owns every running timer in the plugin so they survive view re-renders. */
export class TimerManager {
  private timers: Timer[] = [];
  private listeners = new Set<() => void>();
  private nextId = 1;
  private interval: number | null = null;
  private audio: AudioContext | null = null;
  soundEnabled = true;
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

  addMinute(id: number): void {
    const t = this.find(id);
    if (!t) return;
    if (t.done) {
      t.done = false;
      t.finishedAt = undefined;
      t.remaining = 60;
      t.endsAt = Date.now() + 60_000;
      this.ensureTicking();
    } else if (t.endsAt !== null) {
      t.endsAt += 60_000;
    } else {
      t.remaining += 60;
    }
    t.total += 60;
    this.changed();
  }

  remove(id: number): void {
    this.timers = this.timers.filter((t) => t.id !== id);
    this.changed();
    if (!this.timers.some((t) => !t.done)) this.stopTicking();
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
          this.finish(t, now - ended, false);
        }
      }
      this.timers.push(t);
    }
    this.nextId = Math.max(this.nextId, ...this.timers.map((t) => t.id + 1));
    if (this.timers.some((t) => !t.done && t.endsAt !== null)) this.ensureTicking();
    this.changed();
  }

  destroy(): void {
    this.onSave = null;
    this.stopTicking();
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

  private stopTicking(): void {
    if (this.interval !== null) window.clearInterval(this.interval);
    this.interval = null;
  }

  private tick(): void {
    let anyRunning = false;
    let anyFinished = false;
    const now = Date.now();
    for (const t of this.timers) {
      if (t.done || t.endsAt === null) continue;
      if (now >= t.endsAt) {
        t.done = true;
        t.remaining = 0;
        t.finishedAt = t.endsAt;
        // Late when the phone was locked or Obsidian was in the background: the phone pauses it.
        this.finish(t, now - t.endsAt, true);
        anyFinished = true;
      } else {
        anyRunning = true;
      }
    }
    if (anyFinished) this.changed();
    else this.emit();
    if (!anyRunning) this.stopTicking();
  }

  private finish(t: Timer, lateMs: number, sound: boolean): void {
    const late = lateMs >= LATE_MS && t.finishedAt ? `, finished ${finishedAgo(lateMs, t.finishedAt)}` : "";
    new Notice(`Timer done: ${t.label} (step ${t.stepIndex + 1})${late}`, 0);
    if (sound && this.soundEnabled) this.chime();
  }

  private changed(): void {
    this.emit();
    this.onSave?.(this.snapshot());
  }

  private chime(): void {
    try {
      if (!this.audio) this.audio = new AudioContext();
      const ctx = this.audio;
      if (ctx.state === "suspended") void ctx.resume();
      const start = ctx.currentTime + 0.02;
      for (let i = 0; i < 4; i++) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = i % 2 === 0 ? 880 : 1175;
        const t0 = start + i * 0.32;
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(0.35, t0 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.28);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.3);
      }
    } catch (e) {
      console.debug("Culinarian: unable to play chime", e);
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
