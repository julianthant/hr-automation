import {
  forwardRef,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { dsClip, dsFocus, dsIcon, dsMotion, dsRadius, dsText } from "./tokens";

const buttonVariants = cva(
  cn(
    "inline-flex shrink-0 cursor-pointer select-none items-center justify-center border",
    "whitespace-nowrap font-medium",
    dsRadius.md,
    dsFocus,
    dsMotion.fast,
    "active:translate-y-px",
    "disabled:pointer-events-none disabled:opacity-45",
  ),
  {
    variants: {
      variant: {
        primary: cn(
          "bg-[var(--ds-accent)] text-[color:var(--ds-accent-fg)] border-transparent",
          "hover:bg-[var(--ds-accent-hover)]",
        ),
        brand: cn(
          "bg-[var(--ds-info-solid-bg)] text-[color:var(--ds-info-solid-fg)] font-semibold",
          "border-[color:var(--ds-border-strong)]",
          "hover:bg-[var(--ds-info-solid-hover)]",
        ),
        secondary: cn(
          "bg-[var(--ds-control-bg)] text-[color:var(--ds-control-fg)]",
          "border-[color:var(--ds-border-strong)]",
          "hover:bg-[var(--ds-control-bg-hover)]",
        ),
        outline: cn(
          "bg-transparent text-[color:var(--ds-fg-secondary)]",
          "border-[color:var(--ds-border-strong)]",
          "hover:bg-[var(--ds-surface-3)] hover:text-[color:var(--ds-fg)]",
        ),
        ghost: cn(
          "bg-transparent border-transparent text-[color:var(--ds-fg-muted)]",
          "hover:bg-[var(--ds-surface-3)] hover:text-[color:var(--ds-fg)]",
        ),
        danger: cn(
          "bg-[var(--ds-danger-solid)] text-[color:var(--ds-danger-fg)] border-transparent font-semibold",
          "hover:brightness-110",
        ),
        dangerGhost: cn(
          "bg-transparent text-[color:var(--ds-danger)]",
          "border-[color:var(--ds-danger-border)]",
          "hover:bg-[var(--ds-danger-quiet)]",
        ),
      },
      size: {
        sm: cn("h-[var(--ds-h-sm)] px-[var(--ds-space-snug)] gap-[var(--ds-space-tight)]", dsText.meta, dsText.flush),
        md: cn("h-[var(--ds-h-md)] px-[var(--ds-space-cozy)] gap-[var(--ds-space-snug)]", dsText.ui, dsText.flush),
        lg: cn("h-[var(--ds-h-lg)] px-[var(--ds-space-loose)] gap-[var(--ds-space-snug)]", dsText.ui, dsText.flush),
        toolbar: cn(
          "h-[var(--ds-h-toolbar)] px-[var(--ds-space-base)] gap-[var(--ds-space-snug)]",
          dsText.meta,
          dsText.flush,
        ),
      },
      block: { true: "w-full", false: "" },
    },
    defaultVariants: { variant: "secondary", size: "md", block: false },
  },
);

export type DsButtonVariant = NonNullable<
  VariantProps<typeof buttonVariants>["variant"]
>;

export interface DsButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "color">,
    VariantProps<typeof buttonVariants> {
  icon?: ReactNode;
  iconAfter?: ReactNode;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, DsButtonProps>(
  function Button(
    { className, variant, size, block, icon, iconAfter, loading, children, disabled, ...props },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={props.type ?? "button"}
        aria-busy={loading || undefined}
        disabled={disabled ?? loading}
        className={cn(buttonVariants({ variant, size, block }), className)}
        {...props}
      >
        {loading ? (
          <Loader2 aria-hidden className={cn(dsIcon.md, "animate-spin motion-reduce:animate-none")} />
        ) : (
          icon
        )}
        {children}
        {iconAfter}
      </button>
    );
  },
);

const iconButtonVariants = cva(
  cn(
    "inline-flex shrink-0 cursor-pointer items-center justify-center border",
    dsRadius.md,
    dsFocus,
    dsMotion.fast,
    "active:translate-y-px",
    "disabled:pointer-events-none disabled:opacity-45",
  ),
  {
    variants: {
      variant: {
        ghost: cn(
          "bg-transparent border-transparent text-[color:var(--ds-fg-muted)]",
          "hover:bg-[var(--ds-surface-3)] hover:text-[color:var(--ds-fg)]",
        ),
        outline: cn(
          "bg-transparent text-[color:var(--ds-fg-secondary)]",
          "border-[color:var(--ds-border-strong)]",
          "hover:bg-[var(--ds-surface-3)] hover:text-[color:var(--ds-fg)]",
        ),
        danger: cn(
          "bg-transparent border-transparent text-[color:var(--ds-fg-muted)]",
          "hover:bg-[var(--ds-danger-quiet)] hover:text-[color:var(--ds-danger)]",
        ),
      },
      size: {
        xs: "size-[var(--ds-h-xs)]",
        sm: "size-[var(--ds-h-sm)]",
        md: "size-[var(--ds-h-md)]",
        lg: "size-[var(--ds-h-lg)]",
      },
    },
    defaultVariants: { variant: "ghost", size: "md" },
  },
);

export interface DsIconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children">,
    VariantProps<typeof iconButtonVariants> {
  label: string;
  icon: ReactNode;
  loading?: boolean;
}

export const IconButton = forwardRef<HTMLButtonElement, DsIconButtonProps>(
  function IconButton(
    { className, variant, size, label, icon, loading, disabled, title, ...props },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={props.type ?? "button"}
        aria-label={label}
        title={title ?? label}
        aria-busy={loading || undefined}
        disabled={disabled ?? loading}
        className={cn(iconButtonVariants({ variant, size }), className)}
        {...props}
      >
        {loading ? (
          <Loader2 aria-hidden className={cn(dsIcon.md, "animate-spin motion-reduce:animate-none")} />
        ) : (
          icon
        )}
      </button>
    );
  },
);

const badgeVariants = cva(
  cn(
    "inline-flex w-fit shrink-0 items-center border text-ellipsis",
    dsClip.token,
    dsRadius.sm,
    dsText.micro,
    dsText.flush,
    "h-[var(--ds-h-xs)] px-[var(--ds-space-snug)] gap-[var(--ds-space-tight)] font-medium",
  ),
  {
    variants: {
      tone: {
        neutral:
          "border-[color:var(--ds-recess-border)] bg-[var(--ds-recess-bg)] text-[color:var(--ds-recess-fg)]",
        info: "bg-[var(--ds-info-bg)] border-[color:var(--ds-info-border)] text-[color:var(--ds-info-fg)]",
        success:
          "bg-[var(--ds-success-bg)] border-[color:var(--ds-success-border)] text-[color:var(--ds-success-fg)]",
        warning:
          "bg-[var(--ds-status-waiting-bg)] border-[color:var(--ds-status-waiting-border)] text-[color:var(--ds-status-waiting-fg)]",
        danger:
          "bg-[var(--ds-danger-quiet)] border-[color:var(--ds-danger-border)] text-[color:var(--ds-danger)]",
        attention:
          "bg-[var(--ds-status-waiting-solid-bg)] border-transparent text-[color:var(--ds-status-waiting-solid-fg)] font-semibold",
        infoOutline:
          "bg-transparent border-[color:var(--ds-info-border)] text-[color:var(--ds-info-fg)]",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export interface DsBadgeProps
  extends HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, ...props }: DsBadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}

export function CountBadge({
  value,
  tone = "neutral",
  max = 999,
  zeroStyle = "dim",
  className,
  ...props
}: Omit<DsBadgeProps, "children"> & {
  value: number;
  max?: number;
  zeroStyle?: "dim" | "hide";
}) {
  if (value === 0 && zeroStyle === "hide") return null;
  return (
    <span
      className={cn(
        badgeVariants({ tone }),
        dsText.nums,
        "justify-center px-[var(--ds-space-tight)] tabular-nums",
        value === 0 && "opacity-40",
        className,
      )}
      {...props}
    >
      {value > max ? `${max}+` : value}
    </span>
  );
}

export interface DsChipProps {
  children: ReactNode;
  label?: string;
  icon?: ReactNode;
  tone?: "neutral" | "info" | "warning" | "danger";
  selected?: boolean;
  onSelect?: () => void;
  onRemove?: () => void;
  removeLabel?: string;
  title?: string;
  className?: string;
}

const CHIP_TONE: Record<NonNullable<DsChipProps["tone"]>, string> = {
  neutral: "border-[color:var(--ds-recess-border)] bg-[var(--ds-recess-bg)] text-[color:var(--ds-recess-fg)]",
  info: "border-[color:var(--ds-info-border)] bg-[var(--ds-info-bg)] text-[color:var(--ds-info-fg)]",
  warning:
    "border-[color:var(--ds-status-waiting-border)] bg-[var(--ds-status-waiting-bg)] text-[color:var(--ds-status-waiting-fg)]",
  danger: "border-[color:var(--ds-danger-border)] bg-[var(--ds-danger-quiet)] text-[color:var(--ds-danger)]",
};

export function Chip({
  children,
  label,
  icon,
  tone = "neutral",
  selected,
  onSelect,
  onRemove,
  removeLabel = "Remove",
  title,
  className,
}: DsChipProps) {
  const interactive = Boolean(onSelect);
  const text = typeof children === "string" ? children : undefined;
  const hoverText = title ?? text;
  const body = (
    <>
      {icon}
      {label && (
        <span className="shrink-0 text-[color:var(--ds-fg-muted)]">{label}</span>
      )}
      <span className={cn(dsText.nums, dsClip.text)}>{children}</span>
    </>
  );
  const shell = cn(
    "inline-flex w-fit items-center border",
    dsClip.token,
    dsRadius.sm,
    dsText.meta,
    dsText.flush,
    "h-[var(--ds-h-xs)] gap-[var(--ds-space-tight)] px-[var(--ds-space-snug)]",
    CHIP_TONE[tone],
    selected && "bg-[var(--ds-surface-selected)] text-[color:var(--ds-fg)]",
    className,
  );

  if (interactive) {
    return (
      <button
        type="button"
        aria-pressed={selected ?? false}
        onClick={onSelect}
        title={hoverText}
        className={cn(
          shell,
          "cursor-pointer",
          dsFocus,
          dsMotion.fast,
          "hover:bg-[var(--ds-surface-3)]",
          "active:translate-y-px",
        )}
      >
        {body}
      </button>
    );
  }

  return (
    <span className={shell} title={hoverText}>
      {body}
      {onRemove && (
        <button
          type="button"
          aria-label={`${removeLabel} ${typeof children === "string" ? children : ""}`.trim()}
          onClick={onRemove}
          className={cn(
            "-mr-0.5 inline-flex size-3.5 cursor-pointer items-center justify-center rounded-full",
            dsFocus,
            dsMotion.fast,
            "hover:bg-[var(--ds-surface-3)] hover:text-[color:var(--ds-fg)]",
          )}
        >
          <X aria-hidden className="size-2.5" />
        </button>
      )}
    </span>
  );
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-flex items-center justify-center border",
        "h-[var(--ds-h-xs)] min-w-[var(--ds-h-xs)] px-[var(--ds-space-tight)]",
        dsRadius.xs,
        dsText.micro,
        "border-[color:var(--ds-border)] bg-[var(--ds-surface-2)] font-mono text-[color:var(--ds-fg-muted)]",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

export function Spinner({ className, label = "Loading" }: { className?: string; label?: string }) {
  return (
    <Loader2
      role="status"
      aria-label={label}
      className={cn(dsIcon.md, "animate-spin motion-reduce:animate-none text-[color:var(--ds-fg-muted)]", className)}
    />
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "block animate-pulse motion-reduce:animate-none bg-[var(--ds-surface-3)]",
        dsRadius.sm,
        "h-3 w-full",
        className,
      )}
    />
  );
}

export function Separator({
  orientation = "horizontal",
  className,
}: {
  orientation?: "horizontal" | "vertical";
  className?: string;
}) {
  return (
    <span
      role="separator"
      aria-orientation={orientation}
      className={cn(
        "block shrink-0 bg-[var(--ds-border)]",
        orientation === "horizontal" ? "h-px w-full" : "h-full w-px",
        className,
      )}
    />
  );
}

export function VisuallyHidden({ children }: { children: ReactNode }) {
  return <span className="sr-only">{children}</span>;
}
