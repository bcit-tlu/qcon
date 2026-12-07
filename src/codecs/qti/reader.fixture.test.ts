// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readQuestionDb } from "./reader.js";
import { validateLibrary } from "../../model/validate.js";
import { writeQuestionDb } from "./writer.js";


type Question = ReturnType<typeof readQuestionDb>["sections"][number]["questions"][number];

function conversionShape(question: Question): unknown {
  const base = {
    kind: question.kind,
    title: question.title,
    text: question.text,
    points: question.points,
    hint: question.hint,
    feedback: question.feedback,
    difficulty: question.difficulty,
    isBonus: question.isBonus,
    isMandatory: question.isMandatory,
  };
  switch (question.kind) {
    case "MC":
      return { ...base, randomize: question.randomize, enumeration: question.enumeration, displayStyle: question.displayStyle, answers: question.answers.map((a) => [a.html, a.weight, a.feedback]) };
    case "MS":
      return { ...base, randomize: question.randomize, enumeration: question.enumeration, displayStyle: question.displayStyle, gradingType: question.gradingType, answers: question.answers.map((a) => [a.html, a.isCorrect, a.feedback]) };
    case "TF":
      return { ...base, enumeration: question.enumeration, displayStyle: question.displayStyle, trueWeight: question.trueWeight, falseWeight: question.falseWeight, trueFeedback: question.trueFeedback, falseFeedback: question.falseFeedback };
    case "FIB":
      return { ...base, parts: question.parts.map((part) => part.part === "text"
        ? [part.part, part.html]
        : [part.part, part.answers, part.weight, part.caseSensitive, part.columns, part.rows]) };
    case "MAT":
      return { ...base, gradingType: question.gradingType, choices: question.choices.map((choice) => [choice.html, choice.correctMatchIds.map((id) => question.matches.find((m) => m.id === id)?.html)]), matches: question.matches.map((m) => m.html) };
    case "ORD":
      return { ...base, gradingType: question.gradingType, items: question.items.map((item) => [item.html, item.feedback]) };
    case "WR":
      return { ...base, answerKey: question.answerKey, initialText: question.initialText, responseRows: question.responseRows, responseColumns: question.responseColumns, hasHtmlEditor: question.hasHtmlEditor, hasFileUpload: question.hasFileUpload, hasSignedComments: question.hasSignedComments };
  }
}


describe("D2LExport question library fixture", () => {
  it("imports all supported questions and section groupings", () => {
    const xml = readFileSync("D2LExport/questiondb.xml", "utf8");
    const library = readQuestionDb(xml);
    const questions = library.sections.flatMap((section) => section.questions);

    expect(questions).toHaveLength(38);
    expect(questions.reduce<Record<string, number>>((counts, question) => {
      counts[question.kind] = (counts[question.kind] ?? 0) + 1;
      return counts;
    }, {})).toEqual({
      MC: 7,
      TF: 6,
      MS: 6,
      MAT: 3,
      ORD: 3,
      FIB: 3,
      WR: 10,
    });
    expect(library.sections).toHaveLength(7);
    expect(library.sections.every((section) => section.title.includes("variation Section Title"))).toBe(true);
    expect(library.importWarnings?.some((warning) => warning.html.includes("unsupported question types"))).not.toBe(true);
    expect(validateLibrary(library).issues).toEqual([]);

    const byKind = (kind: string) => questions.filter((question) => question.kind === kind);
    expect(byKind("MC").map((q) => q.kind === "MC" ? q.enumeration : undefined)).toEqual([undefined, "6", "6", "5", "5", "5", "2"]);
    expect(byKind("TF").map((q) => q.kind === "TF" ? q.enumeration : undefined)).toEqual([undefined, undefined, undefined, undefined, "6", "2"]);
    expect(byKind("MS").map((q) => q.kind === "MS" ? q.gradingType : undefined)).toEqual([0, undefined, 3, 1, undefined, 0]);
    expect(byKind("MAT").map((q) => q.kind === "MAT" ? q.gradingType : undefined)).toEqual([1, 1, 0]);
    expect(byKind("MAT").map((q) => q.difficulty)).toEqual([undefined, undefined, 3]);
    expect(byKind("ORD").every((q) => q.kind === "ORD" && q.gradingType === 1)).toBe(true);
    expect(library.sections[0]).toMatchObject({ displaySectionName: false, hideSectionText: true, shuffle: true });
    expect(library.sections[4]).toMatchObject({ displaySectionName: false, shuffle: true });
    expect(library.sections[5]).toMatchObject({ displaySectionName: false, shuffle: false });
  });

  it("preserves fixture scoring and response settings through a QTI export/import round trip", () => {
    const xml = readFileSync("D2LExport/questiondb.xml", "utf8");
    const imported = readQuestionDb(xml);
    const exportedXml = writeQuestionDb(imported, { timestamp: 1755565200000, random: () => 0.5 });
    const roundTripped = readQuestionDb(exportedXml);

    const matchingMetadata = exportedXml.indexOf("<fieldentry>Matching</fieldentry>");
    expect(exportedXml.indexOf("<presentation>", matchingMetadata)).toBeLessThan(exportedXml.indexOf("<hint>", matchingMetadata));
    expect(exportedXml.indexOf("<hint>", matchingMetadata)).toBeLessThan(exportedXml.indexOf("<resprocessing>", matchingMetadata));
    expect((exportedXml.match(/<vargte respident="D2L_Incorrect">0<\/vargte>/g) ?? [])).toHaveLength(5);
    expect((exportedXml.match(/<initial_text>/g) ?? [])).toHaveLength(2);
    expect((exportedXml.match(/<answer_key>/g) ?? [])).toHaveLength(2);

    expect(roundTripped.sections.map((section) => [section.title, section.text, section.shuffle, section.displaySectionName, section.displaySectionLine, section.hideSectionText])).toEqual(
      imported.sections.map((section) => [section.title, section.text, section.shuffle, section.displaySectionName, section.displaySectionLine, section.hideSectionText]),
    );
    const before = imported.sections.flatMap((section) => section.questions).map(conversionShape);
    const after = roundTripped.sections.flatMap((section) => section.questions).map(conversionShape);
    expect(after).toEqual(before);
  });

});
