"use client";
/**
 * Speech-to-text for recorded answers, in the cloud (Groq Whisper large-v3 turbo by
 * default) through the admin-only Supabase Edge Function `ai`. The browser decodes
 * the stored recording to 16 kHz mono, packs it as WAV (much smaller than the video)
 * and sends it; no model is downloaded to this device.
 *
 * (The file keeps its old name so existing imports keep working.)
 */
import { callAi } from "./engine";

export const STT_LABEL = "Cloud speech to text (Groq Whisper large-v3 turbo)";

/** Decodes any browser-playable audio file to 16 kHz mono PCM (Whisper's input). */
export async function decodeTo16kMono(data: ArrayBuffer): Promise<{ pcm: Float32Array; durationMs: number }> {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  try {
    const buf = await ctx.decodeAudioData(data.slice(0));
    const length = Math.max(1, Math.ceil(buf.duration * 16000));
    const off = new OfflineAudioContext(1, length, 16000);
    const src = off.createBufferSource();
    src.buffer = buf;
    src.connect(off.destination);
    src.start();
    const out = await off.startRendering();
    return { pcm: out.getChannelData(0), durationMs: Math.round(buf.duration * 1000) };
  } finally {
    void ctx.close().catch(() => {});
  }
}

export interface TranscriptResult { text: string; status: "completed" | "no_speech"; model: string }

/** 16-bit PCM WAV for 16 kHz mono samples. */
export function encodeWav(pcm: Float32Array, sampleRate = 16000): Blob {
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const str = (o: number, t: string) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + pcm.length * 2, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) { const x = Math.max(-1, Math.min(1, pcm[i])); v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
  return new Blob([buf], { type: "audio/wav" });
}

/** Pieces of at most 10 minutes (about 19 MB as WAV), under the 25 MB upload limit. */
export const MAX_PIECE_SECONDS = 600;

/**
 * Transcribes real recorded audio. Returns "no_speech" instead of text when the
 * recording has (almost) no detected speech, because Whisper can produce words
 * from silence. The text is the model's raw output: it is not rewritten or
 * corrected into better English. `hint` (course and university names) only helps spelling.
 */
export async function transcribe(pcm: Float32Array, speechMs: number | null, hint = ""): Promise<TranscriptResult> {
  if (speechMs != null && speechMs < 700) return { text: "", status: "no_speech", model: STT_LABEL };
  const per = MAX_PIECE_SECONDS * 16000;
  let raw = "";
  let model = STT_LABEL;
  for (let i = 0; i < pcm.length; i += per) {
    const form = new FormData();
    form.set("file", encodeWav(pcm.subarray(i, i + per)), "answer.wav");
    if (hint) form.set("prompt", hint);
    const r = await callAi<{ text: string; model: string }>(form);
    raw += " " + r.text;
    model = `${r.model} (cloud)`;
  }
  const text = cleanTranscript(raw);
  return text ? { text, status: "completed", model } : { text: "", status: "no_speech", model };
}

/** Removes Whisper's non-speech tags (e.g. "[BLANK_AUDIO]", "(music)") and spacing. Words are kept as heard. */
export function cleanTranscript(raw: string) {
  return raw.replace(/\[[^\]]*\]|\([^)]*(?:music|silence|blank|noise|inaudible)[^)]*\)/gi, " ").replace(/\s+/g, " ").trim();
}

export const wordCount = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0);
