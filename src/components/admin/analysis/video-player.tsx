"use client";
import { useEffect, useState } from "react";
import { Film } from "lucide-react";
import { Button, Spinner } from "@/components/ui";

/**
 * Plays a recorded video answer from the private bucket through a short-lived signed URL.
 * Loaded on demand so opening the analysis page does not download every video.
 */
export function VideoPlayer({ getUrl, label }: { getUrl: () => Promise<string>; label: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => () => { if (url?.startsWith("blob:")) URL.revokeObjectURL(url); }, [url]);

  const load = async () => {
    setState("loading");
    setError(null);
    try {
      setUrl(await getUrl());
      setState("ready");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the video.");
      setState("error");
    }
  };

  if (state !== "ready" || !url) {
    return (
      <div className="grid place-items-center gap-2 rounded-2xl border border-line bg-[#15130e] aspect-video max-h-80 text-white/80">
        <div className="grid justify-items-center gap-2 p-4 text-center">
          <Film className="size-7 text-[#e8c972]" />
          <Button size="sm" variant="secondary" disabled={state === "loading"} onClick={() => void load()}>
            {state === "loading" ? <><Spinner /> Loading video…</> : "Play video answer"}
          </Button>
          {error && <p className="text-xs text-[#ffb4a8]">{error}</p>}
        </div>
      </div>
    );
  }
  return (
    // Recorded answers are spoken; the transcript below is the text alternative.
    <video src={url} controls playsInline preload="metadata" aria-label={`Video of ${label}`} className="w-full max-h-[28rem] rounded-2xl bg-black" />
  );
}
