import { useCallback, useLayoutEffect, useState } from "react";

export type DemoTheme = "dark" | "light";

export const DEMO_THEME_ATTR = "data-demo-theme";

const STORAGE_KEY = "rebuild-demo.theme";

export const DEMO_THEME_LABEL: Record<DemoTheme, string> = {
  dark: "Graphite Warm",
  light: "Paper Ink",
};

function readStoredTheme(): DemoTheme {
  if (typeof window === "undefined") return "dark";
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function useDemoTheme(): {
  theme: DemoTheme;
  setTheme: (next: DemoTheme) => void;
  toggleTheme: () => void;
} {
  const [theme, setThemeState] = useState<DemoTheme>(readStoredTheme);

  useLayoutEffect(() => {
    const html = document.documentElement;
    const { body } = document;
    html.setAttribute("data-demo-theme-switching", "");
    const settle = requestAnimationFrame(() => {
      requestAnimationFrame(() => html.removeAttribute("data-demo-theme-switching"));
    });
    html.setAttribute(DEMO_THEME_ATTR, theme);
    body.setAttribute(DEMO_THEME_ATTR, theme);
    return () => {
      cancelAnimationFrame(settle);
      html.removeAttribute("data-demo-theme-switching");
      html.removeAttribute(DEMO_THEME_ATTR);
      body.removeAttribute(DEMO_THEME_ATTR);
    };
  }, [theme]);

  const setTheme = useCallback((next: DemoTheme) => {
    setThemeState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch (ignored) { void ignored; }
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((current) => {
      const next: DemoTheme = current === "dark" ? "light" : "dark";
      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch (ignored) { void ignored; }
      return next;
    });
  }, []);

  return { theme, setTheme, toggleTheme };
}
