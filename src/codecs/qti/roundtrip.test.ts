// SPDX-License-Identifier: MPL-2.0
// Round-trip invariant: decode(encode(model)) preserves everything the model carries (ids excluded - they regenerate on import).

import { describe, expect, it } from "vitest";
import { createLibrary, createQuestion, newId } from "../../model/factory.js";
import type { Question, Library } from "../../model/types.js";
import { writeScormZip } from "./zip.js";
import { readQuestionDb } from "./reader.js";
import { writeQuestionDb } from "./writer.js";
import { BrightspaceCoursePackage } from "./coursePackage.js";
import { readCourseResource } from "./courseImport.js";

const OPTS = { timestamp: 1755565200000, random: () => 0.5 };

/** Decode through the same package path the app uses for .zip imports. */
async function readPackage(bytes: Uint8Array): Promise<Library> {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const pkg = await BrightspaceCoursePackage.open(new Blob([buffer]));
  try {
    const resource = pkg.resources.find((r) => r.kind === "question-library")!;
    return await readCourseResource(pkg, resource);
  } finally {
    await pkg.close();
  }
}

function fullLibrary(): Library {
  const lib = createLibrary("Full Round Trip");
  const main = lib.sections[0]!;

  const mc = createQuestion("MC");
  if (mc.kind === "MC") {
    mc.title = "MC title";
    mc.text = "<p>Pick one</p>";
    mc.points = 2.5;
    mc.randomize = true;
    mc.hint = "<p>mc hint</p>";
    mc.feedback = "<p>mc general feedback</p>";
    mc.answers = [
      { id: newId("a"), html: "<p>wrong</p>", weight: 0, feedback: "<p>nope</p>" },
      { id: newId("a"), html: "<p>right</p>", weight: 100 },
    ];
  }

  const ms = createQuestion("MS");
  if (ms.kind === "MS") {
    ms.text = "<p>Pick many</p>";
    ms.answers = [
      { id: newId("a"), html: "<p>a</p>", isCorrect: true },
      { id: newId("a"), html: "<p>b</p>", isCorrect: true },
      { id: newId("a"), html: "<p>c</p>", isCorrect: false },
    ];
  }

  const tf = createQuestion("TF");
  if (tf.kind === "TF") {
    tf.text = "<p>Yes or no</p>";
    tf.trueWeight = 0;
    tf.falseWeight = 100;
    tf.falseFeedback = "<p>indeed false</p>";
  }

  const fib = createQuestion("FIB");
  if (fib.kind === "FIB") {
    fib.parts = [
      { id: newId("p"), part: "text", html: "<p>The capital of France is </p>" },
      { id: newId("p"), part: "blank", answers: ["Paris", "paris"] },
      { id: newId("p"), part: "text", html: "<p>.</p>" },
    ];
  }

  const mat = createQuestion("MAT");
  if (mat.kind === "MAT") {
    mat.text = "<p>Match them</p>";
    mat.matches = [
      { id: "mm1", html: "<p>1</p>" },
      { id: "mm2", html: "<p>2</p>" },
    ];
    mat.choices = [
      { id: newId("mc"), html: "<p>A</p>", correctMatchIds: ["mm1"] },
      { id: newId("mc"), html: "<p>B</p>", correctMatchIds: ["mm2"] },
    ];
  }

  const ord = createQuestion("ORD");
  if (ord.kind === "ORD") {
    ord.text = "<p>Order them</p>";
    ord.items = [
      { id: newId("o"), html: "<p>first</p>" },
      { id: newId("o"), html: "<p>second</p>" },
    ];
  }

  const wr = createQuestion("WR");
  if (wr.kind === "WR") {
    wr.text = "<p>Discuss.</p>";
    wr.answerKey = "<p>key points</p>";
  }

  main.questions.push(mc, ms, tf, fib, mat, ord, wr);
  return lib;
}


/** Rewrite MAT correctMatchIds into match positions so regenerated ids compare equal. */
function canonicalizeQuestion(q: Question): unknown {
  if (q.kind !== "MAT") return q;
  return {
    ...q,
    choices: q.choices.map((c) => ({
      ...c,
      correctMatchIds: c.correctMatchIds
        .map((id) => q.matches.findIndex((m) => m.id === id))
        .sort((a, b) => a - b),
    })),
  };
}

/** Strip volatile ids for structural comparison. */
function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(
          ([k, v]) =>
            v !== undefined &&
            k !== "id" &&
            k !== "randomizeAnswers" &&
            k !== "source",
        )
        .map(([k, v]) => [k, normalize(v)]),
    );
  }
  return value;
}

describe("QTI round trip", () => {
  it("decode(encode(model)) preserves all seven question types", async () => {
    const original = fullLibrary();
    const bytes = await writeScormZip(original, OPTS);
    const decoded = await readPackage(bytes);

    expect(decoded.title).toBe(original.title);
    const origQ = original.sections[0]!.questions;
    const decQ = decoded.sections[0]!.questions;
    expect(decQ).toHaveLength(origQ.length);
    expect(decQ.map((q) => q.kind)).toEqual(origQ.map((q) => q.kind));

    for (let i = 0; i < origQ.length; i++) {
      expect(normalize(canonicalizeQuestion(decQ[i]!))).toEqual(normalize(canonicalizeQuestion(origQ[i]!)));
    }
  });

  it("preserves sections with titles, text, and shuffle", async () => {
    const lib = fullLibrary();
    lib.sections.push({
      id: newId("sec"),
      title: "Chapter 2",
      text: "<p>intro</p>",
      shuffle: true,
      questions: [createQuestion("TF")],
    });
    const decoded = await readPackage(await writeScormZip(lib, OPTS));
    const sub = decoded.sections.find((s) => s.title === "Chapter 2");
    expect(sub?.text).toBe("<p>intro</p>");
    expect(sub?.shuffle).toBe(true);
    expect(sub?.questions).toHaveLength(1);
  });

  it("reads True/False correctness without assuming generated answer identifiers", () => {
    const lib = createLibrary("TF identifiers");
    const tf = createQuestion("TF");
    if (tf.kind !== "TF") throw new Error("expected TF");
    tf.text = "<p>Statement</p>";
    tf.trueWeight = 0;
    tf.falseWeight = 100;
    tf.trueFeedback = "<p>true feedback</p>";
    lib.sections[0]!.questions.push(tf);

    const xml = writeQuestionDb(lib, OPTS);
    const qIdent = xml.match(/<item[^>]*\blabel="([^"]+)"/)?.[1];
    expect(qIdent).toBeTruthy();
    const renamed = xml
      .split(`${qIdent}_A0`).join("true-choice")
      .split(`${qIdent}_A1`).join("false-choice")
      .split(`${qIdent}_IF0`).join("feedback-true");

    const nestedConditions = renamed
      .replace(/<varequal/g, "<and><varequal")
      .replace(/<\/varequal>/g, "</varequal></and>");
    const decoded = readQuestionDb(nestedConditions);
    const parsed = decoded.sections.flatMap((s) => s.questions)[0];
    if (parsed?.kind !== "TF") throw new Error("expected parsed TF");
    expect(parsed.trueWeight).toBe(0);
    expect(parsed.falseWeight).toBe(100);
    expect(parsed.trueFeedback).toBe("<p>true feedback</p>");
  });

  it("round-trips Brightspace grading and response settings preserved by the model", () => {
    const lib = createLibrary("Brightspace settings");
    const ms = createQuestion("MS");
    if (ms.kind !== "MS") throw new Error("expected MS");
    ms.text = "<p>multi</p>";
    ms.gradingType = 0;
    ms.difficulty = 3;
    ms.isBonus = true;
    ms.answers = [
      { id: newId("a"), html: "right", isCorrect: true },
      { id: newId("a"), html: "wrong", isCorrect: false },
    ];

    const ord = createQuestion("ORD");
    if (ord.kind !== "ORD") throw new Error("expected ORD");
    ord.text = "<p>order</p>";
    ord.gradingType = 1;
    ord.items = [
      { id: newId("o"), html: "first" },
      { id: newId("o"), html: "second" },
    ];

    const fib = createQuestion("FIB");
    if (fib.kind !== "FIB") throw new Error("expected FIB");
    fib.parts = [
      { id: newId("p"), part: "text", html: "before" },
      { id: newId("p"), part: "blank", answers: ["one"], weight: 25, columns: 12 },
      { id: newId("p"), part: "text", html: "middle" },
      { id: newId("p"), part: "blank", answers: ["two"], weight: 75, caseSensitive: true, columns: 8 },
    ];

    const wr = createQuestion("WR");
    if (wr.kind !== "WR") throw new Error("expected WR");
    wr.text = "<p>write</p>";
    wr.initialText = "starter";
    wr.responseRows = 30;
    wr.responseColumns = 90;
    wr.hasHtmlEditor = true;
    wr.hasFileUpload = true;
    wr.hasSignedComments = true;

    lib.sections[0]!.questions.push(ms, ord, fib, wr);
    const decoded = readQuestionDb(writeQuestionDb(lib, OPTS));
    const [decMs, decOrd, decFib, decWr] = decoded.sections[0]!.questions;

    if (decMs?.kind !== "MS") throw new Error("expected decoded MS");
    expect(decMs.gradingType).toBe(0);
    expect(decMs.difficulty).toBe(3);
    expect(decMs.isBonus).toBe(true);
    if (decOrd?.kind !== "ORD") throw new Error("expected decoded ORD");
    expect(decOrd.gradingType).toBe(1);
    if (decFib?.kind !== "FIB") throw new Error("expected decoded FIB");
    const blanks = decFib.parts.filter((part) => part.part === "blank");
    expect(blanks.map((part) => part.part === "blank" ? part.weight : undefined)).toEqual([25, 75]);
    expect(blanks.map((part) => part.part === "blank" ? part.caseSensitive : undefined)).toEqual([undefined, true]);
    expect(blanks.map((part) => part.part === "blank" ? part.columns : undefined)).toEqual([12, 8]);
    if (decWr?.kind !== "WR") throw new Error("expected decoded WR");
    expect(decWr).toMatchObject({
      initialText: "starter",
      responseRows: 30,
      responseColumns: 90,
      hasHtmlEditor: true,
      hasFileUpload: true,
      hasSignedComments: true,
    });
  });

});
