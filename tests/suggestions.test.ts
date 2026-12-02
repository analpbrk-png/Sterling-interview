import { describe, expect, it } from "vitest";
import { cleanGrammar, cleanSuggestions, groundAnswer } from "../src/lib/analysis/suggestions";

const transcript = "I am choosing this course because I am having interest in data. Last year I do a project on sales dashboards in Excel.";
const allowed = `Why did you choose MSc Business Analytics at University of Hertfordshire?\n${transcript}\nUniversity: University of Hertfordshire\nCourse: MSc Business Analytics\nStudent background: BCom (Accounting)`;

describe("grammar corrections", () => {
  it("keeps corrections of phrases the student actually said", () => {
    const g = cleanGrammar([
      { original: "I am having interest in data", corrected: "I am interested in data", why: "'have an interest' or 'be interested'" },
      { original: "Last year I do a project", corrected: "Last year I did a project", why: "past tense" },
    ], transcript);
    expect(g).toHaveLength(2);
    expect(g[1].corrected).toBe("Last year I did a project");
  });

  it("drops quotes that are not in the transcript, no-op edits and rewrites", () => {
    const g = cleanGrammar([
      { original: "I studied at Oxford", corrected: "I studied at Oxford University", why: "x" },
      { original: "I am choosing this course", corrected: "I am choosing this course.", why: "x" },
      { original: "I do a project", corrected: "My dream is to become a famous banker in London", why: "x" },
      "nonsense",
    ], transcript);
    expect(g).toEqual([]);
  });

  it("never passes accent or honesty judgements", () => {
    expect(cleanGrammar([{ original: "I do a project", corrected: "I did a project", why: "your accent makes this unclear" }], transcript)).toEqual([]);
  });
});

describe("model answer", () => {
  it("keeps grounded answers and the model's own placeholders", () => {
    const a = groundAnswer("I chose MSc Business Analytics because my BCom in Accounting gave me a base in numbers, and my project on sales dashboards in Excel showed me how data helps decisions. I am especially interested in [Name One Module], which builds on that work.", allowed);
    expect(a?.replaced).toEqual([]);
    expect(a?.text).toContain("[name one module]");
  });

  it("replaces invented names and numbers with placeholders", () => {
    const a = groundAnswer("I chose MSc Business Analytics because I scored 92 percent in my BCom and I worked at Deloitte on sales dashboards for two years.", allowed);
    expect(a?.replaced.sort()).toEqual(["92", "Deloitte"].sort());
    expect(a?.text).not.toMatch(/Deloitte|92/);
    expect(a?.text).toContain("[your detail]");
  });

  it("withholds answers that are mostly invented", () => {
    expect(groundAnswer("I studied at Harvard, worked at Google, Amazon, Microsoft, Tesla, Apple, Netflix and Meta, and then Oracle and Intel hired me.", allowed)).toBeNull();
    expect(groundAnswer("Too short.", allowed)).toBeNull();
  });

  it("combines both parts", () => {
    const s = cleanSuggestions({ grammar: [{ original: "I do a project", corrected: "I did a project", why: "past tense" }], improved_answer: 42 }, { transcript, allowedText: allowed });
    expect(s.grammar).toHaveLength(1);
    expect(s.improvedAnswer).toBeNull();
  });
});
