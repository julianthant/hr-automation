import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useId,
  useRef,
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { CircleAlert, Info, ShieldAlert, TriangleAlert, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { dsElev, dsFocus, dsIcon, dsMotion, dsRadius, dsText } from "./tokens";

export function Panel({
  className,
  children,
  ...props
}: HTMLAttributes<HTMLElement> & { children: ReactNode }) {
  return (
    <section
      className={cn(
        "flex min-h-0 min-w-0 flex-col overflow-hidden border",
        "border-[color:var(--ds-border)] bg-[var(--ds-surface-1)]",
        dsRadius.lg,
        className,
      )}
      {...props}
    >
      {children}
    </section>
  );
}

export function PanelHeader({
  title,
  subtitle,
  icon,
  meta,
  actions,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "flex shrink-0 items-center gap-[var(--ds-space-base)] border-b px-[var(--ds-space-cozy)]",
        "min-h-[var(--ds-h-bar)] border-[color:var(--ds-border)]",
        subtitle && "py-[var(--ds-space-base)]",
        className,
      )}
    >
      {icon && <span className="shrink-0 text-[color:var(--ds-fg-muted)]">{icon}</span>}
      <span className={cn("flex min-w-0 flex-col", subtitle && "gap-[var(--ds-space-hair)]")}>
        <span className={cn(subtitle ? dsText.section : dsText.title, dsText.flush, "truncate font-semibold text-[color:var(--ds-fg)]")}>
          {title}
        </span>
        {subtitle && (
          <span className={cn(dsText.meta, "truncate text-[color:var(--ds-fg-muted)]")}>
            {subtitle}
          </span>
        )}
      </span>
      {meta && (
        <span className={cn(dsText.meta, "ml-auto shrink-0 text-[color:var(--ds-fg-muted)]")}>
          {meta}
        </span>
      )}
      {actions && (
        <span className={cn("flex shrink-0 items-center gap-[var(--ds-space-tight)]", !meta && "ml-auto")}>
          {actions}
        </span>
      )}
    </header>
  );
}

export function PanelToolbar({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "flex shrink-0 items-center gap-[var(--ds-space-tight)] overflow-x-auto border-b px-[var(--ds-space-base)]",
        "min-h-[var(--ds-h-bar)] border-[color:var(--ds-border-subtle)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function PanelBody({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("min-h-0 flex-1 overflow-y-auto", className)}>{children}</div>;
}

export function PanelFooter({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <footer
      className={cn(
        "flex shrink-0 items-center gap-[var(--ds-space-base)] border-t px-[var(--ds-space-cozy)] py-[var(--ds-space-base)]",
        "border-[color:var(--ds-border-subtle)] bg-[var(--ds-recess-bg)]",
        className,
      )}
    >
      {children}
    </footer>
  );
}

export function Card({
  interactive,
  selected,
  tone = "default",
  className,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  interactive?: boolean;
  selected?: boolean;
  tone?: "default" | "attention" | "danger";
}) {
  return (
    <div
      className={cn(
        "relative flex min-w-0 flex-col border bg-[var(--ds-surface-1)]",
        dsRadius.lg,
        dsMotion.base,
        "border-[color:var(--ds-border)]",
        tone === "attention" &&
          "border-l-[length:var(--ds-border-w-rail)] border-l-[color:var(--ds-status-waiting-mark)]",
        tone === "danger" &&
          "border-l-[length:var(--ds-border-w-rail)] border-l-[color:var(--ds-status-failed-fg)]",
        interactive && cn("cursor-pointer hover:border-[color:var(--ds-border-strong)] hover:bg-[var(--ds-surface-2)]"),
        selected && "border-[color:var(--ds-border-loud)] bg-[var(--ds-surface-selected)]",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function CardHeader({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn("flex items-center gap-[var(--ds-space-base)] px-[var(--ds-space-cozy)] pt-[var(--ds-space-base)]", className)}>
      {children}
    </div>
  );
}

export function CardBody({
  grow,
  className,
  children,
}: {
  grow?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("px-[var(--ds-space-cozy)] py-[var(--ds-space-base)]", grow && "grow", className)}>
      {children}
    </div>
  );
}

export function CardBase({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("mt-auto flex min-w-0 flex-col", className)}>{children}</div>;
}

export function CompareGrid({
  rows,
  min = "15rem",
  className,
  children,
}: {
  rows: number;
  min?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn("grid gap-[var(--ds-space-snug)]", className)}
      style={{
        gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${min}), 1fr))`,
        gridAutoRows: "auto",
        gridTemplateRows: `repeat(${rows}, auto)`,
      }}
    >
      {children}
    </div>
  );
}

export function CompareCard({
  rows,
  className,
  children,
}: {
  rows: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "grid min-w-0 border p-[var(--ds-space-base)]",
        "gap-y-[var(--ds-space-hair)]",
        dsRadius.md,
        "border-[color:var(--ds-border)] bg-[var(--ds-surface-1)]",
        className,
      )}
      style={{ gridRow: `span ${rows}`, gridTemplateRows: "subgrid" }}
    >
      {children}
    </div>
  );
}

export function CardFooter({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "flex items-center gap-[var(--ds-space-tight)] border-t px-[var(--ds-space-cozy)] py-[var(--ds-space-snug)]",
        "border-[color:var(--ds-border-subtle)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function SectionLabel({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn(dsText.caps, "text-[color:var(--ds-fg-muted)]", className)}>{children}</div>
  );
}

const BANNER_TONE = {
  info: {
    shell: "border-[color:var(--ds-info-border)] bg-[var(--ds-info-bg)]",
    icon: "text-[color:var(--ds-info-fg)]",
    Icon: Info,
    live: "status" as const,
  },
  success: {
    shell: "border-[color:var(--ds-success-border)] bg-[var(--ds-success-bg)]",
    icon: "text-[color:var(--ds-success-fg)]",
    Icon: CheckCircle2,
    live: "status" as const,
  },
  warning: {
    shell:
      "border-[color:var(--ds-status-waiting-border)] bg-[var(--ds-status-waiting-bg)]",
    icon: "text-[color:var(--ds-status-waiting-fg)]",
    Icon: CircleAlert,
    live: "status" as const,
  },
  danger: {
    shell: "border-[color:var(--ds-danger-border)] bg-[var(--ds-danger-quiet)]",
    icon: "text-[color:var(--ds-danger)]",
    Icon: TriangleAlert,
    live: "alert" as const,
  },
};

export type DsBannerTone = keyof typeof BANNER_TONE;

export function Banner({
  tone = "info",
  title,
  children,
  icon,
  action,
  className,
}: {
  tone?: DsBannerTone;
  title: ReactNode;
  children?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const spec = BANNER_TONE[tone];
  const Icon = spec.Icon;
  return (
    <div
      role={spec.live}
      className={cn(
        "flex items-start gap-[var(--ds-space-base)] border p-[var(--ds-space-cozy)]",
        dsRadius.md,
        spec.shell,
        className,
      )}
    >
      <span className={cn("mt-px shrink-0", spec.icon)}>
        {icon ?? <Icon aria-hidden className={dsIcon.lg} />}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-[var(--ds-space-tight)]">
        <div className={cn(dsText.ui, "font-semibold text-[color:var(--ds-fg)]")}>{title}</div>
        {children && (
          <div className={cn(dsText.body, "text-[color:var(--ds-fg-secondary)]")}>{children}</div>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function PageHeader({
  title,
  icon,
  badge,
  back,
  actions,
  className,
}: {
  title: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
  back?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "flex shrink-0 flex-wrap items-center gap-[var(--ds-space-base)] border-b px-[var(--ds-space-cozy)] py-[var(--ds-space-base)]",
        "border-[color:var(--ds-border)]",
        className,
      )}
    >
      {back}
      <span className="flex min-w-0 items-center gap-[var(--ds-space-snug)]">
        {icon && <span className="shrink-0 text-[color:var(--ds-fg-muted)]">{icon}</span>}
        <span className={cn(dsText.section, "truncate font-semibold text-[color:var(--ds-fg)]")}>{title}</span>
        {badge}
      </span>
      {actions && <span className="ml-auto flex shrink-0 items-center gap-[var(--ds-space-tight)]">{actions}</span>}
    </header>
  );
}

export function MetaLine({
  items,
  tone = "muted",
  className,
}: {
  items: ReactNode[];
  tone?: "muted" | "faint";
  className?: string;
}) {
  const shown = items.filter((item) => item !== null && item !== undefined && item !== false);
  if (shown.length === 0) return null;
  return (
    <span
      className={cn(
        dsText.meta,
        dsText.nums,
        tone === "faint" ? "text-[color:var(--ds-fg-faint)]" : "text-[color:var(--ds-fg-muted)]",
        className,
      )}
    >
      {shown.map((item, index) => (
        <span key={index}>
          {index > 0 && <span aria-hidden> · </span>}
          {item}
        </span>
      ))}
    </span>
  );
}

export function ChipRow({
  children,
  cell,
  className,
}: {
  children: ReactNode;
  cell?: string;
  className?: string;
}) {
  return (
    <div
      className={cn("grid min-w-0 items-center gap-[var(--ds-space-tight)]", className)}
      style={{ gridTemplateColumns: `repeat(auto-fit, minmax(${cell ?? "var(--ds-w-chip-cell)"}, 1fr))` }}
    >
      {children}
    </div>
  );
}

export function Refusal({
  title,
  code,
  outcome,
  meta = [],
  action,
  className,
  children,
}: {
  title: ReactNode;
  code: string;
  outcome?: ReactNode;
  meta?: ReactNode[];
  action?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <Banner
      tone="danger"
      title={title}
      icon={<ShieldAlert aria-hidden className={dsIcon.lg} />}
      action={action}
      className={className}
    >
      <span className="flex flex-col gap-[var(--ds-space-tight)]">
        {children && <span>{children}</span>}
        <MetaLine items={[`code ${code}`, ...meta, outcome]} />
      </span>
    </Banner>
  );
}

export function BulletList({
  items,
  tone = "secondary",
  className,
}: {
  items: ReactNode[];
  tone?: "secondary" | "muted";
  className?: string;
}) {
  if (items.length === 0) return null;
  return (
    <ul className={cn("flex min-w-0 flex-col gap-[var(--ds-space-hair)]", className)}>
      {items.map((item, index) => (
        <li
          key={index}
          className={cn(
            dsText.body,
            "flex min-w-0 gap-[var(--ds-space-snug)]",
            tone === "muted"
              ? "text-[color:var(--ds-fg-muted)]"
              : "text-[color:var(--ds-fg-secondary)]",
          )}
        >
          <span aria-hidden className="select-none text-[color:var(--ds-fg-faint)]">
            ·
          </span>
          <span className="min-w-0 flex-1">{item}</span>
        </li>
      ))}
    </ul>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-[var(--ds-space-base)] p-[var(--ds-space-section)] text-center",
        className,
      )}
    >
      {icon && <span className="text-[color:var(--ds-fg-faint)]">{icon}</span>}
      <span className={cn(dsText.ui, "font-medium text-[color:var(--ds-fg-secondary)]")}>{title}</span>
      {description && (
        <span className={cn(dsText.body, "max-w-[46ch] text-[color:var(--ds-fg-muted)]")}>
          {description}
        </span>
      )}
      {action && <span className="mt-[var(--ds-space-tight)]">{action}</span>}
    </div>
  );
}

interface TabsContextValue {
  value: string;
  setValue: (v: string) => void;
  baseId: string;
}

const TabsContext = createContext<TabsContextValue | null>(null);

function useTabsContext(component: string): TabsContextValue {
  const ctx = useContext(TabsContext);
  if (!ctx) throw new Error(`<${component}> must be rendered inside <Tabs>`);
  return ctx;
}

export function Tabs({
  value,
  onValueChange,
  className,
  children,
}: {
  value: string;
  onValueChange: (v: string) => void;
  className?: string;
  children: ReactNode;
}) {
  const baseId = useId();
  return (
    <TabsContext.Provider value={{ value, setValue: onValueChange, baseId }}>
      <div className={cn("flex min-h-0 min-w-0 flex-col", className)}>{children}</div>
    </TabsContext.Provider>
  );
}

export function TabList({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const listRef = useRef<HTMLDivElement>(null);

  const onKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    const keys = ["ArrowRight", "ArrowLeft", "Home", "End"];
    if (!keys.includes(event.key)) return;
    const list = listRef.current;
    if (!list) return;
    const tabs = Array.from(list.querySelectorAll<HTMLButtonElement>('[role="tab"]:not([disabled])'));
    if (tabs.length === 0) return;
    const current = tabs.findIndex((t) => t === document.activeElement);
    let next: number;
    if (event.key === "ArrowRight") next = (current + 1) % tabs.length;
    else if (event.key === "ArrowLeft") next = (current - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") next = 0;
    else next = tabs.length - 1;
    event.preventDefault();
    tabs[next]?.focus();
    tabs[next]?.click();
  }, []);

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn(
        "flex shrink-0 items-center gap-[var(--ds-space-tight)] border-b",
        "border-[color:var(--ds-border)] px-[var(--ds-space-base)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Tab({
  value,
  count,
  icon,
  disabled,
  className,
  children,
}: {
  value: string;
  count?: number;
  icon?: ReactNode;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const { value: active, setValue, baseId } = useTabsContext("Tab");
  const selected = active === value;
  return (
    <button
      type="button"
      role="tab"
      id={`${baseId}-tab-${value}`}
      aria-controls={`${baseId}-panel-${value}`}
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      disabled={disabled}
      onClick={() => setValue(value)}
      className={cn(
        "relative inline-flex cursor-pointer items-center gap-[var(--ds-space-snug)]",
        "h-[var(--ds-h-bar)] px-[var(--ds-space-base)]",
        dsText.ui,
        dsText.flush,
        dsFocus,
        dsMotion.fast,
        "active:translate-y-px",
        "border-b-2 border-transparent -mb-px",
        selected
          ? "border-b-[color:var(--ds-accent)] font-semibold text-[color:var(--ds-fg)]"
          : "text-[color:var(--ds-fg-muted)] hover:text-[color:var(--ds-fg)]",
        "disabled:cursor-not-allowed disabled:opacity-45",
        className,
      )}
    >
      {icon}
      {children}
      {typeof count === "number" && count > 0 && (
        <span className={cn(dsText.nums, dsText.micro, "text-[color:var(--ds-fg-muted)]")}>{count}</span>
      )}
    </button>
  );
}

export function TabPanel({
  value,
  className,
  children,
}: {
  value: string;
  className?: string;
  children: ReactNode;
}) {
  const { value: active, baseId } = useTabsContext("TabPanel");
  if (active !== value) return null;
  return (
    <div
      role="tabpanel"
      id={`${baseId}-panel-${value}`}
      aria-labelledby={`${baseId}-tab-${value}`}
      tabIndex={0}
      className={cn("min-h-0 flex-1 overflow-y-auto", dsFocus, className)}
    >
      {children}
    </div>
  );
}

export function Well({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "min-w-0 border bg-[var(--ds-recess-bg)] p-[var(--ds-space-base)]",
        "border-[color:var(--ds-recess-border)]",
        dsRadius.md,
        dsText.body,
        className,
      )}
    >
      {children}
    </div>
  );
}

export const FloatingSurface = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function FloatingSurface({ className, children, ...rest }, ref) {
    return (
      <div
        ref={ref}
        {...rest}
        className={cn(
          "border bg-[var(--ds-surface-overlay)]",
          "border-[color:var(--ds-border-strong)]",
          dsRadius.md,
          dsElev.mid,
          className,
        )}
      >
        {children}
      </div>
    );
  },
);
