/**
 * Answer suggestions for practice feedback: grammar corrections and a model answer.
 *
 * Both come from the free local model and are checked here before they are shown:
 *  - a grammar correction must quote words that are really in the transcript, and the
 *    correction must keep the same meaning (mostly the same words), not new content;
 *  - the model answer may not introduce names or numbers that are not in the question,
 *    the transcript or the verified facts. Such details are replaced by a "[your detail]"
 *    placeholder; an answer that needs too many replacements is withheld.
 */
import { introducesUnknownNames } from "@/lib/local-ai/checks";
import { OFF_LIMITS } from "./rubric";

export interface GrammarCorrection {
  original: string;
  corrected: string;
  why: string;
}

export interface RawSuggestions {
  grammar?: unknown;
  improved_answer?: unknown;
}

export interface Suggestions {
  grammar: GrammarCorrection[];
  improvedAnswer: string | null;
  /** Details the model added that were replaced by placeholders. */
  replaced: string[];
}

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
const words = (s: string) => norm(s).split(" ").filter(Boolean);
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Keeps only corrections of phrases that the student actually said. */
export function cleanGrammar(raw: unknown, transcript: string, max = 6): GrammarCorrection[] {
  if (!Array.isArray(raw)) return [];
  const t = ` ${norm(transcript)} `;
  const seen = new Set<string>();
  const out: GrammarCorrection[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const original = clean(r.original, 240);
    const corrected = clean(r.corrected, 320);
    const why = clean(r.why, 200);
    const o = norm(original), c = norm(corrected);
    if (o.length < 3 || c.length < 3 || o === c) continue;
    if (!t.includes(` ${o} `)) continue; // must be quoted from the transcript
    const ow = words(original);
    const cw = new Set(words(corrected));
    // Same meaning, corrected wording: most of the student's words are kept.
    if (ow.filter((w) => cw.has(w)).length / ow.length < 0.5) continue;
    if (OFF_LIMITS.test(`${corrected} ${why}`)) continue;
    if (seen.has(o)) continue;
    seen.add(o);
    out.push({ original, corrected, why });
    if (out.length >= max) break;
  }
  return out;
}

/** Numbers (grades, years, amounts) in the answer must appear in the allowed text. */
function unknownNumber(text: string, allowedText: string): string | null {
  const allowed = new Set(allowedText.match(/\d+(?:[.,]\d+)?/g) ?? []);
  for (const n of text.match(/\d+(?:[.,]\d+)?/g) ?? []) if (!allowed.has(n)) return n;
  return null;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Replaces invented names/numbers with placeholders. Returns null if the answer is unusable. */
export function groundAnswer(raw: unknown, allowedText: string): { text: string; replaced: string[] } | null {
  // Placeholders the model wrote itself are fine; lower-case them so they are not read as names.
  let text = clean(raw, 3000).replace(/\[[^\]]{1,60}\]/g, (m) => m.toLowerCase());
  if (text.length < 40 || OFF_LIMITS.test(text)) return null;
  const replaced: string[] = [];
  for (let i = 0; i < 8; i++) {
    const name = introducesUnknownNames(text, allowedText);
    const num = name ? null : unknownNumber(text, allowedText);
    const hit = name ?? num;
    if (!hit) return { text, replaced };
    replaced.push(hit);
    text = text.replace(new RegExp(name ? `\\b${escape(hit)}\\b` : `(?<![\\d.,])${escape(hit)}(?![\\d])`, "g"), "[your detail]");
  }
  return null; // too much invented detail to trust
}

export function cleanSuggestions(raw: RawSuggestions | null, ctx: { transcript: string; allowedText: string }): Suggestions {
  const grammar = cleanGrammar(raw?.grammar, ctx.transcript);
  const g = groundAnswer(raw?.improved_answer, ctx.allowedText);
  return { grammar, improvedAnswer: g?.text ?? null, replaced: g?.replaced ?? [] };
}
