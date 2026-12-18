import {
  FuzzySuggestModal,
  MarkdownPostProcessorContext,
  MarkdownView,
  Menu,
  Notice,
  Platform,
  Plugin,
  TFile,
  TFolder,
  normalizePath,
  requireApiVersion,
  setIcon,
} from "obsidian";
import {
  CulinarianSettingTab,
  DEFAULT_SETTINGS,
  SUPERSEDED_HEADING_DEFAULTS,
  splitList,
  type CulinarianSettings,
} from "./settings";
import { CULINARIAN_ICON, registerCulinarianIcon } from "./icon";
import { CookingView, VIEW_TYPE } from "./view";
import { TimerManager } from "./timers";
import { SERVINGS_KEYS, TOTAL_TIME_KEYS, fmString, parseRecipe, timeString, type ParseOptions } from "./parser";
import { STARTER_RECIPE, STARTER_RECIPE_NAME } from "./starter";
import { RecipeReportModal, tidyFile } from "./tidy-ui";

/** Where running timers are kept, in this device's storage for the vault. */
const TIMERS_KEY = "culinarian-timers";

export default class CulinarianPlugin extends Plugin {
  settings: CulinarianSettings = DEFAULT_SETTINGS;
  timers = new TimerManager();

  /** Header action elements we have added, keyed by the view they sit in. */
  private headerButtons = new WeakMap<MarkdownView, HTMLElement>();
  /** Paths that must not auto-open into the cooking view for a moment (after "Open the note"). */
  private autoOpenSuppressed = new Map<string, number>();

  async onload(): Promise<void> {
    registerCulinarianIcon();
    await this.loadSettings();
    this.timers.soundEnabled = this.settings.timerSound;
    this.timers.setAlertMinutes(this.settings.timerAlertMinutes);
    // Timers are kept on the device, not in data.json, which syncs: a timer on the phone
    // means nothing on the laptop. Obsidian before 1.8.7 has no such storage, so there they
    // last as long as the app stays open, as before.
    if (requireApiVersion("1.8.7")) {
      this.app.workspace.onLayoutReady(() => {
        this.timers.restore(this.app.loadLocalStorage(TIMERS_KEY));
        this.timers.onSave = (saved) =>
          this.app.saveLocalStorage(TIMERS_KEY, saved.timers.length ? saved : null);
      });
    }
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => this.timers.renamePath(oldPath, file.path)));

    this.registerView(VIEW_TYPE, (leaf) => new CookingView(leaf, this));

    // Always added. Obsidian's own ribbon settings hide it, on desktop and mobile alike.
    this.addRibbonIcon(CULINARIAN_ICON, "Open Culinarian", () => {
      const file = this.app.workspace.getActiveFile();
      if (file && file.extension === "md") void this.open(file);
      else new RecipePicker(this).open();
    });

    this.addCommand({
      id: "open-current",
      name: "Open current note in cooking mode",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) void this.open(file);
        return true;
      },
    });

    this.addCommand({
      id: "pick-recipe",
      name: "Choose a recipe to cook",
      callback: () => new RecipePicker(this).open(),
    });

    this.addCommand({
      id: "new-recipe",
      name: "New recipe in the recipe folder",
      callback: () => void this.newRecipe(),
    });

    // The only other way in for a new user, now that nothing is created on
    // install. Mirrors the "Create" button in settings.
    this.addCommand({
      id: "create-recipe-folder",
      name: "Create the recipe folder with a starter recipe",
      callback: async () => {
        const created = await this.ensureRecipeFolder(true);
        new Notice(created ? `Created ${this.recipeFolderPath}` : `${this.recipeFolderPath} already exists`);
      },
    });

    this.addCommand({
      id: "tidy-recipe",
      name: "Tidy this recipe",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) void tidyFile(this, file);
        return true;
      },
    });

    this.addCommand({
      id: "check-recipes",
      name: "Check the recipes in my folder",
      callback: () => new RecipeReportModal(this.app, this).open(),
    });

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (this.settings.showFileMenuItem && file instanceof TFile && file.extension === "md") this.addMenuItem(menu, file);
      }),
    );
    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, _editor, view) => {
        const file = view.file;
        if (this.settings.showFileMenuItem && file) this.addMenuItem(menu, file);
      }),
    );

    // Header button and mobile auto-open both hang off these two events.
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.refreshHeaderButtons()));
    this.registerEvent(this.app.workspace.on("layout-change", () => this.refreshHeaderButtons()));
    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        this.refreshHeaderButtons();
        if (file) this.maybeAutoOpen(file);
      }),
    );
    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
        const active = this.app.workspace.getActiveFile();
        if (active && active.path === file.path) this.refreshHeaderButtons();
      }),
    );

    // ```culinarian code block and `culinarian: true` frontmatter flag.
    this.registerMarkdownCodeBlockProcessor("culinarian", (_src, el, ctx) => this.renderInlineButton(el, ctx, false));
    this.registerMarkdownPostProcessor((el, ctx) => {
      const flag = (ctx.frontmatter as Record<string, unknown> | undefined)?.culinarian;
      if (!flag) return;
      const cache = this.app.metadataCache.getCache(ctx.sourcePath);
      const fmEnd = cache?.frontmatterPosition?.end.line ?? -1;
      const info = ctx.getSectionInfo(el);
      const isFirstBlock = !!info && info.lineStart === fmEnd + 1;
      const isProperties = !!el.querySelector(".metadata-container");
      if (!isFirstBlock && !isProperties) return;
      const container = el.parentElement ?? el;
      if (container.querySelector(".ckm-inline")) return;
      const host = createDiv();
      this.renderInlineButton(host, ctx, true);
      if (isProperties) el.append(host);
      else el.prepend(host);
    });

    this.addSettingTab(new CulinarianSettingTab(this.app, this));

    // Deliberately NOT creating the recipe folder here. Writing into someone's
    // vault because they installed a plugin is presumptuous, and it's a
    // submission blocker -- a plugin shouldn't create files without being
    // asked. The folder and the starter recipe are one command or one settings
    // button away instead, both of which are an explicit yes.
    this.app.workspace.onLayoutReady(() => {
      this.refreshHeaderButtons();
    });
  }

  onunload(): void {
    this.timers.destroy();
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (view instanceof MarkdownView) this.headerButtons.get(view)?.remove();
    }
  }

  // ---------------------------------------------------------------------
  // Opening

  private addMenuItem(menu: Menu, file: TFile): void {
    menu.addItem((item) =>
      item
        .setTitle("Open in Culinarian")
        .setIcon(CULINARIAN_ICON)
        .setSection("action")
        .onClick(() => void this.open(file)),
    );
  }

  /** Open the cooking view for a file, reusing an existing one for the same recipe. */
  async open(file: TFile, opts: { replace?: boolean } = {}): Promise<void> {
    const { workspace } = this.app;
    // Read the file from the leaf's saved state. Since Obsidian 1.7.2 a tab that hasn't been
    // shown since the app started holds a placeholder view, so an instanceof check missed it
    // and a second tab opened for the same recipe.
    for (const leaf of workspace.getLeavesOfType(VIEW_TYPE)) {
      const state = leaf.getViewState().state as { file?: unknown } | undefined;
      if (state?.file === file.path) {
        void workspace.revealLeaf(leaf);
        return;
      }
    }
    const replace = opts.replace ?? !this.settings.openInNewTab;
    const leaf = replace ? workspace.getLeaf(false) : workspace.getLeaf("tab");
    await leaf.setViewState({ type: VIEW_TYPE, active: true, state: { file: file.path } });
    void workspace.revealLeaf(leaf);
  }

  /** Called by the view before it opens the note, so mobile auto-open leaves it alone. */
  suppressAutoOpen(path: string): void {
    this.autoOpenSuppressed.set(path, Date.now() + 5000);
  }

  private maybeAutoOpen(file: TFile): void {
    if (!this.settings.autoOpenOnMobile || !Platform.isMobile) return;
    if (file.extension !== "md" || !this.isInRecipeFolder(file)) return;
    const until = this.autoOpenSuppressed.get(file.path);
    if (until && until > Date.now()) return;
    this.autoOpenSuppressed.delete(file.path);
    // Only act on the leaf that just opened the file, and only if it is a plain markdown view.
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view || view.file?.path !== file.path) return;
    void this.open(file, { replace: true });
  }

  /** Placeholder tabs (see open) are skipped; they read the settings when they are first shown. */
  refreshViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      const view = leaf.view;
      if (view instanceof CookingView) view.applySettings();
    }
  }

  /**
   * After a setting that changes how notes are read (heading names, the recipe folder,
   * ingredient detection): read the open recipes again and redo the header buttons.
   */
  rereadRecipes(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      const view = leaf.view;
      if (view instanceof CookingView) void view.loadRecipe();
    }
    this.refreshHeaderButtons();
  }

  /** Reading view draws the Start cooking button once, so open notes are drawn again when that setting changes. */
  redrawReadingViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (view instanceof MarkdownView && view.getMode() === "preview") view.previewMode.rerender(true);
    }
  }

  // ---------------------------------------------------------------------
  // Header button

  refreshHeaderButtons(): void {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView)) continue;
      const file = view.file;
      const wanted =
        this.settings.headerButton !== "never" &&
        !!file &&
        (this.settings.headerButton === "always" || this.isRecipe(file));
      const existing = this.headerButtons.get(view);
      if (wanted && !existing) {
        const el = view.addAction(CULINARIAN_ICON, "Open in Culinarian", () => {
          if (view.file) void this.open(view.file);
        });
        el.addClass("ckm-header-action");
        this.headerButtons.set(view, el);
      } else if (!wanted && existing) {
        existing.remove();
        this.headerButtons.delete(view);
      }
    }
  }

  // ---------------------------------------------------------------------
  // Inline button

  private renderInlineButton(el: HTMLElement, ctx: MarkdownPostProcessorContext, fromFrontmatter: boolean): void {
    if (!this.settings.inlineButton) return;
    const file = this.app.vault.getAbstractFileByPath(ctx.sourcePath);
    if (!(file instanceof TFile)) return;
    const box = el.createDiv({ cls: "ckm-inline" });
    box.toggleClass("ckm-inline-fm", fromFrontmatter);
    const btn = box.createEl("button", { cls: "ckm-inline-btn mod-cta" });
    setIcon(btn.createSpan({ cls: "ckm-inline-icon" }), CULINARIAN_ICON);
    btn.createSpan({ text: "Start cooking" });
    btn.onclick = () => void this.open(file);
    const cache = this.app.metadataCache.getFileCache(file);
    const fm = (cache?.frontmatter ?? {}) as Record<string, unknown>;
    const bits: string[] = [];
    // The same keys the cooking view reads. A list or a nested value used to show as "[object Object]".
    const serves = fmString(fm, SERVINGS_KEYS);
    if (serves) bits.push(`Serves ${serves}`);
    const total = timeString(fmString(fm, TOTAL_TIME_KEYS));
    if (total) bits.push(total);
    if (bits.length) box.createSpan({ cls: "ckm-inline-meta", text: bits.join(" · ") });
  }

  // ---------------------------------------------------------------------
  // Recipe folder

  get recipeFolderPath(): string {
    return normalizePath(this.settings.recipeFolder || "Recipes");
  }

  isInRecipeFolder(file: TFile): boolean {
    const folder = this.recipeFolderPath;
    return file.path === folder || file.path.startsWith(folder + "/");
  }

  /** In the recipe folder, or has an ingredients heading, or carries a "recipe" tag. */
  isRecipe(file: TFile): boolean {
    if (file.extension !== "md") return false;
    if (this.isInRecipeFolder(file)) return true;
    const cache = this.app.metadataCache.getFileCache(file);
    if (!cache) return false;
    const heads = splitList(this.settings.ingredientsHeadings).map((h) => h.toLowerCase());
    if (cache.headings?.some((h) => heads.includes(h.heading.trim().toLowerCase()))) return true;
    const tags = cache.frontmatter?.tags as unknown;
    const list = Array.isArray(tags) ? tags : typeof tags === "string" ? tags.split(/[,\s]+/) : [];
    return list.some((t) => String(t).replace(/^#/, "").toLowerCase() === "recipe");
  }

  /**
   * Create the recipe folder (and a starter recipe if it is empty).
   * Only runs when asked for: the command, the settings button or New recipe.
   * Returns true if the folder was created.
   */
  async ensureRecipeFolder(force: boolean): Promise<boolean> {
    if (!force && this.settings.folderInitialised) return false;
    const path = this.recipeFolderPath;
    let created = false;
    try {
      const existing = this.app.vault.getAbstractFileByPath(path);
      if (!existing) {
        await this.app.vault.createFolder(path);
        created = true;
      }
      const folder = this.app.vault.getAbstractFileByPath(path);
      if (folder instanceof TFolder && folder.children.length === 0) {
        await this.app.vault.create(`${path}/${STARTER_RECIPE_NAME}.md`, STARTER_RECIPE);
      }
    } catch (e) {
      console.error("Culinarian: could not create the recipe folder", e);
    }
    if (!this.settings.folderInitialised) {
      this.settings.folderInitialised = true;
      await this.saveSettings();
    }
    return created;
  }

  private async newRecipe(): Promise<void> {
    await this.ensureRecipeFolder(true);
    const path = this.recipeFolderPath;
    let name = "Untitled recipe";
    let i = 1;
    while (this.app.vault.getAbstractFileByPath(`${path}/${name}.md`)) name = `Untitled recipe ${++i}`;
    const body = [
      "---",
      "servings: 4",
      "prep: 10 min",
      "cook: 20 min",
      "---",
      "",
      `# ${name}`,
      "",
      "A sentence about the dish.",
      "",
      "## Ingredients",
      "",
      "- 1 tbsp olive oil",
      "",
      "## Method",
      "",
      "1. Heat the oil for 2 minutes.",
      "",
      "## Notes",
      "",
      "- ",
      "",
    ].join("\n");
    const file = await this.app.vault.create(`${path}/${name}.md`, body);
    await this.app.workspace.getLeaf("tab").openFile(file);
    new Notice("New recipe created. Rename the note to name the dish.");
  }

  // ---------------------------------------------------------------------
  // Parsing helpers

  parseOptions(): Partial<ParseOptions> {
    return {
      ingredientsHeadings: splitList(this.settings.ingredientsHeadings),
      methodHeadings: splitList(this.settings.methodHeadings),
      notesHeadings: splitList(this.settings.notesHeadings),
      autoDetectIngredients: this.settings.autoDetectIngredients,
    };
  }

  /** Recipe notes across the vault, recipe folder first, then by recency. */
  recipeFiles(): TFile[] {
    return this.app.vault
      .getMarkdownFiles()
      .filter((f) => this.isRecipe(f))
      .sort((a, b) => {
        const fa = this.isInRecipeFolder(a) ? 0 : 1;
        const fb = this.isInRecipeFolder(b) ? 0 : 1;
        return fa - fb || b.stat.mtime - a.stat.mtime;
      });
  }

  /** Parse a file now; used by tests and by anything that wants the recipe without a view. */
  async parseFile(file: TFile) {
    const md = await this.app.vault.cachedRead(file);
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? null;
    return parseRecipe(md, { ...this.parseOptions(), fallbackTitle: file.basename, frontmatter: fm });
  }

  // ---------------------------------------------------------------------
  // Settings

  async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) as (Partial<CulinarianSettings> & { showRibbonIcon?: unknown }) | null;
    // There used to be a ribbon icon setting. Obsidian's own ribbon settings do that job now.
    if (saved) delete saved.showRibbonIcon;
    this.settings = { ...DEFAULT_SETTINGS, ...saved };
    // 1.3.0 widened the default heading lists. Anyone still holding an older
    // default verbatim never customised it, so give them the new one; anyone
    // who edited theirs keeps it untouched.
    for (const [key, previous] of Object.entries(SUPERSEDED_HEADING_DEFAULTS) as [keyof CulinarianSettings, string[]][]) {
      const current = this.settings[key];
      if (typeof current === "string" && previous.includes(current)) {
        (this.settings[key] as string) = DEFAULT_SETTINGS[key] as string;
      }
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}

class RecipePicker extends FuzzySuggestModal<TFile> {
  plugin: CulinarianPlugin;

  constructor(plugin: CulinarianPlugin) {
    super(plugin.app);
    this.plugin = plugin;
    this.setPlaceholder("Choose a recipe to cook");
  }

  getItems(): TFile[] {
    return this.plugin.recipeFiles();
  }

  getItemText(item: TFile): string {
    return item.basename;
  }

  onChooseItem(item: TFile): void {
    void this.plugin.open(item);
  }
}
