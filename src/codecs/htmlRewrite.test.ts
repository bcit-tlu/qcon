// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from "vitest";
import { createQuestion } from "../model/factory.js";
import type { Question, QuestionKind } from "../model/types.js";
import {
  rewriteQuestionHtml,
  rewriteQuestionHtmlAsync,
} from "./htmlRewrite.js";

function questionWithHtml(kind: QuestionKind): Question {
  const q = createQuestion(kind);
  q.text = `${kind}:text`;
  q.hint = `${kind}:hint`;
  q.feedback = `${kind}:feedback`;
  q.source = { ident: "original-ident" };
  switch (q.kind) {
    case "MC":
    case "MS":
      q.answers[0]!.html = `${kind}:answer`;
      q.answers[0]!.feedback = `${kind}:answer-feedback`;
      break;
    case "TF":
      q.trueFeedback = "TF:true-feedback";
      q.falseFeedback = "TF:false-feedback";
      break;
    case "ORD":
      q.items[0]!.html = "ORD:item";
      q.items[0]!.feedback = "ORD:item-feedback";
      break;
    case "MAT":
      q.choices[0]!.html = "MAT:choice";
      q.matches[0]!.html = "MAT:match";
      break;
    case "FIB":
      q.parts[0] = { ...q.parts[0]!, part: "text", html: "FIB:text-0" };
      q.parts[2] = { ...q.parts[2]!, part: "text", html: "FIB:text-1" };
      break;
    case "WR":
      q.answerKey = "WR:answer-key";
      q.initialText = "WR:initial-text";
      break;
  }
  return q;
}

function rewrittenStrings(value: unknown): string[] {
  if (typeof value === "string") return value.startsWith("[") && value !== "[]" ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(rewrittenStrings);
  if (value && typeof value === "object") {
    return Object.values(value).flatMap(rewrittenStrings);
  }
  return [];
}

function expectedStrings(kind: QuestionKind): string[] {
  const common = [`[${kind}:text]`, `[${kind}:hint]`, `[${kind}:feedback]`];
  switch (kind) {
    case "MC":
    case "MS":
      return [...common, `[${kind}:answer]`, `[${kind}:answer-feedback]`];
    case "TF":
      return [...common, "[TF:true-feedback]", "[TF:false-feedback]"];
    case "ORD":
      return [...common, "[ORD:item]", "[ORD:item-feedback]"];
    case "MAT":
      return [...common, "[MAT:choice]", "[MAT:match]"];
    case "FIB":
      return [...common, "[FIB:text-0]", "[FIB:text-1]"];
    case "WR":
      return [...common, "[WR:answer-key]", "[WR:initial-text]"];
  }
}

const kinds: QuestionKind[] = ["MC", "MS", "TF", "FIB", "MAT", "ORD", "WR"];
const wrap = (html: string) => `[${html}]`;

describe("shared HTML rewriting", () => {
  it("rewrites every HTML-bearing field synchronously without mutating the source", () => {
    for (const kind of kinds) {
      const original = questionWithHtml(kind);
      const out = rewriteQuestionHtml(original, wrap);
      expect(rewrittenStrings(out).sort(), kind).toEqual(expectedStrings(kind).sort());
      expect(rewrittenStrings(original), kind).toEqual([]);
      expect(out.source).toEqual({ ident: "original-ident" });
      expect(out.id).toBe(original.id);
    }
  });

  it("covers the same fields asynchronously", async () => {
    for (const kind of kinds) {
      const out = await rewriteQuestionHtmlAsync(
        questionWithHtml(kind),
        async (html) => wrap(html),
      );
      expect(rewrittenStrings(out).sort(), kind).toEqual(expectedStrings(kind).sort());
    }
  });

  it("does not treat FIB blank answers as HTML", () => {
    const fib = questionWithHtml("FIB");
    const out = rewriteQuestionHtml(fib, wrap);
    if (out.kind !== "FIB" || out.parts[1]?.part !== "blank") throw new Error("expected blank");
    expect(out.parts[1].answers).toEqual([""]);
  });
});
