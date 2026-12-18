import { addIcon } from "obsidian";

/** The name Culinarian's own icon is registered under. */
export const CULINARIAN_ICON = "culinarian";

// A chef's hat with a crystal on the front, drawn for Culinarian on Obsidian's 100 by 100 icon grid.
// Every stroke and fill is currentColor, so it takes the colour of the theme like the built-in icons.
// The stroke is 8 on this grid, which matches the built-in icons' 2 on their 24 grid.
const CULINARIAN_ICON_SVG =
  '<g fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M30 56C12 54 9 30 27 28C28 11 46 8 50 18C54 8 72 11 73 28C91 30 88 54 70 56V88H30Z"/>' +
  '<path d="M50 38L61 51V65L50 78L39 65V51Z" stroke-width="5"/>' +
  '<path d="M50 40L40 52V65L50 76Z" fill="currentColor" stroke="none"/>' +
  "</g>";

export function registerCulinarianIcon(): void {
  addIcon(CULINARIAN_ICON, CULINARIAN_ICON_SVG);
}
