import type { ThemeChoice } from "./types";

export function applyTheme(theme: ThemeChoice) {
  document.documentElement.dataset.theme = theme;
}
