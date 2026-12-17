import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function SectionHead({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <header className="ds-page-heading">
      <h2 className="ds-page-heading-title">{title}</h2>
      {subtitle && <p className="ds-page-heading-description">{subtitle}</p>}
    </header>
  );
}

export function Card({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <section className="ds-body-section">
      <h3 className="ds-body-section-heading">{title}</h3>
      {subtitle && <p className="ds-body-section-description">{subtitle}</p>}
      <div className="ds-form-group">{children}</div>
    </section>
  );
}

interface FieldProps {
  id: string;
  label: string;
  hint?: string;
  changed?: boolean;
}

function FieldCopy({ id, label, hint, changed }: FieldProps) {
  return (
    <div className="ds-field-copy">
      <label htmlFor={id} className="ds-field-label">
        {label}
        {changed && (
          <span className="ml-1.5 inline-block size-1.5 rounded-full bg-warning align-middle">
            <span className="sr-only"> (unsaved)</span>
          </span>
        )}
      </label>
      {hint && <p id={`${id}-hint`} className="ds-field-description">{hint}</p>}
    </div>
  );
}

interface InputFieldProps extends FieldProps {
  value: string | number;
  onChange: (value: string) => void;
  placeholder?: string;
  mono?: boolean;
  min?: number;
  step?: number;
}

export function InputField({ value, onChange, placeholder, mono, min, step, ...copy }: InputFieldProps) {
  return (
    <div className="ds-body-row">
      <FieldCopy {...copy} />
      <input
        id={copy.id}
        aria-describedby={copy.hint ? `${copy.id}-hint` : undefined}
        type={typeof value === "number" ? "number" : "text"}
        value={value}
        min={min}
        step={step}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={cn("settings-input", mono && "font-mono")}
      />
    </div>
  );
}

interface ToggleFieldProps extends FieldProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export function ToggleField({ checked, onChange, ...copy }: ToggleFieldProps) {
  return (
    <div className="ds-switch-row">
      <FieldCopy {...copy} />
      <button
        id={copy.id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={copy.hint ? `${copy.id}-hint` : undefined}
        onClick={() => onChange(!checked)}
        className="ds-switch-control"
      >
        <span aria-hidden className="ds-switch-thumb" />
      </button>
    </div>
  );
}
