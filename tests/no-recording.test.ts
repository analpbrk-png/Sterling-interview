import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Product promise: snapshots and screen capture are never taken. Answers may be
 * recorded only with consent, only by the single recorder module below: audio with
 * audio consent, camera video only with separate video consent.
 */
const RECORDER = join("src", "lib", "interview", "answer-recorder.ts");
const NEVER = [/captureStream/, /getDisplayMedia/, /toDataURL/, /\.toBlob\(/, /drawImage/, /ImageCapture/, /takePhoto/];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(tsx?|jsx?)$/.test(f) ? [p] : [];
  });
}
const code = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("recording boundaries", () => {
  it("no video, image or screen capture anywhere", () => {
    const offenders = files("src").flatMap((f) => NEVER.filter((re) => re.test(code(f))).map((re) => `${f}: ${re}`));
    expect(offenders).toEqual([]);
  });

  it("MediaRecorder is used only by the audio answer recorder", () => {
    const users = files("src").filter((f) => /MediaRecorder/.test(code(f)));
    expect(users).toEqual([RECORDER]);
  });

  it("the recorder records microphone tracks unless video was consented", () => {
    const src = code(RECORDER);
    expect(src).toMatch(/new MediaStream\(audioTracks\)/);
    // Camera tracks are read only when the caller passes the video option.
    expect(src).toMatch(/const cameraTracks = video \? stream\.getVideoTracks\(\)/);
    expect(src.match(/getVideoTracks/g)).toHaveLength(1);
    expect(src).toMatch(/withVideo \? new MediaStream\(\[\.\.\.audioTracks, \.\.\.cameraTracks\]\) : audioOnly/);
  });

  it("the runner asks for video only when the student consented to video", () => {
    const runner = code(join("src", "components", "interview", "interview-runner.tsx"));
    expect(runner).toMatch(/recordConsent && video \? pickVideoFormat\(\) : null/);
    const flow = code(join("src", "components", "invite", "invite-flow.tsx"));
    expect(flow).toMatch(/video=\{info\.audioConsent === true && info\.videoConsent\}/);
  });

  it("recording requires consent on the server", () => {
    const fn = readFileSync("supabase/functions/invite/index.ts", "utf8");
    expect(fn).toMatch(/if \(!s\.audio_consent\) return \{ error: "Recording consent was not given/);
    expect(fn).toMatch(/if \(hasVideo && !t\.session\.video_consent\) return json\(req, \{ error: "Video recording consent was not given/);
  });
});
