import { describe, expect, it } from "vitest";
import { encodeWav, MAX_PIECE_SECONDS } from "../src/lib/local-ai/whisper";

describe("WAV packing for cloud speech to text", () => {
  it("writes a valid 16 kHz mono 16-bit header and samples", async () => {
    const pcm = Float32Array.from([0, 0.5, -0.5, 1, -1, 2]);
    const b = new Uint8Array(await encodeWav(pcm).arrayBuffer());
    const v = new DataView(b.buffer);
    const ascii = (o: number) => String.fromCharCode(...b.slice(o, o + 4));
    expect([ascii(0), ascii(8), ascii(12), ascii(36)]).toEqual(["RIFF", "WAVE", "fmt ", "data"]);
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getUint32(24, true)).toBe(16000);
    expect(v.getUint32(40, true)).toBe(pcm.length * 2);
    expect(v.getInt16(44 + 3 * 2, true)).toBe(32767);
    expect(v.getInt16(44 + 5 * 2, true)).toBe(32767); // clipped
  });

  it("each piece stays under the 25 MB upload limit", () => {
    expect(44 + MAX_PIECE_SECONDS * 16000 * 2).toBeLessThan(24 * 1024 * 1024);
  });
});
