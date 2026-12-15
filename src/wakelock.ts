/** Screen Wake Lock wrapper. Silently does nothing where the API is missing. */

interface WakeLockSentinelLike {
  released: boolean;
  release(): Promise<void>;
  addEventListener(type: "release", listener: () => void): void;
}

interface NavigatorWithWakeLock {
  wakeLock?: { request(type: "screen"): Promise<WakeLockSentinelLike> };
}

export class KeepAwake {
  /**
   * @param getDoc The document of the window the view is in. A view in a popout window
   * has its own visibility and its own wake lock.
   */
  constructor(private getDoc: () => Document = () => activeDocument) {}

  private sentinel: WakeLockSentinelLike | null = null;
  private wanted = false;
  private pending: Promise<void> | null = null;
  onChange: (() => void) | null = null;

  private get nav(): NavigatorWithWakeLock | undefined {
    return this.getDoc().defaultView?.navigator ?? (typeof navigator !== "undefined" ? navigator : undefined);
  }

  get supported(): boolean {
    return !!this.nav?.wakeLock;
  }

  get active(): boolean {
    return !!this.sentinel && !this.sentinel.released;
  }

  enable(): void {
    this.wanted = true;
    void this.request();
  }

  disable(): void {
    this.wanted = false;
    const s = this.sentinel;
    this.sentinel = null;
    if (s) void s.release().catch(() => undefined);
    this.onChange?.();
  }

  /** Call from a visibilitychange listener: locks are dropped when the tab hides. */
  handleVisibility(): void {
    if (this.getDoc().visibilityState === "visible" && this.wanted && !this.active) void this.request();
  }

  private request(): Promise<void> {
    if (this.pending) return this.pending;
    this.pending = (async () => {
      if (!this.supported || !this.wanted || this.active) return;
      if (this.getDoc().visibilityState !== "visible") return;
      try {
        const wl = this.nav?.wakeLock;
        if (!wl) return;
        const s = await wl.request("screen");
        if (!this.wanted) {
          await s.release();
          return;
        }
        this.sentinel = s;
        s.addEventListener("release", () => {
          if (this.sentinel === s) this.sentinel = null;
          this.onChange?.();
        });
      } catch (e) {
        console.debug("Culinarian: wake lock unavailable", e);
      } finally {
        this.onChange?.();
      }
    })().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }
}
