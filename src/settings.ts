import { App, Notice, PluginSettingTab, Setting, normalizePath } from "obsidian";
import type CulinarianPlugin from "./main";

export const FONT_SIZES = ["small", "medium", "large", "xlarge"] as const;
export type FontSize = (typeof FONT_SIZES)[number];

/** When to show the chef's hat action in a note's header. */
export type HeaderButtonMode = "recipes" | "always" | "never";

export interface CulinarianSettings {
  // Recipe format
  ingredientsHeadings: string;
  methodHeadings: string;
  notesHeadings: string;
  autoDetectIngredients: boolean;
  // Recipe folder
  recipeFolder: string;
  folderInitialised: boolean;
  // Cooking view
  keepAwake: boolean;
  askForRating: boolean;
  timerSound: boolean;
  /** Minutes a finished timer stays up before it clears itself; 0 keeps it until dismissed. */
  timerAlertMinutes: number;
  tapToAdvance: boolean;
  startInSteps: boolean;
  fontSize: FontSize;
  // Opening
  openInNewTab: boolean;
  showFileMenuItem: boolean;
  headerButton: HeaderButtonMode;
  autoOpenOnMobile: boolean;
  inlineButton: boolean;
}

export const DEFAULT_SETTINGS: CulinarianSettings = {
  ingredientsHeadings: "Ingredients, Ingredient list, Ingredients list, What you need, You will need, You'll need, Shopping list",
  methodHeadings: "Method, Steps, Instructions, Directions, Preparation, Prep, How to make it, How to make, Assembly, To cook, Let's cook",
  notesHeadings: "Notes, Tips, Tip, Serving suggestions, Serving suggestion, Variations, To serve, Storage, Leftovers",
  autoDetectIngredients: true,
  recipeFolder: "Recipes",
  folderInitialised: false,
  keepAwake: true,
  askForRating: true,
  timerSound: true,
  timerAlertMinutes: 5,
  tapToAdvance: true,
  startInSteps: false,
  fontSize: "medium",
  openInNewTab: true,
  showFileMenuItem: true,
  headerButton: "recipes",
  autoOpenOnMobile: false,
  inlineButton: true,
};

/**
 * Heading lists that shipped as defaults in earlier versions. A saved value
 * matching one of these was never customised, so it's safe to replace with the
 * current default rather than leaving old installs on a narrower parser.
 */
export const SUPERSEDED_HEADING_DEFAULTS: Partial<Record<keyof CulinarianSettings, string[]>> = {
  ingredientsHeadings: ["Ingredients, What you need, Shopping list"],
  methodHeadings: ["Method, Steps, Instructions, Directions, Preparation, How to make it"],
  notesHeadings: ["Notes, Tips, Serving suggestions, Variations"],
};

export function splitList(s: string): string[] {
  return s.split(",").map((x) => x.trim()).filter(Boolean);
}

export class CulinarianSettingTab extends PluginSettingTab {
  plugin: CulinarianPlugin;

  constructor(app: App, plugin: CulinarianPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.plugin.settings;
    const save = () => this.plugin.saveSettings();

    // ---- Recipe folder -------------------------------------------------
    new Setting(containerEl).setName("Recipe folder").setHeading();

    new Setting(containerEl)
      .setName("Folder")
      .setDesc("Where your recipes live. Notes in this folder get the header button, appear first in the picker, and can auto-open on mobile.")
      .addText((t) =>
        t
          .setPlaceholder("Recipes")
          .setValue(s.recipeFolder)
          .onChange(async (v) => {
            s.recipeFolder = normalizePath(v.trim() || "Recipes");
            await save();
            this.plugin.refreshHeaderButtons();
          }),
      );

    new Setting(containerEl)
      .setName("Create the folder now")
      .setDesc("Creates the folder above if it is missing and drops a starter recipe in it so you can see the format.")
      .addButton((b) =>
        b.setButtonText("Create").onClick(async () => {
          const created = await this.plugin.ensureRecipeFolder(true);
          new Notice(created ? `Created ${s.recipeFolder}` : `${s.recipeFolder} already exists`);
        }),
      );

    // ---- Recipe format -------------------------------------------------
    new Setting(containerEl)
      .setName("Recipe format")
      .setDesc("Common heading names in German, French, Spanish, Italian and Dutch are recognised as well as the ones below.")
      .setHeading();

    new Setting(containerEl)
      .setName("Ingredients headings")
      .setDesc("Comma-separated heading names that start the ingredient list.")
      .addText((t) =>
        t.setValue(s.ingredientsHeadings).onChange(async (v) => {
          s.ingredientsHeadings = v;
          await save();
          this.plugin.rereadRecipes();
        }),
      );

    new Setting(containerEl)
      .setName("Method headings")
      .setDesc("Comma-separated heading names that start the steps.")
      .addText((t) =>
        t.setValue(s.methodHeadings).onChange(async (v) => {
          s.methodHeadings = v;
          await save();
          this.plugin.rereadRecipes();
        }),
      );

    new Setting(containerEl)
      .setName("Notes headings")
      .setDesc("Comma-separated heading names shown as notes on the overview.")
      .addText((t) =>
        t.setValue(s.notesHeadings).onChange(async (v) => {
          s.notesHeadings = v;
          await save();
          this.plugin.rereadRecipes();
        }),
      );

    new Setting(containerEl)
      .setName("Detect ingredients in steps automatically")
      .setDesc("Highlight ingredient names in step text even without {braces}. Explicit {name|amount} references always work.")
      .addToggle((t) =>
        t.setValue(s.autoDetectIngredients).onChange(async (v) => {
          s.autoDetectIngredients = v;
          await save();
          this.plugin.rereadRecipes();
        }),
      );

    // ---- Opening -------------------------------------------------------
    new Setting(containerEl).setName("Opening a recipe").setHeading();

    new Setting(containerEl)
      .setName("Button in the note header")
      .setDesc("Show a chef's hat next to the other view actions at the top of a note.")
      .addDropdown((d) =>
        d
          .addOptions({ recipes: "On recipe notes", always: "On every note", never: "Never" })
          .setValue(s.headerButton)
          .onChange(async (v) => {
            s.headerButton = v as HeaderButtonMode;
            await save();
            this.plugin.refreshHeaderButtons();
          }),
      );

    new Setting(containerEl)
      .setName("Open recipes straight into Culinarian on mobile")
      .setDesc("On a phone or tablet, opening a note inside the recipe folder shows the cooking view instead of the editor. The note itself is one tap away from the view.")
      .addToggle((t) =>
        t.setValue(s.autoOpenOnMobile).onChange(async (v) => {
          s.autoOpenOnMobile = v;
          await save();
        }),
      );

    new Setting(containerEl)
      .setName("Inline button")
      .setDesc("Render a Start cooking button for a ```culinarian code block, or at the top of reading view when the note has `culinarian: true` in its frontmatter.")
      .addToggle((t) =>
        t.setValue(s.inlineButton).onChange(async (v) => {
          s.inlineButton = v;
          await save();
          this.plugin.redrawReadingViews();
        }),
      );

    new Setting(containerEl)
      .setName("Show in file menu")
      .setDesc('Add "Open in Culinarian" to the right-click and long-press menu for notes.')
      .addToggle((t) =>
        t.setValue(s.showFileMenuItem).onChange(async (v) => {
          s.showFileMenuItem = v;
          await save();
        }),
      );

    new Setting(containerEl)
      .setName("Open in a new tab")
      .setDesc("Off: replace the current note with the cooking view.")
      .addToggle((t) =>
        t.setValue(s.openInNewTab).onChange(async (v) => {
          s.openInNewTab = v;
          await save();
        }),
      );

    // ---- Cooking view --------------------------------------------------
    new Setting(containerEl).setName("Cooking view").setHeading();

    new Setting(containerEl)
      .setName("Keep screen awake")
      .setDesc("Ask the device to keep the screen on while the cooking view is active. Needs a browser engine that supports the Screen Wake Lock API.")
      .addToggle((t) =>
        t.setValue(s.keepAwake).onChange(async (v) => {
          s.keepAwake = v;
          await save();
          this.plugin.refreshViews();
        }),
      );

    new Setting(containerEl)
      .setName("Ask for a rating when you finish")
      .setDesc("Show five stars on the 'All done' screen. Tapping one writes rating and lastCooked into the recipe's frontmatter.")
      .addToggle((t) =>
        t.setValue(s.askForRating).onChange(async (v) => {
          s.askForRating = v;
          await save();
          this.plugin.refreshViews();
        }),
      );

    new Setting(containerEl)
      .setName("Timer sound")
      .setDesc("Play a short chime when a timer finishes. A notice is always shown.")
      .addToggle((t) =>
        t.setValue(s.timerSound).onChange(async (v) => {
          s.timerSound = v;
          // Straight away, so turning it off mid-cook silences a timer that's already running.
          this.plugin.timers.soundEnabled = v;
          await save();
        }),
      );

    new Setting(containerEl)
      .setName("Finished timers clear after")
      .setDesc("A finished timer stays at the top as an alert, with buttons to add more time, then clears itself.")
      .addDropdown((d) =>
        d
          .addOptions({ "1": "1 minute", "2": "2 minutes", "5": "5 minutes", "10": "10 minutes", "15": "15 minutes", "0": "Never" })
          .setValue(String(s.timerAlertMinutes))
          .onChange(async (v) => {
            s.timerAlertMinutes = Number(v);
            this.plugin.timers.setAlertMinutes(s.timerAlertMinutes);
            await save();
          }),
      );

    new Setting(containerEl)
      .setName("Tap the step card to continue")
      .setDesc("Tapping anywhere on the step text moves to the next step. Buttons and swiping always work.")
      .addToggle((t) =>
        t.setValue(s.tapToAdvance).onChange(async (v) => {
          s.tapToAdvance = v;
          await save();
        }),
      );

    new Setting(containerEl)
      .setName("Start on the steps")
      .setDesc("Open straight into step one instead of the ingredient overview.")
      .addToggle((t) =>
        t.setValue(s.startInSteps).onChange(async (v) => {
          s.startInSteps = v;
          await save();
        }),
      );

    new Setting(containerEl).setName("Text size").addDropdown((d) =>
      d
        .addOptions({ small: "Small", medium: "Medium", large: "Large", xlarge: "Extra large" })
        .setValue(s.fontSize)
        .onChange(async (v) => {
          s.fontSize = v as FontSize;
          await save();
          this.plugin.refreshViews();
        }),
    );
  }
}
