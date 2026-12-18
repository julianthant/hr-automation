import { createContext, useCallback, useContext, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import * as ContextMenuPrimitive from "@radix-ui/react-context-menu";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { ChevronDown, ChevronUp, CircleAlert, Info, TriangleAlert, X, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDialogFocus } from "@/components/ui/dialog";
import { dsElev, dsFocus, dsIcon, dsLayer, dsMotion, dsRadius, dsText } from "./tokens";
import { IconButton } from "./primitives-core";
import { FloatingSurface } from "./primitives-layout";

let openModalCount = 0;
let openLayerCount = 0;
const modalListeners = new Set<() => void>();

function subscribeModals(onChange: () => void): () => void {
  modalListeners.add(onChange);
  return () => {
    modalListeners.delete(onChange);
  };
}

function bumpCount(kind: "modal" | "layer", delta: number): void {
  if (kind === "modal") openModalCount += delta;
  else openLayerCount += delta;
  modalListeners.forEach((listener) => listener());
}

function registerSurface(kind: "modal" | "layer") {
  return (node: HTMLElement | null) => {
    if (!node) return;
    bumpCount(kind, 1);
    return () => bumpCount(kind, -1);
  };
}

export const modalRef = registerSurface("modal");
const layerRef = registerSurface("layer");

export function useDsModalOpen(): boolean {
  return useModalOpen();
}

function useModalOpen(): boolean {
  return useSyncExternalStore(
    subscribeModals,
    () => openModalCount > 0,
    () => false,
  );
}

function useAnyOverlayOpen(): boolean {
  return useSyncExternalStore(
    subscribeModals,
    () => openModalCount + openLayerCount > 0,
    () => false,
  );
}

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export type DsDialogSize = "sm" | "md" | "lg" | "xl";

const DIALOG_SIZE: Record<DsDialogSize, string> = {
  sm: "max-w-[420px]",
  md: "max-w-[560px]",
  lg: "max-w-[760px]",
  xl: "max-w-[min(94vw,1100px)]",
};

function Scrim({ layer, slow }: { layer: string; slow?: boolean }) {
  return (
    <DialogPrimitive.Overlay
      className={cn(
        "fixed inset-0 bg-[var(--ds-surface-scrim)]",
        layer,
        dsMotion.enter,
        slow && "duration-[var(--ds-dur-4)]",
        "opacity-100 starting:opacity-0",
      )}
    />
  );
}

export function DialogContent({
  title,
  description,
  size = "md",
  hideClose,
  onOpenAutoFocus,
  className,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  size?: DsDialogSize;
  hideClose?: boolean;
  onOpenAutoFocus?: (event: Event) => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogSurface
        title={title}
        description={description}
        size={size}
        hideClose={hideClose}
        onOpenAutoFocus={onOpenAutoFocus}
        className={className}
      >
        {children}
      </DialogSurface>
    </DialogPrimitive.Portal>
  );
}

function DialogSurface({
  title,
  description,
  size,
  hideClose,
  onOpenAutoFocus,
  className,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  size: DsDialogSize;
  hideClose?: boolean;
  onOpenAutoFocus?: (event: Event) => void;
  className?: string;
  children: ReactNode;
}) {
  const focus = useDialogFocus();
  return (
    <>
      <Scrim layer={dsLayer.modal} />
      <DialogPrimitive.Content
        ref={modalRef}
        onOpenAutoFocus={event => { focus.onOpenAutoFocus(); onOpenAutoFocus?.(event); }}
        onCloseAutoFocus={focus.onCloseAutoFocus}
        className={cn(
          "fixed left-1/2 top-1/2 w-[calc(100vw-var(--ds-space-section))] -translate-x-1/2 -translate-y-1/2",
          DIALOG_SIZE[size],
          dsLayer.modal,
          "flex max-h-[86vh] flex-col overflow-hidden border outline-none",
          "border-[color:var(--ds-border-strong)] bg-[var(--ds-surface-overlay)]",
          dsRadius.xl,
          dsElev.high,
          dsMotion.enter,
          "opacity-100 scale-100 starting:opacity-0 starting:scale-[0.98]",
          className,
        )}
      >
        <header className="flex shrink-0 items-start gap-[var(--ds-space-base)] border-b border-[color:var(--ds-border)] px-[var(--ds-space-loose)] py-[var(--ds-space-cozy)]">
          <div className="flex min-w-0 flex-1 flex-col gap-[var(--ds-space-hair)]">
            <DialogPrimitive.Title className={cn(dsText.section, "font-semibold text-[color:var(--ds-fg)]")}>
              {title}
            </DialogPrimitive.Title>
            {description && (
              <DialogPrimitive.Description className={cn(dsText.body, "text-[color:var(--ds-fg-muted)]")}>
                {description}
              </DialogPrimitive.Description>
            )}
          </div>
          {!hideClose && (
            <DialogPrimitive.Close asChild>
              <IconButton label="Close" size="sm" icon={<X aria-hidden className={dsIcon.md} />} />
            </DialogPrimitive.Close>
          )}
        </header>
        {children}
      </DialogPrimitive.Content>
    </>
  );
}

export function DialogBody({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn("min-h-0 flex-1 overflow-y-auto px-[var(--ds-space-loose)] py-[var(--ds-space-cozy)]", className)}>
      {children}
    </div>
  );
}

export function DialogFooter({
  meta,
  className,
  children,
}: {
  meta?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <footer
      className={cn(
        "flex shrink-0 items-center gap-[var(--ds-space-base)] border-t px-[var(--ds-space-loose)] py-[var(--ds-space-cozy)]",
        "border-[color:var(--ds-border-subtle)] bg-[var(--ds-recess-bg)]",
        meta ? "justify-between" : "justify-end",
        className,
      )}
    >
      {meta && (
        <span
          className={cn(
            dsText.meta,
            "min-w-0 flex-1 truncate text-[color:var(--ds-fg-muted)]",
          )}
        >
          {meta}
        </span>
      )}
      <span className="flex shrink-0 items-center gap-[var(--ds-space-base)]">{children}</span>
    </footer>
  );
}

export const Drawer = DialogPrimitive.Root;
export const DrawerTrigger = DialogPrimitive.Trigger;
export const DrawerClose = DialogPrimitive.Close;

export type DsDrawerSide = "right" | "bottom";

export function DrawerContent({
  title,
  description,
  side = "right",
  size = "480px",
  className,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  side?: DsDrawerSide;
  size?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <DialogPrimitive.Portal>
      <DrawerSurface
        title={title}
        description={description}
        side={side}
        size={size}
        className={className}
      >
        {children}
      </DrawerSurface>
    </DialogPrimitive.Portal>
  );
}

function DrawerSurface({
  title,
  description,
  side,
  size,
  className,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  side: DsDrawerSide;
  size: string;
  className?: string;
  children: ReactNode;
}) {
  const isRight = side === "right";
  return (
    <>
      <Scrim layer={dsLayer.drawer} slow />
      <DialogPrimitive.Content
        ref={modalRef}
        style={isRight ? { width: size } : { height: size }}
        className={cn(
          "fixed flex flex-col overflow-hidden border outline-none",
          isRight ? "inset-y-0 right-0 max-w-[94vw] border-l" : "inset-x-0 bottom-0 max-h-[90vh] border-t",
          dsLayer.drawer,
          "border-[color:var(--ds-border-strong)] bg-[var(--ds-surface-overlay)]",
          dsElev.high,
          "transition-transform duration-[var(--ds-dur-4)] ease-[var(--ds-ease-out)]",
          isRight ? "translate-x-0 starting:translate-x-full" : "translate-y-0 starting:translate-y-full",
          className,
        )}
      >
        <header className="flex shrink-0 items-start gap-[var(--ds-space-base)] border-b border-[color:var(--ds-border)] px-[var(--ds-space-cozy)] py-[var(--ds-space-base)]">
          <div className="flex min-w-0 flex-1 flex-col gap-[var(--ds-space-hair)]">
            <DialogPrimitive.Title className={cn(dsText.title, "truncate font-semibold text-[color:var(--ds-fg)]")}>
              {title}
            </DialogPrimitive.Title>
            {description && (
              <DialogPrimitive.Description className={cn(dsText.meta, "truncate text-[color:var(--ds-fg-muted)]")}>
                {description}
              </DialogPrimitive.Description>
            )}
          </div>
          <DialogPrimitive.Close asChild>
            <IconButton label="Close" size="sm" icon={<X aria-hidden className={dsIcon.md} />} />
          </DialogPrimitive.Close>
        </header>
        {children}
      </DialogPrimitive.Content>
    </>
  );
}

export const TooltipProvider = TooltipPrimitive.Provider;

export function Tooltip({
  content,
  side = "top",
  children,
}: {
  content: ReactNode;
  side?: "top" | "right" | "bottom" | "left";
  children: ReactNode;
}) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={6}
          collisionPadding={8}
          className={cn(
            "max-w-[280px] border px-[var(--ds-space-base)] py-[var(--ds-space-tight)]",
            "border-[color:var(--ds-border-strong)] bg-[var(--ds-surface-overlay)] text-[color:var(--ds-fg)]",
            dsRadius.md,
            dsText.meta,
            dsElev.mid,
            dsLayer.menu,
          )}
        >
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverAnchor = PopoverPrimitive.Anchor;
export const PopoverClose = PopoverPrimitive.Close;

export type DsPopoverSide = "top" | "right" | "bottom" | "left";
export type DsPopoverWidth = "sm" | "md" | "lg";

const POPOVER_WIDTH: Record<DsPopoverWidth, string> = {
  sm: "w-[var(--ds-w-popover-sm)]",
  md: "w-[var(--ds-w-popover-md)]",
  lg: "w-[var(--ds-w-popover-lg)]",
};

const POPOVER_ORIGIN = "origin-[var(--radix-popover-content-transform-origin)]";

export function PopoverContent({
  title,
  description,
  side = "bottom",
  align = "start",
  width = "md",
  hideTitle,
  hideClose,
  className,
  children,
}: {
  title: string;
  description?: ReactNode;
  side?: DsPopoverSide;
  align?: "start" | "center" | "end";
  width?: DsPopoverWidth;
  hideTitle?: boolean;
  hideClose?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverSurface
        title={title}
        description={description}
        side={side}
        align={align}
        width={width}
        hideTitle={hideTitle}
        hideClose={hideClose}
        className={className}
      >
        {children}
      </PopoverSurface>
    </PopoverPrimitive.Portal>
  );
}

function PopoverSurface({
  title,
  description,
  side,
  align,
  width,
  hideTitle,
  hideClose,
  className,
  children,
}: {
  title: string;
  description?: ReactNode;
  side: DsPopoverSide;
  align: "start" | "center" | "end";
  width: DsPopoverWidth;
  hideTitle?: boolean;
  hideClose?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const showHeader = !hideTitle;
  return (
    <PopoverPrimitive.Content
      ref={layerRef}
      asChild
      side={side}
      align={align}
      sideOffset={6}
      collisionPadding={8}
      aria-label={title}
    >
      <FloatingSurface
        className={cn(
          POPOVER_WIDTH[width],
          "max-w-[calc(100vw-var(--ds-space-section))] outline-none",
          dsLayer.menu,
          dsMotion.enter,
          POPOVER_ORIGIN,
          "opacity-100 scale-100 starting:opacity-0 starting:scale-[0.97]",
          className,
        )}
      >
        {showHeader && (
          <header
            className={cn(
              "flex items-start gap-[var(--ds-space-base)] border-b px-[var(--ds-space-cozy)] py-[var(--ds-space-base)]",
              "border-[color:var(--ds-border-subtle)]",
            )}
          >
            <div className="min-w-0 flex-1">
              <p className={cn(dsText.ui, "truncate font-semibold text-[color:var(--ds-fg)]")}>{title}</p>
              {description && (
                <p className={cn(dsText.meta, "text-[color:var(--ds-fg-muted)]")}>{description}</p>
              )}
            </div>
            {!hideClose && (
              <PopoverPrimitive.Close asChild>
                <IconButton label="Close" size="sm" icon={<X aria-hidden className={dsIcon.md} />} />
              </PopoverPrimitive.Close>
            )}
          </header>
        )}
        <div className={cn(dsText.body, "px-[var(--ds-space-cozy)] py-[var(--ds-space-base)] text-[color:var(--ds-fg-secondary)]")}>
          {children}
        </div>
      </FloatingSurface>
    </PopoverPrimitive.Content>
  );
}

export const ContextMenu = ContextMenuPrimitive.Root;
export const ContextMenuTrigger = ContextMenuPrimitive.Trigger;
export const ContextMenuSeparator = ContextMenuPrimitive.Separator;

export function openContextMenuFor(element: Element | null | undefined): boolean {
  if (!(element instanceof HTMLElement)) return false;
  const box = element.getBoundingClientRect();
  element.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: Math.round(box.left + 16),
      clientY: Math.round(box.top + 16),
    }),
  );
  return true;
}

export function ContextMenuContent({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuSurface label={label} className={className}>
        {children}
      </ContextMenuSurface>
    </ContextMenuPrimitive.Portal>
  );
}

function ContextMenuSurface({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <ContextMenuPrimitive.Content
      ref={layerRef}
      aria-label={label}
      collisionPadding={8}
      className={cn(
        "min-w-[var(--ds-w-menu)] max-w-[calc(100vw-var(--ds-space-section))] overflow-hidden border py-[var(--ds-space-tight)]",
        "border-[color:var(--ds-border-strong)] bg-[var(--ds-surface-overlay)]",
        dsRadius.md,
        dsElev.mid,
        dsLayer.menu,
        dsMotion.enter,
        "origin-[var(--radix-context-menu-content-transform-origin)]",
        "opacity-100 scale-100 starting:opacity-0 starting:scale-[0.97]",
        className,
      )}
    >
      {children}
    </ContextMenuPrimitive.Content>
  );
}

export function ContextMenuLabel({ children }: { children: ReactNode }) {
  return (
    <ContextMenuPrimitive.Label
      className={cn(dsText.caps, "px-[var(--ds-space-cozy)] py-[var(--ds-space-tight)] text-[color:var(--ds-fg-muted)]")}
    >
      {children}
    </ContextMenuPrimitive.Label>
  );
}

export function ContextMenuItem({
  icon,
  tone = "neutral",
  hint,
  disabled,
  onSelect,
  children,
}: {
  icon?: ReactNode;
  tone?: "neutral" | "destructive";
  hint?: ReactNode;
  disabled?: boolean;
  onSelect?: () => void;
  children: ReactNode;
}) {
  return (
    <ContextMenuPrimitive.Item
      disabled={disabled}
      onSelect={onSelect}
      className={cn(
        "flex cursor-pointer select-none items-center gap-[var(--ds-space-snug)] outline-none",
        "px-[var(--ds-space-cozy)] py-[var(--ds-space-tight)]",
        dsText.body,
        dsMotion.fast,
        tone === "destructive" ? "text-[color:var(--ds-danger)]" : "text-[color:var(--ds-fg-secondary)]",
        tone === "destructive"
          ? "data-[highlighted]:bg-[var(--ds-danger-quiet)]"
          : "data-[highlighted]:bg-[var(--ds-surface-3)] data-[highlighted]:text-[color:var(--ds-fg)]",
        "data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
      )}
    >
      {icon && <span className="inline-flex shrink-0">{icon}</span>}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint && <span className={cn(dsText.micro, "shrink-0 text-[color:var(--ds-fg-faint)]")}>{hint}</span>}
    </ContextMenuPrimitive.Item>
  );
}

export type DsToastTone = "info" | "success" | "warning" | "danger";

export interface DsToast {
  id: string;
  tone: DsToastTone;
  title: string;
  description?: string;
  action?: { label: string; onAction: () => void };
  duration?: number;
}

interface ToastContextValue {
  toast: (toast: Omit<DsToast, "id">) => string;
  dismiss: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToasts(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToasts() must be used inside <ToastProvider>");
  return ctx;
}

const TOAST_TONE: Record<DsToastTone, { icon: typeof Info; accent: string; tint: string }> = {
  info: { icon: Info, accent: "text-[color:var(--ds-info-fg)]", tint: "border-l-[color:var(--ds-info-fg)]" },
  success: {
    icon: CheckCircle2,
    accent: "text-[color:var(--ds-success-fg)]",
    tint: "border-l-[color:var(--ds-success-fg)]",
  },
  warning: {
    icon: CircleAlert,
    accent: "text-[color:var(--ds-status-waiting-fg)]",
    tint: "border-l-[color:var(--ds-status-waiting-fg)]",
  },
  danger: {
    icon: TriangleAlert,
    accent: "text-[color:var(--ds-danger)]",
    tint: "border-l-[color:var(--ds-danger)]",
  },
};

export function useToastQueue() {
  const [toasts, setToasts] = useState<DsToast[]>([]);
  const dismiss = useCallback((id: string) => {
    setToasts((current) => current.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    (input: Omit<DsToast, "id">) => {
      const id = `toast-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((current) => [...current, { ...input, id }]);
      return id;
    },
    [],
  );

  const value = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);
  return { value, toasts };
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const queue = useToastQueue();
  return <ToastStack queue={queue}>{children}</ToastStack>;
}

export function ToastStack({ children, queue }: { children: ReactNode; queue: ReturnType<typeof useToastQueue> }) {
  const { value, toasts } = queue;

  return (
    <ToastContext.Provider value={value}>
      {children}
      <ToastViewport toasts={toasts} onDismiss={value.dismiss} />
    </ToastContext.Provider>
  );
}

function ToastViewport({ toasts, onDismiss }: { toasts: DsToast[]; onDismiss: (id: string) => void }) {
  const anyOverlay = useAnyOverlayOpen();
  if (toasts.length === 0) return null;
  return (
    <div
      role="region"
      aria-label="Notifications"
      data-ds-toast-viewport="default"
      className={cn(
        "pointer-events-none fixed bottom-[var(--ds-toast-inset-bottom,var(--ds-space-loose))]",
        "right-[var(--ds-space-loose)] items-end",
        "flex w-[360px] max-w-[calc(100vw-var(--ds-space-section))] flex-col gap-[var(--ds-space-base)]",
        dsLayer.toast,
      )}
    >
      {toasts.map((item) => (
        <ToastCard key={item.id} toast={item} onDismiss={onDismiss} inert={anyOverlay} />
      ))}
    </div>
  );
}

function useToastExpiry(toast: DsToast, onDismiss: (id: string) => void) {
  return useCallback((node: HTMLDivElement | null) => {
    if (!node || toast.tone === "danger") return;
    const timer = setTimeout(() => onDismiss(toast.id), toast.duration ?? 3000);
    return () => clearTimeout(timer);
  }, [onDismiss, toast]);
}

function ToastCard({
  toast,
  onDismiss,
  inert,
}: {
  toast: DsToast;
  onDismiss: (id: string) => void;
  inert: boolean;
}) {
  const spec = TOAST_TONE[toast.tone];
  const Icon = spec.icon;

  const persistent = toast.tone === "danger";
  const [collapsed, setCollapsed] = useState(true);

  const restoreFocus = useRef(false);
  const toggleRef = useCallback((button: HTMLButtonElement | null) => {
    if (!button || !restoreFocus.current) return;
    restoreFocus.current = false;
    button.focus();
  }, []);
  const cardRef = useToastExpiry(toast, onDismiss);
  const setCollapsedByOperator = (next: boolean) => {
    restoreFocus.current = true;
    setCollapsed(next);
  };

  const expanded = !collapsed;

  const shell = cn(
    inert ? "pointer-events-none" : "pointer-events-auto",
    "border border-l-[length:var(--ds-border-w-rail)]",
    "border-[color:var(--ds-border-strong)] bg-[var(--ds-surface-overlay)]",
    spec.tint,
    dsRadius.md,
    dsElev.mid,
    dsMotion.enter,
    "translate-y-0 opacity-100 starting:translate-y-1 starting:opacity-0",
  );

  const surfaceProps = {
    ref: cardRef,
    role: persistent ? ("alert" as const) : ("status" as const),
    "aria-atomic": false,
    "data-ds-toast-state": expanded ? "full" : "chip",
  };

  if (!expanded) {
    return (
      <div
        {...surfaceProps}
        className={cn(
          shell,
          "flex w-fit max-w-full items-center gap-[var(--ds-space-tight)]",
          "py-[var(--ds-space-tight)] pl-[var(--ds-space-base)] pr-[var(--ds-space-hair)]",
        )}
      >
        <button
          ref={toggleRef}
          type="button"
          disabled={inert}
          aria-expanded={false}
          title={inert ? "Show the full alert — available once the dialog is closed" : "Show the full alert"}
          onClick={() => setCollapsedByOperator(false)}
          className={cn(
            "flex min-w-0 flex-1 cursor-pointer items-center gap-[var(--ds-space-tight)]",
            "disabled:cursor-default",
            dsRadius.sm,
            dsFocus,
          )}
        >
          <Icon aria-hidden className={cn(dsIcon.md, "shrink-0", spec.accent)} />
          <span className={cn(dsText.ui, "truncate font-medium text-[color:var(--ds-fg)]")}>{toast.title}</span>
          <ChevronUp aria-hidden className={cn(dsIcon.sm, "shrink-0 text-[color:var(--ds-fg-muted)]")} />
        </button>
        <IconButton
          label="Dismiss"
          size="sm"
          disabled={inert}
          title={inert ? "Dismiss — available once the dialog is closed" : "Dismiss"}
          icon={<X aria-hidden className={dsIcon.md} />}
          onClick={() => onDismiss(toast.id)}
        />
      </div>
    );
  }

  return (
    <div
      {...surfaceProps}
      onClick={inert ? undefined : () => onDismiss(toast.id)}
      className={cn(
        shell,
        "flex w-full items-start gap-[var(--ds-space-base)] p-[var(--ds-space-cozy)]",
        !inert && "cursor-pointer",
      )}
    >
      <Icon aria-hidden className={cn(dsIcon.lg, "mt-px shrink-0", spec.accent)} />
      <div className="flex min-w-0 flex-1 flex-col gap-[var(--ds-space-hair)]">
        <span className={cn(dsText.ui, "font-medium text-[color:var(--ds-fg)]")}>{toast.title}</span>
        {toast.description && (
          <span className={cn(dsText.body, "text-[color:var(--ds-fg-muted)]")}>{toast.description}</span>
        )}
        {toast.action && (
          <button
            type="button"
            disabled={inert}
            onClick={(e) => {
              e.stopPropagation();
              toast.action?.onAction();
              onDismiss(toast.id);
            }}
            className={cn(
              "mt-[var(--ds-space-tight)] w-fit cursor-pointer underline underline-offset-2",
              dsText.meta,
              "text-[color:var(--ds-fg)]",
              "disabled:cursor-default disabled:opacity-45",
              dsFocus,
            )}
          >
            {toast.action.label}
          </button>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-[var(--ds-space-hair)]">
        {persistent && !collapsed && (
          <IconButton
            ref={toggleRef}
            label="Collapse this alert to one line"
            size="sm"
            disabled={inert}
            aria-expanded
            title={
              inert
                ? "Collapse to one line — available once the dialog is closed"
                : "Collapse to one line — the alert stays until you dismiss it"
            }
            icon={<ChevronDown aria-hidden className={dsIcon.md} />}
            onClick={event => { event.stopPropagation(); setCollapsedByOperator(true); }}
          />
        )}
        <IconButton
          label="Dismiss"
          size="sm"
          disabled={inert}
          title={inert ? "Dismiss — available once the dialog is closed" : "Dismiss"}
          icon={<X aria-hidden className={dsIcon.md} />}
          onClick={() => onDismiss(toast.id)}
        />
      </div>
    </div>
  );
}
