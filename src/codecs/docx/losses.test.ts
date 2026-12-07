// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from "vitest";
import { createLibrary, createQuestion } from "../../model/factory.js";
import { docxExportLosses } from "./losses.js";

describe("DOCX export loss detection", () => {
  it("reports custom weights and Written Response settings that Word cannot retain", () => {
    const library = createLibrary("Losses");
    const mc = createQuestion("MC");
    if (mc.kind !== "MC") throw new Error("expected MC");
    mc.answers[0]!.weight = 50;
    mc.answers[1]!.weight = 50;
    const wr = createQuestion("WR");
    if (wr.kind !== "WR") throw new Error("expected WR");
    wr.initialText = "Preserved in DOCX";
    wr.responseRows = 30;
    wr.hasHtmlEditor = true;
    library.sections[0]!.questions.push(mc, wr);

    const losses = docxExportLosses(library).settings;
    expect(losses).toContain("custom Multiple Choice answer weights:\n   Question #1");
    expect(losses).toContain("Written Response input/editor settings:\n   Question #2");
    expect(losses.join(" ")).not.toContain("initial text");
  });

  it("reports presentation, grading, blank, metadata, and section settings Word cannot retain", () => {
    const library = createLibrary("Losses");
    const section = library.sections[0]!;
    section.shuffle = true;
    section.displaySectionName = false;
    section.displaySectionLine = true;
    section.hideSectionText = true;

    const mc = createQuestion("MC");
    if (mc.kind !== "MC") throw new Error("expected MC");
    mc.enumeration = "2";
    mc.displayStyle = "3";
    mc.difficulty = 3;
    mc.isBonus = true;
    mc.isMandatory = true;

    const ms = createQuestion("MS");
    if (ms.kind !== "MS") throw new Error("expected MS");
    ms.gradingType = 1;

    const tf = createQuestion("TF");
    if (tf.kind !== "TF") throw new Error("expected TF");
    tf.trueWeight = 75;
    tf.falseWeight = 25;

    const fib = createQuestion("FIB");
    if (fib.kind !== "FIB") throw new Error("expected FIB");
    const blank = fib.parts.find((part) => part.part === "blank");
    if (!blank || blank.part !== "blank") throw new Error("expected blank");
    blank.weight = 50;
    blank.caseSensitive = true;
    blank.columns = 20;
    blank.rows = 2;
    blank.answers = ["yes, perhaps"];

    const mat = createQuestion("MAT");
    if (mat.kind !== "MAT") throw new Error("expected MAT");
    mat.gradingType = 1;

    const ord = createQuestion("ORD");
    if (ord.kind !== "ORD") throw new Error("expected ORD");
    ord.gradingType = 2;

    section.questions.push(mc, ms, tf, fib, mat, ord);
    const losses = docxExportLosses(library).settings.join("\n");

    expect(losses).toContain("section shuffle/display settings");
    expect(losses).toContain("question difficulty/bonus/mandatory settings:\n   Question #1");
    expect(losses).toContain("question enumeration/display settings:\n   Question #1");
    expect(losses).toContain("Multi-Select grading type:\n   Question #2");
    expect(losses).toContain("custom True/False answer weights:\n   Question #3");
    expect(losses).toContain("Fill in the Blanks weight/case/input settings:\n   Question #4");
    expect(losses).toContain("Fill in the Blanks accepted answers containing commas:\n   Question #4");
    expect(losses).toContain("Matching grading type:\n   Question #5");
    expect(losses).toContain("Ordering grading type:\n   Question #6");
  });

  it("warns about inline styling that export flattens, but not preserved formatting", () => {
    const library = createLibrary("Styling");
    const q = createQuestion("WR");
    q.text =
      "<h3>Header</h3>" +
      '<p style="font-size: 14px; text-align: center; font-family: Arial">Sized</p>' +
      '<table><tr style="background-color: #eeeeee"><td style="vertical-align: middle">Cell</td></tr></table>' +
      '<p><span style="color: red">red is preserved</span><strong>bold is preserved</strong></p>';
    library.sections[0]!.questions.push(q);

    const losses = docxExportLosses(library).styling;
    expect(losses).toContain("heading sizes (headings export as bold text):\n   Question #1");
    expect(losses).toContain("custom font sizes:\n   Question #1");
    expect(losses).toContain("text alignment:\n   Question #1");
    expect(losses).toContain("custom font families:\n   Question #1");
    expect(losses).toContain("background colors/shading:\n   Question #1");
    expect(losses).toContain("cell vertical alignment:\n   Question #1");
    expect(losses.some((l) => /color.*text|text.*color/i.test(l) && !l.startsWith("background"))).toBe(false);
  });

  it("aggregates repeated warnings across questions and separates them from styling", () => {
    const library = createLibrary("Grouped");
    for (let i = 0; i < 2; i++) {
      const q = createQuestion("MS");
      if (q.kind !== "MS") throw new Error("expected MS");
      q.gradingType = 1;
      q.text = '<p style="font-size: 14px">Text</p>';
      library.sections[0]!.questions.push(q);
    }
    const losses = docxExportLosses(library);
    expect(losses.settings).toEqual(["Multi-Select grading type:\n   Questions #1, #2"]);
    expect(losses.styling).toEqual(["custom font sizes:\n   Questions #1, #2"]);
  });

  it("does not warn for a basic library", () => {
    const library = createLibrary("Basic");
    library.sections[0]!.questions.push(createQuestion("WR"));
    expect(docxExportLosses(library)).toEqual({ settings: [], styling: [] });
  });
});
