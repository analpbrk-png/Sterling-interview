"use client";
import { InterviewRunner } from "@/components/interview/interview-runner";
import type { AudioUploadApi } from "@/lib/interview/audio-uploads";
import { useMemo } from "react";
import { brand } from "@/config/brand";

/**
 * DEVELOPMENT ONLY: exercises the interview UI and timers without a database.
 * Renders nothing in production builds. Saves nothing.
 */
import { useParam } from "@/lib/use-load";

export default function DevPreview() {
  const sp = { prep: useParam("prep") ?? undefined, answer: useParam("answer") ?? undefined, mode: useParam("mode") ?? undefined, rec: useParam("rec") ?? undefined };
  const ready = useParam("x") !== undefined;
  const uploads = useMemo(() => (sp.rec === "audio" || sp.rec === "video" ? memoryUploads() : null), [sp.rec]);
  if (process.env.NODE_ENV === "production") return <p className="p-6 text-sm text-muted">Not available.</p>;
  if (!ready) return null;
  const prep = Number(sp.prep ?? 5);
  const answer = Number(sp.answer ?? 10);
  const mode = sp.mode === "manual" ? "manual" : "automatic";
  const texts = [
    "What inspired you to study in the UK? Please give at least three reasons.",
    "How will your previous business education help you succeed in the MSc Business Analytics programme?",
    "How have you budgeted for your living expenses, including accommodation, transportation, food, and other day-to-day costs?",
  ];
  return (
    <InterviewRunner
      brandName={`${brand.name} (dev preview)`}
      session={{
        id: "preview",
        universityName: "Preview University",
        courseName: "MSc Business Analytics",
        generationNotice: "Development preview: questions are fixed samples and nothing is saved.",
        config: {
          templateName: "Preview",
          introSteps: ["welcome", "media", "passport", "name_id", "pronunciation", "declaration"],
          pronunciationWords: ["Hocus-pocus", "Jibber-jabber", "Babbling"],
          declarationText: "I confirm that I understand the seriousness of this interview process.",
          allowEarlySubmit: true,
          ttsDefault: false,
          ttsRate: 0.95,
          includesSensitive: false,
        },
      }}
      questions={texts.map((text, i) => ({ position: i, text, prepSeconds: prep, answerSeconds: answer, submissionMode: i === 1 ? "manual" : mode, state: "pending", presentedAt: null, answerStartedAt: null }))}
      // ?rec=audio or ?rec=video records into memory only (nothing leaves the browser); see window.__previewRecordings.
      audio={uploads}
      video={sp.rec === "video"}
      onExit={() => window.location.reload()}
      identity={{ fullName: "Sample Student", studentId: "S0000000" }}
    />
  );
}

/** Development only: keeps "uploaded" answers in memory so recording can be checked without a database. */
function memoryUploads(): AudioUploadApi {
  const store = ((window as unknown as { __previewRecordings?: Array<{ position: number; type: string; size: number; url: string }> }).__previewRecordings ??= []);
  return {
    begin: async (meta) => ({ recordingId: `rec-${meta.position}`, path: `preview/${meta.position}`, uploadToken: "preview", bucket: "preview" }),
    put: async (_bucket, path, _token, blob, contentType) => {
      store.push({ position: Number(path.split("/")[1]), type: contentType, size: blob.size, url: URL.createObjectURL(blob) });
    },
    finish: async () => undefined,
  };
}
