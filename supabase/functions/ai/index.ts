/**
 * Cloud AI for admins: speech-to-text and JSON chat through an OpenAI-compatible
 * API (Groq free tier by default). The API key stays here, in a Supabase secret;
 * browsers never see it and download no models.
 *
 * Admins only: every call is checked against the caller's Supabase login.
 *
 * Secrets / settings (Supabase → Edge Functions → Secrets):
 *   GROQ_API_KEY     required
 *   AI_BASE_URL      optional, default https://api.groq.com/openai/v1
 *   AI_CHAT_MODEL    optional, default openai/gpt-oss-120b
 *   AI_STT_MODEL     optional, default whisper-large-v3-turbo
 */
import { adminClient, corsHeaders, json, requireCaller } from "../_shared/http.ts";

const BASE = (Deno.env.get("AI_BASE_URL") ?? "https://api.groq.com/openai/v1").replace(/\/$/, "");
const KEY = Deno.env.get("GROQ_API_KEY") ?? Deno.env.get("AI_API_KEY") ?? "";
const CHAT_MODEL = Deno.env.get("AI_CHAT_MODEL") ?? "openai/gpt-oss-120b";
const STT_MODEL = Deno.env.get("AI_STT_MODEL") ?? "whisper-large-v3-turbo";
const MAX_AUDIO_BYTES = 24 * 1024 * 1024; // provider limit is 25 MB per request
const MAX_TEXT = 60_000;

/** Passes the provider's rate-limit answer back so the browser can wait and retry. */
async function providerError(req: Request, res: Response, what: string) {
  const retry = Number(res.headers.get("retry-after") ?? "0");
  const detail = (await res.text().catch(() => "")).slice(0, 300);
  console.error(`[ai] ${what} failed`, res.status, detail);
  if (res.status === 429) return json(req, { error: "The AI service is busy (free-tier limit). Retrying shortly.", code: "rate_limited", retryAfter: retry || 10 }, 429);
  if (res.status === 401 || res.status === 403) return json(req, { error: "The AI service rejected the API key. Check GROQ_API_KEY in Supabase secrets.", code: "bad_key" }, 502);
  if (res.status === 413) return json(req, { error: "This recording is too large for the AI service.", code: "too_large" }, 413);
  return json(req, { error: `The AI service could not ${what} (${res.status}).`, code: "provider" }, 502);
}

async function transcribe(req: Request, form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return json(req, { error: "No audio." }, 400);
  if (file.size > MAX_AUDIO_BYTES) return json(req, { error: "Audio piece too large.", code: "too_large" }, 413);
  const out = new FormData();
  out.set("file", file, file.name || "answer.wav");
  out.set("model", STT_MODEL);
  out.set("response_format", "json");
  out.set("language", "en");
  out.set("temperature", "0");
  const prompt = String(form.get("prompt") ?? "").slice(0, 800);
  if (prompt) out.set("prompt", prompt); // spelling hints: course and university names
  const res = await fetch(`${BASE}/audio/transcriptions`, { method: "POST", headers: { Authorization: `Bearer ${KEY}` }, body: out });
  if (!res.ok) return providerError(req, res, "transcribe the audio");
  const data = await res.json();
  return json(req, { text: String(data.text ?? ""), model: STT_MODEL });
}

async function chat(req: Request, body: Record<string, unknown>) {
  const system = String(body.system ?? "").slice(0, MAX_TEXT);
  const user = String(body.user ?? "").slice(0, MAX_TEXT);
  if (!system || !user) return json(req, { error: "Bad request" }, 400);
  const temperature = typeof body.temperature === "number" ? Math.max(0, Math.min(1, body.temperature)) : 0.3;
  const maxTokens = typeof body.maxTokens === "number" ? Math.max(100, Math.min(4000, body.maxTokens)) : 1200;
  const schema = body.schema && typeof body.schema === "object" ? body.schema : null;
  const payload: Record<string, unknown> = {
    model: CHAT_MODEL,
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
    temperature,
    // Reasoning models spend tokens thinking before the answer: keep that short.
    max_completion_tokens: maxTokens + 1500,
    response_format: schema ? { type: "json_schema", json_schema: { name: "result", schema, strict: false } } : { type: "json_object" },
  };
  if (CHAT_MODEL.startsWith("openai/gpt-oss")) payload.reasoning_effort = "low";
  const res = await fetch(`${BASE}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) return providerError(req, res, "generate a reply");
  const data = await res.json();
  const text = String(data.choices?.[0]?.message?.content ?? "");
  try {
    return json(req, { data: JSON.parse(text), model: CHAT_MODEL });
  } catch {
    return json(req, { error: "The AI service returned malformed output. Try again.", code: "malformed" }, 502);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);
  try {
    const caller = await requireCaller(req, adminClient());
    if (!caller || caller.role !== "admin") return json(req, { error: "Admins only." }, 403);
    if ((req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
      if (!KEY) return json(req, { error: "Cloud AI is not set up: add GROQ_API_KEY in Supabase secrets.", code: "not_configured" }, 503);
      return await transcribe(req, await req.formData());
    }
    const body = await req.json().catch(() => ({}));
    if (body.action === "status") return json(req, { configured: !!KEY, chatModel: CHAT_MODEL, sttModel: STT_MODEL, provider: new URL(BASE).hostname });
    if (!KEY) return json(req, { error: "Cloud AI is not set up: add GROQ_API_KEY in Supabase secrets.", code: "not_configured" }, 503);
    if (body.action === "chat") return await chat(req, body);
    return json(req, { error: "Unknown action" }, 400);
  } catch (err) {
    console.error("[ai]", err instanceof Error ? err.message : err);
    return json(req, { error: "Something went wrong. Please try again." }, 500);
  }
});
