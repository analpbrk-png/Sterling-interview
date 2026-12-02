"use client";
/**
 * Sterling-styled dropdown that replaces the browser's own select list.
 * Same API as <select>: value / defaultValue / onChange(e.target.value) / name /
 * required / disabled, with <option> children. A visually hidden native <select>
 * stays underneath so forms (FormData, required checks) keep working unchanged.
 */
import { Children, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");

interface Opt { value: string; label: ReactNode; text: string; disabled: boolean }

function textOf(n: ReactNode): string {
  if (n == null || typeof n === "boolean") return "";
  if (typeof n === "string" || typeof n === "number") return String(n);
  if (Array.isArray(n)) return n.map(textOf).join("");
  if (isValidElement(n)) return textOf((n.props as { children?: ReactNode }).children);
  return "";
}

function optionsOf(children: ReactNode): Opt[] {
  const out: Opt[] = [];
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return;
    const el = c as ReactElement<{ value?: string | number; children?: ReactNode; disabled?: boolean }>;
    if (el.type === "option") {
      const label = el.props.children;
      out.push({ value: el.props.value != null ? String(el.props.value) : textOf(label), label, text: textOf(label), disabled: !!el.props.disabled });
    } else if (el.props.children) out.push(...optionsOf(el.props.children));
  });
  return out;
}

export function Select({ className, children, value, defaultValue, onChange, disabled, required, name, id, "aria-label": ariaLabel, ...rest }: ComponentProps<"select">) {
  const opts = optionsOf(children);
  const controlled = value !== undefined;
  const [inner, setInner] = useState<string>(defaultValue != null ? String(defaultValue) : opts.find((o) => !o.disabled)?.value ?? "");
  const current = controlled ? String(value ?? "") : inner;
  const selected = opts.find((o) => o.value === current) ?? null;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [up, setUp] = useState(false);
  const native = useRef<HTMLSelectElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const typed = useRef({ text: "", at: 0 });

  // Keep the hidden native select in step (forms read it).
  useLayoutEffect(() => { if (native.current && native.current.value !== current) native.current.value = current; }, [current]);

  const choose = useCallback((v: string) => {
    setOpen(false);
    btn.current?.focus();
    if (v === current) return;
    if (!controlled) setInner(v);
    const sel = native.current;
    if (sel) {
      // Fire a real change event so onChange and form listeners behave exactly as with <select>.
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(sel, v);
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }, [controlled, current]);

  useEffect(() => {
    if (!open) return;
    const r = btn.current!.getBoundingClientRect();
    setUp(window.innerHeight - r.bottom < 280 && r.top > window.innerHeight - r.bottom);
    const i = Math.max(0, opts.findIndex((o) => o.value === current));
    setActive(i);
    const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => { if (open) list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active, open]);

  const move = (dir: 1 | -1, from = active) => {
    for (let i = from + dir; i >= 0 && i < opts.length; i += dir) if (!opts[i].disabled) { setActive(i); return; }
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open && ["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); setOpen(true); return; }
    if (!open) return;
    if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
    else if (e.key === "Home") { e.preventDefault(); move(1, -1); }
    else if (e.key === "End") { e.preventDefault(); move(-1, opts.length); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); const o = opts[active]; if (o && !o.disabled) choose(o.value); }
    else if (e.key === "Escape" || e.key === "Tab") { if (e.key === "Escape") e.preventDefault(); setOpen(false); }
    else if (e.key.length === 1) {
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : "") + e.key.toLowerCase(), at: now };
      const i = opts.findIndex((o) => !o.disabled && o.text.toLowerCase().startsWith(typed.current.text));
      if (i >= 0) setActive(i);
    }
  };

  return (
    <div ref={root} data-select-root className={cx("relative min-w-0", className?.includes("w-auto") ? "inline-block" : "w-full")}>
      <button ref={btn} id={id} type="button" disabled={disabled} aria-label={ariaLabel} aria-haspopup="listbox" aria-expanded={open} aria-controls={listId}
        onClick={() => setOpen((o) => !o)} onKeyDown={onKey}
        className={cx(
          "relative flex w-full items-center gap-2 rounded-xl border border-line-strong bg-surface pl-3.5 pr-10 h-11 text-left text-[15px] text-ink transition-[border,box-shadow] hover:border-ink/25 focus:border-accent focus:outline-none focus:ring-4 focus:ring-[var(--ring)] disabled:opacity-60",
          open && "border-accent ring-4 ring-[var(--ring)]",
          className?.replace(/\bw-auto\b/, ""),
        )}>
        <span className={cx("truncate", !selected?.value && "text-muted")}>{selected ? selected.label : "Choose…"}</span>
        <ChevronDown aria-hidden className={cx("pointer-events-none absolute right-3 size-4 text-muted transition-transform", open && "rotate-180")} />
      </button>
      {/* After the button, so a wrapping <label> targets the button. */}
      <select ref={native} tabIndex={-1} aria-hidden name={name} required={required} disabled={disabled} value={current} onChange={(e) => { if (!controlled) setInner(e.target.value); onChange?.(e); }}
        className="pointer-events-none absolute inset-0 h-full w-full opacity-0" {...rest}>
        {opts.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.text}</option>)}
      </select>
      {open && (
        <ul ref={list} id={listId} role="listbox" aria-label={ariaLabel} aria-activedescendant={`${listId}-${active}`} tabIndex={-1}
          className={cx("absolute left-0 z-50 max-h-72 min-w-full overflow-auto rounded-xl border border-line bg-surface p-1.5 shadow-[var(--shadow-pop)] animate-fade",
            up ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]")}>
          {opts.map((o, i) => (
            <li key={`${o.value}-${i}`} id={`${listId}-${i}`} data-i={i} role="option" aria-selected={o.value === current} aria-disabled={o.disabled}
              onMouseEnter={() => !o.disabled && setActive(i)} onMouseDown={(e) => e.preventDefault()}
              // preventDefault: inside a <label>, a click would otherwise re-open the list via the button.
              onClick={(e) => { e.preventDefault(); if (!o.disabled) choose(o.value); }}
              className={cx("flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm whitespace-nowrap",
                o.disabled ? "cursor-default text-muted/60" : i === active ? "bg-accent-soft text-ink" : "text-ink-2",
                o.value === current && "font-semibold")}>
              <span className="flex-1 truncate">{o.label}</span>
              {o.value === current && <Check aria-hidden className="size-4 text-accent-fg" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
