"use client";
/**
 * Cloud AI (Groq free tier by default) reached through the admin-only Supabase
 * Edge Function `ai`. Nothing is downloaded to the browser and the API key never
 * leaves Supabase. The prompts, JSON schemas and every quality check stay in this
 * app (tasks.ts, analyse.ts, checks.ts, rubric.ts, suggestions.ts); only the model
 * call itself happens in the cloud.
 *
 * (The file keeps its old name so existing imports keep working.)
 */
import { useSyncExternalStore } from "react";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";

export const MODEL_LABEL = "Cloud AI (Groq, openai/gpt-oss-120b)";

export type AiState = "idle" | "checking" | "unsupported" | "loading" | "ready" | "error";
export interface AiStatus {
  state: AiState;
  progress: number;
  text: string;
  model: string | null;
  cached: boolean;
}

export interface Support {
  ok: boolean;
  reason: string | null;
  model: string | null;
  details: string;
}

let status: AiStatus = { state: "idle", progress: 0, text: "Not checked", model: null, cached: true };
const listeners = new Set<() => void>();
const set = (s: Partial<AiStatus>) => { status = { ...status, ...s }; listeners.forEach((l) => l()); };
export const getStatus = () => status;

export function useLocalAi(): AiStatus {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, getStatus, getStatus);
}

export class AiError extends Error {
  constructor(message: string, public code: string, public retryAfter = 0) { super(message); }
}

/** Calls the `ai` function. Waits and retries when the free tier's per-minute limit is hit. */
export async function callAi<T>(body: Record<string, unknown> | FormData): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await createClient().functions.invoke("ai", { body });
    } catch {
      throw new AiError("Could not reach the server. Check your connection and try again.", "network");
    }
    if (!res.error) return res.data as T;
    if (!(res.error instanceof FunctionsHttpError)) throw new AiError("Could not reach the server. Check your connection and try again.", "network");
    const payload = await res.error.context.json().catch(() => ({}));
    const err = new AiError(payload.error ?? "The AI request failed.", payload.code ?? String(res.error.context.status), Number(payload.retryAfter ?? 0));
    if (err.code === "rate_limited" && attempt < 6) {
      const wait = Math.min(60, Math.max(3, err.retryAfter || 10));
      set({ state: "loading", text: `Free-tier limit reached: waiting ${wait} s, then continuing…` });
      await new Promise((r) => setTimeout(r, wait * 1000));
      set({ state: "ready", text: "Cloud AI ready" });
      continue;
    }
    throw err;
  }
}

let support: Promise<Support> | null = null;

/** Asks the server whether cloud AI is configured. Nothing is downloaded. */
export function checkSupport(): Promise<Support> {
  support ??= (async () => {
    set({ state: "checking", text: "Checking cloud AI…" });
    try {
      const s = await callAi<{ configured: boolean; chatModel: string; sttModel: string; provider: string }>({ action: "status" });
      if (!s.configured) {
        set({ state: "unsupported", text: "Cloud AI is not set up" });
        return { ok: false, reason: "Cloud AI is not set up yet: add the GROQ_API_KEY secret in Supabase.", model: null, details: s.provider };
      }
      set({ state: "ready", text: "Cloud AI ready", model: s.chatModel });
      return { ok: true, reason: null, model: s.chatModel, details: `${s.provider}: ${s.chatModel} (feedback), ${s.sttModel} (speech to text)` };
    } catch (e) {
      support = null; // try again next time
      set({ state: "error", text: e instanceof Error ? e.message : "Could not check cloud AI." });
      return { ok: false, reason: e instanceof Error ? e.message : "Could not check cloud AI.", model: null, details: "" };
    }
  })();
  return support;
}

/** Kept for callers that "load" the AI first: there is nothing to load, only a status check. */
export async function loadEngine(): Promise<void> {
  const s = await checkSupport();
  if (!s.ok) throw new Error(s.reason ?? "Cloud AI is unavailable.");
}

/** Runs one chat completion constrained to a JSON schema (in the cloud) and returns the parsed JSON. */
export async function chatJson<T>(system: string, user: string, schema: object, opts: { temperature?: number; maxTokens?: number } = {}): Promise<T> {
  const r = await callAi<{ data: T }>({ action: "chat", system, user, schema, temperature: opts.temperature ?? 0.7, maxTokens: opts.maxTokens ?? 900 });
  return r.data;
}

// ---------------------------------------------------------------------------
// "Tested": set after a real test generation passed (kept per browser).
// ---------------------------------------------------------------------------
const VERIFIED_KEY = "cloudAiVerified";
export interface Verified { model: string; at: string; sample: string[] }

export function getVerified(): Verified | null {
  try { return JSON.parse(localStorage.getItem(VERIFIED_KEY) ?? "null"); } catch { return null; }
}
export function setVerified(v: Verified | null) {
  try { if (v) localStorage.setItem(VERIFIED_KEY, JSON.stringify(v)); else localStorage.removeItem(VERIFIED_KEY); } catch { /* optional */ }
}
