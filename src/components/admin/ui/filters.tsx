"use client";

import { useEffect, useId, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";

function useUrlParam(param: string) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const set = (value: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(param, value); else next.delete(param);
    next.delete("page");
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  return [params.get(param) ?? "", set] as const;
}

/**
 * A search box whose value lives in the URL, applied 300 ms after typing stops, or at once when focus leaves it: a
 * search still waiting would otherwise replace the page a result was just clicked to open.
 */
export function UrlSearch({ param = "q", label, placeholder }: { param?: string; label: string; placeholder?: string }) {
  const [current, setParam] = useUrlParam(param);
  const [value, setValue] = useState(current);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();
  const cancel = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  useEffect(() => cancel, []);
  const apply = (next: string) => { cancel(); setParam(next.trim() || null); };
  return <div className="adm-search">
    <label htmlFor={id} className="adm-sr">{label}</label>
    <Search aria-hidden="true" />
    <input id={id} type="search" className="adm-input" value={value} placeholder={placeholder ?? label} maxLength={120}
      onChange={(event) => {
        const next = event.target.value;
        setValue(next);
        cancel();
        timer.current = setTimeout(() => apply(next), 300);
      }}
      onBlur={() => { if (timer.current) apply(value); }} />
  </div>;
}

export function UrlSelect({ param, label, options, allLabel = "All" }: { param: string; label: string; options: ReadonlyArray<{ value: string; label: string }>; allLabel?: string }) {
  const [current, setParam] = useUrlParam(param);
  const id = useId();
  return <span className="adm-row" style={{ gap: 6 }}>
    <label htmlFor={id} className="adm-sr">{label}</label>
    <select id={id} className="adm-select" value={current} onChange={(event) => setParam(event.target.value || null)}>
      <option value="">{label}: {allLabel}</option>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </span>;
}
