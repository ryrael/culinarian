import { ItemView, Notice, Platform, TFile, WorkspaceLeaf, moment, setIcon } from "obsidian";
import { CULINARIAN_ICON } from "./icon";
import type CulinarianPlugin from "./main";
import { FONT_SIZES } from "./settings";
import { parseRecipe, stripInline, type Ingredient, type IngredientUse, type Recipe, type Segment, type Step } from "./parser";
import { formatNumber, formatQuantity } from "./scale";
import { renderInline, spanMarkup } from "./inline";
import { KeepAwake } from "./wakelock";
import { formatClock, type Timer } from "./timers";

export const VIEW_TYPE = "culinarian";

type Mode = "overview" | "cook" | "done";

interface ViewState {
  file?: string;
  step?: number;
  mode?: Mode;
  servings?: number | null;
  batch?: number | null;
  checked?: number[];
}

/** A recipe with no servings in its frontmatter still scales, by the batch. */
const BATCH_STEPS = [0.5, 1, 1.5, 2, 3, 4];

function icon(el: HTMLElement, name: string, fallback?: string): void {
  setIcon(el, name);
  if (fallback && !el.querySelector("svg")) setIcon(el, fallback);
}

export class CookingView extends ItemView {
  plugin: CulinarianPlugin;
  navigation = true;

  private file: TFile | null = null;
  private recipe: Recipe | null = null;
  private mode: Mode = "overview";
  private step = 0;
  private servings: number | null = null;
  private batch: number | null = null;
  private checked = new Set<number>();
  /** Whether this view keeps the screen on. The awake button changes it for this view only. */
  private awakeOn: boolean;
  /** The "Keep screen awake" setting as this view last saw it, so a change to it can be told apart. */
  private awakeSetting: boolean;
  private keepAwake = new KeepAwake(() => this.containerEl.doc);
  private unsubscribeTimers: (() => void) | null = null;
  private awakeBtn: HTMLElement | null = null;
  private touchStart: { x: number; y: number; t: number } | null = null;

  private root!: HTMLElement;
  private bodyEl!: HTMLElement;
  private timersEl!: HTMLElement;
  /** Timer rows by timer id, and what they were built for. See renderTimers. */
  private timerRows = new Map<number, { el: HTMLElement; clock: HTMLElement; clears: HTMLElement | null }>();
  private timerShape = "";
  private timerHost: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: CulinarianPlugin) {
    super(leaf);
    this.plugin = plugin;
    this.awakeOn = plugin.settings.keepAwake;
    this.awakeSetting = plugin.settings.keepAwake;
  }

  get filePath(): string | null {
    return this.file?.path ?? null;
  }

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return this.recipe?.title ?? "Culinarian";
  }

  getIcon(): string {
    return CULINARIAN_ICON;
  }

  // ---------------------------------------------------------------------
  // Lifecycle

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass("ckm-content");
    this.root = this.contentEl.createDiv({ cls: "ckm-view" });
    this.root.tabIndex = 0;
    this.applySettings();
    this.keepAwake.onChange = () => this.updateAwakeButton();
    if (this.awakeOn) this.keepAwake.enable();
    this.registerDomEvent(this.containerEl.doc, "visibilitychange", () => this.keepAwake.handleVisibility());
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        if (!this.awakeOn) return;
        if (leaf === this.leaf) this.keepAwake.enable();
        else if (Platform.isMobile) this.keepAwake.disable();
      }),
    );
    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
        if (this.file && file.path === this.file.path) void this.loadRecipe();
      }),
    );
    this.registerEvent(
      this.app.vault.on("rename", (file) => {
        // The note object is the same one, with its new path. Read it again for the title, and
        // save the layout so a restart finds it under the new name.
        if (this.file && file === this.file) {
          void this.loadRecipe();
          this.app.workspace.requestSaveLayout();
        }
      }),
    );
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (this.file && file.path === this.file.path) {
          this.file = null;
          this.recipe = null;
          this.render();
        }
      }),
    );
    this.registerDomEvent(this.root, "keydown", (e: KeyboardEvent) => this.onKey(e));
    this.unsubscribeTimers = this.plugin.timers.subscribe(() => this.renderTimers());
    this.render();
  }

  async onClose(): Promise<void> {
    this.keepAwake.disable();
    this.unsubscribeTimers?.();
    this.unsubscribeTimers = null;
  }

  getState(): Record<string, unknown> {
    const s: ViewState = {
      file: this.file?.path,
      step: this.step,
      mode: this.mode,
      servings: this.servings,
      batch: this.batch,
      checked: [...this.checked],
    };
    return s as Record<string, unknown>;
  }

  async setState(state: unknown, result: { history: boolean }): Promise<void> {
    const s = (state ?? {}) as ViewState;
    if (s.file) {
      const f = this.app.vault.getAbstractFileByPath(s.file);
      this.file = f instanceof TFile ? f : null;
    }
    this.step = s.step ?? 0;
    this.mode = s.mode ?? (this.plugin.settings.startInSteps ? "cook" : "overview");
    this.servings = s.servings ?? null;
    this.batch = s.batch ?? null;
    this.checked = new Set(s.checked ?? []);
    await this.loadRecipe();
    await super.setState(state, result);
  }

  /** Re-read settings-driven bits (font size, keep awake) without reloading. */
  applySettings(): void {
    if (!this.root) return;
    for (const s of FONT_SIZES) this.root.removeClass(`ckm-size-${s}`);
    this.root.addClass(`ckm-size-${this.plugin.settings.fontSize}`);
    // Follow the setting only when it changed. Other settings call this too, and they mustn't
    // undo the awake button the cook pressed in this view.
    const wanted = this.plugin.settings.keepAwake;
    if (wanted !== this.awakeSetting) {
      this.awakeSetting = wanted;
      this.awakeOn = wanted;
      // On a phone only the cooking view in front keeps the screen on, as in onOpen's listener.
      const inFront = this.app.workspace.getActiveViewOfType(CookingView) === this;
      if (wanted && (inFront || !Platform.isMobile)) this.keepAwake.enable();
      else if (!wanted) this.keepAwake.disable();
      this.updateAwakeButton();
    }
  }

  async loadRecipe(): Promise<void> {
    if (!this.file) {
      this.recipe = null;
      this.render();
      return;
    }
    try {
      const md = await this.app.vault.cachedRead(this.file);
      const fm = this.app.metadataCache.getFileCache(this.file)?.frontmatter ?? null;
      this.recipe = parseRecipe(md, {
        ...this.plugin.parseOptions(),
        fallbackTitle: this.file.basename,
        frontmatter: fm,
      });
      if (this.step >= this.recipe.steps.length) this.step = Math.max(0, this.recipe.steps.length - 1);
    } catch (e) {
      console.error("Culinarian: failed to parse recipe", e);
      this.recipe = null;
      new Notice("Culinarian could not read this note.");
    }
    (this.leaf as WorkspaceLeaf & { updateHeader?: () => void }).updateHeader?.();
    this.render();
  }

  // ---------------------------------------------------------------------
  // State changes

  setMode(mode: Mode): void {
    this.mode = mode;
    this.render();
    this.app.workspace.requestSaveLayout();
    if (mode === "cook") this.root.focus({ preventScroll: true });
  }

  goTo(step: number): void {
    if (!this.recipe) return;
    const n = this.recipe.steps.length;
    if (step >= n) {
      this.setMode("done");
      return;
    }
    if (step < 0) {
      this.setMode("overview");
      return;
    }
    this.step = step;
    this.setMode("cook");
    this.bodyEl.scrollTop = 0;
    this.contentEl.scrollTop = 0;
  }

  next(): void {
    this.goTo(this.step + 1);
  }

  back(): void {
    this.goTo(this.step - 1);
  }

  private onKey(e: KeyboardEvent): void {
    if (this.mode !== "cook") return;
    // Enter and Space on a focused button or link belong to it: Enter on Back used to go forward.
    const target = e.target as HTMLElement | null;
    if (target && target !== this.root && target.closest?.("input, textarea, select, [contenteditable='true']")) return;
    const onControl = !!target && target !== this.root && !!target.closest?.("button, a, [role='button']");
    if (onControl && (e.key === " " || e.key === "Enter")) return;
    if (e.key === "ArrowRight" || e.key === " " || e.key === "Enter") {
      e.preventDefault();
      this.next();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      this.back();
    }
  }

  get factor(): number {
    const base = this.recipe?.servings;
    if (!base) return this.batch ?? 1;
    if (!this.servings) return 1;
    return this.servings / base;
  }

  changeServings(delta: number): void {
    if (!this.recipe) return;
    if (!this.recipe.servings) {
      const i = BATCH_STEPS.indexOf(this.batch ?? 1);
      const next = BATCH_STEPS[Math.min(BATCH_STEPS.length - 1, Math.max(0, (i === -1 ? 1 : i) + delta))];
      this.batch = next === 1 ? null : next;
      this.render();
      this.app.workspace.requestSaveLayout();
      return;
    }
    const current = this.servings ?? this.recipe.servings;
    const next = Math.max(1, current + delta);
    this.servings = next === this.recipe.servings ? null : next;
    this.render();
    this.app.workspace.requestSaveLayout();
  }

  toggleAwake(): void {
    this.awakeOn = !this.awakeOn;
    if (this.awakeOn) this.keepAwake.enable();
    else this.keepAwake.disable();
    this.updateAwakeButton();
  }

  cycleFontSize(): void {
    const i = FONT_SIZES.indexOf(this.plugin.settings.fontSize);
    this.plugin.settings.fontSize = FONT_SIZES[(i + 1) % FONT_SIZES.length];
    void this.plugin.saveSettings();
    this.plugin.refreshViews();
  }

  /** Open the underlying note, telling the plugin not to bounce it back into this view. */
  private openNote(): void {
    if (!this.file) return;
    this.plugin.suppressAutoOpen(this.file.path);
    void this.app.workspace.getLeaf("tab").openFile(this.file);
  }

  // ---------------------------------------------------------------------
  // Rendering

  render(): void {
    if (!this.root) return;
    this.root.empty();
    this.root.toggleClass("is-mobile", Platform.isMobile);
    if (!this.file || !this.recipe) {
      this.renderEmpty();
      return;
    }
    this.renderHeader(this.recipe);
    this.timersEl = this.root.createDiv({ cls: "ckm-timers" });
    this.renderTimers();
    this.bodyEl = this.root.createDiv({ cls: "ckm-body" });
    if (this.mode === "overview") this.renderOverview(this.recipe);
    else if (this.mode === "cook") this.renderCook(this.recipe);
    else this.renderDone(this.recipe);
  }

  private renderEmpty(): void {
    const box = this.root.createDiv({ cls: "ckm-empty" });
    const ic = box.createDiv({ cls: "ckm-empty-icon" });
    icon(ic, CULINARIAN_ICON, "utensils");
    box.createEl("h2", { text: "Culinarian" });
    box.createEl("p", {
      text: this.file
        ? "This note could not be read as a recipe."
        : "Open a recipe note and tap the chef's hat in its header, or run \"Culinarian: Open current note in cooking mode\".",
    });
  }

  private renderHeader(r: Recipe): void {
    const header = this.root.createDiv({ cls: "ckm-header" });
    const top = header.createDiv({ cls: "ckm-header-top" });
    top.createEl("h1", { cls: "ckm-title", text: r.title });
    const tools = top.createDiv({ cls: "ckm-tools" });
    this.awakeBtn = this.toolButton(tools, "sun", "Keep screen awake", () => this.toggleAwake());
    this.updateAwakeButton();
    this.toolButton(tools, "type", "Text size", () => this.cycleFontSize());
    this.toolButton(tools, "file-text", "Open the note", () => this.openNote());
    this.toolButton(tools, "x", "Close Culinarian", () => this.leaf.detach());

    const meta: string[] = [];
    if (r.servingsText) meta.push(/^\d/.test(r.servingsText) ? `Serves ${r.servingsText}` : r.servingsText);
    if (r.prep) meta.push(`Prep ${r.prep}`);
    if (r.cook) meta.push(`Cook ${r.cook}`);
    if (r.total) meta.push(`Total ${r.total}`);
    const metaEl = header.createDiv({ cls: "ckm-meta" });
    metaEl.setText(meta.join(" · "));
    if (r.source) {
      if (meta.length) metaEl.appendText(" · ");
      const isUrl = /^https?:\/\//i.test(r.source);
      if (isUrl) {
        const a = metaEl.createEl("a", { text: "Source", href: r.source });
        a.setAttr("target", "_blank");
        a.setAttr("rel", "noopener");
      } else metaEl.appendText(r.source);
    }

    const controls = header.createDiv({ cls: "ckm-controls" });
    const seg = controls.createDiv({ cls: "ckm-segmented" });
    const ov = seg.createEl("button", { text: "Ingredients", cls: "ckm-seg-btn" });
    ov.toggleClass("is-active", this.mode === "overview");
    ov.onclick = () => this.setMode("overview");
    const st = seg.createEl("button", { text: "Steps", cls: "ckm-seg-btn" });
    st.toggleClass("is-active", this.mode !== "overview");
    st.onclick = () => this.setMode(this.mode === "overview" ? "cook" : this.mode);

    if (r.servings) {
      const sv = controls.createDiv({ cls: "ckm-servings" });
      const minus = sv.createEl("button", { cls: "ckm-round-btn", attr: { "aria-label": "Fewer servings" } });
      icon(minus, "minus");
      minus.onclick = () => this.changeServings(-1);
      const current = this.servings ?? r.servings;
      const num = sv.createEl("button", { cls: "ckm-servings-num", attr: { "aria-label": "Reset servings" } });
      num.createSpan({ cls: "ckm-servings-value", text: String(current) });
      num.createSpan({ cls: "ckm-servings-label", text: current === 1 ? "serving" : "servings" });
      num.toggleClass("is-scaled", this.factor !== 1);
      num.onclick = () => {
        this.servings = null;
        this.render();
        this.app.workspace.requestSaveLayout();
      };
      const plus = sv.createEl("button", { cls: "ckm-round-btn", attr: { "aria-label": "More servings" } });
      icon(plus, "plus");
      plus.onclick = () => this.changeServings(1);
    } else if (r.ingredients.some((i) => i.quantity)) {
      const sv = controls.createDiv({ cls: "ckm-servings" });
      const minus = sv.createEl("button", { cls: "ckm-round-btn", attr: { "aria-label": "Smaller batch" } });
      icon(minus, "minus");
      minus.onclick = () => this.changeServings(-1);
      const current = this.batch ?? 1;
      const num = sv.createEl("button", { cls: "ckm-servings-num", attr: { "aria-label": "Reset batch size" } });
      num.createSpan({ cls: "ckm-servings-value", text: formatNumber(current) });
      num.createSpan({ cls: "ckm-servings-label", text: current > 1 ? "batches" : "batch" });
      num.toggleClass("is-scaled", current !== 1);
      num.onclick = () => {
        this.batch = null;
        this.render();
        this.app.workspace.requestSaveLayout();
      };
      const plus = sv.createEl("button", { cls: "ckm-round-btn", attr: { "aria-label": "Bigger batch" } });
      icon(plus, "plus");
      plus.onclick = () => this.changeServings(1);
    }
  }

  private toolButton(parent: HTMLElement, iconName: string, label: string, onClick: () => void): HTMLElement {
    const b = parent.createEl("button", { cls: "ckm-tool-btn", attr: { "aria-label": label, title: label } });
    icon(b, iconName);
    b.onclick = onClick;
    return b;
  }

  private updateAwakeButton(): void {
    const b = this.awakeBtn;
    if (!b) return;
    b.empty();
    const supported = this.keepAwake.supported;
    const active = this.keepAwake.active;
    icon(b, this.awakeOn ? "sun" : "moon");
    b.toggleClass("is-on", this.awakeOn && active);
    b.toggleClass("is-unsupported", !supported);
    const label = !supported
      ? "Keep awake is not supported on this device"
      : !this.awakeOn
        ? "Screen may sleep. Tap to keep awake"
        : active
          ? "Screen will stay awake. Tap to allow sleep"
          : "Keep awake requested (waiting for the view to be visible)";
    b.setAttr("aria-label", label);
    b.setAttr("title", label);
  }

  // ---- timers -----------------------------------------------------------

  private renderTimers(): void {
    if (!this.timersEl || !this.file) return;
    const timers = this.plugin.timers.list(this.file.path);
    // The timers tick twice a second. Rebuilding the rows on every tick swapped each button
    // for a new one, so a tap that landed across a rebuild did nothing. The rows are now
    // rebuilt only when a timer is added, removed, paused, resumed or finishes; between
    // those, only the clock and the progress bar change.
    const shape = timers.map((t) => `${t.id}:${t.done ? "done" : t.endsAt === null ? "paused" : "running"}`).join(",");
    if (shape !== this.timerShape || this.timerHost !== this.timersEl) {
      this.timersEl.empty();
      this.timerRows.clear();
      this.timersEl.toggleClass("is-empty", timers.length === 0);
      for (const t of timers) this.renderTimer(this.timersEl, t);
      this.timerShape = shape;
      this.timerHost = this.timersEl;
    } else {
      for (const t of timers) {
        const row = this.timerRows.get(t.id);
        if (row) this.updateTimerRow(row, t);
      }
    }
    this.root.querySelectorAll<HTMLElement>(".ckm-timer-chip").forEach((chip) => {
      const label = chip.dataset.label;
      const running = timers.some((t) => t.stepIndex === this.step && t.label === label && !t.done);
      const done = timers.some((t) => t.stepIndex === this.step && t.label === label && t.done);
      chip.toggleClass("is-running", running);
      chip.toggleClass("is-done", done);
    });
  }

  private renderTimer(parent: HTMLElement, t: Timer): void {
    const tm = this.plugin.timers;
    const el = parent.createDiv({ cls: "ckm-timer" });
    el.toggleClass("is-done", t.done);
    el.toggleClass("is-paused", !t.done && t.endsAt === null);
    const info = el.createDiv({ cls: "ckm-timer-info" });
    const clock = info.createSpan({ cls: "ckm-timer-clock" });
    info.createSpan({ cls: "ckm-timer-label", text: `${t.label} · step ${t.stepIndex + 1}` });
    const clears = t.done ? info.createSpan({ cls: "ckm-timer-label ckm-timer-clears" }) : null;
    const row = { el, clock, clears };
    this.timerRows.set(t.id, row);
    this.updateTimerRow(row, t);
    info.onclick = () => {
      if (this.mode !== "cook" || this.step !== t.stepIndex) this.goTo(t.stepIndex);
    };
    const actions = el.createDiv({ cls: "ckm-timer-actions" });
    if (!t.done) {
      const pp = actions.createEl("button", { cls: "ckm-round-btn", attr: { "aria-label": t.endsAt === null ? "Resume" : "Pause" } });
      icon(pp, t.endsAt === null ? "play" : "pause");
      pp.onclick = () => (t.endsAt === null ? tm.resume(t.id) : tm.pause(t.id));
    }
    const plus = actions.createEl("button", { cls: "ckm-round-btn", text: "+1", attr: { "aria-label": "Add one minute" } });
    plus.onclick = () => tm.addTime(t.id, 60);
    // A finished timer is the moment you find it needs longer.
    if (t.done) {
      const five = actions.createEl("button", { cls: "ckm-round-btn", text: "+5", attr: { "aria-label": "Add five minutes" } });
      five.onclick = () => tm.addTime(t.id, 300);
    }
    const x = actions.createEl("button", { cls: "ckm-round-btn", attr: { "aria-label": t.done ? "Dismiss" : "Cancel timer" } });
    icon(x, "x");
    x.onclick = () => tm.remove(t.id);
  }

  private updateTimerRow(row: { el: HTMLElement; clock: HTMLElement; clears: HTMLElement | null }, t: Timer): void {
    const remaining = this.plugin.timers.remainingSeconds(t);
    const pct = t.total ? Math.min(100, Math.max(0, (1 - remaining / t.total) * 100)) : 100;
    row.el.style.setProperty("--ckm-timer-progress", `${pct}%`);
    // The time it finished, as a phone that was locked only notices when it's unlocked.
    const done = t.finishedAt ? `Done at ${moment(t.finishedAt).format("LT")}` : "Done";
    row.clock.setText(t.done ? done : formatClock(remaining));
    if (row.clears) {
      const left = this.plugin.timers.clearsIn(t);
      row.clears.setText(left === null ? "" : `clears in ${formatClock(left)}`);
    }
  }

  // ---- overview -----------------------------------------------------------

  private renderOverview(r: Recipe): void {
    const body = this.bodyEl;
    if (r.warnings.length) {
      const w = body.createDiv({ cls: "ckm-warnings" });
      for (const msg of r.warnings) w.createDiv({ text: msg });
    }
    if (r.description) body.createEl("p", { cls: "ckm-description", text: r.description });

    const startWrap = body.createDiv({ cls: "ckm-start" });
    if (r.steps.length) {
      const resume = this.step > 0 && this.step < r.steps.length;
      const start = startWrap.createEl("button", {
        cls: "ckm-primary-btn",
        text: resume ? `Continue from step ${this.step + 1}` : "Start cooking",
      });
      start.onclick = () => this.goTo(resume ? this.step : 0);
      if (resume) {
        const again = startWrap.createEl("button", { cls: "ckm-secondary-btn", text: "Start from the beginning" });
        again.onclick = () => this.goTo(0);
      }
    }

    if (r.ingredients.length) {
      const sec = body.createDiv({ cls: "ckm-section" });
      const head = sec.createDiv({ cls: "ckm-section-head" });
      head.createEl("h2", { text: "Ingredients" });
      const doneCount = r.ingredients.filter((i) => this.checked.has(i.id)).length;
      if (doneCount) {
        const clear = head.createEl("button", { cls: "ckm-link-btn", text: `Clear ticks (${doneCount})` });
        clear.onclick = () => {
          this.checked.clear();
          this.render();
          this.app.workspace.requestSaveLayout();
        };
      }
      if (this.factor !== 1) {
        const scaled = r.servings
          ? `Quantities scaled from ${r.servings} to ${this.servings} servings.`
          : `Quantities scaled to ${formatNumber(this.factor)} ${this.factor > 1 ? "batches" : "batch"}.`;
        sec.createDiv({ cls: "ckm-scaled-note", text: scaled });
      }
      for (const g of r.ingredientGroups) {
        if (g.name) sec.createEl("h3", { cls: "ckm-group-title", text: g.name });
        const list = sec.createDiv({ cls: "ckm-ing-list" });
        for (const ing of g.items) this.renderIngredientRow(list, ing);
      }
    }

    if (r.steps.length) {
      const sec = body.createDiv({ cls: "ckm-section" });
      sec.createEl("h2", { text: "Method" });
      const list = sec.createEl("ol", { cls: "ckm-steps-list" });
      let lastGroup = "";
      for (const s of r.steps) {
        if (s.group && s.group !== lastGroup) list.createEl("li", { cls: "ckm-steps-list-group", text: s.group });
        lastGroup = s.group;
        const li = list.createEl("li", { cls: "ckm-steps-list-item" });
        li.toggleClass("is-current", s.index === this.step && this.step > 0);
        li.createSpan({ cls: "ckm-steps-list-num", text: String(s.index + 1) });
        const txt = li.createSpan({ cls: "ckm-steps-list-text" });
        renderInline(txt, this.plainStepText(s));
        li.onclick = () => this.goTo(s.index);
      }
    }

    if (r.notes.length) {
      const sec = body.createDiv({ cls: "ckm-section" });
      sec.createEl("h2", { text: "Notes" });
      const ul = sec.createEl("ul", { cls: "ckm-notes" });
      for (const n of r.notes) {
        const li = ul.createEl("li");
        renderInline(li, n);
      }
    }
  }

  /** Step text with {refs} reduced to their names, for compact listings. */
  private plainStepText(s: Step): string {
    return s.segments.map((seg) => seg.text).join("");
  }

  private renderIngredientRow(parent: HTMLElement, ing: Ingredient): void {
    const row = parent.createEl("button", { cls: "ckm-ing-row" });
    const checked = this.checked.has(ing.id);
    row.toggleClass("is-checked", checked);
    row.setAttr("role", "checkbox");
    row.setAttr("aria-checked", String(checked));
    const box = row.createSpan({ cls: "ckm-check" });
    if (checked) icon(box, "check");
    const text = row.createSpan({ cls: "ckm-ing-text" });
    const qty = this.ingredientQuantity(ing);
    if (qty) text.createSpan({ cls: "ckm-ing-qty", text: qty + " " });
    text.createSpan({ cls: "ckm-ing-name", text: ing.name || ing.raw });
    if (ing.note) text.createSpan({ cls: "ckm-ing-note", text: `, ${ing.note}` });
    if (ing.optional) text.createSpan({ cls: "ckm-ing-optional", text: "optional" });
    row.onclick = () => {
      if (this.checked.has(ing.id)) this.checked.delete(ing.id);
      else this.checked.add(ing.id);
      this.render();
      this.app.workspace.requestSaveLayout();
    };
  }

  private ingredientQuantity(ing: Ingredient): string {
    if (this.factor !== 1 && ing.quantity) return formatQuantity(ing.quantity, this.factor);
    return ing.quantityText;
  }

  private useAmount(use: IngredientUse): string {
    // "{oil|for greasing}": a little of it for a job, so no amount is claimed.
    if (use.note) return "";
    if (use.amount) return formatQuantity(use.amount, this.factor);
    if (use.amountText) return use.amountText;
    return this.ingredientQuantity(use.ingredient);
  }

  // ---- cook ---------------------------------------------------------------

  private renderCook(r: Recipe): void {
    const body = this.bodyEl;
    body.addClass("ckm-cook");
    const step = r.steps[this.step];
    if (!step) {
      body.createEl("p", { text: "This recipe has no steps." });
      return;
    }
    const n = r.steps.length;
    const prog = body.createDiv({ cls: "ckm-progress" });
    const label = prog.createDiv({ cls: "ckm-progress-label" });
    label.createSpan({ cls: "ckm-progress-step", text: `Step ${this.step + 1} of ${n}` });
    if (step.group) label.createSpan({ cls: "ckm-progress-group", text: step.group });
    const bar = prog.createDiv({ cls: "ckm-progress-bar" });
    // Via a custom property rather than an inline width: the value is dynamic,
    // but the styling stays in styles.css where reviewers expect it.
    bar.createDiv({ cls: "ckm-progress-fill" })
      .style.setProperty("--ckm-progress", `${((this.step + 1) / n) * 100}%`);

    const card = body.createDiv({ cls: "ckm-card" });
    const text = card.createDiv({ cls: "ckm-step-text" });
    this.renderSegments(text, step.segments, step.index);

    if (step.uses.length) {
      const uses = card.createDiv({ cls: "ckm-uses" });
      uses.createDiv({ cls: "ckm-uses-title", text: "In this step" });
      const ul = uses.createEl("ul");
      for (const u of step.uses) {
        const li = ul.createEl("li");
        const amt = this.useAmount(u);
        if (amt) li.createSpan({ cls: "ckm-ing-qty", text: amt + " " });
        li.createSpan({ cls: "ckm-ing-name", text: u.ingredient.name });
        if (u.amount || u.amountText) {
          const full = this.ingredientQuantity(u.ingredient);
          if (full && full !== amt) li.createSpan({ cls: "ckm-ing-note", text: ` (of ${full})` });
        }
        if (u.note) li.createSpan({ cls: "ckm-ing-note", text: `, ${u.note}` });
        else if (u.ingredient.note && !u.amount && !u.amountText) li.createSpan({ cls: "ckm-ing-note", text: `, ${u.ingredient.note}` });
      }
    }

    if (this.plugin.settings.tapToAdvance) {
      card.addClass("is-tappable");
      card.onclick = (e) => {
        const target = e.target as HTMLElement;
        if (target.closest("button, a, .ckm-chip, .ckm-timer-chip")) return;
        this.next();
      };
    }
    card.addEventListener(
      "touchstart",
      (e) => {
        const t = e.touches[0];
        this.touchStart = { x: t.clientX, y: t.clientY, t: Date.now() };
      },
      { passive: true },
    );
    card.addEventListener("touchend", (e) => {
      const s = this.touchStart;
      this.touchStart = null;
      if (!s) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - s.x;
      const dy = t.clientY - s.y;
      if (Date.now() - s.t > 800 || Math.abs(dx) < 60 || Math.abs(dy) > 80) return;
      if (dx < 0) this.next();
      else this.back();
    });

    const nav = body.createDiv({ cls: "ckm-nav" });
    const backBtn = nav.createEl("button", { cls: "ckm-nav-btn ckm-nav-back" });
    icon(backBtn, "chevron-left");
    backBtn.createSpan({ text: this.step === 0 ? "Ingredients" : "Back" });
    backBtn.onclick = () => this.back();
    const nextBtn = nav.createEl("button", { cls: "ckm-nav-btn ckm-nav-next mod-cta" });
    nextBtn.createSpan({ text: this.step === n - 1 ? "Finish" : "Next" });
    icon(nextBtn.createSpan(), this.step === n - 1 ? "check" : "chevron-right");
    nextBtn.onclick = () => this.next();
    this.renderTimers();
  }

  private renderSegments(target: HTMLElement, segments: Segment[], stepIndex: number): void {
    for (const { piece: seg, text, wraps } of spanMarkup(segments, (s) => s.kind === "text")) {
      let parent = target;
      for (const w of wraps) parent = parent.createEl(w);
      if (seg.kind === "text") {
        renderInline(parent, text);
      } else if (seg.kind === "ingredient") {
        const chip = parent.createSpan({ cls: "ckm-chip" });
        const partial = !!(seg.use.amount || seg.use.amountText);
        chip.toggleClass("is-partial", partial);
        // Amount first, the way a recipe writes it ("50g plain flour"), as a badge so it reads as
        // a label on the recipe's own words: "slice the [2] onion" after scaling isn't a typo.
        const amt = this.useAmount(seg.use);
        if (amt) chip.createSpan({ cls: "ckm-chip-qty", text: amt });
        chip.createSpan({ cls: "ckm-chip-name", text: stripInline(seg.text) });
        const full = this.ingredientQuantity(seg.use.ingredient);
        const tip = seg.use.note
          ? `${seg.use.ingredient.name}, ${seg.use.note}`
          : partial && full
            ? `${seg.use.ingredient.name}: ${amt} of ${full}`
            : `${full} ${seg.use.ingredient.name}`.trim();
        chip.setAttr("title", tip);
        chip.setAttr("aria-label", tip);
        chip.onclick = () => new Notice(tip);
      } else if (seg.kind === "missing") {
        const chip = parent.createSpan({ cls: "ckm-chip ckm-chip-missing", text: seg.text });
        chip.setAttr("title", "Not in the ingredient list");
      } else {
        const chip = parent.createEl("button", { cls: "ckm-timer-chip" });
        chip.dataset.label = seg.text;
        icon(chip.createSpan({ cls: "ckm-timer-chip-icon" }), "timer", "clock");
        chip.createSpan({ text: seg.text });
        chip.setAttr("aria-label", `Start a ${formatClock(seg.seconds)} timer`);
        chip.onclick = (e) => {
          e.stopPropagation();
          if (this.file) this.plugin.timers.start(seg.text, seg.seconds, this.file.path, stepIndex);
        };
      }
    }
  }

  // ---- done ---------------------------------------------------------------

  /** Current rating from the note's frontmatter, or 0. */
  private currentRating(): number {
    if (!this.file) return 0;
    const fm = this.app.metadataCache.getFileCache(this.file)?.frontmatter;
    const n = Number(fm?.rating);
    return Number.isFinite(n) && n >= 1 && n <= 5 ? Math.round(n) : 0;
  }

  /**
   * Five stars on the done screen. Writing happens through
   * fileManager.processFrontMatter, which edits the frontmatter in place
   * without touching the body -- safe to use on a note the user may have
   * open in another pane. Tapping the star that is already set clears it,
   * so a misfire is one tap to undo.
   *
   * `lastCooked` rides along because the moment you finish cooking is the
   * only moment the date is known for free. Nothing has to be maintained
   * by hand for it to stay accurate.
   */
  private renderRating(box: HTMLElement): void {
    if (!this.plugin.settings.askForRating || !this.file) return;
    const wrap = box.createDiv({ cls: "ckm-rating" });
    wrap.createDiv({ cls: "ckm-rating-label", text: "How was it?" });
    const row = wrap.createDiv({ cls: "ckm-stars" });
    let current = this.currentRating();

    const paint = () => {
      Array.from(row.children).forEach((el, i) => {
        (el as HTMLElement).toggleClass("is-on", i < current);
      });
    };

    for (let i = 1; i <= 5; i++) {
      const star = row.createEl("button", {
        cls: "ckm-star",
        attr: { "aria-label": `${i} star${i === 1 ? "" : "s"}`, type: "button" },
      });
      icon(star, "star", "star");
      star.onclick = async () => {
        const next = current === i ? 0 : i;
        current = next;
        paint();
        await this.saveRating(next);
      };
    }
    paint();
  }

  private async saveRating(value: number): Promise<void> {
    const file = this.file;
    if (!file) return;
    try {
      await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
        if (value) {
          fm.rating = value;
          fm.lastCooked = moment().format("YYYY-MM-DD");
        } else {
          delete fm.rating;
        }
      });
      new Notice(value ? `Rated ${value}/5` : "Rating cleared");
    } catch (e) {
      console.error("Culinarian: couldn't save the rating", e);
      new Notice("Couldn't save the rating");
    }
  }

  private renderDone(r: Recipe): void {
    const box = this.bodyEl.createDiv({ cls: "ckm-done" });
    icon(box.createDiv({ cls: "ckm-done-icon" }), "party-popper", "check-circle");
    box.createEl("h2", { text: "All done" });
    box.createEl("p", { text: `${r.title} is ready. Enjoy.` });
    this.renderRating(box);
    const again = box.createEl("button", { cls: "ckm-secondary-btn", text: "Back to the recipe" });
    again.onclick = () => {
      this.step = 0;
      this.setMode("overview");
    };
    const close = box.createEl("button", { cls: "ckm-primary-btn", text: "Close" });
    close.onclick = () => this.leaf.detach();
  }
}
