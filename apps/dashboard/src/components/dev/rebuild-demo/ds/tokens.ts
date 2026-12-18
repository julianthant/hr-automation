import "./tokens.css";

export const dsText = {
  micro: "ds-text-micro",
  meta: "ds-text-meta",
  body: "ds-text-body",
  ui: "ds-text-ui",
  title: "ds-text-title",
  section: "ds-text-section",
  display: "ds-text-display",
  caps: "ds-text-caps",
  nums: "ds-nums",
  flush: "ds-leading-flush",
} as const;

export const dsSurface = {
  page: "bg-[var(--ds-surface-page)]",
  card: "bg-[var(--ds-surface-1)]",
  recess: "bg-[var(--ds-recess-bg)]",
  raised: "bg-[var(--ds-surface-3)]",
  overlay: "bg-[var(--ds-surface-overlay)]",
  scrim: "bg-[var(--ds-surface-scrim)]",
  selected: "bg-[var(--ds-surface-selected)]",
} as const;

export const dsClip = {
  token: "max-w-full overflow-hidden whitespace-nowrap",
  text: "min-w-0 truncate",
} as const;

export const dsFg = {
  base: "text-[color:var(--ds-fg)]",
  secondary: "text-[color:var(--ds-fg-secondary)]",
  muted: "text-[color:var(--ds-fg-muted)]",
  faint: "text-[color:var(--ds-fg-faint)]",
  inverse: "text-[color:var(--ds-fg-inverse)]",
  link: "text-[color:var(--ds-fg-link)]",
  danger: "text-[color:var(--ds-danger)]",
} as const;

export const dsBorder = {
  subtle: "border-[color:var(--ds-border-subtle)]",
  base: "border-[color:var(--ds-border)]",
  strong: "border-[color:var(--ds-border-strong)]",
  loud: "border-[color:var(--ds-border-loud)]",
} as const;

export const dsRadius = {
  xs: "rounded-[var(--ds-radius-xs)]",
  sm: "rounded-[var(--ds-radius-sm)]",
  md: "rounded-[var(--ds-radius-md)]",
  lg: "rounded-[var(--ds-radius-lg)]",
  xl: "rounded-[var(--ds-radius-xl)]",
  pill: "rounded-[var(--ds-radius-pill)]",
} as const;

export const dsElev = {
  low: "ds-elev-1",
  mid: "ds-elev-2",
  high: "ds-elev-3",
} as const;

export const dsFocus = "outline-none ds-focus";
export const dsFocusWithin = "ds-focus-within";

export const dsMotion = {
  base: "ds-motion",
  fast: "ds-motion-fast",
  enter: "ds-motion-enter",
  exit: "ds-motion-exit",
  move: "ds-motion-move",
} as const;

export const dsTravel = {
  sm: "var(--ds-travel-sm)",
  md: "var(--ds-travel-md)",
} as const;

export const dsLayer = {
  sticky: "z-10",
  menu: "z-20",
  drawer: "z-30",
  modal: "z-40",
  toast: "z-50",
} as const;

export const dsSize = {
  hXs: "h-[var(--ds-h-xs)]",
  hSm: "h-[var(--ds-h-sm)]",
  hMd: "h-[var(--ds-h-md)]",
  hLg: "h-[var(--ds-h-lg)]",
  hRow: "h-[var(--ds-h-row)]",
  hBar: "h-[var(--ds-h-bar)]",
  hTopbar: "h-[var(--ds-h-topbar)]",
  hMicroPipeline: "h-[var(--ds-h-micro-pipeline)]",
  wRail: "w-[var(--ds-w-rail)]",
} as const;

export const dsGap = {
  hair: "gap-[var(--ds-space-hair)]",
  tight: "gap-[var(--ds-space-tight)]",
  snug: "gap-[var(--ds-space-snug)]",
  base: "gap-[var(--ds-space-base)]",
  cozy: "gap-[var(--ds-space-cozy)]",
  loose: "gap-[var(--ds-space-loose)]",
  section: "gap-[var(--ds-space-section)]",
} as const;

export const dsPad = {
  tight: "px-[var(--ds-space-snug)] py-[var(--ds-space-hair)]",
  base: "px-[var(--ds-space-base)] py-[var(--ds-space-tight)]",
  card: "p-[var(--ds-space-cozy)]",
  roomy: "p-[var(--ds-space-loose)]",
} as const;

export const dsIcon = {
  sm: "size-3",
  md: "size-3.5",
  lg: "size-4",
} as const;
