import { describe, expect, it } from "vitest";
import { selectBankQuestions, type BankQuestion } from "@/lib/questions/select";

const UNI = "11111111-1111-1111-1111-111111111111";
const CATS = ["why_uk", "why_course", "why_university", "finance", "career_goals", "academic_background"];
const q = (i: number, extra: Partial<BankQuestion> = {}): BankQuestion => ({
  id: `q${i}`, question_text: `Question ${i}?`, question_type: "question", category_id: CATS[i % CATS.length], country: "UK",
  applicable_university_ids: [], is_active: true, review_status: "approved", is_sensitive: false, is_mandatory: false,
  similarity_group: null, prep_seconds: null, answer_seconds: null, submission_mode: null, ...extra,
});
const seeded = (s: number) => () => { s = (s * 16807) % 2147483647; return s / 2147483647; };

/** Runs attempts the way the server does: each attempt sees what earlier ones asked. */
function attempts(bank: BankQuestion[], n: number, count: number) {
  const lastUsed = new Map<string, number>();
  const out: string[][] = [];
  for (let a = 0; a < n; a++) {
    const picked = selectBankQuestions(bank, { country: "UK", universityId: UNI, count, includeSensitive: false, recentIds: new Set(lastUsed.keys()), lastUsed, random: seeded(a + 1) });
    out.push(picked.map((p) => p.id));
    picked.forEach((p) => lastUsed.set(p.id, a));
  }
  return out;
}

describe("question rotation across attempts", () => {
  it("never repeats a question while unused ones remain", () => {
    const bank = Array.from({ length: 90 }, (_, i) => q(i));
    const runs = attempts(bank, 10, 9); // 10 × 9 = all 90 questions
    const all = runs.flat();
    expect(new Set(all).size).toBe(90);
  });

  it("when the bank runs out, brings back the questions asked longest ago, not the last attempt's", () => {
    const bank = Array.from({ length: 30 }, (_, i) => q(i));
    const runs = attempts(bank, 4, 9); // 27 used after 3 attempts, 3 fresh left
    const [first, , third, fourth] = runs;
    expect(new Set(runs.slice(0, 3).flat()).size).toBe(27);
    expect(fourth.filter((id) => third.includes(id))).toEqual([]);
    expect(fourth.filter((id) => !runs.slice(0, 3).flat().includes(id)).length).toBe(3); // the 3 fresh ones
    expect(fourth.filter((id) => first.includes(id)).length).toBe(6); // the rest from the oldest attempt
  });

  it("treats a reworded question (same similarity group) as already asked", () => {
    const bank = [q(0, { similarity_group: "g" }), q(6, { similarity_group: "g" }), ...Array.from({ length: 10 }, (_, i) => q(i + 20))];
    const picked = selectBankQuestions(bank, { country: "UK", universityId: UNI, count: 6, includeSensitive: false, recentIds: new Set(["q0"]), recentGroups: new Set(["g"]), lastUsed: new Map([["q0", 0]]), random: seeded(5) });
    expect(picked.map((p) => p.id)).not.toContain("q6");
    expect(picked.map((p) => p.id)).not.toContain("q0");
  });
});
