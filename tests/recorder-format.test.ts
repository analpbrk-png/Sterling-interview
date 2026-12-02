import { describe, expect, it } from "vitest";
import { normaliseMime, videoBitrateFor } from "../src/lib/interview/answer-recorder";

describe("recording formats", () => {
  it("audio-only recordings are stored as audio types", () => {
    expect(normaliseMime("video/webm;codecs=opus")).toBe("audio/webm");
    expect(normaliseMime("audio/x-m4a")).toBe("audio/mp4");
  });

  it("video recordings keep a video type", () => {
    expect(normaliseMime("video/webm;codecs=vp8,opus", true)).toBe("video/webm");
    expect(normaliseMime("audio/webm", true)).toBe("video/webm");
    expect(normaliseMime("video/mp4;codecs=avc1.42E01E,mp4a.40.2", true)).toBe("video/mp4");
  });

  it("video bitrate keeps the longest answer under the 50 MB upload limit", () => {
    for (const seconds of [10, 60, 120, 300, 600, 900]) {
      const bytes = ((videoBitrateFor(seconds) + 64_000) * seconds) / 8;
      expect(bytes).toBeLessThan(50 * 1024 * 1024);
    }
    expect(videoBitrateFor(60)).toBe(800_000);
    expect(videoBitrateFor(900)).toBeGreaterThanOrEqual(150_000);
  });
});
