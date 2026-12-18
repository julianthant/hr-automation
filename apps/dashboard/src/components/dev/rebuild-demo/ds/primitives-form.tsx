import {
  createContext,
  forwardRef,
  useContext,
  useId,
  useRef,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import { Check, ChevronDown, Lock, Minus, Pencil, Search, TriangleAlert, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { dsBorder, dsFocus, dsFocusWithin, dsIcon, dsMotion, dsRadius, dsText } from "./tokens";

interface FieldContextValue {
  inputId: string;
  descriptionId?: string;
  errorId?: string;
  invalid: boolean;
  disabled?: boolean;
}

const FieldContext = createContext<FieldContextValue | null>(null);

export function useFieldControl(): {
  id?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  disabled?: boolean;
} {
  const ctx = useContext(FieldContext);
  if (!ctx) return {};
  const describedBy = [ctx.descriptionId, ctx.errorId].filter(Boolean).join(" ");
  return {
    id: ctx.inputId,
    "aria-describedby": describedBy || undefined,
    "aria-invalid": ctx.invalid || undefined,
    disabled: ctx.disabled,
  };
}

export function Field({
  label,
  description,
  error,
  required,
  hint,
  disabled,
  className,
  children,
}: {
  label: ReactNode;
  description?: ReactNode;
  error?: string | null;
  required?: boolean;
  hint?: ReactNode;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const base = useId();
  const inputId = `${base}-control`;
  const descriptionId = description ? `${base}-description` : undefined;
  const errorId = error ? `${base}-error` : undefined;

  return (
    <FieldContext.Provider
      value={{ inputId, descriptionId, errorId, invalid: Boolean(error), disabled }}
    >
      <div className={cn("flex min-w-0 flex-col gap-[var(--ds-space-tight)]", className)}>
        <div className="flex items-baseline gap-[var(--ds-space-base)]">
          <label
            htmlFor={inputId}
            className={cn(dsText.meta, "font-medium text-[color:var(--ds-fg-secondary)]")}
          >
            {label}
            {required && (
              <span aria-hidden className="ml-0.5 text-[color:var(--ds-danger)]">
                *
              </span>
            )}
            {required && <span className="sr-only"> (required)</span>}
          </label>
          {hint && (
            <span className={cn(dsText.meta, "ml-auto text-[color:var(--ds-fg-faint)]")}>{hint}</span>
          )}
        </div>
        {children}
        {error ? (
          <p
            id={errorId}
            role="alert"
            className={cn(
              dsText.meta,
              "flex items-center gap-[var(--ds-space-tight)] text-[color:var(--ds-danger)]",
            )}
          >
            <TriangleAlert aria-hidden className={dsIcon.sm} />
            {error}
          </p>
        ) : (
          description && (
            <p id={descriptionId} className={cn(dsText.meta, "text-[color:var(--ds-fg-muted)]")}>
              {description}
            </p>
          )
        )}
      </div>
    </FieldContext.Provider>
  );
}

const controlShell = cn(
  "w-full min-w-0 border bg-[var(--ds-surface-2)]",
  "border-[color:var(--ds-control-border)] text-[color:var(--ds-fg)]",
  "placeholder:text-[color:var(--ds-fg-faint)]",
  dsRadius.md,
  dsFocus,
  dsMotion.base,
  "hover:border-[color:var(--ds-border-loud)]",
  "aria-[invalid=true]:border-[color:var(--ds-danger)]",
  "disabled:cursor-not-allowed disabled:opacity-50",
);

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...props }, ref) {
    const field = useFieldControl();
    return (
      <input
        ref={ref}
        {...field}
        {...props}
        className={cn(
          controlShell,
          "h-[var(--ds-h-md)] px-[var(--ds-space-base)]",
          dsText.ui,
          className,
        )}
      />
    );
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, rows = 4, ...props }, ref) {
    const field = useFieldControl();
    return (
      <textarea
        ref={ref}
        rows={rows}
        {...field}
        {...props}
        className={cn(controlShell, "resize-y p-[var(--ds-space-base)]", dsText.body, className)}
      />
    );
  },
);

export const Select = forwardRef<
  HTMLSelectElement,
  SelectHTMLAttributes<HTMLSelectElement> & {
    children: ReactNode;
    variant?: "field" | "toolbar";
    icon?: ReactNode;
  }
>(function Select({ className, children, variant = "field", icon, ...props }, ref) {
  const field = useFieldControl();
  const toolbar = variant === "toolbar";
  return (
    <span className={cn("relative flex min-w-0 items-center", toolbar && "shrink-0")}>
      {icon && (
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute left-[var(--ds-space-snug)] flex items-center",
            "text-[color:var(--ds-fg-muted)]",
          )}
        >
          {icon}
        </span>
      )}
      <select
        ref={ref}
        {...field}
        {...props}
        className={cn(
          toolbar
            ? cn(
                "w-full min-w-0 border bg-[var(--ds-surface-1)]",
                dsBorder.base,
                "text-[color:var(--ds-fg-secondary)] hover:bg-[var(--ds-surface-3)] hover:text-[color:var(--ds-fg)]",
                dsRadius.md,
                dsFocus,
                dsMotion.fast,
                "h-[var(--ds-h-toolbar)]",
                dsText.meta,
              )
            : cn(controlShell, "h-[var(--ds-h-md)]", dsText.ui),
          "cursor-pointer appearance-none",
          icon ? "pl-[var(--ds-space-section)]" : "pl-[var(--ds-space-base)]",
          toolbar ? "pr-[var(--ds-space-base)]" : "pr-[var(--ds-space-section)]",
          className,
        )}
      >
        {children}
      </select>
      {!toolbar && (
        <ChevronDown
          aria-hidden
          className={cn(
            dsIcon.sm,
            "pointer-events-none absolute right-[var(--ds-space-base)] text-[color:var(--ds-fg-muted)]",
          )}
        />
      )}
    </span>
  );
});

export function Checkbox({
  label,
  description,
  className,
  ...props
}: CheckboxPrimitive.CheckboxProps & { label: ReactNode; description?: ReactNode }) {
  const id = useId();
  return (
    <div className={cn("flex items-start gap-[var(--ds-space-base)]", className)}>
      <CheckboxPrimitive.Root
        id={id}
        {...props}
        className={cn(
          "mt-px inline-flex size-4 shrink-0 cursor-pointer items-center justify-center border",
          "border-[color:var(--ds-control-border)] bg-[var(--ds-surface-2)]",
          "data-[state=checked]:border-transparent data-[state=checked]:bg-[var(--ds-accent)]",
          "data-[state=indeterminate]:border-transparent data-[state=indeterminate]:bg-[var(--ds-accent)]",
          "disabled:cursor-not-allowed disabled:opacity-50",
          dsRadius.xs,
          dsFocus,
          dsMotion.fast,
        )}
      >
        <CheckboxPrimitive.Indicator className="flex items-center justify-center text-[color:var(--ds-accent-fg)]">
          {props.checked === "indeterminate" ? (
            <Minus aria-hidden className="size-3" strokeWidth={3} />
          ) : (
            <Check aria-hidden className="size-3" strokeWidth={3} />
          )}
        </CheckboxPrimitive.Indicator>
      </CheckboxPrimitive.Root>
      <label htmlFor={id} className="flex min-w-0 cursor-pointer flex-col">
        <span className={cn(dsText.ui, "text-[color:var(--ds-fg)]")}>{label}</span>
        {description && (
          <span className={cn(dsText.meta, "text-[color:var(--ds-fg-muted)]")}>{description}</span>
        )}
      </label>
    </div>
  );
}

export function RadioGroup<T extends string>({
  label,
  name,
  value,
  onValueChange,
  options,
  className,
}: {
  label: string;
  name: string;
  value: T;
  onValueChange: (value: T) => void;
  options: { value: T; label: ReactNode; description?: ReactNode; disabled?: boolean }[];
  className?: string;
}) {
  return (
    <fieldset className={cn("flex min-w-0 flex-col gap-[var(--ds-space-snug)]", className)}>
      <legend className={cn(dsText.meta, "mb-[var(--ds-space-tight)] font-medium text-[color:var(--ds-fg-secondary)]")}>
        {label}
      </legend>
      {options.map((option) => (
        <label
          key={option.value}
          className={cn(
            "flex min-w-0 cursor-pointer items-start gap-[var(--ds-space-base)]",
            option.disabled && "cursor-not-allowed opacity-50",
          )}
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            disabled={option.disabled}
            onChange={() => onValueChange(option.value)}
            className={cn(
              "mt-px size-4 shrink-0 cursor-pointer appearance-none rounded-full border",
              "border-[color:var(--ds-control-border)] bg-[var(--ds-surface-2)]",
              "checked:border-[length:var(--ds-border-w-emphasis)] checked:border-[color:var(--ds-accent)]",
              "checked:bg-[var(--ds-surface-page)]",
              dsFocus,
              dsMotion.fast,
            )}
          />
          <span className="flex min-w-0 flex-col">
            <span className={cn(dsText.ui, "text-[color:var(--ds-fg)]")}>{option.label}</span>
            {option.description && (
              <span className={cn(dsText.meta, "text-[color:var(--ds-fg-muted)]")}>
                {option.description}
              </span>
            )}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export function Switch({
  checked,
  onCheckedChange,
  label,
  description,
  disabled,
  className,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn("flex items-start gap-[var(--ds-space-base)]", className)}>
      <button
        type="button"
        id={id}
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onCheckedChange(!checked)}
        className={cn(
          "relative inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full border",
          checked
            ? "border-transparent bg-[var(--ds-accent)]"
            : "border-[color:var(--ds-control-border)] bg-[var(--ds-surface-2)]",
          "disabled:cursor-not-allowed disabled:opacity-50",
          dsFocus,
          dsMotion.fast,
        )}
      >
        <span
          aria-hidden
          className={cn(
            "block size-3 rounded-full transition-transform duration-[var(--ds-dur-1)] ease-[var(--ds-ease-out)]",
            checked
              ? "translate-x-3.5 bg-[var(--ds-accent-fg)]"
              : "translate-x-0.5 bg-[var(--ds-fg-muted)]",
          )}
        />
      </button>
      <label htmlFor={id} className="flex min-w-0 cursor-pointer flex-col">
        <span className={cn(dsText.ui, "text-[color:var(--ds-fg)]")}>{label}</span>
        {description && (
          <span className={cn(dsText.meta, "text-[color:var(--ds-fg-muted)]")}>{description}</span>
        )}
      </label>
    </div>
  );
}

export const SearchInput = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement> & { onClear?: () => void; shortcut?: ReactNode }
>(function SearchInput({ className, onClear, shortcut, value, ...props }, ref) {
  return (
    <span
      className={cn(
        "flex min-w-0 items-center gap-[var(--ds-space-snug)] border bg-[var(--ds-surface-2)]",
        "h-[var(--ds-h-md)] border-[color:var(--ds-control-border)] px-[var(--ds-space-base)]",
        dsRadius.md,
        dsFocusWithin,
        className,
      )}
    >
      <Search aria-hidden className={cn(dsIcon.sm, "shrink-0 text-[color:var(--ds-fg-muted)]")} />
      <input
        ref={ref}
        type="search"
        value={value}
        {...props}
        className={cn(
          "min-w-0 flex-1 bg-transparent outline-none",
          dsText.ui,
          "text-[color:var(--ds-fg)] placeholder:text-[color:var(--ds-fg-faint)]",
          "[&::-webkit-search-cancel-button]:hidden",
        )}
      />
      {value && onClear ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={onClear}
          className={cn("shrink-0 cursor-pointer text-[color:var(--ds-fg-muted)] hover:text-[color:var(--ds-fg)]", dsFocus)}
        >
          <X aria-hidden className={dsIcon.sm} />
        </button>
      ) : (
        shortcut
      )}
    </span>
  );
});

export function ValueField({
  id,
  ariaLabel,
  value,
  onChange,
  dirty = false,
  title,
  className,
}: {
  id?: string;
  ariaLabel?: string;
  value: string;
  onChange: (next: string) => void;
  dirty?: boolean;
  title?: string;
  className?: string;
}) {
  const selectOnRelease = useRef(false);
  return (
    <span className={cn("relative flex min-w-0 items-center", className)}>
      <input
        id={id}
        aria-label={ariaLabel}
        title={title}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onMouseDown={(e) => {
          selectOnRelease.current = e.currentTarget !== document.activeElement;
        }}
        onFocus={(e) => e.currentTarget.select()}
        onMouseUp={(e) => {
          if (!selectOnRelease.current) return;
          selectOnRelease.current = false;
          e.preventDefault();
        }}
        className={cn(
          "w-full min-w-0 border pl-[var(--ds-space-snug)] pr-[calc(var(--ds-space-loose)+var(--ds-space-tight))]",
          "h-[var(--ds-h-sm)] rounded-[var(--ds-radius-md)]",
          dsText.body,
          dsText.nums,
          dsFocus,
          dsMotion.fast,
          "text-[color:var(--ds-fg)]",
          dirty
            ? "border-[color:var(--ds-status-waiting-border)] bg-[var(--ds-status-waiting-bg)]"
            : cn(
                "border-[color:var(--ds-control-border)] bg-[var(--ds-surface-2)]",
                "hover:border-[color:var(--ds-border-loud)] focus:border-[color:var(--ds-border-loud)]",
              ),
        )}
      />
      <Pencil
        aria-hidden
        className={cn(dsIcon.sm, "pointer-events-none absolute right-[var(--ds-space-tight)] text-[color:var(--ds-fg-muted)]")}
      />
    </span>
  );
}

export function LockedValue({
  value,
  reason,
  tone = "default",
  className,
}: {
  value: ReactNode;
  reason?: string;
  tone?: "default" | "warning";
  className?: string;
}) {
  return (
    <span title={reason} className={cn("flex min-w-0 items-start gap-[var(--ds-space-tight)]", className)}>
      <Lock aria-hidden className={cn(dsIcon.sm, "mt-[var(--ds-space-hair)] shrink-0 text-[color:var(--ds-fg-muted)]")} />
      <span
        className={cn(
          dsText.body,
          dsText.nums,
          "min-w-0 flex-1 break-words",
          tone === "warning" ? "text-[color:var(--ds-status-waiting-fg)]" : "text-[color:var(--ds-fg)]",
        )}
      >
        {value}
      </span>
    </span>
  );
}
