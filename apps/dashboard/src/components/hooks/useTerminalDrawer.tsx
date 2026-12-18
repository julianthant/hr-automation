import { shortcutBlocked } from "@/lib/window-shortcuts.js";
import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useMemo,
  useState,
  type ReactNode,
} from "react";

const STORAGE_KEY = "terminal-drawer-open";

interface TerminalDrawerCtx {
  open: boolean;
  toggle: () => void;
  shortcutRef: (node: HTMLDivElement | null) => void | (() => void);
  openDrawer: () => void;
  closeDrawer: () => void;
  focusedInstance: string | null;
  setFocusedInstance: (id: string | null) => void;
}

const Ctx = createContext<TerminalDrawerCtx | null>(null);

function readInitial(): boolean {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return false;
    return JSON.parse(raw) === true;
  } catch {
    return false;
  }
}

export function TerminalDrawerProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<boolean>(() => readInitial());
  const [focusedInstance, setFocusedInstance] = useState<string | null>(null);

  const current = useRef(open);
  const change = useCallback((next: boolean) => {
    current.current = next;
    setOpen(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch (ignored) { void ignored; }
  }, []);

  const shortcutRef = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const document = node.ownerDocument;
    const handler = (e: KeyboardEvent) => {
      if (shortcutBlocked(e)) return;
      const toggleKey = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j";
      const trigger = document.querySelector<HTMLElement>('[aria-controls="terminal-drawer"]');
      const inside = e.target instanceof Node && node.contains(e.target);
      if (!toggleKey && !(e.key === "Escape" && current.current && (inside || e.target === trigger))) return;
      e.preventDefault();
      if (current.current && inside) trigger?.focus();
      change(!current.current);
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [change]);

  const toggle = useCallback(() => change(!current.current), [change]);
  const openDrawer = useCallback(() => change(true), [change]);
  const closeDrawer = useCallback(() => change(false), [change]);

  const value = useMemo<TerminalDrawerCtx>(
    () => ({ open, shortcutRef, toggle, openDrawer, closeDrawer, focusedInstance, setFocusedInstance }),
    [open, shortcutRef, toggle, openDrawer, closeDrawer, focusedInstance],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTerminalDrawer(): TerminalDrawerCtx {
  const ctx = useContext(Ctx);
  if (!ctx) {
    throw new Error("useTerminalDrawer must be used inside TerminalDrawerProvider");
  }
  return ctx;
}
