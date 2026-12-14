"use client";

/** A labelled on/off control. The label is spoken; the visible text sits in the row beside it. */
export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="adm-switch" disabled={disabled} onClick={() => onChange(!checked)} />;
}
