/**
 * The user-facing half of "Tidy this recipe" (1.3.0).
 *
 * Everything here exists to make sure a rewrite is something the user chose,
 * looked at, and can undo:
 *
 *   - Nothing is written without the preview being shown first.
 *   - The preview lists what would change, and flags the risky bits.
 *   - The folder report never writes in bulk. It finds the notes that need
 *     help and hands you them one at a time, each with its own preview.
 *
 * tidy.ts does the thinking and touches no files; this file does the files and
 * makes no decisions.
 */

import { App, ButtonComponent, Modal, Notice, TFile, TFolder } from "obsidian";
import type CulinarianPlugin from "./main";
import { recipeHealth, tidyRecipe, type TidyChange } from "./tidy";

export class TidyModal extends Modal {
  private showingBefore = false;

  constructor(
    app: App,
    private file: TFile,
    private before: string,
    private after: string,
    private changes: TidyChange[],
    private onDone?: () => void,
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("ckm-tidy-modal");
    contentEl.createEl("h2", { text: `Tidy "${this.file.basename}"` });

    const list = contentEl.createEl("ul", { cls: "ckm-tidy-changes" });
    for (const c of this.changes) {
      const li = list.createEl("li", { text: c.label });
      if (c.risky) {
        li.addClass("ckm-tidy-risky");
        li.createSpan({ cls: "ckm-tidy-flag", text: "check this" });
      }
    }

    const toggleRow = contentEl.createDiv({ cls: "ckm-tidy-toggle" });
    const toggle = new ButtonComponent(toggleRow)
      .setButtonText("Show the original")
      .onClick(() => {
        this.showingBefore = !this.showingBefore;
        pre.setText(this.showingBefore ? this.before : this.after);
        toggle.setButtonText(this.showingBefore ? "Show the tidied version" : "Show the original");
        label.setText(this.showingBefore ? "Original" : "After tidying");
      });
    const label = toggleRow.createSpan({ cls: "ckm-tidy-label", text: "After tidying" });

    const pre = contentEl.createEl("pre", { cls: "ckm-tidy-preview" });
    pre.setText(this.after);

    contentEl.createEl("p", {
      cls: "ckm-tidy-undo",
      text: "This rewrites the note. Ctrl/Cmd+Z in the editor undoes it, and Obsidian's file recovery keeps a copy.",
    });

    const buttons = contentEl.createDiv({ cls: "ckm-tidy-buttons" });
    new ButtonComponent(buttons).setButtonText("Cancel").onClick(() => this.close());
    new ButtonComponent(buttons)
      .setButtonText("Tidy it")
      .setCta()
      .onClick(async () => {
        await this.app.vault.modify(this.file, this.after);
        new Notice(`Tidied ${this.file.basename}`);
        this.close();
        this.onDone?.();
      });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** Open the preview for one file, or say why there's nothing to do. */
export async function tidyFile(plugin: CulinarianPlugin, file: TFile, onDone?: () => void): Promise<void> {
  const before = await plugin.app.vault.read(file);
  const result = tidyRecipe(before, plugin.parseOptions());
  if (!result.changed) {
    new Notice(`${file.basename} already looks right -- nothing to tidy.`);
    onDone?.();
    return;
  }
  new TidyModal(plugin.app, file, before, result.markdown, result.changes, onDone).open();
}

interface Row {
  file: TFile;
  ok: boolean;
  summary: string;
  tidyable: boolean;
  /** Reads cleanly, but some ingredients never appear in a step. */
  unused: string[];
}

function rowSummary(h: { ok: boolean; ingredients: number; steps: number; warnings: string[]; unused: string[] }): string {
  if (!h.ok) return h.warnings[0] || `${h.ingredients} ingredients, ${h.steps} steps`;
  if (h.unused.length) {
    const names = h.unused.slice(0, 4).join(", ") + (h.unused.length > 4 ? ` and ${h.unused.length - 4} more` : "");
    return `No step names ${names}, so cooking mode can't show ${h.unused.length === 1 ? "its amount" : "their amounts"}.`;
  }
  return `${h.ingredients} ingredients, ${h.steps} steps`;
}

/**
 * A report on the recipe folder: what parses, what doesn't, and why. Read-only
 * until you press a Tidy button on an individual row.
 */
export class RecipeReportModal extends Modal {
  private rows: Row[] = [];

  constructor(app: App, private plugin: CulinarianPlugin) {
    super(app);
  }

  async onOpen(): Promise<void> {
    const { contentEl } = this;
    contentEl.addClass("ckm-report-modal");
    contentEl.createEl("h2", { text: "Recipe check" });
    const status = contentEl.createEl("p", { text: "Reading the recipe folder..." });

    const folder = this.app.vault.getAbstractFileByPath(this.plugin.recipeFolderPath);
    if (!(folder instanceof TFolder)) {
      status.setText(`No folder at "${this.plugin.recipeFolderPath}". Set the recipe folder in settings.`);
      return;
    }

    const files: TFile[] = [];
    const walk = (f: TFolder) => {
      for (const child of f.children) {
        if (child instanceof TFile && child.extension === "md") files.push(child);
        else if (child instanceof TFolder) walk(child);
      }
    };
    walk(folder);

    for (const file of files) {
      const text = await this.app.vault.cachedRead(file);
      const h = recipeHealth(text, this.plugin.parseOptions());
      if (!h.isRecipe) continue; // a shopping list or a stray note -- not our business
      this.rows.push({ file, ok: h.ok, summary: rowSummary(h), tidyable: h.tidyable, unused: h.unused });
    }

    this.render(status);
  }

  private render(status: HTMLElement): void {
    const rank = (r: Row) => (!r.ok ? 0 : r.unused.length ? 1 : 2);
    const good = this.rows.filter((r) => rank(r) === 2).length;
    const bad = this.rows.length - good;
    status.setText(
      bad === 0
        ? `${this.rows.length} recipes, all reading cleanly.`
        : `${this.rows.length} recipes. ${good} read cleanly, ${bad} could use a look.`,
    );

    const old = this.contentEl.querySelector(".ckm-report-list");
    if (old) old.remove();
    const list = this.contentEl.createDiv({ cls: "ckm-report-list" });

    // Problems first -- that's what the report is for.
    const ordered = [...this.rows].sort((a, b) => rank(a) - rank(b));
    for (const row of ordered) {
      const el = list.createDiv({ cls: "ckm-report-row" });
      if (rank(row) < 2) el.addClass("ckm-report-bad");
      const text = el.createDiv({ cls: "ckm-report-text" });
      const name = text.createDiv({ cls: "ckm-report-name", text: row.file.basename });
      name.addEventListener("click", () => {
        this.close();
        void this.app.workspace.getLeaf(true).openFile(row.file);
      });
      text.createDiv({ cls: "ckm-report-summary", text: row.summary });
      if (row.tidyable) {
        new ButtonComponent(el).setButtonText("Tidy").onClick(() => {
          void tidyFile(this.plugin, row.file, () => {
            void this.refresh(row, status);
          });
        });
      }
    }
  }

  private async refresh(row: Row, status: HTMLElement): Promise<void> {
    const text = await this.app.vault.cachedRead(row.file);
    const h = recipeHealth(text, this.plugin.parseOptions());
    row.ok = h.ok;
    row.tidyable = h.tidyable;
    row.unused = h.unused;
    row.summary = rowSummary(h);
    this.render(status);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
