"use client";

import { useId, type ReactNode } from "react";

type Base = { label: string; help?: ReactNode; error?: string | null };

function Field({ id, label, help, error, children }: Base & { id: string; children: ReactNode }) {
  return <div className="adm-field">
    <label htmlFor={id}>{label}</label>
    {children}
    {error ? <span className="adm-error-text" id={`${id}-note`}>{error}</span> : help ? <span className="adm-help" id={`${id}-note`}>{help}</span> : null}
  </div>;
}

/** A labelled single-line input. The note under it is read with it. */
export function TextField({ value, onChange, type = "text", mono, ...rest }: Base & {
  value: string; onChange: (value: string) => void; type?: "text" | "email" | "search" | "datetime-local"; mono?: boolean; maxLength?: number; placeholder?: string; disabled?: boolean; min?: string; autoComplete?: string;
}) {
  const id = useId();
  const { label, help, error, ...input } = rest;
  return <Field id={id} label={label} help={help} error={error}>
    <input {...input} id={id} type={type} className={`adm-input${mono ? " adm-mono" : ""}`} value={value} onChange={(event) => onChange(event.target.value)} aria-invalid={Boolean(error)} aria-describedby={help || error ? `${id}-note` : undefined} />
  </Field>;
}

export function TextArea({ value, onChange, rows = 3, ...rest }: Base & { value: string; onChange: (value: string) => void; maxLength?: number; placeholder?: string; rows?: number; disabled?: boolean }) {
  const id = useId();
  const { label, help, error, ...input } = rest;
  return <Field id={id} label={label} help={help} error={error}>
    <textarea {...input} id={id} rows={rows} className="adm-textarea" value={value} onChange={(event) => onChange(event.target.value)} aria-invalid={Boolean(error)} aria-describedby={help || error ? `${id}-note` : undefined} />
  </Field>;
}

export function SelectField({ value, onChange, options, disabled, ...rest }: Base & { value: string; onChange: (value: string) => void; options: ReadonlyArray<{ value: string; label: string }>; disabled?: boolean }) {
  const id = useId();
  return <Field id={id} {...rest}>
    <select id={id} className="adm-select" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} aria-describedby={rest.help || rest.error ? `${id}-note` : undefined}>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </Field>;
}

export function CheckField({ label, checked, onChange, help, disabled }: { label: ReactNode; checked: boolean; onChange: (checked: boolean) => void; help?: ReactNode; disabled?: boolean }) {
  return <label className="adm-check">
    <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
    <span>{label}{help && <small>{help}</small>}</span>
  </label>;
}

/** One choice of a few, shown side by side. */
export function Segmented<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (value: T) => void; options: ReadonlyArray<{ value: T; label: ReactNode }> }) {
  return <div className="adm-segmented" role="group" aria-label={label}>
    {options.map((option) => <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>;
}
