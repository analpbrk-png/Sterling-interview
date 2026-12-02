"use client";
/**
 * Consent-based recording of one answer at a time.
 *
 * - The ONLY place in the app that uses MediaRecorder (see tests/no-recording.test.ts).
 * - Audio consent: records a new MediaStream built from the microphone track(s) only.
 * - Video consent: also adds the camera track, so the answer is saved as a video
 *   with sound. Without video consent the camera is never passed to the recorder.
 * - Only the answer stage is recorded (the runner starts and stops it).
 * - Runs a simple voice activity detector (VAD) on the microphone signal while
 *   recording, so speaking time is measured from the audio, not from the countdown.
 */
import { createVad, type VadResult } from "./vad";

export interface AudioFormat {
  /** Value passed to MediaRecorder (may include codecs). */
  recorderMime: string | undefined;
  /** Container type stored and sent to the server, e.g. "audio/webm". */
  baseMime: string;
}

const CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
  "audio/ogg;codecs=opus",
  "audio/aac",
];
const VIDEO_CANDIDATES = [
  "video/webm;codecs=vp8,opus",
  "video/webm;codecs=vp9,opus",
  "video/webm",
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4",
];
const SERVER_TYPES = ["audio/webm", "audio/ogg", "audio/mp4", "audio/aac", "audio/mpeg", "audio/wav", "video/webm", "video/mp4"];
/** Largest file the server accepts is 50 MB; video bitrate is chosen to stay well under it. */
const MAX_FILE_BYTES = 45 * 1024 * 1024;
const AUDIO_BPS = 64_000;

/** Video bitrate for an answer window: as good as fits in the size limit, between 150 and 800 kbps. */
export function videoBitrateFor(answerSeconds: number) {
  const budget = (MAX_FILE_BYTES * 8) / Math.max(10, answerSeconds) - AUDIO_BPS;
  return Math.round(Math.max(150_000, Math.min(800_000, budget)));
}

export function recordingSupported() {
  return typeof window !== "undefined" && typeof window.MediaRecorder !== "undefined";
}

/** Picks a format this browser can record (Chrome/Android: webm/opus; Safari/iPhone: mp4/aac). */
export function pickAudioFormat(): AudioFormat | null {
  return pickFormat(CANDIDATES);
}

/** Video-with-audio format (Chrome/Android: webm vp8/opus; Safari/iPhone: mp4 h264/aac). */
export function pickVideoFormat(): AudioFormat | null {
  const f = pickFormat(VIDEO_CANDIDATES);
  return f?.recorderMime ? f : null;
}

function pickFormat(candidates: string[]): AudioFormat | null {
  if (!recordingSupported()) return null;
  const isSupported = (t: string) => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } };
  for (const t of candidates) if (isSupported(t)) return { recorderMime: t, baseMime: t.split(";")[0] };
  // Older browsers without isTypeSupported answers: let the browser choose, read it after start.
  return { recorderMime: undefined, baseMime: "" };
}

export function normaliseMime(m: string, withVideo = false) {
  const base = m.split(";")[0].trim().toLowerCase();
  if (base === "audio/x-m4a" || base === "audio/m4a") return withVideo ? "video/mp4" : "audio/mp4";
  if (withVideo) {
    if (base === "audio/webm") return "video/webm";
    if (base === "audio/mp4") return "video/mp4";
    return base;
  }
  if (base === "video/webm") return "audio/webm"; // some browsers label audio-only webm as video/webm
  if (base === "video/mp4") return "audio/mp4";
  return base;
}

export interface RecordedAnswer extends VadResult {
  position: number;
  blob: Blob;
  mime: string;
  hasVideo: boolean;
  recordedMs: number;
  partial: boolean;
  error: string | null;
}

export class AnswerRecorder {
  private rec: MediaRecorder | null = null;
  private chunks: BlobPart[] = [];
  private startedAt = 0;
  private stopVad: (() => VadResult) | null = null;
  private done: Promise<RecordedAnswer> | null = null;
  private failure: string | null = null;
  readonly position: number;
  readonly partial: boolean;

  constructor(position: number, partial: boolean) {
    this.position = position;
    this.partial = partial;
  }

  /**
   * Starts recording. Throws if recording cannot start.
   * `video` is passed only when the student consented to video recording; it adds the
   * live camera track and uses a video format. Otherwise the microphone alone is recorded.
   */
  start(stream: MediaStream, format: AudioFormat, video?: { format: AudioFormat; answerSeconds: number } | null) {
    const audioTracks = stream.getAudioTracks().filter((t) => t.readyState === "live");
    if (!audioTracks.length) throw new Error("No live microphone.");
    const audioOnly = new MediaStream(audioTracks);
    const cameraTracks = video ? stream.getVideoTracks().filter((t) => t.readyState === "live") : [];
    const withVideo = cameraTracks.length > 0;
    if (withVideo) format = video!.format;
    const source = withVideo ? new MediaStream([...audioTracks, ...cameraTracks]) : audioOnly;
    const rec = new MediaRecorder(source, {
      ...(format.recorderMime ? { mimeType: format.recorderMime } : {}),
      audioBitsPerSecond: AUDIO_BPS,
      ...(withVideo ? { videoBitsPerSecond: videoBitrateFor(video!.answerSeconds) } : {}),
    });
    this.rec = rec;
    this.chunks = [];
    let resolve!: (r: RecordedAnswer) => void;
    this.done = new Promise((r) => (resolve = r));
    rec.ondataavailable = (e) => { if (e.data && e.data.size) this.chunks.push(e.data); };
    rec.onerror = () => { this.failure = "The browser stopped the recording."; };
    rec.onstop = () => {
      const vad = this.stopVad?.() ?? { speechMs: 0, silenceMs: 0, speechIsEstimate: true, vad: { detector: "none" } };
      const recordedMs = Math.max(0, Date.now() - this.startedAt);
      const mime = normaliseMime(rec.mimeType || format.baseMime || (withVideo ? "video/webm" : "audio/webm"), withVideo);
      const blob = new Blob(this.chunks, { type: mime });
      const error = this.failure ?? (blob.size === 0 ? "No audio was captured." : !SERVER_TYPES.includes(mime) ? `Unsupported audio format (${mime}).` : null);
      // Speech can never exceed the recording itself.
      const speechMs = Math.min(vad.speechMs, recordedMs);
      resolve({ ...vad, speechMs, silenceMs: Math.max(0, recordedMs - speechMs), position: this.position, blob, mime, hasVideo: withVideo, recordedMs, partial: this.partial, error });
    };
    // A timeslice keeps data flowing so an interrupted recording still yields what was captured.
    rec.start(1000);
    this.startedAt = Date.now();
    this.stopVad = createVad(audioOnly);
    // If the microphone disappears (unplugged, OS interruption), finish with what we have.
    audioTracks.forEach((t) => t.addEventListener("ended", () => { this.failure ??= "The microphone stopped during the answer."; this.stop(); }, { once: true }));
  }

  get active() {
    return this.rec?.state === "recording";
  }

  /** Stops (idempotent) and resolves with the finished answer. */
  stop(): Promise<RecordedAnswer> {
    if (this.rec && this.rec.state !== "inactive") {
      try { this.rec.requestData(); } catch { /* optional */ }
      this.rec.stop();
    }
    return this.done ?? Promise.reject(new Error("Recording never started."));
  }
}
