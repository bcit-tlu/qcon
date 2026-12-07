// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from "vitest";
import { createQuestion } from "./factory.js";
import { validateQuestion } from "./validate.js";
import { hasHtmlContent } from "./html.js";

const messages = (q: Parameters<typeof validateQuestion>[0]) =>
  validateQuestion(q).map((issue) => issue.message);

describe("HTML content detection", () => {
  it("treats image-only HTML as content and empty markup as empty", () => {
    expect(hasHtmlContent('<p><img src="data:image/png;base64,AAAA"></p>')).toBe(true);
    expect(hasHtmlContent("<p><br></p>")).toBe(false);
    expect(hasHtmlContent("<p>&nbsp;</p>")).toBe(false);
    expect(hasHtmlContent("<p>&#160;</p>")).toBe(false);
  });
});

describe("custom answer-weight validation", () => {
  it("accepts MC custom percentage weights without requiring a 100% answer", () => {
    const q = createQuestion("MC");
    q.text = "<p>Weighted</p>";
    if (q.kind !== "MC") throw new Error("expected MC");
    q.answers[0]!.weight = 50;
    q.answers[1]!.weight = 50;
    q.answers = q.answers.map((answer, index) => ({ ...answer, html: `<p>Answer ${index + 1}</p>` }));
    expect(messages(q)).toEqual([]);
  });

  it("rejects MC with no positive weight and warns for multiple 100% answers", () => {
    const q = createQuestion("MC");
    q.text = "<p>Weighted</p>";
    if (q.kind !== "MC") throw new Error("expected MC");
    q.answers[0]!.weight = 0;
    q.answers[1]!.weight = 0;
    expect(messages(q)).toContain("No correct answer selected in Multiple Choice question.");
    q.answers[0]!.weight = 100;
    q.answers[1]!.weight = 100;
    expect(messages(q)).toContain("More than one correct answer selected in Multiple Choice question.");
    expect(validateQuestion(q).find((issue) => issue.message.includes("More than one"))?.severity).toBe("warning");
  });

  it("accepts TF custom weights but still requires a positive side", () => {
    const q = createQuestion("TF");
    q.text = "<p>Weighted</p>";
    if (q.kind !== "TF") throw new Error("expected TF");
    q.trueWeight = 50;
    q.falseWeight = 50;
    expect(messages(q)).toEqual([]);
    q.trueWeight = 0;
    q.falseWeight = 0;
    expect(messages(q)).toContain("No answer selected in True/False question.");
  });
});
