"use client";
/**
 * Sterling-styled replacements for the browser's own popups:
 *  - confirmDialog()  instead of window.confirm()
 *  - copyDialog()     instead of window.prompt("Copy this link:", …)
 *  - form validation messages ("Please fill out this field") shown in the site's style
 * <DialogHost /> is mounted once in the root layout.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Copy, HelpCircle } from "lucide-react";
import { cx } from "./index";

type Req =
  | { kind: "confirm"; title: string; message: string; confirmLabel: string; danger: boolean; resolve: (ok: boolean) => void }
  | { kind: "copy"; title: string; message: string; value: string; resolve: () => void };

let open: ((r: Req) => void) | null = null;
const pending: Req[] = [];
const send = (r: Req) => (open ? open(r) : pending.push(r));

const DANGER = /\b(delete|remove|revoke|permanently|cannot be undone|end this interview)\b/i;

/** Asks the user to confirm. Resolves true on confirm, false on cancel / Esc / backdrop. */
export function confirmDialog(message: string, opts: { title?: string; confirmLabel?: string; danger?: boolean } = {}): Promise<boolean> {
  const danger = opts.danger ?? DANGER.test(message);
  return new Promise((resolve) => send({
    kind: "confirm",
    title: opts.title ?? (danger ? "Are you sure?" : "Please confirm"),
    message,
    confirmLabel: opts.confirmLabel ?? (danger ? (/revoke/i.test(message) ? "Revoke" : /end this interview/i.test(message) ? "End interview" : /leave/i.test(message) ? "Leave" : "Delete") : "Continue"),
    danger,
    resolve,
  }));
}

/** Shows text the user can copy (used when the clipboard is blocked). */
export function copyDialog(value: string, message = "Copy this link:"): Promise<void> {
  return new Promise((resolve) => send({ kind: "copy", title: "Copy", message, value, resolve }));
}

export function DialogHost() {
  const [req, setReq] = useState<Req | null>(null);
  const queue = useRef<Req[]>([]);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const lastFocus = useRef<Element | null>(null);

  useEffect(() => {
    open = (r) => setReq((cur) => { if (cur) { queue.current.push(r); return cur; } return r; });
    pending.splice(0).forEach((r) => open!(r));
    return () => { open = null; };
  }, []);

  const close = useCallback((ok: boolean) => {
    setReq((cur) => {
      if (cur?.kind === "confirm") cur.resolve(ok);
      if (cur?.kind === "copy") cur.resolve();
      return queue.current.shift() ?? null;
    });
  }, []);

  useEffect(() => {
    if (!req) { (lastFocus.current as HTMLElement | null)?.focus?.(); return; }
    lastFocus.current ??= document.activeElement;
    const t = window.setTimeout(() => confirmRef.current?.focus(), 10);
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); close(false); } };
    window.addEventListener("keydown", key);
    return () => { window.clearTimeout(t); window.removeEventListener("keydown", key); };
  }, [req, close]);

  return (
    <>
      <ValidationBubble />
      {req && (
        <div className="fixed inset-0 z-[100] grid place-items-center p-4" role="presentation">
          <div className="absolute inset-0 bg-[#0d0c09]/60 backdrop-blur-[2px] animate-fade" onClick={() => close(false)} />
          <div role="alertdialog" aria-modal="true" aria-labelledby="dlg-title" aria-describedby="dlg-msg"
            className="relative w-full max-w-md overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-pop)] animate-rise">
            <div className="brand-rule" />
            <div className="p-6 grid gap-4">
              <div className="flex items-start gap-3">
                <span className={cx("grid h-10 w-10 shrink-0 place-items-center rounded-xl", req.kind === "confirm" && req.danger ? "bg-danger-soft text-danger" : "bg-accent-soft text-accent-fg")}>
                  {req.kind === "copy" ? <Copy className="size-5" /> : req.danger ? <AlertTriangle className="size-5" /> : <HelpCircle className="size-5" />}
                </span>
                <div className="min-w-0">
                  <h2 id="dlg-title" className="font-display text-lg font-semibold text-ink">{req.title}</h2>
                  <p id="dlg-msg" className="mt-1 text-[15px] text-ink-2 leading-relaxed">{req.message}</p>
                </div>
              </div>
              {req.kind === "copy" && (
                <input readOnly value={req.value} onFocus={(e) => e.currentTarget.select()} aria-label="Text to copy"
                  className="w-full rounded-xl border border-line-strong bg-surface-2 px-3.5 h-11 text-sm text-ink focus:outline-none focus:ring-4 focus:ring-[var(--ring)]" />
              )}
              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                {req.kind === "confirm" && (
                  <button type="button" onClick={() => close(false)} className="h-11 rounded-xl px-4 text-sm font-medium text-ink-2 hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--ring)]">Cancel</button>
                )}
                <button ref={confirmRef} type="button" onClick={() => close(true)}
                  className={cx("h-11 rounded-xl px-5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--ring)]",
                    req.kind === "confirm" && req.danger ? "bg-danger text-white hover:opacity-90" : "bg-gold-gradient text-[#17150f] hover:brightness-105")}>
                  {req.kind === "confirm" ? req.confirmLabel : "Done"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Replaces the browser's form validation tooltip ("Please fill out this field")
 * with a message in the site's style, placed under the field.
 */
function ValidationBubble() {
  const [tip, setTip] = useState<{ text: string; top: number; left: number; width: number } | null>(null);
  useEffect(() => {
    let timer = 0;
    let shown = false;
    const onInvalid = (e: Event) => {
      const el = e.target as HTMLInputElement;
      e.preventDefault(); // no browser tooltip
      if (shown) return; // only the first invalid field of a submit
      shown = true;
      window.setTimeout(() => { shown = false; }, 0);
      // Custom dropdowns keep a hidden native select for the form; point at the visible button.
      const anchor = (el.closest("[data-select-root]") as HTMLElement | null) ?? el;
      anchor.scrollIntoView({ block: "center", behavior: "smooth" });
      (anchor.querySelector("button") ?? el).focus({ preventScroll: true });
      const place = () => {
        const r = anchor.getBoundingClientRect();
        setTip({ text: el.validationMessage || "Please check this field.", top: r.bottom + window.scrollY + 6, left: r.left + window.scrollX, width: r.width });
      };
      window.setTimeout(place, 250);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setTip(null), 4000);
      el.addEventListener("input", () => setTip(null), { once: true });
      el.addEventListener("change", () => setTip(null), { once: true });
    };
    document.addEventListener("invalid", onInvalid, true);
    return () => { document.removeEventListener("invalid", onInvalid, true); window.clearTimeout(timer); };
  }, []);
  if (!tip) return null;
  return (
    <div role="alert" className="absolute z-[90] animate-fade" style={{ top: tip.top, left: tip.left, maxWidth: Math.max(220, tip.width) }}>
      <div className="inline-flex items-start gap-2 rounded-xl border border-danger/30 bg-surface px-3 py-2 text-sm text-danger shadow-[var(--shadow-pop)]">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />{tip.text}
      </div>
    </div>
  );
}
