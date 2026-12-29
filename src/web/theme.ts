export type Theme = "light" | "dark";
const KEY = "repoready-theme";

export function currentTheme(): Theme {
  const saved = localStorage.getItem(KEY);
  // The dashboard is designed as a night scene. The light theme is one click away.
  return saved === "light" ? "light" : "dark";
}

export function setTheme(theme: Theme): void {
  localStorage.setItem(KEY, theme);
  document.documentElement.dataset["theme"] = theme;
}
